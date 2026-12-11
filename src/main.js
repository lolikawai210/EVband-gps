import 'leaflet/dist/leaflet.css';
import './styles.css';
import L from 'leaflet';
import { Geolocation } from '@capacitor/geolocation';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { initSpeedGauge, updateSpeedGauge } from './gauge.js';
import {
  createSpeedEstimator,
  createTopSpeed,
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
import { esc, toast } from './ui.js';
import { aboutHtml } from './about.js';
import { levelOf, badgeHtml, renderLevels } from './levels.js';
import { initSocial } from './social.js';
import { randomCode } from './roomCrypto.js';
import { createTeamMap } from './teamMap.js';

const ScreenAwake = registerPlugin('ScreenAwake');
const RideLocation = registerPlugin('RideLocation'); // iOS only

const STORAGE_KEY = 'motoband_rides_v1';
const PTT_PREFS_KEY = 'motoband_ptt_prefs_v1';
const APP_SETTINGS_KEY = 'evband_settings_v1';

const TILE_LAYERS = {
  street: {
    name: 'Đường phố',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}'
  },
  dark: {
    name: 'Nền tối',
    maxNativeZoom: 16,
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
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

const $ = (id) => document.getElementById(id);

// DOM references
const navItems = document.querySelectorAll('.nav-item');
const tabViews = document.querySelectorAll('.tab-view');
const inputVehicleName = $('input-vehicle-name');
const inputProfileName = $('input-profile-name');
const cockpitVehicleEl = $('cockpit-vehicle');
const tilePttState = $('tile-ptt-state');
const chkAutoPause = $('chk-autopause');
const chkWakeLock = $('chk-wakelock');
const selectMapStyle = $('select-map-style');

// Cockpit
const gpsBadge = $('gps-badge');
const gpsText = $('gps-text');
const btnHud = $('btn-hud');
const rideStateBadge = $('ride-state-badge');
const speedValueEl = $('speed-value');
const mapSpeedEl = $('map-speed');
const time060El = $('time-0-60');
const time0100El = $('time-0-100');
const time0400El = $('time-0-400');
const leanBikeBar = $('lean-bike-bar');
const leanCurrentEl = $('lean-current');
const leanMaxLeftEl = $('lean-max-left');
const leanMaxRightEl = $('lean-max-right');
const btnSensorPerm = $('btn-sensor-perm');
const statMaxSpeedEl = $('stat-max-speed');
const statAvgSpeedEl = $('stat-avg-speed');
const statDistanceEl = $('stat-distance');
const statDurationEl = $('stat-duration');
const statAltitudeEl = $('stat-altitude');
const mapTileWarn = $('map-tile-warn');
const btnFollowMap = $('btn-follow-map');
const btnStartPause = $('btn-start-pause');
const btnFinish = $('btn-finish');
const btnLeft = $('btn-left');

const historyList = $('history-list');

// PTT / Intercom
const pttStatusPill = $('ptt-status-pill');
const tabModePrimary = $('tab-mode-primary');
const tabModeBackup = $('tab-mode-backup');
const pttNicknameInput = $('ptt-nickname');
const pttRoomInput = $('ptt-room');
const pttPassInput = $('ptt-pass');
const pttBackupBox = $('ptt-backup-box');
const pttLanIpInput = $('ptt-lan-ip');
const btnLanHost = $('btn-lan-host');
const btnPttConnect = $('btn-ptt-connect');
const pttPeersEl = $('ptt-peers');
const pttSpeakerBanner = $('ptt-speaker-banner');
const btnPttTalk = $('btn-ptt-talk');
const pttTalkLabel = $('ptt-talk-label');
const pttLogEl = $('ptt-log');

// App State
const settings = loadSettings();
const state = {
  status: 'ready', // 'ready' | 'riding' | 'paused'
  isDemo: false,
  isHud: false,
  followMap: true,
  source: null, // null | 'gps' | 'demo'
  clearWatch: null,
  lastFixTs: 0,
  wakeLock: null,
  awake: false,

  startedAt: null,
  currentSpeedKmh: 0,
  prevSpeedSample: null,
  maxSpeedKmh: 0,
  distanceKm: 0,
  movingMs: 0,
  lostMs: 0, // riding time with no GPS, not yet in movingMs
  lastTickTs: null,
  lastPoint: null,
  track: [],
  samples: [], // { lat, lon, alt, speed, distKm, ts }

  harshAccel: 0,
  harshBrake: 0,
  maxG: 0,
  lastHarshTs: 0,

  leanOffsetDeg: 0,
  rawLeanDeg: 0,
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
  attributionControl: true
}).setView([16.0544, 108.2022], 14);

map.attributionControl.setPrefix(false);
// Dragging the map by hand stops auto-follow
map.on('dragstart', () => setFollow(false));

let activeTileLayer = null;
let teamMap = null; // created below, once the intercom exists
let myPos = null; // { lat, lon, kmh, at }: latest real GPS fix
let tileErrorCount = 0;

function applyMapLayer(styleKey) {
  const key = TILE_LAYERS[styleKey] ? styleKey : 'street';
  settings.mapStyle = key;
  saveSettings();
  selectMapStyle.value = key;

  if (activeTileLayer) {
    map.removeLayer(activeTileLayer);
  }
  tileErrorCount = 0;
  mapTileWarn.classList.add('hidden');

  activeTileLayer = makeTiles(key);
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
  teamMap?.setTiles();
}

function makeTiles(key) {
  return L.tileLayer(TILE_LAYERS[key].url, {
    maxZoom: 19,
    maxNativeZoom: TILE_LAYERS[key].maxNativeZoom || 19,
    attribution: key === 'osm' ? '© OpenStreetMap' : '© Esri'
  });
}

const routeLine = L.polyline([], {
  color: '#ff9f0a',
  weight: 5,
  opacity: 0.95
}).addTo(map);

const riderMarker = L.circleMarker([16.0544, 108.2022], {
  radius: 10,
  color: '#ffffff',
  weight: 4,
  fillColor: '#2b8cf0',
  fillOpacity: 1
}).addTo(map);

const demoSimulator = createDemoSimulator((pos) => handlePosition(pos));
const teammateMarkers = new Map();
let selectedPttMode = 'primary';
let rankKey = 'distanceKm';
const pageStack = [];
let gpsToken = 0;
let gpsStartedAt = 0;
let lastSignalAt = 0;
let estimateSpeed = createSpeedEstimator();
let holdTopSpeed = createTopSpeed();
let social = null;
let rankToken = 0;
let lanHostRunning = false;

const intercom = createIntercomManager({
  onAudioChange: ({ mic, speaker }) => {
    const set = (id, on, live, label) => {
      const btn = $(id);
      btn.classList.toggle('off', !on);
      btn.classList.toggle('live', live);
      btn.setAttribute('aria-pressed', String(on));
      btn.querySelector('span').textContent = `${label} ${on ? 'bật' : 'tắt'}`;
    };
    set('btn-mic', mic, mic, 'Mic');
    set('btn-speaker', speaker, false, 'Loa');
    if (!btnPttTalk.classList.contains('talking')) pttTalkLabel.textContent = mic ? 'Mic đang mở' : 'Giữ để nói';
  },
  onStatusChange: ({ state: connState, label }) => {
    pttStatusPill.textContent = label;
    pttStatusPill.className = `ptt-status ${connState}`;
    tilePttState.textContent = connState === 'offline' ? 'Chưa kết nối' : label;
    const isConnected = connState === 'connected';
    if (!isConnected) endTalk();
    btnPttTalk.disabled = !isConnected;
    $('btn-mic').disabled = !isConnected;
    // Changing the room only makes sense before entering it
    [pttRoomInput, pttPassInput, $('btn-room-new')].forEach((el) => {
      el.disabled = connState !== 'offline';
    });
    btnPttConnect.textContent = connState === 'offline' ? 'Vào phòng' : 'Rời phòng';
    btnPttConnect.classList.toggle('connected', connState !== 'offline');
    syncShareUI();
    syncLocationSource();
  },
  onPeersChange: (peers) => {
    if (!peers.length) {
      pttPeersEl.textContent = 'Chưa có đồng đội online';
    } else {
      pttPeersEl.textContent = `${peers.length} xe: ` + peers.map((p) => `${p.name} (${p.speed}km/h)`).join(', ');
    }
    syncTeammateMarkers(peers);
    teamMap?.setPeers(peers);
  },
  onSpeakingChange: (speakerName) => {
    if (speakerName) {
      pttSpeakerBanner.textContent = `${speakerName} đang nói...`;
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
initGearShop();
setupNativeShell();
refreshStatsAndHistory();
setInterval(updateMovingClock, 500);
setInterval(watchGps, 2000);
teamMap = createTeamMap({
  mapEl: $('team-map'),
  listEl: $('team-list'),
  makeTiles: () => makeTiles(settings.mapStyle),
  getMe: () => myPos,
  onOpen: () => openPage('team-full')
});
$('team-back').addEventListener('click', closePage);
$('team-expand').addEventListener('click', () => openPage('team-full'));
$('team-all').addEventListener('click', () => teamMap.showAll());
$('chk-share').addEventListener('change', (e) => {
  settings.shareLocation = e.target.checked;
  saveSettings();
  if (!settings.shareLocation) intercom.clearPosition();
  syncShareUI();
  syncLocationSource();
  shareMyPosition();
});
syncShareUI();
setInterval(() => {
  shareMyPosition(); // so newcomers also see riders who are standing still
  teamMap.render();
}, 2000);
social = initSocial({
  openPage,
  closePage,
  getProfile: () => ({
    name: pttNicknameInput.value.trim() || 'Rider',
    vehicle: settings.vehicle,
    ...recordsOf(loadRides())
  }),
  getLastPosition,
  joinRoom,
  setLocalName: (name) => {
    pttNicknameInput.value = name;
    pttNicknameInput.dispatchEvent(new Event('input', { bubbles: true }));
  },
  onAuth: () => refreshStatsAndHistory()
});
[inputProfileName, inputVehicleName].forEach((el) => el.addEventListener('change', () => social.syncProfile()));
if (settings.startCockpit) openPage('page-cockpit');

// --- Navigation Tabs ---
function initTabs() {
  navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-tab'));
    });
  });

  document.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => openPage(btn.getAttribute('data-open')));
  });
  document.querySelectorAll('[data-close-page]').forEach((btn) => {
    btn.addEventListener('click', closePage);
  });
  document.querySelectorAll('[data-rank]').forEach((btn) => {
    btn.addEventListener('click', () => {
      rankKey = btn.getAttribute('data-rank');
      document.querySelectorAll('[data-rank]').forEach((b) => b.classList.toggle('active', b === btn));
      refreshStatsAndHistory();
    });
  });

  $('tile-open-ptt').addEventListener('click', () => switchTab('view-ptt'));
  $('tile-go-ride').addEventListener('click', () => {
    openPage('page-cockpit');
    if (state.status === 'ready') startRide();
  });
  $('row-history').addEventListener('click', () => openPage('page-history'));
  $('row-settings').addEventListener('click', () => openPage('page-setup'));
  $('set-tools').addEventListener('click', () => openPage('page-settings'));
  $('set-clear').addEventListener('click', () => {
    const n = loadRides().length;
    if (!n) {
      toast('Chưa có chuyến nào để xóa.');
      return;
    }
    if (!window.confirm(`Xóa vĩnh viễn ${n} chuyến đi đã lưu? Không khôi phục được.`)) return;
    saveRides([]);
    refreshStatsAndHistory();
    toast('Đã xóa lịch sử.');
  });
  const showText = (title, html) => {
    $('text-title').textContent = title;
    $('text-body').innerHTML = html;
    openPage('page-text');
  };
  $('set-help').addEventListener('click', () =>
    showText(
      'Hướng dẫn',
      `<h3>Ghi hành trình</h3><p>Bấm <b>GO</b> để bắt đầu. Muốn kết thúc thì bấm tạm dừng, rồi bấm nút đỏ.</p>
       <h3>Góc nghiêng</h3><p>Gắn máy lên xe, dựng thẳng xe rồi bấm <b>Đặt 0°</b>.</p>
       <h3>Bộ đàm</h3><p>Cả đoàn nhập cùng một mã phòng rồi bấm <b>Vào phòng</b>.</p>
       <h3>Kết bạn</h3><p>Mở <b>Tôi &gt; Danh thiếp QR</b> cho bạn bè quét. Người kia phải đồng ý thì mới chat được.</p>`
    )
  );
  $('set-about').addEventListener('click', () =>
    showText('Giới thiệu', aboutHtml())
  );
  $('text-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-copy]');
    if (!btn) return;
    try {
      await navigator.clipboard.writeText(btn.dataset.copy);
      toast('Đã sao chép');
    } catch {
      toast('Chưa sao chép được, bạn gõ tay giúp nhé.');
    }
  });
  $('row-demo').addEventListener('click', () => {
    if (state.status !== 'ready') {
      toast('Đang ghi hành trình, kết thúc trước khi chạy thử nhé.');
      return;
    }
    state.isDemo = true;
    openPage('page-cockpit');
    startRide();
  });
}

