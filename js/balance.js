// ⚖️ DENGELİ TAKIM KUR — lobideki oyuncuları güce göre iki takıma böler
// Güç: bu gecenin maçları (galibiyet, batırma/batma, hasar) + kalıcı kaptan seviyesi.
// Gece verisi azsa seviye ağır basar; maç oynandıkça gece performansı belirleyici olur.
// Saf mantık: DOM yok → Node testlerinde çalışır.

import { nightKey } from './night.js?v=15.0';

export const BALANCE = {
  bot: { easy: 880, normal: 1000, hard: 1120 },
  humanBase: 940, // seviye 1 ≈ 944, seviye 50 ≈ 1140
  perLevel: 4,
  confMatches: 3, // kaç maçtan sonra gece verisi yarı yarıya etkili
  oddsScale: 260, // ortalama güç farkı → kazanma şansı (Elo benzeri)
  tolerance: 25 // en iyi dağılıma bu kadar yakın olanlar arasından rastgele seçilir (çeşitlilik)
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Tek oyuncunun gücü. slot: { name, isBot, lvl } | null (boş yer → maç başında bot gelir)
export function playerPower(slot, night, botLevel = 'normal') {
  const botP = BALANCE.bot[botLevel] || BALANCE.bot.normal;
  if (!slot || !slot.id || slot.isBot) return botP;
  const lvl = clamp(Math.floor(Number(slot.lvl) || 1), 1, 50);
  const prior = BALANCE.humanBase + lvl * BALANCE.perLevel;
  const p = night?.players?.[nightKey(slot.name, false)];
  if (!p || !p.matches) return Math.round(prior);
  const m = p.matches;
  const wr = (p.wins + 0.5) / (m + 1);
  const kd = (p.sinks + 1) / (p.deaths + 1);
  const dpm = p.damage / m;
  const perf = 1000 + 400 * (wr - 0.5) + 150 * Math.log2(kd) + clamp((dpm - 600) / 4, -100, 100);
  const conf = m / (m + BALANCE.confMatches);
  return Math.round(prior * (1 - conf) + perf * conf);
}

// Takım modu slotları → { A: [slot], B: [slot] } (boş yerler dahil)
function teamSlots(slots) {
  return {
    A: slots.filter(s => s.team === 'A'),
    B: slots.filter(s => s.team === 'B')
  };
}

export function winChance(sumA, sumB, perTeam) {
  const diff = (sumA - sumB) / Math.max(1, perTeam);
  return 1 / (1 + 10 ** (-diff / BALANCE.oddsScale));
}

// Lobide gösterilecek tahmini güç dengesi
export function teamOdds(slots, night, botLevel = 'normal') {
  const t = teamSlots(slots || []);
  const n = Math.max(t.A.length, t.B.length, 1);
  const sumA = t.A.reduce((a, s) => a + playerPower(s, night, botLevel), 0);
  const sumB = t.B.reduce((a, s) => a + playerPower(s, night, botLevel), 0);
  const pA = winChance(sumA, sumB, n);
  return { sumA, sumB, pA, pctA: Math.round(pA * 100), pctB: 100 - Math.round(pA * 100) };
}

// Bir dağılımın kimliği (takımların yer değiştirmesi aynı dağılım sayılır)
function splitKey(aIdx, all) {
  const a = [...aIdx].sort((x, y) => x - y);
  const b = all.filter(i => !aIdx.includes(i)).sort((x, y) => x - y);
  const ka = a.join(',');
  const kb = b.join(',');
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function combos(arr, k) {
  const out = [];
  const rec = (start, pick) => {
    if (pick.length === k) { out.push([...pick]); return; }
    for (let i = start; i < arr.length; i++) { pick.push(arr[i]); rec(i + 1, pick); pick.pop(); }
  };
  rec(0, []);
  return out;
}

// Yeni takım dağılımı seç.
// slots: aktif takım slotları ({ idx, team, id, name, isBot, lvl }), kind: 'balance' | 'shuffle'
// Kural: gerçek oyuncular iki takıma olabildiğince eşit bölünür (arkadaşlar birbirine karşı);
// 'balance' güç farkını en aza indirir, 'shuffle' rastgele. Mümkünse mevcut dağılımı tekrar vermez.
// Döner: { A: [slotIdx], B: [slotIdx], sumA, sumB, pctA, pctB, changed } | null
export function pickSplit(slots, night, { kind = 'balance', botLevel = 'normal', rng = Math.random } = {}) {
  const t = teamSlots(slots || []);
  const per = t.A.length;
  if (!per || t.B.length !== per) return null;
  const all = [...t.A, ...t.B];
  const idxs = all.map(s => s.idx);
  const power = Object.fromEntries(all.map(s => [s.idx, playerPower(s, night, botLevel)]));
  const human = new Set(all.filter(s => s.id && !s.isBot).map(s => s.idx));
  const curKey = splitKey(t.A.map(s => s.idx), idxs);
  const total = idxs.reduce((a, i) => a + power[i], 0);
  const cands = [];
  const seen = new Set();
  for (const aIdx of combos(idxs, per)) {
    const key = splitKey(aIdx, idxs);
    if (seen.has(key)) continue;
    seen.add(key);
    const hA = aIdx.filter(i => human.has(i)).length;
    const hB = human.size - hA;
    const sumA = aIdx.reduce((a, i) => a + power[i], 0);
    cands.push({ aIdx, key, hDiff: Math.abs(hA - hB), sumA, sumB: total - sumA, diff: Math.abs(2 * sumA - total) });
  }
  const minH = Math.min(...cands.map(c => c.hDiff));
  let pool = cands.filter(c => c.hDiff === minH);
  if (kind !== 'shuffle') {
    const best = Math.min(...pool.map(c => c.diff));
    pool = pool.filter(c => c.diff <= best + BALANCE.tolerance);
  }
  const fresh = pool.filter(c => c.key !== curKey);
  if (fresh.length) pool = fresh;
  const pick = pool[Math.floor(rng() * pool.length) % pool.length];
  // Gerçek oyuncuların çoğu zaten bulunduğu tarafta kalsın (gereksiz yer değiştirme olmasın)
  const curA = new Set(t.A.map(s => s.idx));
  let A = pick.aIdx;
  let B = idxs.filter(i => !A.includes(i));
  const stayA = A.filter(i => curA.has(i)).length;
  const stayB = B.filter(i => !curA.has(i)).length;
  const flipStay = B.filter(i => curA.has(i)).length + A.filter(i => !curA.has(i)).length;
  if (flipStay > stayA + stayB) [A, B] = [B, A];
  const sumA = A.reduce((a, i) => a + power[i], 0);
  const sumB = B.reduce((a, i) => a + power[i], 0);
  const pA = winChance(sumA, sumB, per);
  return {
    A,
    B,
    sumA,
    sumB,
    pctA: Math.round(pA * 100),
    pctB: 100 - Math.round(pA * 100),
    changed: pick.key !== curKey
  };
}
