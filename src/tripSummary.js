import L from 'leaflet';
import { formatClockFull } from './geoMath.js';

let summaryMap = null;

function speedColor(kmh) {
  if (kmh >= 85) return '#ff3d57';
  if (kmh >= 50) return '#ffd400';
  return '#38ef7d';
}

function buildAreaChartSvg(points, { key, color, unit, maxLabel }) {
  if (!points || points.length < 2) {
    return '<div class="chart-empty">Chưa đủ dữ liệu biểu đồ</div>';
  }

  const W = 320;
  const H = 115;
  const padL = 28;
  const padR = 10;
  const padT = 16;
  const padB = 20;

  const vals = points.map((p) => (typeof p[key] === 'number' ? p[key] : 0));
  const dists = points.map((p) => p.distKm || 0);
  const minVal = Math.min(...vals);
  const maxVal = Math.max(...vals);
  const valSpan = Math.max(1, maxVal - minVal);
  const maxDist = Math.max(0.01, dists[dists.length - 1]);

  const coords = points.map((p, idx) => {
    const x = padL + ((dists[idx] || 0) / maxDist) * (W - padL - padR);
    const y = padT + (1 - ((vals[idx] - minVal) / valSpan)) * (H - padT - padB);
    return { x, y, val: vals[idx] };
  });

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const areaPath =
    `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${H - padB} ` +
    `L ${coords[0].x.toFixed(1)} ${H - padB} Z`;

  let peakIdx = 0;
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] > vals[peakIdx]) peakIdx = i;
  }
  const peak = coords[peakIdx];
  const gradId = `grad_${key}_${Math.random().toString(36).slice(2, 6)}`;

  return `
    <svg viewBox="0 0 ${W} ${H}" class="summary-chart-svg">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${color}" stop-opacity="0.45" />
          <stop offset="100%" stop-color="${color}" stop-opacity="0.03" />
        </linearGradient>
      </defs>
      <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(255,255,255,0.08)" stroke-dasharray="3 3" />
      <line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="rgba(255,255,255,0.14)" />
      <text x="2" y="${padT + 4}" fill="#8a99b3" font-size="9">${Math.round(maxVal)}</text>
      <text x="2" y="${H - padB}" fill="#8a99b3" font-size="9">${Math.round(minVal)}</text>
      <text x="${padL}" y="${H - 5}" fill="#8a99b3" font-size="9">0 km</text>
      <text x="${W - padR}" y="${H - 5}" fill="#8a99b3" font-size="9" text-anchor="end">${maxDist.toFixed(1)} km</text>
      <path d="${areaPath}" fill="url(#${gradId})" />
      <path d="${linePath}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" />
      <circle cx="${peak.x.toFixed(1)}" cy="${peak.y.toFixed(1)}" r="3.5" fill="${color}" stroke="#fff" stroke-width="1.2" />
      <text x="${Math.min(W - 45, Math.max(padL + 20, peak.x)).toFixed(1)}" y="${Math.max(10, peak.y - 6).toFixed(1)}" fill="${color}" font-size="9.5" font-weight="700" text-anchor="middle">
        ${maxLabel || `${Math.round(maxVal)} ${unit}`}
      </text>
    </svg>
  `;
}