function switchTab(tabId) {
  tabViews.forEach((v) => v.classList.toggle('active', v.id === tabId));
  navItems.forEach((n) => n.classList.toggle('active', n.getAttribute('data-tab') === tabId));
  window.scrollTo(0, 0);
  refreshStatsAndHistory();
  if (tabId === 'view-community') social?.onFeedShown();
  if (tabId === 'view-ptt') teamMap?.refresh();
}

// Full-screen pages stacked above the tabs
function openPage(id) {
  if (pageStack.includes(id)) return;
  pageStack.push(id);
  document.activeElement?.blur?.(); // a keyboard left open would push the page down
  syncPages();
}

function closePage() {
  if (!pageStack.length) return false;
  pageStack.pop();
  syncPages();
  return true;
}

function syncPages() {
  document.querySelectorAll('.page').forEach((p) => {
    const idx = pageStack.indexOf(p.id);
    if (idx >= 0 && !p.classList.contains('open')) p.scrollTop = 0;
    p.classList.toggle('open', idx >= 0);
    p.style.zIndex = idx >= 0 ? String(60 + idx) : '';
  });
  document.body.classList.toggle('page-open', pageStack.length > 0);
  if (pageStack.includes('page-map')) setTimeout(() => map.invalidateSize(), 60);
  if (!pageStack.length) refreshStatsAndHistory();
  const teamFull = pageStack.includes('team-full');
  $('team-card').classList.toggle('full', teamFull);
  teamMap?.setFull(teamFull);
  syncLocationSource();
  syncWakeLock();
  social?.onPages(pageStack);
}

