import 'leaflet/dist/leaflet.css';
import './styles.css';
import L from 'leaflet';
import { Geolocation } from '@capacitor/geolocation';
import { Capacitor } from '@capacitor/core';
import { initSpeedGauge, updateSpeedGauge } from './gauge.js';
import { haversineKm, smoothSpeedKmh, formatDuration } from './geoMath.js';
import { createDemoSimulator } from './demoRide.js';
import { createIntercomManager } from './intercom.js';

const STORAGE_KEY = 'motoband_rides_v1';
const PTT_PREFS_KEY = 'motoband_ptt_prefs_v1';

// DOM references
const appShell = document.getElementById('app');
const gpsBadge = document.getElementById('gps-badge');
const gpsText = document.getElementById('gps-text');
const btnDemo = document.getElementById('btn-demo');
const btnHud = document.getElementById('btn-hud');
const btnHistory = document.getElementById('btn-history');
const btnCloseHistory = document.getElementById('btn-close-history');
const historyBackdrop = document.getElementById('history-backdrop');
const historyModal = document.getElementById('history-modal');
const historyList = document.getElementById('history-list');

const rideStateBadge = document.getElementById('ride-state-badge');
const speedValueEl = document.getElementById('speed-value');
const time060El = document.getElementById('time-0-60');
const time0100El = document.getElementById('time-0-100');
const dragStatusEl = document.getElementById('drag-status');

const leanBikeBar = document.getElementById('lean-bike-bar');
const leanCurrentEl = document.getElementById('lean-current');
const leanMaxLeftEl = document.getElementById('lean-max-left');
const leanMaxRightEl = document.getElementById('lean-max-right');
const btnCalibrate = document.getElementById('btn-calibrate');
const btnSensorPerm = document.getElementById('btn-sensor-perm');

const statMaxSpeedEl = document.getElementById('stat-max-speed');
const statAvgSpeedEl = document.getElementById('stat-avg-speed');
const statDistanceEl = document.getElementById('stat-distance');
const statDurationEl = document.getElementById('stat-duration');
const statAltitudeEl = document.getElementById('stat-altitude');
const statPointsEl = document.getElementById('stat-points');

const mapCard = document.getElementById('map-card');
const btnFollowMap = document.getElementById('btn-follow-map');
const btnExpandMap = document.getElementById('btn-expand-map');
const btnStartPause = document.getElementById('btn-start-pause');
const btnFinish = document.getElementById('btn-finish');

// PTT / Intercom DOM
const pttStatusPill = document.getElementById('ptt-status-pill');
const btnTestAudio = document.getElementById('btn-test-audio');
const tabModePrimary = document.getElementById('tab-mode-primary');
const tabModeBackup = document.getElementById('tab-mode-backup');
const pttNicknameInput = document.getElementById('ptt-nickname');
const pttRoomInput = document.getElementById('ptt-room');
const pttBackupBox = document.getElementById('ptt-backup-box');
const pttLanIpInput = document.getElementById('ptt-lan-ip');
const btnLanHost = document.getElementById('btn-lan-host');
const btnPttConnect = document.getElementById('btn-ptt-connect');
const pttPeersEl = document.getElementById('ptt-peers');
const pttSpeakerBanner = document.getElementById('ptt-speaker-banner');
const btnPttTalk = document.getElementById('btn-ptt-talk');
const pttLogEl = document.getElementById('ptt-log');

// App State
const state = {
  status: 'ready', // 'ready' | 'riding' | 'paused'
  isDemo: false,
  isHud: false,
  followMap: true,
  watchId: null,
  isWebFallbackWatch: false,

  currentSpeedKmh: 0,
  maxSpeedKmh: 0,
  distanceKm: 0,
  movingMs: 0,
  lastTickTs: null,
  lastPoint: null,
  track: [], // Array<[lat, lon]>

  leanOffsetDeg: 0,
  rawGammaDeg: 0,
  currentLeanDeg: 0,
  maxLeanLeftDeg: 0,
  maxLeanRightDeg: 0,

  drag: {
    armed: false,
    startedAt: null,
    t60: null,
    t100: null
  }
};

