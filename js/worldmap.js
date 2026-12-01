// 🗺️ DÜNYA HARİTASI (v14.4): 8 harita tek bir deniz haritasında gerçek yerlerine oturur.
// Sadece sunum katmanı — harita yükleme, ağ ve simülasyon hiç değişmez.
//  · mountWorldChart / updateWorldChart: Maç Ayarları'ndaki harita seçimi (seg-btn düğmeleri aynen çalışır)
//  · buildVoyageSvg / playVoyage: tur öncesi ekranda "nereden → nereye" yolculuk animasyonu

import { SEA_MAPS } from './data.js?v=14.6';

export const CHART_W = 1000;
export const CHART_H = 560;

// ⚓ Başlangıç limanı: lobi (Mercan Plajı Isınma Koyu)
export const PORT = { id: 'port', name: 'Isınma Koyu', icon: '⚓' };

// Coğrafya: soğuk sular kuzeyde, sıcak sular güneyde, Korsan Limanı ortada
const PLACES = {
  port: { x: 525, y: 492, biome: 'port' },
  buzul_bogazi: { x: 500, y: 82, biome: 'ice' },
  hayalet_sis: { x: 200, y: 168, biome: 'fog' },
  firtina_bogazi: { x: 805, y: 168, biome: 'storm' },
  korsan_enkazi: { x: 250, y: 318, biome: 'wreck' },
  korsan_limani: { x: 535, y: 282, biome: 'harbor' },
  akinti_koyu: { x: 820, y: 335, biome: 'open' },
  mercan_plaji: { x: 330, y: 462, biome: 'tropic' },
  volkanik_resif: { x: 745, y: 470, biome: 'lava' }
};

export function chartPos(id) {
  return PLACES[id] || PLACES.port;
}

export function placeName(id) {
  if (id === 'port') return `${PORT.icon} ${PORT.name}`;
  const m = SEA_MAPS.find(mm => mm.id === id);
  return m ? `${m.icon} ${m.name}` : `${PORT.icon} ${PORT.name}`;
}

// Haritadaki uzaklık → deniz mili (sadece hissiyat için)
export function seaMiles(fromId, toId) {
  const a = chartPos(fromId);
  const b = chartPos(toId);
  return Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 10);
}