// Hooks called by the Android activity (see MainActivity.java)
function setupNativeShell() {
  window.__evBack = () => closePage();
  window.__evInsets = ({ top, bottom }) => {
    document.documentElement.style.setProperty('--nat-top', `${top}px`);
    document.documentElement.style.setProperty('--nat-bottom', `${bottom}px`);
  };
  try {
    if (window.EVShell) window.__evInsets(JSON.parse(window.EVShell.getInsets()));
  } catch {}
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
  $('chk-start-cockpit').checked = !!settings.startCockpit;
  $('chk-start-cockpit').addEventListener('change', (e) => {
    settings.startCockpit = e.target.checked;
    saveSettings();
  });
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
    syncWakeLock();
  });
  selectMapStyle.addEventListener('change', () => applyMapLayer(selectMapStyle.value));
  $('btn-cycle-map').addEventListener('click', () => {
    const idx = MAP_STYLE_ORDER.indexOf(settings.mapStyle);
    const next = MAP_STYLE_ORDER[(idx + 1) % MAP_STYLE_ORDER.length];
    applyMapLayer(next);
    toast(`Bản đồ: ${TILE_LAYERS[next].name}`);
  });
}

/** Screen stays on while a ride is being recorded or the cockpit is on screen. */
async function syncWakeLock() {
  const wanted =
    settings.wakeLock &&
    document.visibilityState === 'visible' &&
    (state.status !== 'ready' || pageStack.includes('page-cockpit') || pageStack.includes('team-full'));
  if (wanted === state.awake) return;
  state.awake = wanted;

  if (Capacitor.isNativePlatform()) {
    // Android WebView has no Wake Lock API: use the native window flag
    ScreenAwake.set({ on: wanted }).catch(() => {});
    return;
  }
  if (!('wakeLock' in navigator)) return;
  try {
    if (wanted) {
      const lock = await navigator.wakeLock.request('screen');
      if (state.awake) state.wakeLock = lock;
      else lock.release();
    } else {
      state.wakeLock?.release();
      state.wakeLock = null;
    }
  } catch {
    state.awake = false;
  }
}
// The web lock is dropped whenever the page goes to background
document.addEventListener('visibilitychange', syncWakeLock);

// --- Cockpit Controls ---
btnStartPause.addEventListener('click', () => {
  if (state.status === 'ready') startRide();
  else if (state.status === 'riding') pauseRide();
  else if (state.status === 'paused') resumeRide();
});

btnFinish.addEventListener('click', finishAndSaveRide);

btnLeft.addEventListener('click', () => openPage('page-settings'));
$('btn-map').addEventListener('click', () => openPage('page-map'));
$('btn-more').addEventListener('click', () => {
  $('cockpit-more').scrollIntoView({ behavior: 'smooth' });
});

// Mirror only the cockpit content: a transform on an ancestor breaks fixed elements
btnHud.addEventListener('click', () => {
  state.isHud = !state.isHud;
  btnHud.setAttribute('aria-pressed', String(state.isHud));
  $('cockpit-mirror').classList.toggle('hud-mirror', state.isHud);
});

function setFollow(on) {
  state.followMap = on;
  btnFollowMap.classList.toggle('active', on);
}
btnFollowMap.addEventListener('click', () => {
  setFollow(true);
  map.setView(riderMarker.getLatLng(), Math.max(map.getZoom(), 16));
});

$('btn-calibrate').addEventListener('click', () => {
  state.leanOffsetDeg = state.rawLeanDeg;
  updateLeanUI(0);
});