// Leaflet Map Setup
const map = L.map('map', {
  zoomControl: false,
  attributionControl: false
}).setView([16.0544, 108.2022], 14);

L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
  maxZoom: 19
}).addTo(map);

const routeLine = L.polyline([], {
  color: '#00e5ff',
  weight: 4,
  opacity: 0.9
}).addTo(map);

const riderMarker = L.circleMarker([16.0544, 108.2022], {
  radius: 7,
  color: '#ffffff',
  weight: 2,
  fillColor: '#00e5ff',
  fillOpacity: 1
}).addTo(map);

const demoSimulator = createDemoSimulator((pos) => handlePosition(pos));
const teammateMarkers = new Map();
let selectedPttMode = 'primary';
let lanHostRunning = false;

const intercom = createIntercomManager({
  onStatusChange: ({ state: connState, label }) => {
    pttStatusPill.textContent = label;
    pttStatusPill.className = `ptt-status ${connState}`;
    const isConnected = connState === 'connected';
    btnPttTalk.disabled = !isConnected;
    btnPttConnect.textContent = connState === 'offline' ? 'Kết nối đoàn' : 'Ngắt kết nối';
    btnPttConnect.classList.toggle('connected', connState !== 'offline');
  },
  onPeersChange: (peers) => {
    if (!peers.length) {
      pttPeersEl.textContent = 'Chưa có đồng đội online';
    } else {
      pttPeersEl.textContent = `${peers.length} xe: ` + peers.map((p) => `${p.name} (${p.speed}km/h)`).join(', ');
    }
    syncTeammateMarkers(peers);
  },
  onSpeakingChange: (speakerName) => {
    if (speakerName) {
      pttSpeakerBanner.textContent = `🎙️ ${speakerName} đang nói...`;
      pttSpeakerBanner.classList.remove('hidden');
    } else {
      pttSpeakerBanner.classList.add('hidden');
    }
  },
  onLog: (msg) => {
    pttLogEl.textContent = msg;
  }
});

// --- Initialization ---
initSpeedGauge();
setupOrientationSensor();
initIntercomUI();
renderHistory();
setInterval(updateMovingClock, 500);

// --- Event Listeners ---
btnStartPause.addEventListener('click', () => {
  if (state.status === 'ready') {
    startRide();
  } else if (state.status === 'riding') {
    pauseRide();
  } else if (state.status === 'paused') {
    resumeRide();
  }
});

btnFinish.addEventListener('click', finishAndSaveRide);

btnDemo.addEventListener('click', () => {
  state.isDemo = !state.isDemo;
  btnDemo.classList.toggle('active', state.isDemo);

  if (state.status === 'riding') {
    stopLocationSource();
    startLocationSource();
  } else if (state.isDemo && state.status === 'ready') {
    startRide();
  }
});

btnHud.addEventListener('click', () => {
  state.isHud = !state.isHud;
  btnHud.classList.toggle('active', state.isHud);
  appShell.classList.toggle('hud-mirror', state.isHud);
});

btnFollowMap.addEventListener('click', () => {
  state.followMap = !state.followMap;
  btnFollowMap.classList.toggle('active', state.followMap);
});

btnExpandMap.addEventListener('click', () => {
  const expanded = mapCard.classList.toggle('expanded');
  btnExpandMap.textContent = expanded ? 'Thu nhỏ' : 'Phóng to';
  setTimeout(() => map.invalidateSize(), 150);
});

btnCalibrate.addEventListener('click', () => {
  state.leanOffsetDeg = state.rawGammaDeg;
  updateLeanUI(0);
});

btnHistory.addEventListener('click', () => {
  renderHistory();
  historyModal.classList.remove('hidden');
});

btnCloseHistory.addEventListener('click', () => historyModal.classList.add('hidden'));
historyBackdrop.addEventListener('click', () => historyModal.classList.add('hidden'));

