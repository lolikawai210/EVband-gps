import 'leaflet/dist/leaflet.css';
import './styles.css';
import L from 'leaflet';
import { Geolocation } from '@capacitor/geolocation';
import { Capacitor } from '@capacitor/core';
import { initSpeedGauge, updateSpeedGauge } from './gauge.js';
import {
  haversineKm,
  smoothSpeedKmh,
  formatClockFull,
  computeGForce,
  computeRideScore
} from './geoMath.js';
import { createDemoSimulator } from './demoRide.js';
import { createIntercomManager } from './intercom.js';
import { openTripSummary, exportTripAsPng, exportTripAsGpx } from './tripSummary.js';
import { initGearShop } from './gearShop.js';

const STORAGE_KEY = 'motoband_rides_v1';
const PTT_PREFS_KEY = 'motoband_ptt_prefs_v1';
const APP_SETTINGS_KEY = 'evband_settings_v1';

const TILE_LAYERS = {
  street: {
    name: 'Đường phố',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png'
  },
  dark: {
    name: 'Nền tối',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
  },
  satellite: {
    name: 'Vệ tinh',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
  },
  osm: {
    name: 'OSM',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  }
};
const MAP_STYLE_ORDER = ['street', 'dark', 'satellite', 'osm'];

// DOM references
const appShell = document.getElementById('app');
const navItems = document.querySelectorAll('.nav-item');
const tabViews = document.querySelectorAll('.tab-view');

// Home / Settings DOM
const homeTotalKmEl = document.getElementById('home-total-km');
const homeLevelBadge = document.getElementById('home-level-badge');
const homeLevelFill = document.getElementById('home-level-fill');
const inputVehicleName = document.getElementById('input-vehicle-name');
const cockpitVehicleEl = document.getElementById('cockpit-vehicle');
const tileOpenPtt = document.getElementById('tile-open-ptt');
const tilePttState = document.getElementById('tile-ptt-state');
const tileGoRide = document.getElementById('tile-go-ride');
const btnHomeDemo = document.getElementById('btn-home-demo');
const chkAutoPause = document.getElementById('chk-autopause');
const chkWakeLock = document.getElementById('chk-wakelock');
const selectMapStyle = document.getElementById('select-map-style');

// Cockpit DOM
const gpsBadge = document.getElementById('gps-badge');
const gpsText = document.getElementById('gps-text');
const btnDemo = document.getElementById('btn-demo');
const btnHud = document.getElementById('btn-hud');
const rideStateBadge = document.getElementById('ride-state-badge');
const speedValueEl = document.getElementById('speed-value');
const time060El = document.getElementById('time-0-60');
const time0100El = document.getElementById('time-0-100');
const time0400El = document.getElementById('time-0-400');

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
const mapTileWarn = document.getElementById('map-tile-warn');
const btnCycleMap = document.getElementById('btn-cycle-map');
const btnFollowMap = document.getElementById('btn-follow-map');
const btnExpandMap = document.getElementById('btn-expand-map');
const btnStartPause = document.getElementById('btn-start-pause');
const btnFinish = document.getElementById('btn-finish');

// Profile & Summary DOM
const profileNameEl = document.getElementById('profile-name');
const profileVehicleEl = document.getElementById('profile-vehicle');
const profTotalKmEl = document.getElementById('prof-total-km');
const profTotalTripsEl = document.getElementById('prof-total-trips');
const profBestSpeedEl = document.getElementById('prof-best-speed');
const historyList = document.getElementById('history-list');
const summaryModal = document.getElementById('summary-modal');
const summaryBackdrop = document.getElementById('summary-backdrop');
const btnCloseSummary = document.getElementById('btn-close-summary');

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
const settings = loadSettings();
const state = {
  status: 'ready', // 'ready' | 'riding' | 'paused'
  isDemo: false,
  isHud: false,
  followMap: true,
  watchId: null,
  isWebFallbackWatch: false,
  wakeLock: null,

  startedAt: null,
  currentSpeedKmh: 0,
  prevSpeedSample: null,
  maxSpeedKmh: 0,
  distanceKm: 0,
  movingMs: 0,
  lastTickTs: null,
  lastPoint: null,
  track: [],
  samples: [], // { lat, lon, alt, speed, distKm, ts }

  harshAccel: 0,
  harshBrake: 0,
  maxG: 0,
  lastHarshTs: 0,

  leanOffsetDeg: 0,
  rawGammaDeg: 0,
  currentLeanDeg: 0,
  maxLeanLeftDeg: 0,
  maxLeanRightDeg: 0,

  drag: {
    armed: false,
    startedAt: null,
    startDistKm: 0,
    t60: null,
    t100: null,
    t400m: null
  }
};