// --- Ride Lifecycle ---
async function startRide() {
  resetTelemetry();
  requestLeanPermission();
  state.status = 'riding';
  state.startedAt = new Date().toISOString();
  state.lastTickTs = Date.now();
  updateControlsUI();
  syncLocationSource();
}

function pauseRide() {
  state.status = 'paused';
  state.lastTickTs = null;
  state.currentSpeedKmh = 0;
  syncLocationSource();
  updateSpeedUI(0);
  updateControlsUI();
}

async function resumeRide() {
  // Wherever the bike moved while paused is not part of the ride
  state.lastPoint = null;
  state.prevSpeedSample = null;
  state.drag.armed = false;
  state.drag.startedAt = null;
  state.status = 'riding';
  state.lastTickTs = Date.now();
  updateControlsUI();
  syncLocationSource();
}

function finishAndSaveRide() {
  if (state.status === 'ready') return;
  const wasDemo = state.isDemo;
  state.isDemo = false;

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
      demo: wasDemo,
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
    saveRides(rides);
  }

  state.status = 'ready';
  state.lastTickTs = null;
  updateSpeedUI(0);
  updateControlsUI();
  refreshStatsAndHistory();

  social.syncProfile();
  // Leave the cockpit, then show the report
  pageStack.length = 0;
  if (savedRide) showRideSummary(savedRide);
  else toast('Quãng đường quá ngắn nên chưa lưu chuyến này.');
  syncPages();
}

function resetTelemetry() {
  state.startedAt = null;
  state.currentSpeedKmh = 0;
  state.prevSpeedSample = null;
  state.maxSpeedKmh = 0;
  state.distanceKm = 0;
  holdTopSpeed = createTopSpeed();
  state.movingMs = 0;
  state.lostMs = 0;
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
  statAvgSpeedEl.textContent = '0';
  statDistanceEl.textContent = '0.00';
  statDurationEl.textContent = '00:00:00';
  statAltitudeEl.textContent = '--';
  time060El.textContent = '--';
  time0100El.textContent = '--';
  time0400El.textContent = '--';
}

// --- GPS / Location Source ---
/** GPS runs while riding, or while the cockpit is open so it has a fix before GO. */
function syncLocationSource() {
  const cockpitOpen = pageStack.includes('page-cockpit');
  let wanted = null;
  if (state.isDemo) wanted = state.status === 'riding' ? 'demo' : null;
  else if (state.status === 'riding' || cockpitOpen || pageStack.includes('team-full') || sharingPosition()) wanted = 'gps';
  if (wanted === state.source) return;

  stopLocationSource();
  state.source = wanted;
  if (wanted === 'demo') {
    demoSimulator.start({ resume: state.track.length > 0 });
  } else if (wanted === 'gps') {
    startGps();
  }
}

/** In a room, and the rider chose to be seen. */
function sharingPosition() {
  return !!settings.shareLocation && intercom.isConnected();
}

function noteMyPosition({ latitude, longitude, accuracy }, estKmh) {
  if (state.isDemo || accuracy > 200) return;
  const at = Date.now();
  const kmh = state.status === 'riding' ? state.currentSpeedKmh : estKmh;
  myPos = { lat: latitude, lon: longitude, kmh, at };
  shareMyPosition();
}

function shareMyPosition() {
  if (!myPos || state.isDemo || !sharingPosition()) return;
  const age = (Date.now() - myPos.at) / 1000;
  if (age > 6) myPos.kmh = 0;
  intercom.publishPosition({
    lat: myPos.lat,
    lon: myPos.lon,
    speed: myPos.kmh,
    lean: state.status === 'riding' ? state.currentLeanDeg : 0,
    age
  });
}

function syncShareUI() {
  const room = intercom.getRoom();
  $('chk-share').checked = !!settings.shareLocation;
  $('share-hint').textContent = !settings.shareLocation
    ? 'Đang tắt: bạn xem được người khác, họ không thấy bạn.'
    : room && !room.password
      ? 'Phòng không có mật khẩu: ai biết ID phòng cũng thấy vị trí của bạn.'
      : 'Chỉ người trong phòng thấy, và chỉ khi bạn đang ở trong phòng.';
}

async function startGps() {
  const token = ++gpsToken; // a newer start/stop invalidates this one
  gpsStartedAt = Date.now();
  gpsText.textContent = '';
  gpsBadge.className = 'gps-pill';
  try {
    if (Capacitor.isNativePlatform()) {
      const perm = await Geolocation.requestPermissions();
      if (token !== gpsToken) return;
      if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
        gpsDenied();
        return;
      }
      if (perm.location !== 'granted') toast('Bật "Vị trí chính xác" trong quyền của EVband để đo tốc độ.');
      if (Capacitor.getPlatform() === 'ios') {
        const subs = [
          await RideLocation.addListener('fix', (pos) => token === gpsToken && handlePosition(pos)),
          await RideLocation.addListener('denied', () => token === gpsToken && gpsDenied())
        ];
        const clear = () => {
          subs.forEach((s) => s.remove());
          RideLocation.stop().catch(() => {});
        };
        if (token !== gpsToken) {
          subs.forEach((s) => s.remove());
          return;
        }
        state.clearWatch = clear;
        await RideLocation.start();
        return;
      }
      // On Android the plugin uses `timeout` as the time between two fixes
      const android = Capacitor.getPlatform() === 'android';
      const id = await Geolocation.watchPosition(
        { enableHighAccuracy: true, timeout: android ? 1000 : 8000, minimumUpdateInterval: 500, maximumAge: 0 },
        (pos, err) => {
          if (token !== gpsToken) return;
          if (err) setGpsError('Dò sóng');
          else if (pos) handlePosition(pos);
        }
      );
      const clear = () => Geolocation.clearWatch({ id }).catch(() => {});
      if (token !== gpsToken) clear();
      else state.clearWatch = clear;
    } else if ('geolocation' in navigator) {
      const id = navigator.geolocation.watchPosition(
        (pos) => handlePosition(pos),
        (err) => (err.code === 1 ? gpsDenied() : setGpsError('Dò sóng')),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
      );
      state.clearWatch = () => navigator.geolocation.clearWatch(id);
    } else {
      setGpsError('Không có');
    }
  } catch {
    if (token === gpsToken) gpsDenied();
  }
}