// İki nokta arasında hafif kavisli rota
export function routePath(fromId, toId) {
  const a = chartPos(fromId);
  const b = chartPos(toId);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = 0.16 * len;
  const cx = (a.x + b.x) / 2 - (dy / len) * bend;
  const cy = (a.y + b.y) / 2 + (dx / len) * bend;
  return `M${a.x.toFixed(1)},${a.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
}

// Tohumlu, yumuşak ada kıyısı
function blob(cx, cy, r, seed, n = 9) {
  let s = seed * 9301 + 49297;
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r * (0.72 + rnd() * 0.42);
    pts.push([cx + Math.cos(a) * rr * 1.25, cy + Math.sin(a) * rr * 0.85]);
  }
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  let d = '';
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const m = mid(p, q);
    if (i === 0) {
      const m0 = mid(pts[n - 1], p);
      d += `M${m0[0].toFixed(1)},${m0[1].toFixed(1)}`;
    }
    d += ` Q${p[0].toFixed(1)},${p[1].toFixed(1)} ${m[0].toFixed(1)},${m[1].toFixed(1)}`;
  }
  return d + 'Z';
}

function islandArt(id, biome, x, y, accent) {
  const seed = [...id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const p = [];
  p.push(`<circle class="wc-halo" cx="${x}" cy="${y}" r="58" fill="${accent}"/>`);
  switch (biome) {
    case 'ice':
      p.push(`<path d="${blob(x, y, 34, seed)}" fill="#dbeafe" stroke="#ffffff" stroke-width="3"/>`);
      p.push(`<path d="${blob(x - 44, y + 18, 13, seed + 3, 7)}" fill="#bae6fd" stroke="#fff" stroke-width="2"/>`);
      p.push(`<path d="${blob(x + 46, y + 14, 11, seed + 5, 7)}" fill="#bae6fd" stroke="#fff" stroke-width="2"/>`);
      p.push(`<path d="M${x - 10},${y - 2} l10,-16 l10,16 z" fill="#7dd3fc"/>`);
      break;
    case 'fog':
      p.push(`<path d="${blob(x, y, 28, seed)}" fill="#475569" stroke="#64748b" stroke-width="2"/>`);
      p.push(`<circle cx="${x - 30}" cy="${y - 6}" r="30" fill="#c4b5fd" opacity="0.18"/>`);
      p.push(`<circle cx="${x + 26}" cy="${y + 8}" r="34" fill="#c4b5fd" opacity="0.16"/>`);
      p.push(`<circle cx="${x}" cy="${y - 20}" r="26" fill="#e2e8f0" opacity="0.12"/>`);
      break;
    case 'storm':
      p.push(`<path d="${blob(x - 34, y + 10, 20, seed, 8)}" fill="#475569" stroke="#334155" stroke-width="2"/>`);
      p.push(`<path d="${blob(x + 34, y - 6, 20, seed + 7, 8)}" fill="#475569" stroke="#334155" stroke-width="2"/>`);
      p.push(`<path d="M${x - 30},${y - 34} q12,-16 28,-6 q14,-14 30,2 q14,2 8,14 h-62 q-12,-4 -4,-10z" fill="#1e293b" opacity="0.85"/>`);
      p.push(`<path d="M${x + 6},${y - 22} l-8,14 h8 l-6,14" stroke="#fde047" stroke-width="3" fill="none"/>`);
      break;
    case 'wreck':
      p.push(`<path d="${blob(x, y, 24, seed)}" fill="#78716c" stroke="#57534e" stroke-width="2"/>`);
      p.push(`<path d="M${x - 46},${y + 26} l24,-6 l6,10 l-26,6z" fill="#78350f"/>`);
      p.push(`<rect x="${x - 4}" y="${y - 34}" width="8" height="26" fill="#f5f5f4"/>`);
      p.push(`<circle cx="${x}" cy="${y - 36}" r="6" fill="#fbbf24"/>`);
      break;
    case 'harbor':
      p.push(`<path d="${blob(x, y, 36, seed)}" fill="#d6b77a" stroke="#a16207" stroke-width="2.5"/>`);
      p.push(`<rect x="${x - 22}" y="${y - 14}" width="14" height="12" fill="#b45309"/>`);
      p.push(`<rect x="${x - 4}" y="${y - 20}" width="14" height="16" fill="#92400e"/>`);
      p.push(`<rect x="${x + 14}" y="${y - 12}" width="12" height="10" fill="#b45309"/>`);
      p.push(`<rect x="${x - 30}" y="${y + 18}" width="34" height="5" fill="#a16228"/>`);
      p.push(`<rect x="${x + 12}" y="${y + 20}" width="5" height="22" fill="#a16228"/>`);
      break;
    case 'open':
      p.push(`<path d="M${x - 48},${y + 4} q24,-26 48,0 t48,0" stroke="#67e8f9" stroke-width="4" fill="none" opacity="0.7"/>`);
      p.push(`<path d="M${x - 40},${y + 22} q20,-18 40,0 t40,0" stroke="#22d3ee" stroke-width="3" fill="none" opacity="0.5"/>`);
      p.push(`<path d="M${x + 44},${y - 4} l10,8 l-14,4" stroke="#67e8f9" stroke-width="4" fill="none" opacity="0.7"/>`);
      break;
    case 'tropic':
      p.push(`<path d="${blob(x, y, 36, seed)}" fill="#e9cc8a" stroke="#fde68a" stroke-width="3"/>`);
      p.push(`<path d="${blob(x + 4, y - 4, 20, seed + 2, 7)}" fill="#34d399"/>`);
      p.push(`<circle cx="${x + 44}" cy="${y + 18}" r="6" fill="#fb7185" opacity="0.8"/>`);
      p.push(`<circle cx="${x + 54}" cy="${y + 10}" r="4" fill="#fb7185" opacity="0.7"/>`);
      break;
    case 'lava':
      p.push(`<path d="${blob(x, y, 30, seed)}" fill="#292524" stroke="#44403c" stroke-width="2.5"/>`);
      p.push(`<path d="M${x - 16},${y + 6} l16,-30 l16,30z" fill="#44403c"/>`);
      p.push(`<circle cx="${x}" cy="${y - 22}" r="7" fill="#f97316"/>`);
      p.push(`<circle class="wc-ember" cx="${x}" cy="${y - 24}" r="14" fill="#fb7185" opacity="0.35"/>`);
      break;
    default:
      break;
  }
  return p.join('');
}

function seaBackdrop(prefix, detailed) {
  const p = [];
  p.push(`<defs>
    <linearGradient id="${prefix}-sea" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0b2236"/>
      <stop offset="0.5" stop-color="#0a3350"/>
      <stop offset="1" stop-color="#0c4d5c"/>
    </linearGradient>
  </defs>`);
  p.push(`<rect width="${CHART_W}" height="${CHART_H}" fill="url(#${prefix}-sea)"/>`);
  // Kuzey buz kenarı
  p.push(`<path d="M0,0 H${CHART_W} V26 Q930,44 860,28 T720,32 T560,22 T400,34 T240,24 T100,36 T0,26Z" fill="#e0f2fe" opacity="0.85"/>`);
  if (detailed) {
    for (let x = 100; x < CHART_W; x += 100) {
      p.push(`<line x1="${x}" y1="0" x2="${x}" y2="${CHART_H}" class="wc-grid"/>`);
    }
    for (let y = 80; y < CHART_H; y += 80) {
      p.push(`<line x1="0" y1="${y}" x2="${CHART_W}" y2="${y}" class="wc-grid"/>`);
    }
    const waves = [[120, 260], [400, 150], [660, 120], [930, 250], [430, 380], [640, 380], [930, 480], [150, 520], [640, 540], [90, 380]];
    for (const [wx, wy] of waves) {
      p.push(`<path d="M${wx - 16},${wy} q8,-8 16,0 t16,0" class="wc-wave"/>`);
    }
    // Pusula
    p.push(`<g transform="translate(70 480)" class="wc-compass">
      <circle r="34" fill="rgba(4,16,30,0.6)" stroke="rgba(253,230,138,0.55)" stroke-width="2"/>
      <path d="M0,-28 L7,0 L0,28 L-7,0Z" fill="#fde68a"/>
      <path d="M-28,0 L0,-6 L28,0 L0,6Z" fill="rgba(253,230,138,0.55)"/>
      <text y="-38" text-anchor="middle">K</text>
    </g>`);
    p.push(`<text x="${CHART_W - 24}" y="84" text-anchor="end" class="wc-title">DERİN AV DENİZİ</text>`);
  }
  return p.join('');
}

// ============================================================
// ⚙️ MAÇ AYARLARI: Dünya haritası seçici
// ============================================================
let mountSeq = 0;

export function mountWorldChart(group) {
  if (!group || group.dataset.chart === '1') return;
  group.dataset.chart = '1';
  const svg = [];
  // Her harita kendi gradyan kimliğini alır (gizli pencerelerdeki aynı id'ler birbirini bozmasın)
  svg.push(seaBackdrop(`wc${++mountSeq}`, true));
  svg.push('<g class="wc-routes">');
  for (const m of SEA_MAPS) {
    svg.push(`<path class="wc-route" data-id="${m.id}" d="${routePath('port', m.id)}" style="--acc:${m.accent}"/>`);
  }
  svg.push('<path class="wc-loop" d=""/>');
  svg.push('</g>');
  for (const m of SEA_MAPS) {
    const pl = chartPos(m.id);
    svg.push(`<g class="wc-island" data-id="${m.id}">${islandArt(m.id, pl.biome, pl.x, pl.y, m.accent)}</g>`);
  }
  const port = chartPos('port');
  svg.push(`<g class="wc-port"><circle cx="${port.x}" cy="${port.y}" r="16" fill="#e9cc8a" stroke="#fde68a" stroke-width="3"/><text x="${port.x}" y="${port.y + 7}" text-anchor="middle">⚓</text><text x="${port.x}" y="${port.y + 40}" text-anchor="middle" class="wc-port-label">${PORT.name}</text></g>`);

  const nodes = SEA_MAPS.map((m, i) => {
    const pl = chartPos(m.id);
    const left = ((pl.x / CHART_W) * 100).toFixed(2);
    const top = ((pl.y / CHART_H) * 100).toFixed(2);
    return `<button class="seg-btn wc-node" data-val="${i}" data-id="${m.id}" style="left:${left}%;top:${top}%;--acc:${m.accent}" aria-label="${m.name}">
      <span class="wc-pin">${m.icon}<span class="wc-badge" aria-hidden="true"></span><span class="wc-votes"></span></span><span class="wc-name">${m.name}</span>
    </button>`;
  }).join('');

  group.innerHTML = `
    <button class="seg-btn map-all-btn" data-val="rotate">🔄 Dönüşümlü (Tüm ${SEA_MAPS.length} Harita)</button>
    <div class="wc-stage">
      <svg class="wc-sea" viewBox="0 0 ${CHART_W} ${CHART_H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${svg.join('')}</svg>
      ${nodes}
    </div>
    <div class="wc-info" aria-live="polite"></div>
  `;

  const nodesEls = group.querySelectorAll('.wc-node');
  nodesEls.forEach(btn => {
    const show = () => renderInfo(group, btn.dataset.id, true);
    const back = () => renderInfo(group, null, false);
    btn.addEventListener('mouseenter', show);
    btn.addEventListener('focus', show);
    btn.addEventListener('mouseleave', back);
    btn.addEventListener('blur', back);
  });
}

// Dönüşüm turu: açık haritaları merkez etrafında açı sırasıyla gezen kapalı rota
function loopPath(ids) {
  if (ids.length < 2) return '';
  const pts = ids.map(id => chartPos(id));
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
  pts.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  return `M${pts.map(p => `${p.x},${p.y}`).join(' L')}Z`;
}

const chartState = new WeakMap();

const esc = (t) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function voteChips(list) {
  if (!list.length) return '';
  const shown = list.slice(0, 3).map(v => `<i class="${v.me ? 'me' : ''}" title="${esc(v.name)}">${esc((v.name || '?').trim().charAt(0).toLocaleUpperCase('tr') || '?')}</i>`);
  if (list.length > 3) shown.push(`<i class="more">+${list.length - 3}</i>`);
  return shown.join('');
}

// opts: { mapMode: 'rotate' | '0'..'7', allowed: number[] (açık harita indeksleri), weeklyMapId?: string,
//         votes?: [{ val, name, me }] (🗳️ oylar), hint?: string (bilgi satırının altında) }
export function updateWorldChart(group, opts) {
  if (!group || group.dataset.chart !== '1') return;
  const allowed = new Set(opts.allowed || []);
  const rotate = opts.mapMode === 'rotate';
  const selId = rotate ? null : SEA_MAPS[Number(opts.mapMode)]?.id || null;
  // Sadece bu modda geçerli oylar sayılır
  const votes = (opts.votes || []).filter(v => v.val === 'rotate' || allowed.has(Number(v.val)));
  const byVal = {};
  for (const v of votes) (byVal[v.val] || (byVal[v.val] = [])).push(v);
  chartState.set(group, { ...opts, allowed, selId, rotate, votes, byVal });

  const rot = group.querySelector('.map-all-btn');
  if (rot) {
    rot.classList.toggle('active', rotate);
    const n = allowed.size;
    const rv = byVal.rotate || [];
    rot.innerHTML = `🔄 Dönüşümlü (${n === SEA_MAPS.length ? 'Tüm ' : ''}${n} Harita)${rv.length ? ` <span class="wc-votes inline">${voteChips(rv)}</span>` : ''}`;
  }

  SEA_MAPS.forEach((m, i) => {
    const locked = !allowed.has(i);
    const isSel = m.id === selId;
    const inLoop = rotate && !locked;
    const wk = opts.weeklyMapId === m.id;
    const isl = group.querySelector(`.wc-island[data-id="${m.id}"]`);
    if (isl) {
      isl.classList.toggle('locked', locked);
      isl.classList.toggle('sel', isSel || inLoop);
    }
    const node = group.querySelector(`.wc-node[data-id="${m.id}"]`);
    if (node) {
      node.classList.toggle('active', isSel);
      node.classList.toggle('map-locked', locked);
      node.classList.toggle('in-loop', inLoop);
      node.classList.toggle('wk-event', wk);
      node.querySelector('.wc-badge').textContent = locked ? '🔒' : wk ? '🗓️' : '';
      node.title = locked ? `Bu modda kapalı: ${m.lockNote || 'denge'}` : m.subtitle || '';
      const nv = byVal[String(i)] || [];
      node.querySelector('.wc-votes').innerHTML = voteChips(nv);
      node.classList.toggle('voted-me', nv.some(v => v.me));
    }
    const route = group.querySelector(`.wc-route[data-id="${m.id}"]`);
    if (route) route.classList.toggle('on', isSel);
  });

  const loop = group.querySelector('.wc-loop');
  if (loop) {
    const ids = SEA_MAPS.filter((_, i) => allowed.has(i)).map(m => m.id);
    loop.setAttribute('d', rotate ? loopPath(ids) : '');
  }
  renderInfo(group, null, false);
}

function renderInfo(group, hoverId, hovering) {
  const info = group.querySelector('.wc-info');
  const st = chartState.get(group);
  if (!info || !st) return;
  const id = hovering ? hoverId : st.selId;
  const tail = voteLine(st) + (st.hint ? `<div class="wc-hint">${st.hint}</div>` : '');
  if (!id) {
    const n = st.allowed.size;
    info.innerHTML = `<b>🔄 Dönüşümlü sefer</b> · ${n} durak — her tur rota sıradaki haritaya döner.${n < SEA_MAPS.length ? ' <span class="wc-muted">Sisli haritalar bu modda kapalı.</span>' : ''}${tail}`;
    return;
  }
  const idx = SEA_MAPS.findIndex(m => m.id === id);
  const m = SEA_MAPS[idx];
  if (!m) return;
  const locked = !st.allowed.has(idx);
  const wk = st.weeklyMapId === m.id ? ' <span class="wc-wk">🗓️ Bu haftanın etkinlik haritası</span>' : '';
  const lock = locked ? ` <span class="wc-lock">🔒 Bu modda kapalı — ${m.lockNote || 'denge için'}</span>` : '';
  info.innerHTML = `<b style="color:${m.accent}">${m.icon} ${m.name}</b> <span class="wc-muted">· Koydan ${seaMiles('port', m.id)} deniz mili</span>${wk}<br>${m.subtitle || ''}${lock}${tail}`;
}

// 🗳️ "Oylar: 3 · Önde: Korsan Limanı (2) · Senin oyun: Buzul Boğazı"
function voteLine(st) {
  if (!st.votes.length) return '';
  const label = (val) => (val === 'rotate' ? '🔄 Dönüşümlü' : `${SEA_MAPS[Number(val)]?.icon || ''} ${SEA_MAPS[Number(val)]?.name || ''}`);
  const cur = st.rotate ? 'rotate' : String(st.mapMode);
  const lead = st.byVal[cur] ? `Önde: <b>${label(cur)}</b> (${st.byVal[cur].length})` : '';
  const mine = st.votes.find(v => v.me);
  const me = mine ? `Senin oyun: ${label(mine.val)}` : 'Henüz oy vermedin';
  return `<div class="wc-vote-line">🗳️ ${st.votes.length} oy${lead ? ` · ${lead}` : ''} · ${me}</div>`;
}

// ============================================================
// ⛵ TUR ÖNCESİ YOLCULUK (taslak ekranındaki harita kartı)
// ============================================================
export function buildVoyageSvg(fromId, toId) {
  const p = [seaBackdrop('wv', false)];
  for (const m of SEA_MAPS) {
    const pl = chartPos(m.id);
    const hot = m.id === toId || m.id === fromId;
    p.push(`<circle cx="${pl.x}" cy="${pl.y}" r="${hot ? 34 : 22}" fill="${m.accent}" opacity="${m.id === toId ? 0.95 : hot ? 0.6 : 0.28}"/>`);
  }
  const port = chartPos('port');
  p.push(`<circle cx="${port.x}" cy="${port.y}" r="${fromId === 'port' ? 30 : 20}" fill="#e9cc8a" opacity="${fromId === 'port' ? 0.95 : 0.5}"/>`);
  const to = chartPos(toId);
  p.push(`<circle class="wv-target" cx="${to.x}" cy="${to.y}" r="48" fill="none" stroke="#ffffff" stroke-width="6"/>`);
  if (fromId !== toId) {
    p.push(`<path class="wv-route-ghost" d="${routePath(fromId, toId)}"/>`);
    p.push(`<path class="wv-route" d="${routePath(fromId, toId)}"/>`);
  }
  const start = chartPos(fromId === toId ? toId : fromId);
  p.push(`<g class="wv-ship" transform="translate(${start.x} ${start.y})">
    <g class="wv-ship-body">
      <path d="M-52,0 H52 L36,26 H-36Z" fill="#7c2d12" stroke="#fde68a" stroke-width="5"/>
      <rect x="-4" y="-78" width="8" height="80" fill="#fde68a"/>
      <path d="M8,-72 L58,-8 H8Z" fill="#ffffff"/>
      <path d="M-8,-62 L-44,-8 H-8Z" fill="#e2e8f0"/>
    </g>
  </g>`);
  return `<svg class="wv-svg" viewBox="0 0 ${CHART_W} ${CHART_H}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${p.join('')}</svg>`;
}

