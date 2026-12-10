import mqtt from 'mqtt';
import { Capacitor, registerPlugin } from '@capacitor/core';

const LanRelay = registerPlugin('LanRelay');

const DEFAULT_MQTT_BROKER = 'wss://broker.emqx.io:8084/mqtt';
const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

function makeClientId() {
  return 'ev_' + Math.random().toString(36).slice(2, 10);
}

function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/aac'
  ];
  for (const m of candidates) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return '';
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function createIntercomManager({
  onStatusChange,
  onPeersChange,
  onSpeakingChange,
  onLog
}) {
  const clientId = makeClientId();
  let mode = 'primary'; // 'primary' | 'backup'
  let connected = false;
  let roomCode = 'DEOHAIVAN';
  let nickname = 'Rider';

  // Transport handles
  let mqttClient = null;
  let lanSocket = null;
  let heartbeatTimer = null;
  let pruneTimer = null;

  // Audio & WebRTC
  let localStream = null;
  let audioCtx = null;
  let isTransmitting = false;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recorderMime = pickRecorderMime();
  let lastPosSentTs = 0;

  const peers = new Map(); // id -> { id, name, lat, lon, speed, lean, lastSeen, pc, audioEl, rtcState }

  function log(msg) {
    if (onLog) onLog(msg);
  }

  function emitPeers() {
    if (onPeersChange) {
      onPeersChange(Array.from(peers.values()));
    }
  }

  function unlockAudio() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  }

  function playBeep(freq = 880, duration = 0.08) {
    try {
      unlockAudio();
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch {
      // Ignore audio beep errors
    }
  }

  async function ensureMicStream() {
    if (localStream) return localStream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Trình duyệt/máy không hỗ trợ thu micro');
    }
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    // Keep mic muted until PTT button is held
    localStream.getAudioTracks().forEach((t) => {
      t.enabled = false;
    });
    return localStream;
  }

  function sendPacket(channel, payload) {
    const envelope = JSON.stringify({
      from: clientId,
      name: nickname,
      room: roomCode,
      channel,
      payload,
      ts: Date.now()
    });

    if (mode === 'primary' && mqttClient && mqttClient.connected) {
      mqttClient.publish(`evband/v1/${roomCode}/${channel}`, envelope, { qos: 0 });
    } else if (mode === 'backup' && lanSocket && lanSocket.readyState === WebSocket.OPEN) {
      lanSocket.send(envelope);
    }
  }

  function handleEnvelope(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || msg.from === clientId || msg.room !== roomCode) return;

    const peer = ensurePeerRecord(msg.from, msg.name);
    peer.lastSeen = Date.now();

    switch (msg.channel) {
      case 'hello': {
        emitPeers();
        // Initiate WebRTC offer if our ID is lexicographically smaller
        if (clientId < msg.from && !peer.pc) {
          setupPeerConnection(peer, true);
        }
        break;
      }
      case 'bye': {
        removePeer(msg.from);
        break;
      }
      case 'pos': {
        if (msg.payload) {
          peer.lat = msg.payload.lat;
          peer.lon = msg.payload.lon;
          peer.speed = msg.payload.speed ?? 0;
          peer.lean = msg.payload.lean ?? 0;
          emitPeers();
        }
        break;
      }
      case 'rtc': {
        handleRtcSignal(peer, msg.payload);
        break;
      }
      case 'ptt-state': {
        if (onSpeakingChange) {
          onSpeakingChange(msg.payload?.active ? msg.name : null);
        }
        if (msg.payload?.active) {
          playBeep(960, 0.06);
        } else {
          playBeep(660, 0.06);
        }
        break;
      }
      case 'voice': {
        // Already heard live over WebRTC
        if (msg.payload?.skip?.includes(clientId)) break;
        playVoiceBurst(msg.name, msg.payload);
        break;
      }
      default:
        break;
    }
  }

  function ensurePeerRecord(id, name) {
    let peer = peers.get(id);
    if (!peer) {
      peer = {
        id,
        name: name || 'Rider',
        lat: null,
        lon: null,
        speed: 0,
        lean: 0,
        lastSeen: Date.now(),
        pc: null,
        audioEl: null,
        iceQueue: [],
        rtcState: 'new'
      };
      peers.set(id, peer);
      emitPeers();
    } else if (name) {
      peer.name = name;
    }
    return peer;
  }

  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    if (peer.pc) {
      try {
        peer.pc.close();
      } catch {}
    }
    if (peer.audioEl) {
      peer.audioEl.srcObject = null;
      peer.audioEl.remove();
    }
    peers.delete(id);
    emitPeers();
  }

  async function setupPeerConnection(peer, initiator) {
    if (typeof RTCPeerConnection === 'undefined') return null;
    if (peer.pc) return peer.pc;

    const rtcCfg = mode === 'backup' ? { iceServers: [] } : RTC_CONFIG;
    const pc = new RTCPeerConnection(rtcCfg);
    peer.pc = pc;

    try {
      const stream = await ensureMicStream();
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    } catch {
      // Mic permission denied or unavailable; still allow receiving audio
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendPacket('rtc', { to: peer.id, type: 'ice', candidate: e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      if (peer.pc !== pc) return;
      peer.rtcState = pc.connectionState;
      if (pc.connectionState === 'failed') {
        // Drop it so the next hello heartbeat can negotiate again
        pc.close();
        peer.pc = null;
        peer.iceQueue = [];
      }
      emitPeers();
    };

    pc.ontrack = (e) => {
      if (!peer.audioEl) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        document.body.appendChild(audio);
        peer.audioEl = audio;
      }
      peer.audioEl.srcObject = e.streams[0];
      peer.audioEl.play().catch(() => {});
    };

    if (initiator) {
      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        sendPacket('rtc', { to: peer.id, type: 'offer', sdp: pc.localDescription });
      } catch (err) {
        log(`WebRTC offer lỗi: ${err.message}`);
      }
    }
    return pc;
  }

  // Candidates often arrive before the remote description; they wait in iceQueue
  async function flushIce(peer) {
    const queued = peer.iceQueue;
    peer.iceQueue = [];
    for (const c of queued) {
      await peer.pc?.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
    }
  }

  async function handleRtcSignal(peer, sig) {
    if (!sig || (sig.to && sig.to !== clientId)) return;
    try {
      if (sig.type === 'offer') {
        if (peer.pc) {
          // The other side restarted the call: start clean
          peer.pc.close();
          peer.pc = null;
        }
        peer.iceQueue = [];
        const pc = await setupPeerConnection(peer, false);
        if (!pc) return;
        await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
        await flushIce(peer);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendPacket('rtc', { to: peer.id, type: 'answer', sdp: pc.localDescription });
      } else if (sig.type === 'answer' && peer.pc) {
        await peer.pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
        await flushIce(peer);
      } else if (sig.type === 'ice' && sig.candidate) {
        if (peer.pc && peer.pc.remoteDescription) {
          await peer.pc.addIceCandidate(new RTCIceCandidate(sig.candidate));
        } else {
          peer.iceQueue.push(sig.candidate);
        }
      }
    } catch {
      // Ignore transient signaling races
    }
  }

  function playVoiceBurst(senderName, payload) {
    if (!payload || !payload.data) return;
    try {
      unlockAudio();
      if (onSpeakingChange) onSpeakingChange(senderName);
      playBeep(960, 0.05);
      const mime = payload.mime || 'audio/webm';
      const audio = new Audio(`data:${mime};base64,${payload.data}`);
      audio.onended = () => {
        playBeep(660, 0.05);
        if (onSpeakingChange) onSpeakingChange(null);
      };
      audio.onerror = () => {
        if (onSpeakingChange) onSpeakingChange(null);
      };
      audio.play().catch(() => {
        if (onSpeakingChange) onSpeakingChange(null);
      });
    } catch {
      if (onSpeakingChange) onSpeakingChange(null);
    }
  }

  async function connect({
    selectedMode,
    room,
    name,
    brokerUrl,
    lanAddress
  }) {
    await disconnect();
    unlockAudio();

    mode = selectedMode;
    roomCode = (room || 'DEOHAIVAN').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'DEOHAIVAN';
    nickname = (name || 'Rider').trim().slice(0, 18) || 'Rider';

    // Pre-request microphone permission on connect so PTT press is instant
    try {
      await ensureMicStream();
    } catch (err) {
      log(`Cảnh báo Mic: ${err.message} (chỉ nghe được)`);
    }

    if (mode === 'primary') {
      const url = (brokerUrl || DEFAULT_MQTT_BROKER).trim();
      onStatusChange({ state: 'connecting', label: 'Đang kết nối 4G...', mode });
      const client = mqtt.connect(url, {
        clientId,
        clean: true,
        reconnectPeriod: 3000,
        connectTimeout: 8000
      });

      mqttClient = client;

      // Handlers ignore events from a client that was already replaced
      client.on('connect', () => {
        if (mqttClient !== client) return;
        connected = true;
        client.subscribe(`evband/v1/${roomCode}/#`);
        onStatusChange({ state: 'connected', label: `Online 4G • Phòng ${roomCode}`, mode });
        sendPacket('hello', { name: nickname });
        log(`Đã vào phòng 4G "${roomCode}"`);
      });

      client.on('message', (_topic, payloadBuf) => {
        if (mqttClient === client) handleEnvelope(payloadBuf.toString());
      });

      client.on('error', (err) => {
        if (mqttClient !== client) return;
        log(`Lỗi kết nối 4G: ${err?.message || 'Không rõ'}`);
      });

      client.on('close', () => {
        if (mqttClient === client && connected) {
          onStatusChange({ state: 'reconnecting', label: 'Đang nối lại 4G...', mode });
        }
      });
    } else {
      const rawHost = (lanAddress || '192.168.43.1').trim();
      const wsUrl = rawHost.startsWith('ws://') || rawHost.startsWith('wss://')
        ? rawHost
        : rawHost.includes(':')
          ? `ws://${rawHost}`
          : `ws://${rawHost}:8765`;

      onStatusChange({ state: 'connecting', label: `Đang nối LAN ${wsUrl}...`, mode });
      let socket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        log(`Địa chỉ LAN không hợp lệ: ${rawHost}`);
        onStatusChange({ state: 'offline', label: 'Chưa kết nối đàm', mode });
        return;
      }
      lanSocket = socket;

      socket.onopen = () => {
        if (lanSocket !== socket) return;
        connected = true;
        onStatusChange({ state: 'connected', label: `LAN Offline • ${rawHost}`, mode });
        sendPacket('hello', { name: nickname });
        log(`Đã nối đàm LAN (${wsUrl}) - Tốn 0 MB 4G`);
      };

      socket.onmessage = (e) => {
        if (lanSocket !== socket) return;
        handleEnvelope(e.data);
      };

      socket.onerror = () => {
        if (lanSocket !== socket) return;
        log(`Không nối được LAN ${wsUrl}. Kiểm tra Wi-Fi Hotspot và IP Máy Trạm.`);
      };

      socket.onclose = () => {
        if (lanSocket !== socket) return;
        lanSocket = null;
        connected = false;
        onStatusChange({ state: 'offline', label: 'Đã ngắt đàm LAN', mode });
      };
    }

    heartbeatTimer = setInterval(() => {
      if (connected) sendPacket('hello', { name: nickname });
    }, 8000);

    pruneTimer = setInterval(() => {
      const cutoff = Date.now() - 30000;
      let changed = false;
      for (const [id, peer] of peers.entries()) {
        if (peer.lastSeen < cutoff) {
          removePeer(id);
          changed = true;
        }
      }
      if (changed) emitPeers();
    }, 5000);
  }

  async function disconnect() {
    if (connected) {
      try {
        sendPacket('bye', {});
      } catch {}
    }
    connected = false;
    isTransmitting = false;

    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = null;
    }
    if (mqttClient) {
      try {
        mqttClient.end(); // graceful, so the "bye" packet still goes out
      } catch {}
      mqttClient = null;
    }
    if (lanSocket) {
      try {
        lanSocket.close();
      } catch {}
      lanSocket = null;
    }

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {}
    }
    mediaRecorder = null;
    if (localStream) {
      // Release the microphone when not in a room
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    if (onSpeakingChange) onSpeakingChange(null);

    for (const id of Array.from(peers.keys())) {
      removePeer(id);
    }
    onStatusChange({ state: 'offline', label: 'Chưa kết nối đàm', mode });
  }

  async function startPtt() {
    if (!connected || isTransmitting) return;
    unlockAudio();
    isTransmitting = true;
    playBeep(1040, 0.05);

    try {
      const stream = await ensureMicStream();
      // Button was released while waiting for the mic: never leave it open
      if (!isTransmitting) return;
      const hasRtcPeer = Array.from(peers.values()).some((p) => p.rtcState === 'connected');

      // Enable real-time WebRTC mic track for connected peers
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      sendPacket('ptt-state', { active: true });

      // If any peer isn't WebRTC-connected (e.g. strict 4G CGNAT), also capture voice burst fallback
      const allRtcReady = peers.size > 0 && Array.from(peers.values()).every((p) => p.rtcState === 'connected');
      if ((!hasRtcPeer || !allRtcReady) && typeof MediaRecorder !== 'undefined') {
        recordedChunks = [];
        mediaRecorder = recorderMime
          ? new MediaRecorder(stream, { mimeType: recorderMime, audioBitsPerSecond: 16000 })
          : new MediaRecorder(stream);
        mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) recordedChunks.push(e.data);
        };
        mediaRecorder.start();
      }
    } catch (err) {
      isTransmitting = false;
      log(`Lỗi Mic PTT: ${err.message}`);
    }
  }

  function stopPtt() {
    if (!isTransmitting) return;
    isTransmitting = false;

    if (localStream) {
      localStream.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
    if (connected) {
      sendPacket('ptt-state', { active: false });
    }
    playBeep(620, 0.05);

    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      const rec = mediaRecorder;
      mediaRecorder = null;
      rec.onstop = async () => {
        if (!recordedChunks.length || !connected) return;
        const blob = new Blob(recordedChunks, { type: rec.mimeType || recorderMime || 'audio/webm' });
        recordedChunks = [];
        if (blob.size < 400 || blob.size > 180000) return;
        const buf = await blob.arrayBuffer();
        sendPacket('voice', {
          mime: blob.type,
          data: arrayBufferToBase64(buf),
          skip: Array.from(peers.values())
            .filter((p) => p.rtcState === 'connected')
            .map((p) => p.id)
        });
      };
      try {
        rec.stop();
      } catch {}
    }
  }

  function publishPosition({ lat, lon, speed, lean }) {
    if (!connected) return;
    const now = Date.now();
    if (now - lastPosSentTs < 3500) return;
    lastPosSentTs = now;
    sendPacket('pos', {
      lat,
      lon,
      speed: Math.round(speed || 0),
      lean: Math.round(lean || 0)
    });
  }

  async function startLanHost(port = 8765) {
    if (Capacitor.getPlatform() !== 'android') {
      throw new Error('Tính năng phát Máy Trạm LAN tích hợp hiện hỗ trợ Android. Trên iPhone, hãy bật Hotspot rồi kết nối tới máy Android làm Trạm.');
    }
    return await LanRelay.startServer({ port });
  }

  async function stopLanHost() {
    if (Capacitor.getPlatform() !== 'android') return { running: false };
    return await LanRelay.stopServer();
  }

  function testSpeakerBeep() {
    playBeep(880, 0.12);
    setTimeout(() => playBeep(1174, 0.14), 140);
  }

  return {
    connect,
    disconnect,
    startPtt,
    stopPtt,
    publishPosition,
    startLanHost,
    stopLanHost,
    testSpeakerBeep,
    isConnected: () => connected,
    getMode: () => mode
  };
}