function stopLocationSource() {
  gpsToken += 1;
  estimateSpeed = createSpeedEstimator();
  myPos = null;
  demoSimulator.stop();
  state.clearWatch?.();
  state.clearWatch = null;
}

function gpsDenied() {
  setGpsError('Đã tắt');
  toast('Hãy bật GPS và cho phép EVband dùng vị trí.');
}

function setGpsError(msg) {
  gpsBadge.className = 'gps-pill poor';
  gpsText.textContent = msg;
}

/** Say so when fixes stop coming, and start the GPS again if they stay away. */
function watchGps() {
  if (state.source !== 'gps' || !state.clearWatch) return;
  const now = Date.now();
  const quiet = now - Math.max(lastSignalAt, gpsStartedAt);
  if (quiet > 8000) setGpsError('Dò sóng');
  if (quiet > 20000 && Capacitor.isNativePlatform()) {
    stopLocationSource();
    startGps();
  }
}

function handlePosition(pos) {
  const { latitude, longitude, altitude, speed, accuracy } = pos.coords;
  const now = pos.timestamp || Date.now();
  lastSignalAt = Date.now();

  if (typeof accuracy === 'number') {
    const acc = Math.round(accuracy);
    gpsText.textContent = state.isDemo ? 'Demo' : `±${acc}m`;
    gpsBadge.className =
      acc <= 12 ? 'gps-pill good' : acc <= 35 ? 'gps-pill fair' : 'gps-pill poor';
  }
  const estKmh = estimateSpeed({ lat: latitude, lon: longitude, ts: now, accuracy, mps: speed });
  noteMyPosition(pos.coords, estKmh);
  if (!state.isDemo && typeof accuracy === 'number' && accuracy > 60) {
    return;
  }

  const fixAt = Date.now();
  if (state.lastFixTs) state.fixGapMs = fixAt - state.lastFixTs;
  state.lastFixTs = fixAt;
  riderMarker.setLatLng([latitude, longitude]);
  if (state.followMap) {
    map.setView([latitude, longitude], Math.max(map.getZoom(), 15), { animate: true });
  }
  if (typeof altitude === 'number' && !Number.isNaN(altitude)) {
    statAltitudeEl.textContent = String(Math.round(altitude));
  }
  if (state.status !== 'riding') return;

  const kmh = smoothSpeedKmh(state.currentSpeedKmh, null, estKmh);
  state.currentSpeedKmh = kmh;

  // Longitudinal G-force & harsh accel/brake detection
  // Across a lost signal the change says nothing about how hard the bike pulled
  const sinceLast = state.prevSpeedSample ? now - state.prevSpeedSample.ts : Infinity;
  if (sinceLast > 3000) resetDragRun();
  if (sinceLast <= 3000) {
    const rawG = computeGForce(state.prevSpeedSample.kmh, kmh, now - state.prevSpeedSample.ts);
    const g = Math.abs(rawG) < 1.2 ? rawG : 0; // beyond what tyres can do
    const absG = Math.abs(g);
    if (absG > state.maxG) state.maxG = absG;
    if (now - state.lastHarshTs > 3000) {
      if (g > 0.35) {
        state.harshAccel += 1;
        state.lastHarshTs = now;
      } else if (g < -0.4) {
        state.harshBrake += 1;
        state.lastHarshTs = now;
      }
    }
  }
  state.prevSpeedSample = { kmh, ts: now };

  const topKmh = holdTopSpeed(kmh, now, accuracy ?? 0);
  if (topKmh > state.maxSpeedKmh) {
    state.maxSpeedKmh = topKmh;
    statMaxSpeedEl.textContent = String(Math.round(topKmh));
  }

  // Distance is measured from the last recorded point, and the point only moves
  // when that distance is counted, so no stretch is ever added twice.
  let record = !state.lastPoint;
  if (state.lastPoint) {
    const deltaKm = haversineKm(state.lastPoint.lat, state.lastPoint.lon, latitude, longitude);
    if (deltaKm >= 0.004 && kmh >= 1.5) {
      record = true;
      const hours = (now - state.lastPoint.ts) / 3600000;
      const implied = deltaKm / hours;
      if (!(hours > 0) || (hours * 3600 < 5 && implied > kmh * 2 + 20)) {
        record = false; // the position jumped; the next fixes tell where the bike is
      } else if (implied < 250) { // a gap (tunnel) counts too
        state.distanceKm += deltaKm;
        // Distance made up after a lost signal brings its time along
        state.movingMs += state.lostMs;
        statDistanceEl.textContent = state.distanceKm.toFixed(2);
      }
    }
  }
  state.lostMs = 0;
  if (record) {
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
  }

  if (state.isDemo && typeof pos.demoLeanDeg === 'number') {
    updateLeanUI(pos.demoLeanDeg);
  }

  updateDragTimer(kmh, now);
  updateSpeedUI(kmh);
  statAvgSpeedEl.textContent = String(Math.round(computeAvgSpeedKmh()));
}

function updateMovingClock() {
  if (state.status !== 'riding') return;
  const now = Date.now();
  // No GPS fix for a while: do not keep showing a frozen speed
  if (state.currentSpeedKmh > 0 && now - state.lastFixTs > Math.min(20000, Math.max(6000, (state.fixGapMs || 0) * 2))) {
    state.currentSpeedKmh = 0;
    state.prevSpeedSample = null;
    updateSpeedUI(0);
  }
  if (state.lastTickTs !== null) {
    const dt = now - state.lastTickTs;
    const isMoving = !settings.autoPause || state.currentSpeedKmh >= 2;
    if (isMoving) {
      state.movingMs += dt;
      rideStateBadge.textContent = 'ĐANG CHẠY';
      rideStateBadge.className = 'ride-state riding';
    } else if (state.track.length > 0) {
      if (now - state.lastFixTs > 6000) state.lostMs += dt;
      rideStateBadge.textContent = 'TỰ TẠM DỪNG';
      rideStateBadge.className = 'ride-state paused';
    }
  }
  state.lastTickTs = now;
  statDurationEl.textContent = formatClockFull(state.movingMs);
  statAvgSpeedEl.textContent = String(Math.round(computeAvgSpeedKmh()));
}

