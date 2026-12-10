// Symmetric 240° arc, gap at the bottom (0° = 12 o'clock, clockwise).
const CX = 130;
const CY = 130;
const R = 114;
const START_DEG = -120;
const END_DEG = 120;
const MAX_SPEED = 180;

function polar(angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return `${(CX + R * Math.cos(rad)).toFixed(2)} ${(CY + R * Math.sin(rad)).toFixed(2)}`;
}

export function initSpeedGauge() {
  const d = `M ${polar(START_DEG)} A ${R} ${R} 0 1 1 ${polar(END_DEG)}`;
  document.getElementById('gauge-track').setAttribute('d', d);
  document.getElementById('gauge-fill').setAttribute('d', d);
  updateSpeedGauge(0);
}

export function updateSpeedGauge(speedKmh) {
  const fillEl = document.getElementById('gauge-fill');
  const pct = (Math.max(0, Math.min(MAX_SPEED, speedKmh)) / MAX_SPEED) * 100;
  // pathLength="100" on the element lets the dash be expressed in percent
  fillEl.style.strokeDasharray = `${pct.toFixed(2)} 200`;
  fillEl.style.opacity = pct < 0.5 ? '0' : '1';
}