export function playVoyage(svg, durationMs = 2200, delayMs = 250) {
  if (!svg) return;
  const path = svg.querySelector('.wv-route');
  const ship = svg.querySelector('.wv-ship');
  const body = svg.querySelector('.wv-ship-body');
  if (!path || !ship || typeof path.getTotalLength !== 'function') return;
  const len = path.getTotalLength();
  if (!len) return;
  path.style.strokeDasharray = `${len}`;
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const place = (t) => {
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const pt = path.getPointAtLength(len * e);
    const ahead = path.getPointAtLength(Math.min(len, len * e + 2));
    const behind = path.getPointAtLength(Math.max(0, len * e - 2));
    const dir = ahead.x - behind.x;
    const bob = t < 1 ? Math.sin(t * Math.PI * 6) * 6 : 0;
    ship.setAttribute('transform', `translate(${pt.x.toFixed(1)} ${(pt.y + bob).toFixed(1)})`);
    if (body && Math.abs(dir) > 0.01) body.setAttribute('transform', `scale(${dir < 0 ? -1 : 1} 1)`);
    path.style.strokeDashoffset = `${(len * (1 - e)).toFixed(1)}`;
  };
  if (reduce) {
    place(1);
    return;
  }
  place(0);
  const t0 = performance.now() + delayMs;
  const step = (now) => {
    if (!svg.isConnected) return;
    const t = Math.min(1, Math.max(0, (now - t0) / durationMs));
    place(t);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