function computeAvgSpeedKmh() {
  if (state.movingMs < 1000) return 0;
  return state.distanceKm / (state.movingMs / 3600000);
}

// --- 0-60, 0-100 & 0-400m Drag Timer ---
function resetDragRun() {
  state.drag.armed = false;
  state.drag.startedAt = null;
}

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
    d.done = {};
    d.seen = {};
  }

  if (d.startedAt !== null) {
    const elapsed = Number(((now - d.startedAt) / 1000).toFixed(2));
    // Each run counts once per target; the best run of the ride is kept
    const mark = (key, at, el) => {
      d.done[key] = true;
      if (d[key] === null || at < d[key]) {
        d[key] = at;
        el.textContent = `${at.toFixed(2)}s`;
      }
    };
    // A speed counts from the moment it is reached, once it has been held: not a GPS spike
    const markSpeed = (key, target, el) => {
      if (d.done[key]) return;
      if (kmh < target) delete d.seen[key];
      else if (d.seen[key] === undefined) d.seen[key] = elapsed;
      else if (elapsed - d.seen[key] >= 1.5) mark(key, d.seen[key], el);
    };
    markSpeed('t60', 60, time060El);
    markSpeed('t100', 100, time0100El);
    if (!d.done.t400m && state.distanceKm - d.startDistKm >= 0.4) mark('t400m', elapsed, time0400El);
    if (d.done.t400m) d.armed = false;
  }
}

// --- Lean Angle Sensor ---
function setupOrientationSensor() {
  if (!('DeviceOrientationEvent' in window)) return;
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    btnSensorPerm.classList.remove('hidden');
    btnSensorPerm.addEventListener('click', requestLeanPermission);
  } else {
    window.addEventListener('deviceorientation', onOrientation);
  }
}

// iOS needs this to run inside a tap (the GO button or "Bật cảm biến")
function requestLeanPermission() {
  if (typeof DeviceOrientationEvent === 'undefined') return;
  if (typeof DeviceOrientationEvent.requestPermission !== 'function') return;
  DeviceOrientationEvent.requestPermission()
    .then((res) => {
      if (res !== 'granted') return;
      btnSensorPerm.classList.add('hidden');
      window.addEventListener('deviceorientation', onOrientation);
    })
    .catch(() => {});
}

function onOrientation(event) {
  if (state.isDemo) return;
  if (typeof event.gamma !== 'number' || typeof event.beta !== 'number') return;
  // How far the screen's horizontal axis dips below the horizon. Unlike raw gamma
  // this stays valid when the phone stands upright on a handlebar mount.
  const rad = Math.PI / 180;
  const orient = screen.orientation?.angle ?? window.orientation ?? 0;
  let dip;
  if (orient === 90) dip = Math.sin(event.beta * rad);
  else if (orient === 270 || orient === -90) dip = -Math.sin(event.beta * rad);
  else dip = Math.cos(event.beta * rad) * Math.sin(event.gamma * rad);
  const raw = Math.asin(Math.max(-1, Math.min(1, dip))) / rad;
  state.rawLeanDeg += (raw - state.rawLeanDeg) * 0.25;
  updateLeanUI(Math.max(-65, Math.min(65, state.rawLeanDeg - state.leanOffsetDeg)));
}

function updateLeanUI(deg) {
  state.currentLeanDeg = deg;
  const rounded = Math.round(deg);
  leanBikeBar.style.transform = `rotate(${rounded}deg)`;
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
  mapSpeedEl.textContent = state.status === 'riding' ? String(Math.round(kmh)) : 'GO';
  updateSpeedGauge(kmh);
}

const CONTROL_STATES = {
  ready: { badge: 'SẴN SÀNG', ico: 'play', label: 'Bắt đầu', hint: 'Ghi lại hành trình' },
  riding: { badge: 'ĐANG CHẠY', ico: 'pause', label: 'Tạm dừng', hint: 'Đang ghi, bấm để xem' },
  paused: { badge: 'TẠM DỪNG', ico: 'play', label: 'Tiếp tục', hint: 'Đang tạm dừng' }
};

function updateControlsUI() {
  syncWakeLock();
  const c = CONTROL_STATES[state.status];
  rideStateBadge.textContent = c.badge;
  rideStateBadge.className = `ride-state ${state.status}`;
  $('main-ico').setAttribute('href', `#i-${c.ico}`);
  btnStartPause.setAttribute('aria-label', c.label);
  btnStartPause.classList.toggle('go', state.status !== 'riding');
  // Finishing is only offered while paused, so one stray tap cannot end a ride
  btnFinish.classList.toggle('hidden', state.status !== 'paused');
  btnLeft.classList.toggle('hidden', state.status === 'paused');
  $('tile-go-hint').textContent = c.hint;
  $('tile-go-ride').classList.toggle('live', state.status !== 'ready');
}

// --- History, Profile & Summary ---
function loadRides() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveRides(rides) {
  // Older rides keep their numbers (so totals never shrink) but drop the heavy track
  const compact = rides.map((r, i) => (i < 30 ? r : { ...r, track: [], samples: [] }));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
  } catch {
    toast('Bộ nhớ đầy, không lưu được. Hãy xóa bớt chuyến cũ.');
  }
}

function sampleArray(arr, maxPts) {
  if (!arr || arr.length <= maxPts) return arr || [];
  const step = Math.ceil(arr.length / maxPts);
  return arr.filter((_, i) => i % step === 0 || i === arr.length - 1);
}

function showRideSummary(ride) {
  openTripSummary(ride, {
    getTileLayer: () => TILE_LAYERS[settings.mapStyle] || TILE_LAYERS.street,
    onExportPng: exportTripAsPng,
    onExportGpx: exportTripAsGpx
  });
  openPage('page-summary');
}