// --- Ride Lifecycle ---
async function startRide() {
  resetTelemetry();
  state.status = 'riding';
  state.lastTickTs = Date.now();
  updateControlsUI();
  await startLocationSource();
}

function pauseRide() {
  state.status = 'paused';
  state.lastTickTs = null;
  stopLocationSource();
  updateSpeedUI(0);
  updateControlsUI();
}

async function resumeRide() {
  state.status = 'riding';
  state.lastTickTs = Date.now();
  updateControlsUI();
  await startLocationSource();
}

function finishAndSaveRide() {
  stopLocationSource();
  if (state.isDemo) {
    state.isDemo = false;
    btnDemo.classList.remove('active');
  }

  if (state.track.length >= 2 || state.distanceKm > 0.01) {
    const avgKmh = computeAvgSpeedKmh();
    const rides = loadRides();
    rides.unshift({
      id: Date.now(),
      createdAt: new Date().toISOString(),
      distanceKm: Number(state.distanceKm.toFixed(2)),
      durationMs: state.movingMs,
      maxSpeedKmh: Math.round(state.maxSpeedKmh),
      avgSpeedKmh: Math.round(avgKmh),
      maxLeanLeft: Math.round(state.maxLeanLeftDeg),
      maxLeanRight: Math.round(state.maxLeanRightDeg),
      t60: state.drag.t60,
      t100: state.drag.t100,
      track: sampleTrack(state.track, 300)
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rides.slice(0, 30)));
  }

  state.status = 'ready';
  state.lastTickTs = null;
  updateSpeedUI(0);
  updateControlsUI();
  renderHistory();
}

function resetTelemetry() {
  state.currentSpeedKmh = 0;
  state.maxSpeedKmh = 0;
  state.distanceKm = 0;
  state.movingMs = 0;
  state.lastPoint = null;
  state.track = [];
  state.maxLeanLeftDeg = 0;
  state.maxLeanRightDeg = 0;
  state.drag = { armed: false, startedAt: null, t60: null, t100: null };

  routeLine.setLatLngs([]);
  updateSpeedUI(0);
  updateLeanUI(0);
  leanMaxLeftEl.textContent = '0°';
  leanMaxRightEl.textContent = '0°';
  statMaxSpeedEl.textContent = '0';
  statAvgSpeedEl.textContent = '0';
  statDistanceEl.textContent = '0.00';
  statDurationEl.textContent = '00:00';
  statAltitudeEl.textContent = '--';
  statPointsEl.textContent = '0';
  time060El.textContent = '--.- s';
  time0100El.textContent = '--.- s';
  dragStatusEl.textContent = 'Chờ dừng';
}

// --- GPS / Location Source ---
async function startLocationSource() {
  if (state.isDemo) {
    gpsBadge.className = 'pill pill-gps good';
    gpsText.textContent = 'GPS: Demo';
    demoSimulator.start();
    return;
  }

  try {
    if (Capacitor.isNativePlatform()) {
      const perm = await Geolocation.requestPermissions();
      if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
        setGpsError('Từ chối quyền');
        return;
      }
      state.isWebFallbackWatch = false;
      state.watchId = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
        (pos, err) => {
          if (err) {
            setGpsError('Lỗi GPS');
            return;
          }
          if (pos) handlePosition(pos);
        }
      );
    } else if ('geolocation' in navigator) {
      state.isWebFallbackWatch = true;
      state.watchId = navigator.geolocation.watchPosition(
        (pos) => handlePosition(pos),
        () => setGpsError('Cần quyền / GPS'),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
      );
    } else {
      setGpsError('Không có GPS');
    }
  } catch {
    setGpsError('Lỗi khởi tạo');
  }
}

async function stopLocationSource() {
  demoSimulator.stop();
  if (state.watchId !== null) {
    if (state.isWebFallbackWatch) {
      navigator.geolocation.clearWatch(state.watchId);
    } else {
      await Geolocation.clearWatch({ id: state.watchId });
    }
    state.watchId = null;
  }
}