export function openTripSummary(ride, { getTileUrl, onExportGpx, onExportPng }) {
  const modal = document.getElementById('summary-modal');
  const body = document.getElementById('summary-body');
  if (!modal || !body || !ride) return;

  const samples = ride.samples || [];
  const startStr = new Date(ride.startedAt || ride.createdAt).toLocaleString('vi-VN');
  const score = ride.score ?? 95;
  const stars = Math.max(1, Math.min(5, Math.round(score / 20)));
  const maxLean = Math.max(ride.maxLeanLeft || 0, ride.maxLeanRight || 0);

  const alts = samples.map((s) => s.alt).filter((a) => typeof a === 'number');
  const maxAlt = alts.length ? Math.round(Math.max(...alts)) : '--';
  const minAlt = alts.length ? Math.round(Math.min(...alts)) : '--';
  const diffAlt = alts.length ? Math.round(Math.max(...alts) - Math.min(...alts)) : '--';

  const t60Pct = ride.t60 ? Math.min(100, Math.max(15, (15 / ride.t60) * 35)) : 0;
  const t100Pct = ride.t100 ? Math.min(100, Math.max(15, (25 / ride.t100) * 45)) : 0;
  const t400Pct = ride.t400m ? Math.min(100, Math.max(15, (30 / ride.t400m) * 55)) : 0;

  body.innerHTML = `
    <div class="sum-map-wrap">
      <div id="summary-map" class="sum-map"></div>
      <div class="sum-map-overlay">
        <div><span>Nghiêng Max</span><strong>${maxLean}°</strong></div>
        <div><span>Tăng tốc gắt</span><strong>${ride.harshAccel || 0}</strong></div>
        <div><span>Phanh gắt</span><strong>${ride.harshBrake || 0}</strong></div>
        <div><span>Max G</span><strong>${(ride.maxG || 0).toFixed(2)}G</strong></div>
      </div>
    </div>

    <div class="sum-card">
      <div class="sum-vehicle-row">
        <div>
          <strong class="sum-vehicle-name">${ride.vehicle || 'Xe của tôi'}</strong>
          <div class="sum-date">${startStr}</div>
        </div>
        <span class="sum-badge">MOTOBAND</span>
      </div>
      <div class="sum-4grid">
        <div><strong>${formatClockFull(ride.durationMs)}</strong><span>Thời gian</span></div>
        <div><strong>${ride.distanceKm}</strong><span>Quãng đường (km)</span></div>
        <div><strong>${ride.avgSpeedKmh}</strong><span>TB (km/h)</span></div>
        <div><strong class="txt-yellow">${ride.maxSpeedKmh}</strong><span>Cực tốc (km/h)</span></div>
      </div>
    </div>

    <div class="sum-card sum-score-card">
      <div class="sum-card-title">ĐIỂM LÁI XE AN TOÀN</div>
      <div class="sum-score-num">${score}</div>
      <div class="sum-stars">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</div>
      <div class="sum-4grid compact">
        <div><strong>${ride.harshAccel || 0}</strong><span>Tăng tốc gắt</span></div>
        <div><strong>${ride.harshBrake || 0}</strong><span>Phanh gắt</span></div>
        <div><strong>L ${ride.maxLeanLeft || 0}° / R ${ride.maxLeanRight || 0}°</strong><span>Nghiêng Max</span></div>
        <div><strong>${(ride.maxG || 0).toFixed(2)}</strong><span>Gia tốc G</span></div>
      </div>
    </div>

    <div class="sum-card">
      <div class="sum-card-title">THÀNH TÍCH TĂNG TỐC</div>
      <div class="perf-row">
        <span>0–60 km/h</span>
        <div class="perf-bar"><div style="width:${t60Pct}%"></div></div>
        <strong>${ride.t60 ? ride.t60.toFixed(2) + ' s' : '--'}</strong>
      </div>
      <div class="perf-row">
        <span>0–100 km/h</span>
        <div class="perf-bar"><div style="width:${t100Pct}%"></div></div>
        <strong>${ride.t100 ? ride.t100.toFixed(2) + ' s' : '--'}</strong>
      </div>
      <div class="perf-row">
        <span>0–400m</span>
        <div class="perf-bar"><div style="width:${t400Pct}%"></div></div>
        <strong>${ride.t400m ? ride.t400m.toFixed(2) + ' s' : '--'}</strong>
      </div>
    </div>

    <div class="sum-card">
      <div class="sum-card-title">BIỂU ĐỒ TỐC ĐỘ (km/h)</div>
      ${buildAreaChartSvg(samples, {
        key: 'speed',
        color: '#ff4d6d',
        unit: 'km/h',
        maxLabel: `Max ${ride.maxSpeedKmh} km/h`
      })}
    </div>

    <div class="sum-card">
      <div class="sum-card-title">BIỂU ĐỒ ĐỘ CAO (m) • Cao: ${maxAlt}m | Thấp: ${minAlt}m | Chênh: ${diffAlt}m</div>
      ${buildAreaChartSvg(samples, {
        key: 'alt',
        color: '#38ef7d',
        unit: 'm'
      })}
    </div>

    <div class="sum-actions">
      <button id="btn-export-png" class="ctrl-btn primary" type="button">Xuất ảnh báo cáo</button>
      <button id="btn-export-gpx" class="ctrl-btn secondary" type="button">Xuất GPX</button>
    </div>
  `;

  modal.classList.remove('hidden');

  document.getElementById('btn-export-png')?.addEventListener('click', () => onExportPng(ride));
  document.getElementById('btn-export-gpx')?.addEventListener('click', () => onExportGpx(ride));

  // Render speed-colored route on summary Leaflet map
  setTimeout(() => {
    if (summaryMap) {
      summaryMap.remove();
      summaryMap = null;
    }
    const mapEl = document.getElementById('summary-map');
    if (!mapEl) return;

    summaryMap = L.map(mapEl, { zoomControl: false, attributionControl: false }).setView([16.05, 108.2], 14);
    L.tileLayer(getTileUrl(), { maxZoom: 19 }).addTo(summaryMap);

    const pts = samples.length >= 2
      ? samples.map((s) => [s.lat, s.lon, s.speed || 0])
      : (ride.track || []).map((t) => [t[0], t[1], ride.avgSpeedKmh || 40]);

    if (pts.length >= 2) {
      const bounds = L.latLngBounds([]);
      let peakPt = pts[0];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        L.polyline([[a[0], a[1]], [b[0], b[1]]], {
          color: speedColor(b[2]),
          weight: 5,
          opacity: 0.95
        }).addTo(summaryMap);
        bounds.extend([a[0], a[1]]);
        bounds.extend([b[0], b[1]]);
        if (b[2] > peakPt[2]) peakPt = b;
      }
      L.circleMarker([pts[0][0], pts[0][1]], { radius: 6, color: '#fff', fillColor: '#38ef7d', fillOpacity: 1 }).addTo(summaryMap);
      L.circleMarker([pts[pts.length - 1][0], pts[pts.length - 1][1]], { radius: 6, color: '#fff', fillColor: '#ff3d57', fillOpacity: 1 }).addTo(summaryMap);
      L.circleMarker([peakPt[0], peakPt[1]], { radius: 4, color: '#fff', fillColor: '#ff3d57', fillOpacity: 1 })
        .bindTooltip(`Max ${Math.round(ride.maxSpeedKmh)} km/h`, { permanent: true, direction: 'top' })
        .addTo(summaryMap);
      summaryMap.fitBounds(bounds, { padding: [24, 24] });
    }
  }, 80);
}

