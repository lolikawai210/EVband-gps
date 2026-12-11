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

/**
 * Speed (km/h) from a stream of fixes. Android reports speed 0 both when standing
 * still and when the phone cannot measure speed, so a 0 is checked against the
 * distance moved, more strictly on a phone that has shown it can measure.
 */
export function createSpeedEstimator() {
  let fixes = [];
  let measured = 0; // how many real speed readings so far
  let last = 0;

  return function estimate({ lat, lon, ts, accuracy, mps }) {
    const prev = fixes[fixes.length - 1];
    if (prev && ts <= prev.ts) return last; // late or repeated fix
    // Keep 8 s of fixes, plus the previous one when the phone reports slowly
    fixes = fixes.filter((f) => ts - f.ts <= 8000 || (f === prev && ts - f.ts <= 30000));
    const older = fixes;
    fixes = [...older, { lat, lon, ts }];

    if (typeof mps === 'number' && mps > 0.4) {
      measured += 1;
      return (last = mps * 3.6);
    }
    last = 0;

    // Shortest stretch that is clearly longer than the GPS wobble. Doubt a phone
    // that can measure only when it has plainly travelled.
    const trusted = measured >= 3;
    const need = (trusted ? Math.max(40, 4 * (accuracy || 0)) : Math.max(8, accuracy || 0)) / 1000;
    for (let i = older.length - 1; i >= 0; i -= 1) {
      const dt = ts - older[i].ts;
      if (dt < 2500) continue;
      const km = haversineKm(older[i].lat, older[i].lon, lat, lon);
      const kmh = km / (dt / 3600000);
      if (km >= need && kmh >= 4 && kmh < 250) return (last = kmh);
    }
    return last;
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