function setGpsError(msg) {
  gpsBadge.className = 'pill pill-gps poor';
  gpsText.textContent = `GPS: ${msg}`;
}

function handlePosition(pos) {
  if (state.status !== 'riding') return;

  const { latitude, longitude, altitude, speed, accuracy } = pos.coords;
  const now = pos.timestamp || Date.now();

  // Accuracy badge
  if (typeof accuracy === 'number') {
    const acc = Math.round(accuracy);
    gpsText.textContent = state.isDemo ? 'GPS: Demo' : `GPS: ±${acc}m`;
    gpsBadge.className =
      acc <= 12
        ? 'pill pill-gps good'
        : acc <= 35
          ? 'pill pill-gps fair'
          : 'pill pill-gps poor';
  }

  // Filter unrealistic GPS jumps (> 45m accuracy when outdoors)
  if (!state.isDemo && typeof accuracy === 'number' && accuracy > 60) {
    return;
  }

  // Fallback speed calculation if device speed is null
  let fallbackKmh = 0;
  let deltaKm = 0;
  if (state.lastPoint) {
    deltaKm = haversineKm(state.lastPoint.lat, state.lastPoint.lon, latitude, longitude);
    const dtHours = (now - state.lastPoint.ts) / 3600000;
    if (dtHours > 0 && deltaKm < 0.5) {
      fallbackKmh = deltaKm / dtHours;
    }
  }

  const kmh = smoothSpeedKmh(state.currentSpeedKmh, speed, fallbackKmh);
  state.currentSpeedKmh = kmh;

  if (kmh > state.maxSpeedKmh) {
    state.maxSpeedKmh = kmh;
    statMaxSpeedEl.textContent = String(Math.round(kmh));
  }

  // Accumulate distance only when moving or significant delta (> 3m)
  if (state.lastPoint && deltaKm >= 0.003 && deltaKm < 0.5 && kmh >= 1.5) {
    state.distanceKm += deltaKm;
    statDistanceEl.textContent = state.distanceKm.toFixed(2);
  }

  // Record breadcrumb point (at least 4m apart to save memory)
  if (!state.lastPoint || deltaKm >= 0.004) {
    state.lastPoint = { lat: latitude, lon: longitude, ts: now };
    state.track.push([latitude, longitude]);
    routeLine.addLatLng([latitude, longitude]);
    statPointsEl.textContent = String(state.track.length);
  } else {
    state.lastPoint.ts = now;
  }

  riderMarker.setLatLng([latitude, longitude]);
  if (state.followMap) {
    map.setView([latitude, longitude], Math.max(map.getZoom(), 15), { animate: true });
  }

  if (typeof altitude === 'number' && !Number.isNaN(altitude)) {
    statAltitudeEl.textContent = String(Math.round(altitude));
  }

  if (state.isDemo && typeof pos.demoLeanDeg === 'number') {
    updateLeanUI(pos.demoLeanDeg);
  }

  updateDragTimer(kmh, now);
  updateSpeedUI(kmh);
  statAvgSpeedEl.textContent = String(Math.round(computeAvgSpeedKmh()));

  intercom.publishPosition({
    lat: latitude,
    lon: longitude,
    speed: kmh,
    lean: state.currentLeanDeg
  });
}

function updateMovingClock() {
  if (state.status !== 'riding') return;
  const now = Date.now();
  if (state.lastTickTs !== null) {
    const dt = now - state.lastTickTs;
    // Auto-pause moving clock when stationary (< 2 km/h)
    if (state.currentSpeedKmh >= 2) {
      state.movingMs += dt;
      rideStateBadge.textContent = 'ĐANG CHẠY';
      rideStateBadge.className = 'ride-state riding';
    } else if (state.track.length > 0) {
      rideStateBadge.textContent = 'DỪNG ĐÈN ĐỎ';
      rideStateBadge.className = 'ride-state paused';
    }
  }
  state.lastTickTs = now;
  statDurationEl.textContent = formatDuration(state.movingMs);
  statAvgSpeedEl.textContent = String(Math.round(computeAvgSpeedKmh()));
}

