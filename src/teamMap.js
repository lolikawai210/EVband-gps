import L from 'leaflet';
import { haversineKm } from './geoMath.js';
import { esc } from './ui.js';

const COLORS = ['#e4572e', '#2b8cf0', '#17a673', '#8e44ad', '#e08e0b', '#d6336c', '#0b8793', '#6b5b3e'];
const STALE_MS = 20000;

const hasPos = (p) => typeof p.lat === 'number' && typeof p.lon === 'number';

function ago(ms) {
  if (ms < STALE_MS) return 'vừa xong';
  return ms < 60000 ? `${Math.round(ms / 1000)} giây trước` : `${Math.round(ms / 60000)} phút trước`;
}

const distance = (km) => (km < 1 ? `cách ${Math.round(km * 1000)} m` : `cách ${km.toFixed(1)} km`);

/** Map and list of everyone in the intercom room: a small preview that opens full screen. */
export function createTeamMap({ mapEl, listEl, makeTiles, getMe, onOpen }) {
  let map = null; // created on first use: Leaflet needs a visible element
  let tiles = null;
  let peers = [];
  let full = false;
  let follow = 'all'; // 'all' | a member id | null once dragged by hand
  let lastHtml = '';
  const markers = new Map();
  const colors = new Map(); // member id -> colour, in order of arrival

  const colorOf = (id) => {
    if (!colors.has(id)) colors.set(id, COLORS[colors.size % COLORS.length]);
    return colors.get(id);
  };

  function ensureMap() {
    if (map || !mapEl.offsetWidth) return;
    map = L.map(mapEl, { zoomControl: false }).setView([16.0544, 108.2022], 12);
    map.attributionControl.setPrefix(false);
    map.on('dragstart', () => (follow = null));
    setTiles();
    setInteractive();
  }

  function setTiles() {
    if (!map) return;
    tiles?.remove();
    tiles = makeTiles().addTo(map);
  }

  // The preview sits in a scrolling page: there a touch opens it instead of moving it
  function setInteractive() {
    if (!map) return;
    ['dragging', 'touchZoom', 'doubleClickZoom', 'scrollWheelZoom'].forEach((h) => map[h][full ? 'enable' : 'disable']());
  }

  function members() {
    const list = peers.map((p) => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, kmh: p.speed, at: p.posAt, color: colorOf(p.id) }));
    const me = getMe();
    if (me) list.unshift({ id: 'me', name: 'Bạn', lat: me.lat, lon: me.lon, kmh: me.kmh, at: me.at, color: '#1c1c1c' });
    return list;
  }

  function renderMarkers(shown) {
    for (const m of shown) {
      const old = Date.now() - m.at > STALE_MS;
      // Names come from other people: always escaped
      const html = `<div class="pin${old ? ' old' : ''}" style="--c:${m.color}"><b>${Math.round(m.kmh)}</b><span>${esc(m.name)}</span></div>`;
      let marker = markers.get(m.id);
      if (!marker) {
        marker = L.marker([m.lat, m.lon], { interactive: false }).addTo(map);
        markers.set(m.id, marker);
      }
      marker.setLatLng([m.lat, m.lon]);
      marker.setZIndexOffset(m.id === 'me' ? -500 : 0);
      if (marker.html !== html) {
        marker.html = html;
        marker.setIcon(L.divIcon({ className: '', html, iconSize: [40, 40], iconAnchor: [20, 20] }));
      }
    }
    for (const [id, marker] of markers) {
      if (shown.some((m) => m.id === id)) continue;
      marker.remove();
      markers.delete(id);
    }
  }

  function moveCamera(shown) {
    const target = shown.find((m) => m.id === follow);
    if (target) map.setView([target.lat, target.lon], Math.max(map.getZoom(), 15), { animate: false });
    else if (follow && shown.length) {
      map.fitBounds(shown.map((m) => [m.lat, m.lon]), { padding: [46, 46], maxZoom: 16, animate: false });
    }
  }

  function renderList(all) {
    const me = all.find((m) => m.id === 'me');
    const html = all
      .map((m) => {
        if (!hasPos(m)) {
          return `<div class="team-row" style="--c:${m.color}"><i></i><span><b>${esc(m.name)}</b><small>Chưa chia sẻ vị trí</small></span></div>`;
        }
        const info = [me && m !== me ? distance(haversineKm(me.lat, me.lon, m.lat, m.lon)) : '', ago(Date.now() - m.at)].filter(Boolean);
        return `<button class="team-row${follow === m.id ? ' on' : ''}" data-member="${esc(m.id)}" style="--c:${m.color}" type="button"><i></i><span><b>${esc(m.name)}</b><small>${info.join(' · ')}</small></span><em class="num">${Math.round(m.kmh)}<small>km/h</small></em></button>`;
      })
      .join('');
    if (html === lastHtml) return; // replacing the rows would swallow a tap in progress
    lastHtml = html;
    listEl.innerHTML = html || '<p class="hint center">Vào phòng để thấy vị trí và vận tốc của cả đoàn.</p>';
  }

  function render() {
    if (!listEl.offsetParent && !full) return; // another tab is on screen
    ensureMap();
    const all = members();
    const shown = all.filter(hasPos);
    if (!['all', null].includes(follow) && !shown.some((m) => m.id === follow)) follow = 'all';
    renderList(all);
    if (!map) return;
    renderMarkers(shown);
    moveCamera(shown);
  }

  /** After the map element changed size or became visible. */
  function refresh() {
    ensureMap();
    map?.invalidateSize({ animate: false });
    render();
  }

  mapEl.addEventListener('click', () => {
    if (!full) onOpen();
  });
  listEl.addEventListener('click', (e) => {
    const id = e.target.closest('[data-member]')?.dataset.member;
    if (!id) return;
    follow = id;
    if (full) render();
    else onOpen();
  });
  listEl.innerHTML = '<p class="hint center">Vào phòng để thấy vị trí và vận tốc của cả đoàn.</p>';

  return {
    render,
    refresh,
    setTiles,
    setPeers(next) {
      peers = next;
      render();
    },
    setFull(on) {
      if (on === full) return;
      full = on;
      if (!on) follow = 'all';
      setInteractive();
      requestAnimationFrame(refresh);
    },
    showAll() {
      follow = 'all';
      render();
    }
  };
}
