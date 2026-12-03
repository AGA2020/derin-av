// 🏆 KUPA GECESİ — puanlı maç serisi (3 ya da 5 maç), en çok puanı toplayan kupayı alır
// Herkes her maçı oynar (kimse sıra beklemez). Modlar maçtan maça değişebilir; takım maçlarında
// takımlar her seferinde yeniden dengelenir → kupa bireyseldir. Son maç FİNAL: puanlar ×2.
// Puanı sadece gerçek oyuncular alır; botlar sadece sıralamada yer tutar.
// Saf mantık: DOM yok → Node testlerinde çalışır.

import { nightKey } from './night.js?v=15.0';

export const CUP = {
  lengths: [3, 5],
  soloRankPts: [10, 7, 5, 3, 2, 1], // FFA / Altın Taç: sıralama puanı
  teamWin: 8,
  teamLose: 3,
  sinkPts: 1, // her batırma +1 …
  sinkCap: 4, // … en fazla +4
  mvp: 2, // maçın en çok batıranı (gerçek oyuncular arasında)
  finalMult: 2,
  keepMs: 6 * 3600 * 1000,
  discordMax: 1900
};

export const CUP_MODE_LABEL = { '2v2': '👥 Takım', '1v1': '⚔️ 1v1', ffa: '💀 FFA', crown: '👑 Altın Taç', raid: '💰 Baskın' };

// Karışık mod sırası (oyuncu sayısına göre; 1v1 sadece tam 2 kişide)
export function cupModes(humans, length, rotation = 'mix', currentMode = '2v2') {
  const n = CUP.lengths.includes(length) ? length : 3;
  if (rotation === 'keep') {
    const m = currentMode === '1v1' && humans > 2 ? 'ffa' : currentMode;
    return Array(n).fill(m);
  }
  const seq = humans <= 2
    ? ['1v1', 'ffa', 'crown', '1v1', 'ffa']
    : humans === 3
      ? ['ffa', '2v2', 'crown', 'ffa', '2v2']
      : ['2v2', 'ffa', 'crown', '2v2', 'ffa'];
  const out = seq.slice(0, n);
  // Final: kalabalıkta takım maçı, 2-3 kişide herkes tek
  out[n - 1] = humans >= 4 ? '2v2' : 'ffa';
  return out;
}

export function newCup({ length = 3, rotation = 'mix', humans = 2, currentMode = '2v2', now = Date.now() } = {}) {
  const len = CUP.lengths.includes(length) ? length : 3;
  return {
    v: 1,
    id: Math.floor(now).toString(36),
    length: len,
    rotation: rotation === 'keep' ? 'keep' : 'mix',
    modes: cupModes(humans, len, rotation, currentMode),
    played: 0,
    standings: {},
    history: [],
    startedAt: now,
    updatedAt: now,
    finished: false,
    champion: null
  };
}

export function cupNextMode(cup) {
  if (!cup || cup.finished) return null;
  return cup.modes[cup.played] || cup.modes[cup.modes.length - 1];
}

export function isFinalNext(cup) {
  return Boolean(cup && !cup.finished && cup.played === cup.length - 1);
}

const num = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

// Maç sonucu → puanlar.
// result: { mode, solo: bool, winner: takım harfi | oyuncu id,
//           players: [{ id, name, bot, team, sinks }] , ranking: [id…] (solo modda 1.'den sona) }
// Döner: { [nightKey]: { pts, place|won, sinks, mvp } } (sadece gerçek oyuncular)
export function scoreCupMatch(result, final = false) {
  const gains = {};
  const players = (result?.players || []).filter(p => p && p.id);
  const humans = players.filter(p => !p.bot);
  const maxSinks = Math.max(0, ...humans.map(p => num(p.sinks)));
  for (const p of humans) {
    let base;
    let place = null;
    let won = false;
    if (result.solo) {
      const r = (result.ranking || []).indexOf(p.id);
      place = r >= 0 ? r + 1 : players.length;
      base = CUP.soloRankPts[Math.min(place - 1, CUP.soloRankPts.length - 1)];
      won = place === 1;
    } else {
      won = Boolean(result.winner) && p.team === result.winner;
      base = won ? CUP.teamWin : CUP.teamLose;
    }
    const sinkB = Math.min(CUP.sinkCap, num(p.sinks) * CUP.sinkPts);
    const mvp = maxSinks > 0 && num(p.sinks) === maxSinks;
    const pts = (base + sinkB + (mvp ? CUP.mvp : 0)) * (final ? CUP.finalMult : 1);
    gains[nightKey(p.name, false)] = { name: String(p.name || '?').slice(0, 24), pts, place, won, sinks: num(p.sinks), mvp };
  }
  return gains;
}