// Leaflet Map Setup (with selectable layers)
const map = L.map('map', {
  zoomControl: false,
  attributionControl: false
}).setView([16.0544, 108.2022], 14);

let activeTileLayer = null;
let tileErrorCount = 0;

function applyMapLayer(styleKey) {
  const key = TILE_LAYERS[styleKey] ? styleKey : 'street';
  settings.mapStyle = key;
  saveSettings();
  selectMapStyle.value = key;
  btnCycleMap.textContent = TILE_LAYERS[key].name;

  if (activeTileLayer) {
    map.removeLayer(activeTileLayer);
  }
  tileErrorCount = 0;
  mapTileWarn.classList.add('hidden');

  activeTileLayer = L.tileLayer(TILE_LAYERS[key].url, { maxZoom: 19 });
  activeTileLayer.on('tileerror', () => {
    tileErrorCount += 1;
    if (tileErrorCount >= 4) {
      mapTileWarn.classList.remove('hidden');
    }
  });
  activeTileLayer.on('tileload', () => {
    mapTileWarn.classList.add('hidden');
  });
  activeTileLayer.addTo(map);
}

const routeLine = L.polyline([], {
  color: '#ffd400',
  weight: 4,
  opacity: 0.95
}).addTo(map);

const riderMarker = L.circleMarker([16.0544, 108.2022], {
  radius: 7,
  color: '#ffffff',
  weight: 2,
  fillColor: '#ffd400',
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
    tilePttState.textContent = label;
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
initSettingsUI();
initTabs();
initSpeedGauge();
applyMapLayer(settings.mapStyle);
setupOrientationSensor();
initIntercomUI();
initGearShop({
  onLog: (msg) => window.alert(msg)
});
refreshStatsAndHistory();
setInterval(updateMovingClock, 500);

// --- Navigation Tabs ---
function initTabs() {
  navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  tileOpenPtt.addEventListener('click', () => switchTab('view-ptt'));
  tileGoRide.addEventListener('click', () => {
    switchTab('view-cockpit');
    if (state.status === 'ready') {
      startRide();
    }
  });
  btnHomeDemo.addEventListener('click', () => {
    state.isDemo = true;
    btnDemo.classList.add('active');
    switchTab('view-cockpit');
    if (state.status !== 'riding') {
      startRide();
    }
  });
}

function switchTab(tabId) {
  tabViews.forEach((v) => v.classList.toggle('active', v.id === tabId));
  navItems.forEach((n) => n.classList.toggle('active', n.getAttribute('data-tab') === tabId));
  if (tabId === 'view-cockpit') {
    setTimeout(() => map.invalidateSize(), 100);
  }
  if (tabId === 'view-profile' || tabId === 'view-ride') {
    refreshStatsAndHistory();
  }
}

// --- Settings ---
function loadSettings() {
  try {
    return {
      vehicle: 'Yadea E3',
      autoPause: true,
      wakeLock: true,
      mapStyle: 'street',
      ...JSON.parse(localStorage.getItem(APP_SETTINGS_KEY) || '{}')
    };
  } catch {
    return { vehicle: 'Yadea E3', autoPause: true, wakeLock: true, mapStyle: 'street' };
  }
}

function saveSettings() {
  localStorage.setItem(APP_SETTINGS_KEY, JSON.stringify(settings));
}

function initSettingsUI() {
  inputVehicleName.value = settings.vehicle;
  cockpitVehicleEl.textContent = settings.vehicle;
  chkAutoPause.checked = settings.autoPause;
  chkWakeLock.checked = settings.wakeLock;
  selectMapStyle.value = settings.mapStyle;

  inputVehicleName.addEventListener('input', () => {
    settings.vehicle = inputVehicleName.value.trim() || 'Xe của tôi';
    cockpitVehicleEl.textContent = settings.vehicle;
    saveSettings();
  });
  chkAutoPause.addEventListener('change', () => {
    settings.autoPause = chkAutoPause.checked;
    saveSettings();
  });
  chkWakeLock.addEventListener('change', () => {
    settings.wakeLock = chkWakeLock.checked;
    saveSettings();
    if (settings.wakeLock && state.status === 'riding') requestWakeLock();
    else releaseWakeLock();
  });
  selectMapStyle.addEventListener('change', () => applyMapLayer(selectMapStyle.value));
  btnCycleMap.addEventListener('click', () => {
    const idx = MAP_STYLE_ORDER.indexOf(settings.mapStyle);
    const next = MAP_STYLE_ORDER[(idx + 1) % MAP_STYLE_ORDER.length];
    applyMapLayer(next);
  });
}

async function requestWakeLock() {
  if (!settings.wakeLock || !('wakeLock' in navigator)) return;
  try {
    state.wakeLock = await navigator.wakeLock.request('screen');
  } catch {}
}

function releaseWakeLock() {
  if (state.wakeLock) {
    state.wakeLock.release().catch(() => {});
    state.wakeLock = null;
  }
}

// --- Cockpit Controls ---
btnStartPause.addEventListener('click', () => {
  if (state.status === 'ready') startRide();
  else if (state.status === 'riding') pauseRide();
  else if (state.status === 'paused') resumeRide();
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

btnCloseSummary.addEventListener('click', () => summaryModal.classList.add('hidden'));
summaryBackdrop.addEventListener('click', () => summaryModal.classList.add('hidden'));

// --- Ride Lifecycle ---
async function startRide() {
  resetTelemetry();
  state.status = 'riding';
  state.startedAt = new Date().toISOString();
  state.lastTickTs = Date.now();
  updateControlsUI();
  requestWakeLock();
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
  requestWakeLock();
  await startLocationSource();
}

function finishAndSaveRide() {
  stopLocationSource();
  releaseWakeLock();
  if (state.isDemo) {
    state.isDemo = false;
    btnDemo.classList.remove('active');
  }

  let savedRide = null;
  if (state.track.length >= 2 || state.distanceKm > 0.01) {
    const avgKmh = computeAvgSpeedKmh();
    const maxLean = Math.max(state.maxLeanLeftDeg, state.maxLeanRightDeg);
    const score = computeRideScore({
      harshAccel: state.harshAccel,
      harshBrake: state.harshBrake,
      maxLean,
      distanceKm: state.distanceKm
    });

    savedRide = {
      id: Date.now(),
      vehicle: settings.vehicle,
      startedAt: state.startedAt || new Date().toISOString(),
      createdAt: new Date().toISOString(),
      distanceKm: Number(state.distanceKm.toFixed(2)),
      durationMs: state.movingMs,
      maxSpeedKmh: Math.round(state.maxSpeedKmh),
      avgSpeedKmh: Math.round(avgKmh),
      maxLeanLeft: Math.round(state.maxLeanLeftDeg),
      maxLeanRight: Math.round(state.maxLeanRightDeg),
      harshAccel: state.harshAccel,
      harshBrake: state.harshBrake,
      maxG: Number(state.maxG.toFixed(2)),
      score,
      t60: state.drag.t60,
      t100: state.drag.t100,
      t400m: state.drag.t400m,
      track: sampleArray(state.track, 300),
      samples: sampleArray(state.samples, 300)
    };

    const rides = loadRides();
    rides.unshift(savedRide);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rides.slice(0, 30)));
  }

  state.status = 'ready';
  state.lastTickTs = null;
  updateSpeedUI(0);
  updateControlsUI();
  refreshStatsAndHistory();

  if (savedRide) {
    showRideSummary(savedRide);
  }
}

function resetTelemetry() {
  state.startedAt = null;
  state.currentSpeedKmh = 0;
  state.prevSpeedSample = null;
  state.maxSpeedKmh = 0;
  state.distanceKm = 0;
  state.movingMs = 0;
  state.lastPoint = null;
  state.track = [];
  state.samples = [];
  state.harshAccel = 0;
  state.harshBrake = 0;
  state.maxG = 0;
  state.maxLeanLeftDeg = 0;
  state.maxLeanRightDeg = 0;
  state.drag = { armed: false, startedAt: null, startDistKm: 0, t60: null, t100: null, t400m: null };

  routeLine.setLatLngs([]);
  updateSpeedUI(0);
  updateLeanUI(0);
  leanMaxLeftEl.textContent = '0°';
  leanMaxRightEl.textContent = '0°';
  statMaxSpeedEl.textContent = '0';
  statAvgSpeedEl.textContent = '0 km/h';
  statDistanceEl.textContent = '0.00';
  statDurationEl.textContent = '00:00:00';
  statAltitudeEl.textContent = '--';
  statPointsEl.textContent = '0';
  time060El.textContent = '--';
  time0100El.textContent = '--';
  time0400El.textContent = '--';
}

// --- GPS / Location Source ---
async function startLocationSource() {
  if (state.isDemo) {
    gpsBadge.className = 'gps-bars good';
    gpsText.textContent = 'Demo';
    demoSimulator.start();
    return;
  }

  try {
    if (Capacitor.isNativePlatform()) {
      const perm = await Geolocation.requestPermissions();
      if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
        setGpsError('Từ chối');
        return;
      }
      state.isWebFallbackWatch = false;
      state.watchId = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 },
        (pos, err) => {
          if (err) {
            setGpsError('Lỗi');
            return;
          }
          if (pos) handlePosition(pos);
        }
      );
    } else if ('geolocation' in navigator) {
      state.isWebFallbackWatch = true;
      state.watchId = navigator.geolocation.watchPosition(
        (pos) => handlePosition(pos),
        () => setGpsError('Lỗi'),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
      );
    } else {
      setGpsError('Không có');
    }
  } catch {
    setGpsError('Lỗi');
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
  gpsBadge.className = 'gps-bars poor';
  gpsText.textContent = msg;
}

