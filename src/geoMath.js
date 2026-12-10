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

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}