/** Lifetime numbers for the profile; demo runs and GPS glitches never count. */
function recordsOf(rides) {
  const best = (key, limit) =>
    rides.reduce((mx, r) => (!r.demo && Number(r[key]) < limit ? Math.max(mx, Number(r[key])) : mx), 0);
  return { totalKm: totalKmOf(rides), bestKm: best('distanceKm', 10000), bestKmh: best('maxSpeedKmh', 300) };
}

/** Total distance ridden; demo runs never count. */
function totalKmOf(rides) {
  return rides.reduce((sum, r) => sum + (r.demo ? 0 : Number(r.distanceKm) || 0), 0);
}

/** One-off position for tagging a photo. */
async function getLastPosition() {
  try {
    const opts = { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 };
    const pos = Capacitor.isNativePlatform()
      ? await Geolocation.getCurrentPosition(opts)
      : await new Promise((ok, fail) => navigator.geolocation.getCurrentPosition(ok, fail, opts));
    return { lat: pos.coords.latitude, lon: pos.coords.longitude };
  } catch {
    return null;
  }
}

function refreshStatsAndHistory() {
  const rides = loadRides();
  const real = rides.filter((r) => !r.demo);
  const km = (list) => list.reduce((sum, r) => sum + (Number(r.distanceKm) || 0), 0);
  const totalKm = totalKmOf(rides);
  const bestSpeed = real.reduce((mx, r) => Math.max(mx, r.maxSpeedKmh || 0), 0);
  const hours = real.reduce((sum, r) => sum + (r.durationMs || 0), 0) / 3600000;
  const { cur: level, next, pct } = levelOf(totalKm);
  const now = new Date();
  const thisYear = real.filter((r) => new Date(r.createdAt).getFullYear() === now.getFullYear());
  const thisMonth = thisYear.filter((r) => new Date(r.createdAt).getMonth() === now.getMonth());

  $('home-total-km').textContent = totalKm.toFixed(1);
  $('home-level-badge').innerHTML = badgeHtml(level);
  $('home-level-next').textContent = next ? `Còn ${(next.km - totalKm).toFixed(1)} km lên ${next.name}` : level.name;
  $('home-level-fill').style.width = `${pct}%`;
  $('home-month-km').textContent = km(thisMonth).toFixed(1);
  $('home-month-trips').textContent = `${thisMonth.length} chuyến`;
  $('home-best').textContent = String(bestSpeed);

  const name = pttNicknameInput.value.trim() || 'Rider';
  $('profile-name').textContent = name;
  $('profile-avatar').textContent = name[0].toUpperCase();
  $('profile-level').innerHTML = badgeHtml(level);
  renderLevels($('levels-body'), totalKm, name);
  $('set-size').textContent = `${((localStorage.getItem(STORAGE_KEY) || '').length / 1048576).toFixed(2)} MB`;
  $('profile-vehicle').textContent = settings.vehicle;
  $('prof-total-km').textContent = totalKm.toFixed(totalKm < 100 ? 1 : 0);
  $('prof-total-trips').textContent = String(real.length);
  $('prof-best-speed').textContent = String(bestSpeed);
  $('prof-hours').textContent = hours.toFixed(1);

  renderRank(thisYear, now.getFullYear());

  const dateOf = (r) =>
    new Date(r.createdAt).toLocaleString('vi-VN', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });

  if (!rides.length) {
    historyList.innerHTML = '<div class="card empty-msg">Chưa có chuyến đi nào. Bấm GO để ghi chuyến đầu tiên.</div>';
    return;
  }

  historyList.innerHTML = rides
    .map(
      (r) => `
        <article class="card history-item">
          <button class="history-open" data-sum-id="${esc(r.id)}" type="button">
            <span class="history-top">
              <strong>${esc(r.vehicle || settings.vehicle)}${r.demo ? ' <em class="tag">Demo</em>' : ''}</strong>
              <small>${esc(dateOf(r))}</small>
            </span>
            <span class="history-metrics">
              <span><b class="num">${esc(r.distanceKm)}</b>km</span>
              <span><b class="num">${esc(formatClockFull(r.durationMs))}</b>thời gian</span>
              <span><b class="num">${esc(r.avgSpeedKmh)}</b>TB km/h</span>
              <span><b class="num">${esc(r.maxSpeedKmh)}</b>max km/h</span>
            </span>
          </button>
          <button class="history-del" data-del-id="${esc(r.id)}" type="button">Xóa</button>
        </article>`
    )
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
      if (!window.confirm('Xóa chuyến đi này?')) return;
      const id = Number(btn.getAttribute('data-del-id'));
      const filtered = loadRides().filter((item) => item.id !== id);
      saveRides(filtered);
      refreshStatsAndHistory();
    });
  });
}

/** Everyone's records when signed in, otherwise this phone's own trips. */
async function renderRank(rides, year) {
  const token = ++rankToken;
  const unit = rankKey === 'distanceKm' ? 'km' : 'km/h';
  const column = rankKey === 'distanceKm' ? 'best_km' : 'best_kmh';
  const rows = social?.isLoggedIn() ? await social.loadRank(column) : null;
  if (token !== rankToken) return;
  // The shared board counts all time, the local one only this year
  $('rank-year').textContent = String(year);
  $('rank-year').classList.toggle('hidden', !!rows);
  if (rows) {
    $('rank-list').innerHTML = rows.length
      ? rows
          .map((r, i) => {
            const value = Number(r[column]);
            return `
        <button class="rank-row${r.id === social.myId() ? ' me' : ''}" data-user="${esc(r.id)}" type="button">
          <i class="num">${i + 1}</i>
          ${social.avatar(r.name, r.avatar_path)}
          <span class="rank-main">
            <span>${esc(r.name)}</span>
            <b class="num">${value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} ${unit}</b>
            <span class="bar"><span style="width:${(value / Number(rows[0][column])) * 100}%"></span></span>
          </span>
        </button>`;
          })
          .join('')
      : '<p class="empty-msg">Chưa ai có kỷ lục nào. Bấm GO để mở hàng!</p>';
    return;
  }
  const top = rides.filter((r) => r[rankKey] > 0).sort((a, b) => b[rankKey] - a[rankKey]).slice(0, 5);
  $('rank-list').innerHTML =
    (top.length
      ? top
          .map(
            (r, i) => `
        <div class="rank-row">
          <i class="num">${i + 1}</i>
          <span class="rank-main">
            <span>${esc(r.vehicle || settings.vehicle)} · ${esc(new Date(r.createdAt).toLocaleDateString('vi-VN'))}</span>
            <b class="num">${esc(r[rankKey])} ${unit}</b>
            <span class="bar"><span style="width:${(r[rankKey] / top[0][rankKey]) * 100}%"></span></span>
          </span>
        </div>`
          )
          .join('')
      : '<p class="empty-msg">Chưa có chuyến nào trong năm nay.</p>') +
    (social?.isLoggedIn() ? '' : '<p class="hint center rank-hint">Đăng nhập ở tab Cộng đồng để so với anh em.</p>');
}