function computeAvgSpeedKmh() {
  if (state.movingMs < 1000) return 0;
  return state.distanceKm / (state.movingMs / 3600000);
}

// --- 0-60 & 0-100 Drag Timer ---
function updateDragTimer(kmh, now) {
  const d = state.drag;
  if (kmh < 2) {
    d.armed = true;
    d.startedAt = null;
    dragStatusEl.textContent = 'Sẵn sàng kéo!';
    return;
  }

  if (d.armed && d.startedAt === null && kmh >= 3) {
    d.startedAt = now;
    d.t60 = null;
    d.t100 = null;
    time060El.textContent = '--.- s';
    time0100El.textContent = '--.- s';
    dragStatusEl.textContent = 'Đang tăng tốc...';
  }

  if (d.startedAt !== null) {
    const elapsed = (now - d.startedAt) / 1000;
    if (d.t60 === null && kmh >= 60) {
      d.t60 = Number(elapsed.toFixed(2));
      time060El.textContent = `${d.t60.toFixed(2)} s`;
    }
    if (d.t100 === null && kmh >= 100) {
      d.t100 = Number(elapsed.toFixed(2));
      time0100El.textContent = `${d.t100.toFixed(2)} s`;
      d.armed = false;
      d.startedAt = null;
      dragStatusEl.textContent = 'Hoàn thành!';
    }
  }
}

// --- Lean Angle Sensor ---
function setupOrientationSensor() {
  if (
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function'
  ) {
    btnSensorPerm.classList.remove('hidden');
    btnSensorPerm.addEventListener('click', async () => {
      try {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res === 'granted') {
          btnSensorPerm.classList.add('hidden');
          window.addEventListener('deviceorientation', onOrientation);
        }
      } catch {
        // Ignore denied sensor
      }
    });
  } else if ('DeviceOrientationEvent' in window) {
    window.addEventListener('deviceorientation', onOrientation);
  }
}

function onOrientation(event) {
  if (state.isDemo) return;
  if (typeof event.gamma !== 'number') return;
  state.rawGammaDeg = event.gamma;
  const lean = Math.max(-65, Math.min(65, event.gamma - state.leanOffsetDeg));
  updateLeanUI(lean);
}

function updateLeanUI(deg) {
  state.currentLeanDeg = deg;
  const rounded = Math.round(deg);
  leanBikeBar.style.transform = `translate(-50%, -50%) rotate(${rounded}deg)`;
  leanCurrentEl.textContent =
    rounded < 0 ? `L ${Math.abs(rounded)}°` : rounded > 0 ? `R ${rounded}°` : '0°';

  if (state.status === 'riding') {
    if (deg < 0 && Math.abs(deg) > state.maxLeanLeftDeg) {
      state.maxLeanLeftDeg = Math.abs(deg);
      leanMaxLeftEl.textContent = `${Math.round(state.maxLeanLeftDeg)}°`;
    }
    if (deg > 0 && deg > state.maxLeanRightDeg) {
      state.maxLeanRightDeg = deg;
      leanMaxRightEl.textContent = `${Math.round(state.maxLeanRightDeg)}°`;
    }
  }
}

// --- UI Helpers ---
function updateSpeedUI(kmh) {
  speedValueEl.textContent = String(Math.round(kmh));
  updateSpeedGauge(kmh);
}

