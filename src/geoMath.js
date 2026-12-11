const EARTH_RADIUS_KM = 6371;

export function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Compute great-circle distance in kilometers between two coordinates.
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Filter GPS speed noise: convert m/s to km/h, clamp idle jitter (< 1.5 km/h),
 * and apply lightweight exponential smoothing.
 */
export function smoothSpeedKmh(prevKmh, rawMps, fallbackKmh = 0) {
  const rawKmh =
    typeof rawMps === 'number' && !Number.isNaN(rawMps) && rawMps >= 0
      ? rawMps * 3.6
      : fallbackKmh;

  if (rawKmh < 1.5) {
    return 0;
  }
  if (prevKmh === 0) {
    return rawKmh;
  }
  return prevKmh * 0.35 + rawKmh * 0.65;
}

const median = (list) => {
  const v = [...list].sort((x, y) => x - y);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/**
 * Speed (km/h) from a stream of fixes. Android reports speed 0 both when standing
 * still and when the phone cannot measure speed, so a 0 is checked against the
 * distance moved, more strictly on a phone that has shown it can measure.
 */
export function createSpeedEstimator() {
  let fixes = [];
  let measured = 0; // how many real speed readings so far
  let reading = { kmh: 0, ts: -Infinity }; // the latest one
  let last = 0;
  let velocity = null; // { n, e } in m/s, from positions
  let strays = []; // ignored fixes, as metres off course

  /**
   * Median velocity over every pair of recent fixes: one fix that jumps aside
   * barely moves the median, unlike the gap between two neighbouring fixes.
   */
  function fromPositions(accuracy) {
    velocity = null;
    const north = [];
    const east = [];
    const mPerLat = 111195;
    const mPerLon = mPerLat * Math.cos(toRad(fixes[0].lat));
    let span = 0; // longest stretch, metres
    for (let i = 0; i < fixes.length; i += 1) {
      for (let j = i + 1; j < fixes.length; j += 1) {
        const dt = (fixes[j].ts - fixes[i].ts) / 1000;
        if (dt < 1.8) continue;
        const n = (fixes[j].lat - fixes[i].lat) * mPerLat;
        const e = (fixes[j].lon - fixes[i].lon) * mPerLon;
        north.push(n / dt);
        east.push(e / dt);
        span = Math.max(span, Math.hypot(n, e));
      }
    }
    // Needs enough fixes for the median to mean something, or two far apart in time
    const age = fixes[fixes.length - 1].ts - fixes[0].ts;
    if (!north.length || (north.length < 3 && age < 4000)) return 0;
    velocity = { n: median(north), e: median(east) };
    const mps = Math.hypot(velocity.n, velocity.e);
    const need = measured >= 3 ? Math.max(40, 4 * accuracy) : Math.max(8, accuracy);
    const moved = Math.min(span, (mps * age) / 1000);
    return moved >= need && mps * 3.6 >= 4 && mps * 3.6 < 250 ? mps * 3.6 : 0;
  }

  return function estimate({ lat, lon, ts, accuracy, mps }) {
    const prev = fixes[fixes.length - 1];
    if (prev && ts <= prev.ts) return last; // late or repeated fix
    // Keep 6 s of fixes, plus the previous one when the phone reports slowly
    fixes = fixes.filter((f) => ts - f.ts <= 6000 || (f === prev && ts - f.ts <= 30000));
    const dt = prev ? (ts - prev.ts) / 1000 : 0;
    const readsSpeed = typeof mps === 'number' && mps > 0.4;
    // A fix far from where the bike was heading is ignored. When the next ones agree
    // with it, the phone has corrected its position: move the older fixes along so
    // that the correction does not read as speed.
    const limit = Math.max(20, accuracy || 0);
    if (velocity && dt < 5 && !readsSpeed) {
      const perLon = 111195 * Math.cos(toRad(lat));
      const n = (lat - prev.lat) * 111195 - velocity.n * dt;
      const e = (lon - prev.lon) * perLon - velocity.e * dt;
      if (Math.hypot(n, e) <= limit) strays = [];
      else {
        const agrees = strays.some((x) => Math.hypot(x.n - n, x.e - e) < limit / 2);
        strays.push({ n, e });
        if (!agrees && strays.length < 4) return last;
        fixes = fixes.map((f) => ({ ...f, lat: f.lat + n / 111195, lon: f.lon + e / perLon }));
        strays = [];
      }
    } else strays = [];
    fixes.push({ lat, lon, ts });

    let kmh;
    let gain; // fastest believable pick-up, km/h per second
    if (readsSpeed) {
      velocity = null;
      measured += 1;
      kmh = mps * 3.6;
      gain = 30;
      reading = { kmh, ts };
    } else if (measured >= 3 && reading.kmh > 15 && ts - reading.ts <= 2500) {
      return last; // one fix without speed: nobody stops dead from that
    } else {
      kmh = fromPositions(accuracy || 0);
      gain = 15;
    }
    if (dt > 0) kmh = Math.min(kmh, last + gain * Math.min(dt, 3));
    return (last = kmh);
  };
}

/**
 * Top speed that was really held: a reading counts only as far as its neighbours
 * back it up, so a single GPS spike never becomes a record.
 */
export function createTopSpeed() {
  let recent = [];
  let top = 0;
  return function add(kmh, ts, accuracy) {
    if (accuracy > 30) {
      recent = [];
      return top;
    }
    recent = recent.filter((r) => ts - r.ts <= 20000);
    recent.push({ kmh, ts });
    recent = recent.slice(-12);
    // The latest readings covering at least 2 s, three of them at least
    let i = recent.length - 3;
    while (i > 0 && ts - recent[i].ts < 2000) i -= 1;
    if (i >= 0 && ts - recent[i].ts >= 2000) {
      top = Math.max(top, Math.min(...recent.slice(i).map((r) => r.kmh)));
    }
    return top;
  };
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatClockFull(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

/**
 * Estimate longitudinal G-force from consecutive speed samples.
 */
export function computeGForce(prevKmh, currKmh, dtMs) {
  if (!dtMs || dtMs < 150) return 0;
  const dvMps = (currKmh - prevKmh) / 3.6;
  const dtSec = dtMs / 1000;
  return dvMps / dtSec / 9.80665;
}

/**
 * Compute safety/smoothness riding score (0-100).
 */
export function computeRideScore({ harshAccel = 0, harshBrake = 0, maxLean = 0, distanceKm = 0 }) {
  if (distanceKm < 0.05) return 95;
  let score = 98;
  score -= harshAccel * 3;
  score -= harshBrake * 4;
  if (maxLean > 40) score -= Math.round((maxLean - 40) * 0.6);
  return Math.max(40, Math.min(100, score));
}
