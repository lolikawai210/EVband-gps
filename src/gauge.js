const CX = 130;
const CY = 128;
const R = 102;
const START_DEG = 145;
const END_DEG = 395;
const MAX_SPEED = 200;

function polarToCartesian(cx, cy, radius, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad)
  };
}

function describeArc(cx, cy, radius, startAngle, endAngle) {
  const start = polarToCartesian(cx, cy, radius, startAngle);
  const end = polarToCartesian(cx, cy, radius, endAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function initSpeedGauge() {
  const trackEl = document.getElementById('gauge-track');
  const fillEl = document.getElementById('gauge-fill');
  const ticksGroup = document.getElementById('gauge-ticks');

  trackEl.setAttribute('d', describeArc(CX, CY, R, START_DEG, END_DEG));
  fillEl.setAttribute('d', describeArc(CX, CY, R, START_DEG, START_DEG + 0.01));

  // Build ticks every 10 km/h, major every 20 km/h
  ticksGroup.innerHTML = '';
  for (let spd = 0; spd <= MAX_SPEED; spd += 10) {
    const ratio = spd / MAX_SPEED;
    const angle = START_DEG + ratio * (END_DEG - START_DEG);
    const isMajor = spd % 20 === 0;
    const innerR = isMajor ? R - 16 : R - 11;
    const outerR = R - 4;
    const p1 = polarToCartesian(CX, CY, innerR, angle);
    const p2 = polarToCartesian(CX, CY, outerR, angle);

    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', p1.x.toFixed(1));
    line.setAttribute('y1', p1.y.toFixed(1));
    line.setAttribute('x2', p2.x.toFixed(1));
    line.setAttribute('y2', p2.y.toFixed(1));
    if (isMajor) line.classList.add('major');
    ticksGroup.appendChild(line);

    if (isMajor) {
      const lp = polarToCartesian(CX, CY, R - 28, angle);
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', lp.x.toFixed(1));
      text.setAttribute('y', lp.y.toFixed(1));
      text.textContent = String(spd);
      ticksGroup.appendChild(text);
    }
  }
}

export function updateSpeedGauge(speedKmh) {
  const fillEl = document.getElementById('gauge-fill');
  const clamped = Math.max(0, Math.min(MAX_SPEED, speedKmh));
  const ratio = clamped / MAX_SPEED;
  const targetAngle = START_DEG + Math.max(0.005, ratio) * (END_DEG - START_DEG);
  fillEl.setAttribute('d', describeArc(CX, CY, R, START_DEG, targetAngle));
}
