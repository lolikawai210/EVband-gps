import { esc } from './ui.js';

// Same ladder as MotoBand: 9 tiers of 5 levels, by total km
const TIERS = [
  ['Sắt', '#8e99a8', '#8aa0e6', [5, 400, 800, 1200, 1600]],
  ['Đồng', '#d9b36a', '#1fae8e', [2000, 2600, 3200, 3800, 4400]],
  ['Bạc', '#c9d3dd', '#57b2f2', [5000, 6000, 7000, 8000, 9000]],
  ['Vàng', '#f6cf6b', '#f28a3c', [10000, 15000, 20000, 25000, 30000]],
  ['Bạch kim', '#f3cfa4', '#b57cf0', [40000, 50000, 60000, 70000, 80000]],
  ['Kim cương', '#dcdcdc', '#e8605f', [100000, 120000, 140000, 160000, 180000]],
  ['Tinh anh', '#3f83c8', '#1d4f86', [250000, 300000, 350000, 400000, 450000]],
  ['Cao thủ', '#b3a48f', '#d86a2c', [500000, 550000, 600000, 650000, 700000]],
  ['Thách đấu', '#d24444', '#8c1f1f', [1000000, 1100000, 1200000, 1300000, 1400000]]
];

const LEVELS = TIERS.flatMap(([tier, color, ribbon, kms]) =>
  kms.map((km, i) => ({ tier, color, ribbon, lv: i + 1, km, name: `Kỵ sĩ ${tier} ${i + 1}` }))
);
const ROOKIE = { tier: 'Tân binh', color: '#cfd6de', ribbon: '#9aa5b1', lv: 0, km: 0, name: 'Tân binh' };

/** Current level, the next one, and progress (0-100) between them. */
export function levelOf(totalKm) {
  let idx = -1;
  while (idx + 1 < LEVELS.length && totalKm >= LEVELS[idx + 1].km) idx += 1;
  const cur = idx >= 0 ? LEVELS[idx] : ROOKIE;
  const next = LEVELS[idx + 1] || null;
  const pct = next ? ((totalKm - cur.km) / (next.km - cur.km)) * 100 : 100;
  return { cur, next, pct };
}

export function badgeHtml(level) {
  return `<span class="medal" style="--m:${level.color};--r:${level.ribbon}"><i></i><b>LV${level.lv}</b></span>`;
}

export function renderLevels(el, totalKm, name) {
  const { cur, next, pct } = levelOf(totalKm);
  el.innerHTML = `
    <div class="lv-hero">
      <h3>${esc(name)}</h3>
      ${badgeHtml(cur)}
      <p>${esc(cur.name)} · ${totalKm.toFixed(1)} km</p>
      <div class="bar"><div style="width:${pct}%"></div></div>
      <p>${next ? `Còn ${(next.km - totalKm).toFixed(1)} km nữa lên ${esc(next.name)}` : 'Bạn đã đạt hạng cao nhất!'}</p>
    </div>
    <div class="lv-title">Cấp bậc</div>
    ${LEVELS.map(
      (l) => `<div class="lv-row${l === cur ? ' me' : ''}">${badgeHtml(l)}<span>${l.name}</span><em>≥ ${l.km.toLocaleString('vi-VN')} km</em></div>`
    ).join('')}`;
}
