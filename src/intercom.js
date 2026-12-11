import mqtt from 'mqtt';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { createRoomCipher } from './roomCrypto.js';

const LanRelay = registerPlugin('LanRelay');

// Both are used at the same time, so riders still hear each other when one is down
const RELAYS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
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
  onAudioChange,
  onLog
}) {
  const clientId = makeClientId();
  let mode = 'primary'; // 'primary' | 'backup'
  let connected = false;
  let roomCode = 'DEOHAIVAN';
  let nickname = 'Rider';
  let roomPassword = '';
  let cipher = null; // set when the room has a password
  let sendQueue = Promise.resolve();
  let receiveQueue = Promise.resolve();
  let connectToken = 0;

  // Transport handles
  let links = []; // MQTT clients, one per relay
  let packetSeq = 0;
  const seen = new Set(); // packets already handled (they arrive once per relay)
  let hiddenAt = 0;
  let lanSocket = null;
  let heartbeatTimer = null;
  let pruneTimer = null;

  // Audio & WebRTC
  let localStream = null;
  let audioCtx = null;
  let isTransmitting = false;
  let mediaRecorder = null;
  let rotateTimer = null;
  let micOpen = false; // hands-free: talking without holding the button
  let speakerOn = true;
  const voiceQueue = [];
  let playingVoice = null;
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
    if (!speakerOn) return;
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
      id: ++packetSeq,
      name: nickname,
      room: roomCode,
      channel,
      payload,
      ts: Date.now()
    });

    if (!cipher) {
      transmit(`evband/v1/${roomCode}/${channel}`, envelope);
      return;
    }
    // Encryption is asynchronous: queue it so packets keep their order
    const box = cipher;
    sendQueue = sendQueue
      .then(() => box.seal(envelope))
      .then((sealed) => {
        if (cipher === box) transmit(`evband/v2/${box.topic}/m`, sealed);
      })
      .catch(() => {});
  }

  function transmit(topic, text) {
    if (mode === 'primary') {
      links.forEach((c) => c.connected && c.publish(topic, text, { qos: 0 }));
    } else if (mode === 'backup' && lanSocket && lanSocket.readyState === WebSocket.OPEN) {
      lanSocket.send(text);
    }
  }

  function receive(raw) {
    if (!cipher) {
      handleEnvelope(raw);
      return;
    }
    const box = cipher;
    receiveQueue = receiveQueue
      .then(() => box.open(raw))
      .then((text) => {
        if (cipher === box) handleEnvelope(text);
      })
      .catch(() => {}); // not for this room, or wrong password
  }

  function handleEnvelope(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || msg.from === clientId || msg.room !== roomCode) return;
    if (msg.id) {
      const key = `${msg.from}:${msg.id}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 500) seen.delete(seen.values().next().value);
    }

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
          const { lat, lon, speed, lean, age } = msg.payload;
          // Anyone can write to a public room: only believe sane numbers.
          // A missing position means they stopped sharing it.
          const ok = Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && typeof lat === 'number' && typeof lon === 'number';
          peer.lat = ok ? lat : null;
          peer.lon = ok ? lon : null;
          peer.speed = ok ? Math.round(Math.min(400, Math.max(0, Number(speed) || 0))) : 0;
          peer.lean = Number(lean) || 0;
          peer.posAt = Date.now() - Math.max(0, Number(age) || 0) * 1000;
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
        audio.muted = !speakerOn;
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

  // Bursts from an open mic arrive back to back: play them one after another
  function playVoiceBurst(senderName, payload) {
    if (!payload || !payload.data || !speakerOn) return;
    voiceQueue.push({ senderName, payload });
    if (voiceQueue.length > 8) voiceQueue.shift();
    if (!playingVoice) playNextVoice();
  }

  function playNextVoice() {
    const item = voiceQueue.shift();
    if (!item) {
      playingVoice = null;
      if (onSpeakingChange) onSpeakingChange(null);
      return;
    }
    unlockAudio();
    if (onSpeakingChange) onSpeakingChange(item.senderName);
    const audio = new Audio(`data:${item.payload.mime || 'audio/webm'};base64,${item.payload.data}`);
    playingVoice = audio;
    audio.muted = !speakerOn;
    const done = () => {
      if (playingVoice === audio) playNextVoice();
    };
    audio.onended = done;
    audio.onerror = done;
    audio.play().catch(done);
  }

  async function connect({
    selectedMode,
    room,
    name,
    password,
    lanAddress
  }) {
    await disconnect();
    const token = ++connectToken;
    unlockAudio();

    mode = selectedMode;
    roomCode = (room || 'DEOHAIVAN').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'DEOHAIVAN';
    nickname = (name || 'Rider').trim().slice(0, 18) || 'Rider';

    roomPassword = (password || '').trim().slice(0, 32);
    if (roomPassword) {
      onStatusChange({ state: 'connecting', label: 'Đang mở khóa phòng...', mode });
      try {
        const box = await createRoomCipher(roomCode, roomPassword);
        if (token !== connectToken) return;
        cipher = box;
      } catch (err) {
        if (token !== connectToken) return;
        log(err.message);
        onStatusChange({ state: 'offline', label: 'Chưa kết nối đàm', mode });
        return;
      }
    }

    // Pre-request microphone permission on connect so PTT press is instant
    try {
      await ensureMicStream();
    } catch (err) {
      log(`Cảnh báo Mic: ${err.message} (chỉ nghe được)`);
    }
    if (token !== connectToken) {
      if (!connected) releaseMic();
      return;
    }

    if (mode === 'primary') {
      onStatusChange({ state: 'connecting', label: 'Đang kết nối 4G...', mode });
      links = RELAYS.map(openLink);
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
        receive(e.data);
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

  function openLink(url) {
    const client = mqtt.connect(url, {
      clientId,
      clean: true,
      keepalive: 30,
      reconnectPeriod: 2000,
      connectTimeout: 8000
    });
    // Handlers ignore events from a client that was already replaced
    const current = () => links.includes(client);

    client.on('connect', () => {
      if (!current()) return;
      const first = !links.some((c) => c !== client && c.connected);
      client.subscribe(cipher ? `evband/v2/${cipher.topic}/#` : `evband/v1/${roomCode}/#`);
      connected = true;
      if (first) {
        onStatusChange({ state: 'connected', label: `Online 4G • Phòng ${roomCode}`, mode });
        log(`Đã vào phòng 4G "${roomCode}"`);
      }
      sendPacket('hello', { name: nickname });
    });
    client.on('message', (_topic, buf) => {
      if (current()) receive(buf.toString());
    });
    client.on('error', () => {}); // "close" follows and reports it
    client.on('close', () => {
      if (!current() || links.some((c) => c.connected)) return;
      onStatusChange(
        connected
          ? { state: 'reconnecting', label: 'Đang nối lại 4G...', mode }
          : { state: 'connecting', label: 'Đang kết nối 4G...', mode }
      );
      log('Mạng chập chờn, app đang tự nối lại...');
    });
    return client;
  }

  /** Phones cut the network of apps in background: start over instead of waiting for a timeout. */
  function reopenLinks() {
    if (mode !== 'primary' || !links.length) return;
    const old = links;
    links = [];
    old.forEach((c) => c.end(true));
    links = RELAYS.map(openLink);
    if (connected) onStatusChange({ state: 'reconnecting', label: 'Đang nối lại 4G...', mode });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 15000) reopenLinks();
  });
  window.addEventListener('online', reopenLinks);

  function releaseMic() {
    localStream?.getTracks().forEach((t) => t.stop());
    localStream = null;
  }

  async function disconnect() {
    connectToken += 1;
    const wasConnected = connected;
    connected = false;
    isTransmitting = false;
    micOpen = false;
    emitAudio();
    dropRecorder();
    voiceQueue.length = 0;
    playingVoice?.pause();
    playingVoice = null;
    if (wasConnected) {
      sendPacket('bye', {});
      await sendQueue; // let an encrypted goodbye leave first
    }
    cipher = null;

    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (pruneTimer) {
      clearInterval(pruneTimer);
      pruneTimer = null;
    }
    const closing = links;
    links = [];
    closing.forEach((c) => c.end()); // graceful, so the "bye" packet still goes out
    if (lanSocket) {
      try {
        lanSocket.close();
      } catch {}
      lanSocket = null;
    }

    releaseMic();
    if (onSpeakingChange) onSpeakingChange(null);

    for (const id of Array.from(peers.keys())) {
      removePeer(id);
    }
    onStatusChange({ state: 'offline', label: 'Chưa kết nối đàm', mode });
  }

  async function beginTalk() {
    if (!connected) return false;
    if (isTransmitting) return true;
    unlockAudio();
    isTransmitting = true;
    playBeep(1040, 0.05);
    try {
      const stream = await ensureMicStream();
      // Released while waiting for the mic: never leave it open
      if (!isTransmitting) return false;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = true;
      });
      sendPacket('ptt-state', { active: true });
      startRecorder();
      clearInterval(rotateTimer);
      rotateTimer = setInterval(() => {
        finishRecorder();
        startRecorder();
      }, 6000);
      return true;
    } catch (err) {
      isTransmitting = false;
      log(`Lỗi mic: ${err.message}`);
      return false;
    }
  }

  function endTalk() {
    if (!isTransmitting) return;
    isTransmitting = false;
    clearInterval(rotateTimer);
    finishRecorder();
    localStream?.getAudioTracks().forEach((t) => {
      t.enabled = false;
    });
    if (connected) sendPacket('ptt-state', { active: false });
    playBeep(620, 0.05);
  }

  // Recorded bursts reach riders a live call cannot (strict 4G networks).
  // Cut into short pieces so long talk is neither delayed nor too big.
  function startRecorder() {
    const list = Array.from(peers.values());
    const everyoneLive = list.length > 0 && list.every((p) => p.rtcState === 'connected');
    if (everyoneLive || !localStream || typeof MediaRecorder === 'undefined') return;
    const chunks = [];
    const rec = recorderMime
      ? new MediaRecorder(localStream, { mimeType: recorderMime, audioBitsPerSecond: 16000 })
      : new MediaRecorder(localStream);
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = async () => {
      if (!chunks.length || !connected || rec.dropped) return;
      const blob = new Blob(chunks, { type: rec.mimeType || recorderMime || 'audio/webm' });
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
    rec.start();
    mediaRecorder = rec;
  }

  function finishRecorder() {
    const rec = mediaRecorder;
    mediaRecorder = null;
    if (rec && rec.state !== 'inactive') rec.stop();
  }

  function dropRecorder() {
    clearInterval(rotateTimer);
    if (mediaRecorder) mediaRecorder.dropped = true;
    finishRecorder();
  }

  function emitAudio() {
    if (onAudioChange) onAudioChange({ mic: micOpen, speaker: speakerOn });
  }

  // Hold-to-talk button; does nothing while the mic is switched on
  async function startPtt() {
    if (!micOpen) await beginTalk();
  }

  function stopPtt() {
    if (!micOpen) endTalk();
  }

  async function setMic(on) {
    if (on && !connected) return;
    micOpen = on;
    emitAudio();
    if (!on) {
      endTalk();
      return;
    }
    const ok = await beginTalk();
    if (!ok && micOpen) {
      micOpen = false;
      emitAudio();
    }
  }

  function setSpeaker(on) {
    speakerOn = on;
    if (!on) voiceQueue.length = 0;
    if (playingVoice) playingVoice.muted = !on;
    for (const peer of peers.values()) {
      if (peer.audioEl) peer.audioEl.muted = !on;
    }
    emitAudio();
  }

  function clearPosition() {
    lastPosSentTs = 0;
    if (connected) sendPacket('pos', { lat: null, lon: null });
  }

  function publishPosition({ lat, lon, speed, lean, age = 0 }) {
    if (!connected) return;
    const now = Date.now();
    if (now - lastPosSentTs < 3500) return;
    lastPosSentTs = now;
    sendPacket('pos', {
      lat,
      lon,
      speed: Math.round(speed || 0),
      lean: Math.round(lean || 0),
      age: Math.round(age)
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
    clearPosition,
    startLanHost,
    stopLanHost,
    testSpeakerBeep,
    setMic,
    setSpeaker,
    getRoom: () => (connected ? { room: roomCode, password: roomPassword } : null),
    isConnected: () => connected,
    getMode: () => mode
  };
}
