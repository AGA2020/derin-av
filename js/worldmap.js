// 🗺️ DÜNYA HARİTASI (v14.4): tüm haritalar tek bir deniz haritasında gerçek yerlerine oturur.
// v15.0: Sis Kuşağı'ndaki süs girdabı gerçek oldu — Girdap Gözü batı kıyısında.
// v14.7: Her harita kendi gerçek krokisiyle (kayalar, akıntılar, sis, iskeleler…) çizilir; üstüne gelince yakınlaşır.
// Sadece sunum katmanı — harita yükleme, ağ ve simülasyon hiç değişmez.
//  · mountWorldChart / updateWorldChart: Maç Ayarları'ndaki harita seçimi (seg-btn düğmeleri aynen çalışır)
//  · buildVoyageSvg / playVoyage: tur öncesi ekranda "nereden → nereye" yolculuk animasyonu

import { SEA_MAPS, WORLD_W, WORLD_H } from './data.js?v=15.0';

export const CHART_W = 1000;
export const CHART_H = 560;

// ⚓ Başlangıç limanı: lobi (Mercan Plajı Isınma Koyu)
export const PORT = { id: 'port', name: 'Isınma Koyu', icon: '⚓' };

// Coğrafya: soğuk sular kuzeyde, sıcak sular güneyde, Korsan Limanı ortada
const PLACES = {
  port: { x: 525, y: 492, biome: 'port' },
  buzul_bogazi: { x: 500, y: 100, biome: 'ice' },
  hayalet_sis: { x: 200, y: 168, biome: 'fog' },
  firtina_bogazi: { x: 805, y: 168, biome: 'storm' },
  korsan_enkazi: { x: 250, y: 318, biome: 'wreck' },
  korsan_limani: { x: 535, y: 282, biome: 'harbor' },
  akinti_koyu: { x: 820, y: 335, biome: 'open' },
  mercan_plaji: { x: 330, y: 462, biome: 'tropic' },
  volkanik_resif: { x: 745, y: 470, biome: 'lava' },
  girdap_gozu: { x: 90, y: 318, biome: 'whirl' }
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

// 🧭 Haritanın gerçek krokisi (oyun verisinden: kayalar, akıntılar, sis, iskeleler, kumsal, buz)
// 160×100 görünüm kutusu = 1600×1000 oyun alanı; hem dünya haritası karolarında hem tur öncesi kartta kullanılır.
export function krokiSvg(map, cls = 'mp-mini-svg') {
  if (!map) return '';
  const sx = 160 / WORLD_W;
  const sy = 100 / WORLD_H;
  const f = (v) => v.toFixed(1);
  const parts = [];
  parts.push(`<rect width="160" height="100" fill="${map.theme?.deep || '#07223a'}"/>`);
  parts.push(`<rect x="8" y="8" width="144" height="84" rx="6" fill="${map.theme?.mid || '#0d3b5c'}" opacity="0.55"/>`);
  if (map.beach) {
    if (map.beach.shallowY) parts.push(`<rect x="0" y="0" width="160" height="${f(map.beach.shallowY * sy)}" fill="#5eead4" opacity="0.22"/>`);
    parts.push(`<rect x="0" y="0" width="160" height="${f(map.beach.sandY * sy)}" fill="#e9cc8a"/>`);
    for (const pm of map.beach.palms || []) parts.push(`<circle cx="${f(pm.x * sx)}" cy="${f(pm.y * sy)}" r="2.4" fill="#34d399"/>`);
  }
  for (const ln of map.lands || []) {
    const col = ln.kind === 'pier' ? '#a16228' : '#a8a29e';
    if (ln.type === 'circle') {
      parts.push(`<circle cx="${f(ln.x * sx)}" cy="${f(ln.y * sy)}" r="${f(Math.max(3, ln.r * sx))}" fill="${col}"/>`);
    } else {
      parts.push(`<rect x="${f(ln.x * sx)}" y="${f(ln.y * sy)}" width="${f(ln.w * sx)}" height="${f(ln.h * sy)}" rx="2" fill="${col}"/>`);
    }
  }
  for (const sh of map.iceSheets || []) {
    parts.push(`<circle cx="${f(sh.x * sx)}" cy="${f(sh.y * sy)}" r="${f(sh.r * sx)}" fill="#bae6fd" opacity="0.55" stroke="#ffffff" stroke-width="1"/>`);
  }
  for (const c of map.currents || []) {
    parts.push(`<rect x="${f(c.x * sx)}" y="${f(c.y * sy)}" width="${f(c.w * sx)}" height="${f(c.h * sy)}" rx="3" fill="#38bdf8" opacity="0.45"/>`);
    // Akıntı yönü oku
    const cx = (c.x + c.w / 2) * sx;
    const cy = (c.y + c.h / 2) * sy;
    const ang = Math.atan2(c.dirY || 0, c.dirX || 0) * 180 / Math.PI;
    parts.push(`<path d="M-4,-2.5 L3,0 L-4,2.5" transform="translate(${f(cx)} ${f(cy)}) rotate(${ang.toFixed(0)})" stroke="#e0f2fe" stroke-width="1.2" fill="none" opacity="0.9"/>`);
  }
  for (const fg of map.fogs || []) {
    parts.push(`<circle cx="${f(fg.x * sx)}" cy="${f(fg.y * sy)}" r="${f(fg.r * sx)}" fill="#94a3b8" opacity="0.28"/>`);
  }
  for (const r of map.rocks || []) {
    if (r.type === 'rock') {
      const col = r.lava ? '#f97316' : r.ice ? '#e0f2fe' : '#475569';
      parts.push(`<circle cx="${f(r.x * sx)}" cy="${f(r.y * sy)}" r="${f(Math.max(2.5, r.r * sx))}" fill="${col}"/>`);
    } else {
      const col = r.kind === 'harbor_house' ? '#b45309' : '#78350f';
      parts.push(`<rect x="${f(r.x * sx)}" y="${f(r.y * sy)}" width="${f(r.w * sx)}" height="${f(r.h * sy)}" rx="1.5" fill="${col}"/>`);
    }
  }
  for (const br of map.breakables || []) {
    parts.push(`<circle cx="${f(br.x * sx)}" cy="${f(br.y * sy)}" r="2.8" fill="${br.ice ? '#22d3ee' : br.wreck ? (br.loot ? '#fbbf24' : '#92400e') : '#fbbf24'}"/>`);
  }
  for (const b of map.barrelSpots || []) {
    parts.push(`<circle cx="${f(b.x * sx)}" cy="${f(b.y * sy)}" r="1.3" fill="#ef4444" opacity="0.85"/>`);
  }
  if (map.whirlpool) {
    // 🌀 Girdap: çekim alanı halkaları + sarmal kollar + göz
    const wp = map.whirlpool;
    const cx = f(wp.x * sx);
    const cy = f(wp.y * sy);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${f(wp.r * sx)}" fill="#2dd4bf" opacity="0.12" stroke="#5eead4" stroke-width="0.8" stroke-dasharray="2 2"/>`);
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${f(wp.r * sx * 0.62)}" fill="none" stroke="#5eead4" stroke-width="0.6" opacity="0.5"/>`);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const r0 = wp.eye * sx;
      const r1 = wp.r * sx * 0.92;
      const p0x = wp.x * sx + Math.cos(a) * r0;
      const p0y = wp.y * sy + Math.sin(a) * r0;
      const p1x = wp.x * sx + Math.cos(a + 1.6) * r1;
      const p1y = wp.y * sy + Math.sin(a + 1.6) * r1;
      const qx = wp.x * sx + Math.cos(a + 0.7) * r1 * 0.75;
      const qy = wp.y * sy + Math.sin(a + 0.7) * r1 * 0.75;
      parts.push(`<path d="M${f(p0x)},${f(p0y)} Q${f(qx)},${f(qy)} ${f(p1x)},${f(p1y)}" stroke="#99f6e4" stroke-width="1" fill="none" opacity="0.8"/>`);
    }
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${f(wp.eye * sx)}" fill="#042f2e" stroke="#2dd4bf" stroke-width="1"/>`);
  }
  if (map.lighthouse) {
    const lh = map.lighthouse;
    parts.push(`<path d="M${f(lh.x * sx)},${f(lh.y * sy)} l26,-9 v18z" fill="#fde68a" opacity="0.28"/>`);
    parts.push(`<circle cx="${f(lh.x * sx)}" cy="${f(lh.y * sy)}" r="2.6" fill="#fde68a" stroke="#78350f" stroke-width="0.8"/>`);
  }
  return `<svg class="${cls}" viewBox="0 0 160 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${parts.join('')}</svg>`;
}