/**
 * Generate a clean MotoBand-style PNG summary card directly on HTML5 Canvas.
 */
export function exportTripAsPng(ride) {
  const canvas = document.createElement('canvas');
  canvas.width = 720;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');

  // Background
  ctx.fillStyle = '#0c0d10';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Top Header Banner
  ctx.fillStyle = '#151820';
  ctx.fillRect(28, 28, 664, 110);
  ctx.fillStyle = '#ffd400';
  ctx.font = 'bold 30px sans-serif';
  ctx.fillText('MOTOBAND GPS • TỔNG KẾT HÀNH TRÌNH', 52, 78);
  ctx.fillStyle = '#9aa6bd';
  ctx.font = '20px sans-serif';
  ctx.fillText(`${ride.vehicle || 'Xe của tôi'} • ${new Date(ride.createdAt).toLocaleString('vi-VN')}`, 52, 114);

  // 4 Key Metrics
  const stats = [
    ['THỜI GIAN', formatClockFull(ride.durationMs), '#ffffff'],
    ['QUÃNG ĐƯỜNG', `${ride.distanceKm} km`, '#00e5ff'],
    ['TỐC ĐỘ TB', `${ride.avgSpeedKmh} km/h`, '#38ef7d'],
    ['CỰC TỐC (MAX)', `${ride.maxSpeedKmh} km/h`, '#ffd400']
  ];
  stats.forEach(([label, val, color], i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 28 + col * 340;
    const y = 160 + row * 124;
    ctx.fillStyle = '#151820';
    ctx.fillRect(x, y, 324, 108);
    ctx.fillStyle = '#8a99b3';
    ctx.font = 'bold 17px sans-serif';
    ctx.fillText(label, x + 22, y + 36);
    ctx.fillStyle = color;
    ctx.font = 'bold 36px sans-serif';
    ctx.fillText(val, x + 22, y + 84);
  });

  // Extra Telemetry
  ctx.fillStyle = '#151820';
  ctx.fillRect(28, 420, 664, 160);
  ctx.fillStyle = '#eef3fb';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(`Điểm an toàn: ${ride.score ?? 95}/100   •   Nghiêng Max: L ${ride.maxLeanLeft || 0}° / R ${ride.maxLeanRight || 0}°`, 52, 466);
  ctx.fillStyle = '#9aa6bd';
  ctx.font = '20px sans-serif';
  ctx.fillText(
    `0-60 km/h: ${ride.t60 ? ride.t60.toFixed(2) + 's' : '--'}   |   0-100 km/h: ${ride.t100 ? ride.t100.toFixed(2) + 's' : '--'}   |   0-400m: ${ride.t400m ? ride.t400m.toFixed(2) + 's' : '--'}`,
    52,
    510
  );
  ctx.fillText(
    `Tăng tốc gắt: ${ride.harshAccel || 0}   |   Phanh gắt: ${ride.harshBrake || 0}   |   Max G: ${(ride.maxG || 0).toFixed(2)}G`,
    52,
    550
  );

  // Speed Chart on Canvas
  ctx.fillStyle = '#151820';
  ctx.fillRect(28, 602, 664, 290);
  ctx.fillStyle = '#8a99b3';
  ctx.font = 'bold 18px sans-serif';
  ctx.fillText('BIỂU ĐỒ TỐC ĐỘ (km/h)', 52, 640);

  const samples = ride.samples || [];
  if (samples.length >= 2) {
    const maxSpd = Math.max(10, ...samples.map((s) => s.speed || 0));
    const maxDist = Math.max(0.01, samples[samples.length - 1].distKm || 1);
    const cx = 56, cy = 665, cw = 608, ch = 195;

    ctx.beginPath();
    samples.forEach((s, idx) => {
      const px = cx + ((s.distKm || 0) / maxDist) * cw;
      const py = cy + (1 - (s.speed || 0) / maxSpd) * ch;
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#ff4d6d';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.lineTo(cx + cw, cy + ch);
    ctx.lineTo(cx, cy + ch);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 77, 109, 0.2)';
    ctx.fill();
  }

  ctx.fillStyle = '#6f7c94';
  ctx.font = '16px sans-serif';
  ctx.fillText('EVband GPS • Cộng đồng chạy xe', 28, 932);

  canvas.toBlob(async (blob) => {
    if (!blob) return;
    const file = new File([blob], `evband-trip-${ride.id}.png`, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'Tổng kết hành trình EVband GPS' });
        return;
      } catch {}
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `evband-trip-${ride.id}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, 'image/png');
}

export function exportTripAsGpx(ride) {
  const pts = (ride.samples && ride.samples.length ? ride.samples : (ride.track || []).map((t) => ({ lat: t[0], lon: t[1] })));
  const trkpts = pts
    .map((p) => {
      const ele = typeof p.alt === 'number' ? `<ele>${p.alt.toFixed(1)}</ele>` : '';
      return `      <trkpt lat="${p.lat}" lon="${p.lon}">${ele}</trkpt>`;
    })
    .join('\n');

  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="EVband GPS">
  <trk>
    <name>${ride.vehicle || 'EVband Ride'} - ${ride.distanceKm}km</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;

  const blob = new Blob([gpx], { type: 'application/gpx+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `evband-trip-${ride.id}.gpx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