// Maçı kupaya işle (aynı kupa bittiyse dokunmaz)
export function commitCupMatch(cup, result, now = Date.now()) {
  if (!cup || cup.finished || !result) return null;
  const final = cup.played === cup.length - 1;
  const gains = scoreCupMatch(result, final);
  cup.played += 1;
  cup.updatedAt = now;
  for (const [k, g] of Object.entries(gains)) {
    if (!cup.standings[k]) cup.standings[k] = { name: g.name, pts: 0, wins: 0, sinks: 0, matches: 0, mvps: 0, last: 0 };
    const s = cup.standings[k];
    s.pts += g.pts;
    s.wins += g.won ? 1 : 0;
    s.sinks += g.sinks;
    s.matches += 1;
    s.mvps += g.mvp ? 1 : 0;
  }
  for (const [k, s] of Object.entries(cup.standings)) s.last = gains[k]?.pts || 0;
  const winnerName = result.solo
    ? ((result.players || []).find(p => p.id === result.ranking?.[0])?.name || '')
    : (result.winner ? `Takım ${result.winner === 'A' ? 'ALTIN' : 'TURKUAZ'}` : '');
  cup.history.push({ match: cup.played, mode: result.mode, final, winner: String(winnerName).slice(0, 24) });
  if (cup.played >= cup.length) {
    cup.finished = true;
    const top = cupTable(cup)[0];
    cup.champion = top ? { key: top.key, name: top.name, pts: top.pts } : null;
  }
  return gains;
}

// Sıralama: puan, sonra galibiyet, sonra batırma, sonra isim
export function cupTable(cup) {
  return Object.entries(cup?.standings || {})
    .map(([key, s]) => ({ key, ...s }))
    .sort((a, b) => b.pts - a.pts || b.wins - a.wins || b.sinks - a.sinks || a.name.localeCompare(b.name));
}

// Kayıttan / ağdan gelen veriyi doğrula (bayat ya da bozuksa null)
export function normalizeCup(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  if (!Number.isFinite(raw.updatedAt) || now - raw.updatedAt > CUP.keepMs || raw.updatedAt > now + 60000) return null;
  const length = CUP.lengths.includes(raw.length) ? raw.length : null;
  if (!length || !Array.isArray(raw.modes) || raw.modes.length !== length) return null;
  const modes = raw.modes.map(m => (CUP_MODE_LABEL[m] ? m : 'ffa'));
  const played = Math.min(length, num(raw.played));
  const standings = {};
  for (const [k, s] of Object.entries(raw.standings || {}).slice(0, 24)) {
    if (!/^h:/.test(k) || !s || typeof s !== 'object') continue;
    standings[k] = { name: String(s.name || k.slice(2)).slice(0, 24), pts: num(s.pts), wins: num(s.wins), sinks: num(s.sinks), matches: num(s.matches), mvps: num(s.mvps), last: num(s.last) };
  }
  const history = (Array.isArray(raw.history) ? raw.history : []).slice(0, length).map(h => ({
    match: num(h?.match), mode: CUP_MODE_LABEL[h?.mode] ? h.mode : 'ffa', final: Boolean(h?.final), winner: String(h?.winner || '').slice(0, 24)
  }));
  const finished = played >= length;
  const cup = {
    v: 1,
    id: String(raw.id || '').slice(0, 16),
    length,
    rotation: raw.rotation === 'keep' ? 'keep' : 'mix',
    modes,
    played,
    standings,
    history,
    startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : now,
    updatedAt: raw.updatedAt,
    finished,
    champion: null
  };
  if (finished) {
    const top = cupTable(cup)[0];
    cup.champion = top ? { key: top.key, name: top.name, pts: top.pts } : null;
  }
  return cup;
}

const pad = (s, n) => {
  const str = String(s);
  return str.length >= n ? str.slice(0, n) : str + ' '.repeat(n - str.length);
};
const padL = (s, n) => {
  const str = String(s);
  return str.length >= n ? str : ' '.repeat(n - str.length) + str;
};

// Discord'a yapıştırılacak puan tablosu
export function cupDiscordText(cup) {
  if (!cup) return '';
  const rows = cupTable(cup);
  const out = [];
  out.push(cup.finished
    ? `**🏆 DERİN AV KUPASI — ŞAMPİYON: ${cup.champion?.name || '?'}** 👑 (${cup.champion?.pts || 0} puan)`
    : `**🏆 DERİN AV KUPASI** · ${cup.played}/${cup.length} maç oynandı`);
  const nameW = Math.min(14, Math.max(6, ...rows.map(r => r.name.length)));
  out.push('```');
  out.push(`${pad('#', 3)}${pad('Oyuncu', nameW + 1)}${padL('Puan', 5)}${padL('G', 3)}${padL('Bat', 5)}${padL('MVP', 5)}`);
  rows.slice(0, 10).forEach((r, i) => {
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : '';
    out.push(`${pad(i + 1, 3)}${pad(r.name, nameW + 1)}${padL(r.pts, 5)}${padL(r.wins, 3)}${padL(r.sinks, 5)}${padL(r.mvps, 5)} ${medal}`.trimEnd());
  });
  out.push('```');
  if (cup.history.length) {
    out.push(cup.history.map(h => `${h.final ? '🏁 Final' : `Maç ${h.match}`}: ${CUP_MODE_LABEL[h.mode] || h.mode}${h.winner ? ` → ${h.winner}` : ''}`).join('\n'));
  }
  if (!cup.finished) {
    const nm = cupNextMode(cup);
    out.push(`Sıradaki: ${isFinalNext(cup) ? '🏁 FİNAL (puanlar ×2) · ' : ''}${CUP_MODE_LABEL[nm] || nm}`);
  }
  return out.join('\n').slice(0, CUP.discordMax);
}