// Haritanın öne çıkan özellikleri (bilgi sütunu için)
export function mapFeatures(map) {
  if (!map) return [];
  const rocks = (map.rocks || []).filter(r => r.type === 'rock');
  const lava = rocks.filter(r => r.lava).length;
  const ice = rocks.filter(r => r.ice).length;
  const ships = (map.rocks || []).filter(r => r.type !== 'rock' && r.kind !== 'harbor_house').length;
  const houses = (map.rocks || []).filter(r => r.kind === 'harbor_house').length;
  const piers = (map.lands || []).filter(l => l.kind === 'pier').length;
  const stone = (map.lands || []).filter(l => l.kind === 'stone').length;
  const plain = rocks.length - lava - ice;
  const out = [];
  if (map.beach) out.push('🏖️ Kumsal & sığ su');
  if (map.arctic) out.push('🥶 Dondurucu su');
  if (map.iceSheets?.length) out.push(`❄️ ${map.iceSheets.length} drift buz`);
  if (map.whirlpool) out.push('🌀 Dev girdap (her 30 sn ters döner)');
  if (map.lighthouse) out.push('🗼 Dönen deniz feneri');
  if (map.geysers) out.push('♨️ Lav gayzerleri');
  if (map.gale) out.push('🌬️ Bora rüzgârı & ⚡ şimşek');
  if (stone) out.push('🧱 Taş rıhtımlar');
  if (piers) out.push(`🪵 ${piers} iskele`);
  if (houses) out.push(`🏘️ ${houses} liman evi`);
  if (ships) out.push(`🚢 ${ships} batık gövde`);
  if (lava) out.push(`🌋 ${lava} lav kayası`);
  if (ice) out.push(`🧊 ${ice} buz kayası`);
  if (plain) out.push(`🪨 ${plain} kaya`);
  if (map.currents?.length) out.push(`🌊 ${map.currents.length} akıntı`);
  if (map.fogs?.length) out.push(`🌫️ ${map.fogs.length} sis cebi`);
  const wrecks = (map.breakables || []).filter(b => b.wreck).length;
  if (map.fogDrift) out.push('👻 Sürüklenen sis');
  if (map.tide) out.push(`🌗 Gelgit: akıntılar ~${map.tide.every} sn'de döner`);
  if (wrecks) out.push(`⚓ ${wrecks} kırılır enkaz (ganimetli)`);
  if ((map.breakables?.length || 0) - wrecks > 0) out.push(`💥 ${map.breakables.length - wrecks} kırılır kaya`);
  if (map.barrelSpots?.length) out.push(`🧨 ${map.barrelSpots.length} fıçı`);
  return out;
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
    // Bölge adları
    const regions = [
      [250, 84, 'middle', 'KUZEY BUZ DENİZİ'],
      [24, 252, 'start', 'SİS KUŞAĞI'],
      [976, 262, 'end', 'FIRTINA AÇIKLARI'],
      [976, 418, 'end', 'AÇIK DENİZ'],
      [24, 404, 'start', 'SICAK SULAR'],
      [660, 398, 'middle', 'KORSAN SULARI']
    ];
    for (const [rx, ry, anchor, txt] of regions) {
      p.push(`<text x="${rx}" y="${ry}" text-anchor="${anchor}" class="wc-region">${txt}</text>`);
    }
    // Süsler: balina sırtı, batık direk, deniz canavarı kıvrımları (eski süs girdabı artık Girdap Gözü haritası)
    p.push(`<g class="wc-deco">
      <path d="M392,404 q10,-14 20,0 q10,-14 20,0" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <path d="M380,404 h66" stroke="currentColor" stroke-width="2" opacity="0.5"/>
      <path d="M640,140 l0,-26 m-10,6 h20 M628,140 h24" stroke="currentColor" stroke-width="3" fill="none"/>
      <path d="M934,520 c6,-12 14,-12 18,0 c4,-10 12,-10 16,0 c4,-8 10,-8 14,0" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
      <circle cx="968" cy="512" r="2.5" fill="currentColor"/>
    </g>`);
  }
  return p.join('');
}