// --- Dual-Mode Intercom (4G Primary + Wi-Fi LAN Backup) ---
function initIntercomUI() {
  try {
    const saved = JSON.parse(localStorage.getItem(PTT_PREFS_KEY) || '{}');
    if (saved.name) pttNicknameInput.value = saved.name;
    if (saved.room) pttRoomInput.value = saved.room;
    if (saved.pass) pttPassInput.value = saved.pass;
    if (saved.lanIp) pttLanIpInput.value = saved.lanIp;
    setPttMode(saved.mode === 'backup' ? 'backup' : 'primary');
  } catch {
    setPttMode('primary');
  }
  inputProfileName.value = pttNicknameInput.value;

  const savePrefs = () => {
    localStorage.setItem(
      PTT_PREFS_KEY,
      JSON.stringify({
        mode: selectedPttMode,
        name: pttNicknameInput.value,
        room: pttRoomInput.value,
        pass: pttPassInput.value,
        lanIp: pttLanIpInput.value
      })
    );
  };

  inputProfileName.addEventListener('input', () => {
    pttNicknameInput.value = inputProfileName.value;
    savePrefs();
    refreshStatsAndHistory();
  });
  pttNicknameInput.addEventListener('input', () => {
    inputProfileName.value = pttNicknameInput.value;
    savePrefs();
  });
  [pttRoomInput, pttPassInput, pttLanIpInput].forEach((el) => el.addEventListener('change', savePrefs));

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

  $('btn-test-audio').addEventListener('click', () => {
    intercom.testSpeakerBeep();
    pttLogEl.textContent = 'Đã phát tiếng bíp kiểm tra loa!';
  });

  btnLanHost.addEventListener('click', async () => {
    if (!lanHostRunning) {
      try {
        const res = await intercom.startLanHost(8765);
        lanHostRunning = true;
        btnLanHost.classList.add('active');
        btnLanHost.textContent = 'Tắt trạm';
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
      btnLanHost.textContent = 'Mở trạm (Android)';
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
      password: pttPassInput.value,
      name: pttNicknameInput.value,
      lanAddress: pttLanIpInput.value
    });
  });

  $('btn-room-new').addEventListener('click', () => {
    pttRoomInput.value = randomCode(6);
    pttPassInput.value = randomCode(8);
    savePrefs();
    toast('Đã tạo phòng. Bấm Vào phòng rồi mời bạn bè nhé.');
  });
  $('btn-room-invite').addEventListener('click', () => {
    if (selectedPttMode !== 'primary') {
      toast('Chỉ mời được ở chế độ 4G / Internet.');
      return;
    }
    social.openInvite(intercom.getRoom() || currentRoom());
  });
  $('btn-mic').addEventListener('click', () => intercom.setMic(!$('btn-mic').classList.contains('live')));
  $('btn-speaker').addEventListener('click', () => intercom.setSpeaker($('btn-speaker').classList.contains('off')));

  const beginTalk = (e) => {
    e.preventDefault();
    if (btnPttTalk.disabled) return;
    btnPttTalk.classList.add('talking');
    try {
      btnPttTalk.setPointerCapture(e.pointerId);
    } catch {}
    pttTalkLabel.textContent = 'Đang phát, thả để nghe';
    intercom.startPtt();
  };

  btnPttTalk.addEventListener('pointerdown', beginTalk);
  btnPttTalk.addEventListener('pointerup', endTalk);
  btnPttTalk.addEventListener('pointercancel', endTalk);
  btnPttTalk.addEventListener('lostpointercapture', endTalk);
}

/** Room typed on the intercom tab, cleaned the same way the intercom does. */
function currentRoom() {
  return {
    room: pttRoomInput.value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'DEOHAIVAN',
    password: pttPassInput.value.trim()
  };
}

/** Enter a room a friend invited us to. */
async function joinRoom({ room, password }) {
  if (btnPttConnect.classList.contains('connected')) await intercom.disconnect();
  setPttMode('primary');
  pttRoomInput.value = room;
  pttPassInput.value = password;
  while (pageStack.length && pageStack[pageStack.length - 1] !== 'page-cockpit') closePage();
  switchTab('view-ptt');
  btnPttConnect.click();
}

function endTalk() {
  if (!btnPttTalk.classList.contains('talking')) return;
  btnPttTalk.classList.remove('talking');
  pttTalkLabel.textContent = $('btn-mic').classList.contains('live') ? 'Mic đang mở' : 'Giữ để nói';
  intercom.stopPtt();
}

function setPttMode(nextMode) {
  selectedPttMode = nextMode;
  tabModePrimary.classList.toggle('active', nextMode === 'primary');
  tabModeBackup.classList.toggle('active', nextMode === 'backup');
  pttBackupBox.classList.toggle('hidden', nextMode !== 'backup');
  pttLogEl.textContent =
    nextMode === 'primary'
      ? 'Dùng 4G/Internet, đi xa thoải mái, rất ít dữ liệu.'
      : 'Một xe bật Wi-Fi Hotspot, các xe khác nối vào. Không tốn 4G.';
}

function syncTeammateMarkers(peers) {
  const activeIds = new Set();
  for (const peer of peers) {
    if (typeof peer.lat !== 'number' || typeof peer.lon !== 'number') continue;
    activeIds.add(peer.id);
    // Names come from a public broker and Leaflet renders tooltips as HTML
    const label = esc(`${peer.name} • ${peer.speed} km/h`);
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