function updateControlsUI() {
  if (state.status === 'ready') {
    rideStateBadge.textContent = 'SẴN SÀNG';
    rideStateBadge.className = 'ride-state ready';
    btnStartPause.textContent = 'BẮT ĐẦU CHẠY';
    btnStartPause.classList.remove('paused-btn');
    btnFinish.disabled = true;
  } else if (state.status === 'riding') {
    rideStateBadge.textContent = 'ĐANG CHẠY';
    rideStateBadge.className = 'ride-state riding';
    btnStartPause.textContent = 'TẠM DỪNG';
    btnStartPause.classList.add('paused-btn');
    btnFinish.disabled = false;
  } else if (state.status === 'paused') {
    rideStateBadge.textContent = 'TẠM DỪNG';
    rideStateBadge.className = 'ride-state paused';
    btnStartPause.textContent = 'TIẾP TỤC';
    btnStartPause.classList.remove('paused-btn');
    btnFinish.disabled = false;
  }
}

// --- History Storage ---
function loadRides() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function sampleTrack(track, maxPts) {
  if (track.length <= maxPts) return track;
  const step = Math.ceil(track.length / maxPts);
  return track.filter((_, i) => i % step === 0 || i === track.length - 1);
}

function renderHistory() {
  const rides = loadRides();
  if (!rides.length) {
    historyList.innerHTML = '<p class="empty-msg">Chưa có chuyến đi nào được lưu.</p>';
    return;
  }

  historyList.innerHTML = rides
    .map((r) => {
      const dateStr = new Date(r.createdAt).toLocaleString('vi-VN');
      return `
        <div class="history-item">
          <div class="history-top">
            <strong>${dateStr}</strong>
            <span>Nghiêng L ${r.maxLeanLeft}° / R ${r.maxLeanRight}°</span>
          </div>
          <div class="history-metrics">
            <div><span>Quãng đường</span><strong>${r.distanceKm} km</strong></div>
            <div><span>Max</span><strong>${r.maxSpeedKmh} km/h</strong></div>
            <div><span>Avg</span><strong>${r.avgSpeedKmh} km/h</strong></div>
            <div><span>Thời gian</span><strong>${formatDuration(r.durationMs)}</strong></div>
          </div>
          <div class="history-actions">
            <button class="mini-btn" data-view-id="${r.id}">Xem lộ trình</button>
            <button class="mini-btn" data-del-id="${r.id}">Xóa</button>
          </div>
        </div>
      `;
    })
    .join('');

  historyList.querySelectorAll('[data-view-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-view-id'));
      const ride = loadRides().find((item) => item.id === id);
      if (ride && ride.track && ride.track.length) {
        routeLine.setLatLngs(ride.track);
        map.fitBounds(routeLine.getBounds(), { padding: [20, 20] });
        state.followMap = false;
        btnFollowMap.classList.remove('active');
        historyModal.classList.add('hidden');
      }
    });
  });

  historyList.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-del-id'));
      const filtered = loadRides().filter((item) => item.id !== id);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
      renderHistory();
    });
  });
}