// ============================================================
// ⚙️ MAÇ AYARLARI: Dünya haritası seçici
// ============================================================
let mountSeq = 0;
const TILE_W = 150; // dünya haritası biriminde karo genişliği (16:10 oran → 94 yükseklik)
const TILE_H = 94;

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
  const port = chartPos('port');
  svg.push(`<g class="wc-port"><circle cx="${port.x}" cy="${port.y}" r="16" fill="#e9cc8a" stroke="#fde68a" stroke-width="3"/><text x="${port.x}" y="${port.y + 7}" text-anchor="middle">⚓</text><text x="${port.x}" y="${port.y + 40}" text-anchor="middle" class="wc-port-label">${PORT.name}</text></g>`);

  // Her harita gerçek krokisiyle bir karo: konumu dünyadaki yeri, boyutu TILE_W × TILE_H
  const nodes = SEA_MAPS.map((m, i) => {
    const pl = chartPos(m.id);
    const left = (((pl.x - TILE_W / 2) / CHART_W) * 100).toFixed(2);
    const top = (((pl.y - TILE_H / 2) / CHART_H) * 100).toFixed(2);
    const width = ((TILE_W / CHART_W) * 100).toFixed(2);
    // Sol kenara yakın karo yakınlaşınca kırpılmasın: sağa doğru büyür
    const west = pl.x - TILE_W * 0.8 < 0 ? ' wc-west' : '';
    return `<button class="seg-btn wc-node${west}" data-val="${i}" data-id="${m.id}" style="left:${left}%;top:${top}%;width:${width}%;--acc:${m.accent}" aria-label="${m.name}">
      <span class="wc-tile">${krokiSvg(m, 'wc-kroki')}</span>
      <span class="wc-pin">${m.icon}<span class="wc-badge" aria-hidden="true"></span><span class="wc-votes"></span></span>
      <span class="wc-name">${m.name}</span>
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
  const feats = mapFeatures(m).map(t => `<span>${t}</span>`).join('');
  info.innerHTML = `<div class="wc-detail" style="--acc:${m.accent}">${krokiSvg(m, 'wc-detail-kroki')}</div>`
    + `<b style="color:${m.accent}">${m.icon} ${m.name}</b> <span class="wc-muted">· Koydan ${seaMiles('port', m.id)} deniz mili</span>${wk}<div class="wc-sub">${m.subtitle || ''}</div>${lock}`
    + `<div class="wc-feats">${feats}</div>${tail}`;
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