function handlePosition(pos) {
  if (state.status !== 'riding') return;

  const { latitude, longitude, altitude, speed, accuracy } = pos.coords;
  const now = pos.timestamp || Date.now();

  if (typeof accuracy === 'number') {
    const acc = Math.round(accuracy);
    gpsText.textContent = state.isDemo ? 'Demo' : `±${acc}m`;
    gpsBadge.className =
      acc <= 12 ? 'gps-bars good' : acc <= 35 ? 'gps-bars fair' : 'gps-bars poor';
  }

  if (!state.isDemo && typeof accuracy === 'number' && accuracy > 60) {
    return;
  }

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

  // Longitudinal G-force & harsh accel/brake detection
  if (state.prevSpeedSample) {
    const g = computeGForce(state.prevSpeedSample.kmh, kmh, now - state.prevSpeedSample.ts);
    const absG = Math.abs(g);
    if (absG > state.maxG && absG < 2.5) state.maxG = absG;
    if (now - state.lastHarshTs > 3000) {
      if (g > 0.35 && g < 2.5) {
        state.harshAccel += 1;
        state.lastHarshTs = now;
      } else if (g < -0.4 && g > -2.5) {
        state.harshBrake += 1;
        state.lastHarshTs = now;
      }
    }
  }
  state.prevSpeedSample = { kmh, ts: now };

  if (kmh > state.maxSpeedKmh) {
    state.maxSpeedKmh = kmh;
    statMaxSpeedEl.textContent = String(Math.round(kmh));
  }

  if (state.lastPoint && deltaKm >= 0.003 && deltaKm < 0.5 && kmh >= 1.5) {
    state.distanceKm += deltaKm;
    statDistanceEl.textContent = state.distanceKm.toFixed(2);
  }

  if (!state.lastPoint || deltaKm >= 0.004) {
    state.lastPoint = { lat: latitude, lon: longitude, ts: now };
    state.track.push([latitude, longitude]);
    state.samples.push({
      lat: latitude,
      lon: longitude,
      alt: typeof altitude === 'number' && !Number.isNaN(altitude) ? Number(altitude.toFixed(1)) : null,
      speed: Number(kmh.toFixed(1)),
      distKm: Number(state.distanceKm.toFixed(3)),
      ts: now
    });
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
  statAvgSpeedEl.textContent = `${Math.round(computeAvgSpeedKmh())} km/h`;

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
    const isMoving = !settings.autoPause || state.currentSpeedKmh >= 2;
    if (isMoving) {
      state.movingMs += dt;
      rideStateBadge.textContent = 'ĐANG CHẠY';
      rideStateBadge.className = 'ride-state riding';
    } else if (state.track.length > 0) {
      rideStateBadge.textContent = 'TỰ TẠM DỪNG';
      rideStateBadge.className = 'ride-state paused';
    }
  }
  state.lastTickTs = now;
  statDurationEl.textContent = formatClockFull(state.movingMs);
  statAvgSpeedEl.textContent = `${Math.round(computeAvgSpeedKmh())} km/h`;
}