// --- Dual-Mode Intercom (4G Primary + Wi-Fi LAN Backup) ---
function initIntercomUI() {
  try {
    const saved = JSON.parse(localStorage.getItem(PTT_PREFS_KEY) || '{}');
    if (saved.name) pttNicknameInput.value = saved.name;
    if (saved.room) pttRoomInput.value = saved.room;
    if (saved.lanIp) pttLanIpInput.value = saved.lanIp;
    if (saved.mode === 'backup') setPttMode('backup');
  } catch {}

  const savePrefs = () => {
    localStorage.setItem(
      PTT_PREFS_KEY,
      JSON.stringify({
        mode: selectedPttMode,
        name: pttNicknameInput.value,
        room: pttRoomInput.value,
        lanIp: pttLanIpInput.value
      })
    );
  };

  tabModePrimary.addEventListener('click', () => {
    setPttMode('primary');
    savePrefs();
  });
  tabModeBackup.addEventListener('click', () => {
    setPttMode('backup');
    savePrefs();
  });

  document.querySelectorAll('.preset-ip').forEach((btn) => {
    btn.addEventListener('click', () => {
      pttLanIpInput.value = btn.getAttribute('data-ip') || '192.168.43.1';
      savePrefs();
    });
  });

  btnTestAudio.addEventListener('click', () => {
    intercom.testSpeakerBeep();
    pttLogEl.textContent = 'Đã phát tiếng bíp kiểm tra loa!';
  });

  btnLanHost.addEventListener('click', async () => {
    if (!lanHostRunning) {
      try {
        const res = await intercom.startLanHost(8765);
        lanHostRunning = true;
        btnLanHost.classList.add('active');
        btnLanHost.textContent = 'Tắt Trạm LAN';
        const ipText = res.ips && res.ips.length ? res.ips.join(', ') : '192.168.43.1';
        pttLanIpInput.value = '127.0.0.1';
        pttLogEl.textContent = `Đang mở Trạm LAN (Port 8765). Xe khác nhập IP: ${ipText}`;
      } catch (err) {
        pttLogEl.textContent = err.message;
      }
    } else {
      await intercom.stopLanHost();
      lanHostRunning = false;
      btnLanHost.classList.remove('active');
      btnLanHost.textContent = 'Mở Trạm (Android)';
      pttLogEl.textContent = 'Đã tắt Trạm LAN.';
    }
  });

  btnPttConnect.addEventListener('click', async () => {
    savePrefs();
    if (btnPttConnect.classList.contains('connected')) {
      await intercom.disconnect();
      return;
    }
    await intercom.connect({
      selectedMode: selectedPttMode,
      room: pttRoomInput.value,
      name: pttNicknameInput.value,
      lanAddress: pttLanIpInput.value
    });
  });

  const beginTalk = (e) => {
    e.preventDefault();
    if (btnPttTalk.disabled) return;
    btnPttTalk.classList.add('talking');
    btnPttTalk.textContent = 'ĐANG PHÁT... THẢ ĐỂ NGHE';
    intercom.startPtt();
  };

  const endTalk = () => {
    if (!btnPttTalk.classList.contains('talking')) return;
    btnPttTalk.classList.remove('talking');
    btnPttTalk.textContent = 'GIỮ ĐỂ NÓI (PTT)';
    intercom.stopPtt();
  };

  btnPttTalk.addEventListener('pointerdown', beginTalk);
  btnPttTalk.addEventListener('pointerup', endTalk);
  btnPttTalk.addEventListener('pointercancel', endTalk);
  btnPttTalk.addEventListener('lostpointercapture', endTalk);
}

function setPttMode(nextMode) {
  selectedPttMode = nextMode;
  tabModePrimary.classList.toggle('active', nextMode === 'primary');
  tabModeBackup.classList.toggle('active', nextMode === 'backup');
  pttBackupBox.classList.toggle('hidden', nextMode !== 'backup');
  pttLogEl.textContent =
    nextMode === 'primary'
      ? 'Chế độ Chính: Dùng 4G/Internet, đi xa thoải mái, dữ liệu siêu nhẹ.'
      : 'Chế độ Dự phòng: 1 xe bật Wi-Fi Hotspot (tắt 4G nếu muốn 0đ), các xe nối vào LAN.';
}

function syncTeammateMarkers(peers) {
  const activeIds = new Set();
  for (const peer of peers) {
    if (typeof peer.lat !== 'number' || typeof peer.lon !== 'number') continue;
    activeIds.add(peer.id);
    const label = `${peer.name} • ${peer.speed} km/h`;
    let marker = teammateMarkers.get(peer.id);
    if (!marker) {
      marker = L.circleMarker([peer.lat, peer.lon], {
        radius: 6,
        color: '#ffffff',
        weight: 2,
        fillColor: '#38ef7d',
        fillOpacity: 1
      })
        .bindTooltip(label, { permanent: true, direction: 'top', offset: [0, -8] })
        .addTo(map);
      teammateMarkers.set(peer.id, marker);
    } else {
      marker.setLatLng([peer.lat, peer.lon]);
      marker.setTooltipContent(label);
    }
  }
  for (const [id, marker] of teammateMarkers.entries()) {
    if (!activeIds.has(id)) {
      map.removeLayer(marker);
      teammateMarkers.delete(id);
    }
  }
}