function computeAvgSpeedKmh() {
  if (state.movingMs < 1000) return 0;
  return state.distanceKm / (state.movingMs / 3600000);
}

// --- 0-60, 0-100 & 0-400m Drag Timer ---
function updateDragTimer(kmh, now) {
  const d = state.drag;
  if (kmh < 2) {
    d.armed = true;
    d.startedAt = null;
    return;
  }

  if (d.armed && d.startedAt === null && kmh >= 3) {
    d.startedAt = now;
    d.startDistKm = state.distanceKm;
    d.t60 = null;
    d.t100 = null;
    d.t400m = null;
    time060El.textContent = '--';
    time0100El.textContent = '--';
    time0400El.textContent = '--';
  }

  if (d.startedAt !== null) {
    const elapsed = (now - d.startedAt) / 1000;
    if (d.t60 === null && kmh >= 60) {
      d.t60 = Number(elapsed.toFixed(2));
      time060El.textContent = `${d.t60.toFixed(2)}s`;
    }
    if (d.t100 === null && kmh >= 100) {
      d.t100 = Number(elapsed.toFixed(2));
      time0100El.textContent = `${d.t100.toFixed(2)}s`;
    }
    if (d.t400m === null && state.distanceKm - d.startDistKm >= 0.4) {
      d.t400m = Number(elapsed.toFixed(2));
      time0400El.textContent = `${d.t400m.toFixed(2)}s`;
      d.armed = false;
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
      } catch {}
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
    btnStartPause.textContent = 'BẮT ĐẦU';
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

// --- History, Profile & Summary ---
function loadRides() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function sampleArray(arr, maxPts) {
  if (!arr || arr.length <= maxPts) return arr || [];
  const step = Math.ceil(arr.length / maxPts);
  return arr.filter((_, i) => i % step === 0 || i === arr.length - 1);
}

function showRideSummary(ride) {
  openTripSummary(ride, {
    getTileUrl: () => (TILE_LAYERS[settings.mapStyle] || TILE_LAYERS.street).url,
    onExportPng: exportTripAsPng,
    onExportGpx: exportTripAsGpx
  });
}

function refreshStatsAndHistory() {
  const rides = loadRides();
  const totalKm = rides.reduce((sum, r) => sum + (Number(r.distanceKm) || 0), 0);
  const bestSpeed = rides.reduce((mx, r) => Math.max(mx, r.maxSpeedKmh || 0), 0);
  const level = Math.min(20, Math.floor(totalKm / 100) + 1);
  const pct = Math.min(100, Math.max(8, totalKm % 100));

  homeTotalKmEl.textContent = totalKm.toFixed(1);
  homeLevelBadge.textContent = `LV ${level}`;
  homeLevelFill.style.width = `${pct}%`;

  profileNameEl.textContent = (pttNicknameInput?.value || 'RIDER').toUpperCase();
  profileVehicleEl.textContent = `${settings.vehicle} • Thành viên EVband`;
  profTotalKmEl.textContent = totalKm.toFixed(1);
  profTotalTripsEl.textContent = String(rides.length);
  profBestSpeedEl.textContent = String(bestSpeed);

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
            <strong>${r.vehicle || settings.vehicle} • ${dateStr}</strong>
            <span>Điểm ${r.score ?? 95}</span>
          </div>
          <div class="history-metrics">
            <div><span>Quãng đường</span><strong>${r.distanceKm} km</strong></div>
            <div><span>Cực tốc</span><strong>${r.maxSpeedKmh} km/h</strong></div>
            <div><span>TB</span><strong>${r.avgSpeedKmh} km/h</strong></div>
            <div><span>Thời gian</span><strong>${formatClockFull(r.durationMs)}</strong></div>
          </div>
          <div class="history-actions">
            <button class="mini-btn active" data-sum-id="${r.id}">Xem tổng kết</button>
            <button class="mini-btn" data-del-id="${r.id}">Xóa</button>
          </div>
        </div>
      `;
    })
    .join('');

  historyList.querySelectorAll('[data-sum-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-sum-id'));
      const ride = loadRides().find((item) => item.id === id);
      if (ride) showRideSummary(ride);
    });
  });

  historyList.querySelectorAll('[data-del-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.getAttribute('data-del-id'));
      const filtered = loadRides().filter((item) => item.id !== id);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));
      refreshStatsAndHistory();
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
