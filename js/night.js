// 📊 GECE ÖZETİ & RAKİPLİK — aynı akşam oynanan maçlar boyunca biriken tablo
// Kurucu (sim) tutar ve paketlerle dağıtır; tarayıcıda saklanır (sayfa yenilense de o gece kalır).
// Oyuncular isimle eşlenir (misafir yeniden bağlanınca kimliği değişse de satırı aynı kalır).
// Saf mantık: DOM yok → Node testlerinde çalışır.

export const NIGHT = {
  keepMs: 10 * 3600 * 1000, // son maçtan bu kadar sonra yeni gece başlar
  maxMoments: 20,
  maxPlayers: 24,
  discordMax: 1900 // Discord mesaj sınırı 2000
};

export function nightKey(name, bot) {
  return `${bot ? 'b' : 'h'}:${String(name || '?').slice(0, 24)}`;
}

export function emptyNight(now = Date.now()) {
  return { v: 1, startedAt: now, updatedAt: now, matches: 0, players: {}, vs: {}, moments: [] };
}

const num = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

// Kayıttan / ağdan gelen veriyi doğrula; bayatsa (ya da bozuksa) boş gece
export function normalizeNight(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return emptyNight(now);
  if (!Number.isFinite(raw.updatedAt) || now - raw.updatedAt > NIGHT.keepMs || raw.updatedAt > now + 60000) return emptyNight(now);
  const n = emptyNight(Number.isFinite(raw.startedAt) ? raw.startedAt : now);
  n.updatedAt = raw.updatedAt;
  n.matches = num(raw.matches);
  for (const [k, p] of Object.entries(raw.players || {}).slice(0, NIGHT.maxPlayers)) {
    if (!/^[hb]:/.test(k) || !p || typeof p !== 'object') continue;
    n.players[k] = {
      name: String(p.name || k.slice(2)).slice(0, 24),
      bot: k.startsWith('b:'),
      matches: num(p.matches),
      wins: num(p.wins),
      roundsWon: num(p.roundsWon),
      sinks: num(p.sinks),
      deaths: num(p.deaths),
      damage: num(p.damage),
      rescues: num(p.rescues),
      bestStreak: num(p.bestStreak)
    };
  }
  for (const [k, c] of Object.entries(raw.vs || {})) {
    const [a, b] = k.split('>');
    if (n.players[a] && n.players[b] && num(c)) n.vs[k] = num(c);
  }
  n.moments = (Array.isArray(raw.moments) ? raw.moments : [])
    .filter(m => m && m.title)
    .slice(-NIGHT.maxMoments)
    .map(m => ({ match: num(m.match), title: String(m.title).slice(0, 48), name: String(m.name || '').slice(0, 24) }));
  return n;
}

// Bir maç bittiğinde ekle.
// match: { players: [{ name, bot, won, sinks, deaths, damage, rescues, roundsWon, bestStreak }],
//          vs: { 'killerKey>victimKey': n }, moment: { title, name } | null }
export function commitMatch(night, match, now = Date.now()) {
  if (!night || !match) return night;
  night.matches += 1;
  night.updatedAt = now;
  for (const p of match.players || []) {
    const k = nightKey(p.name, p.bot);
    if (!night.players[k]) {
      if (Object.keys(night.players).length >= NIGHT.maxPlayers) continue;
      night.players[k] = { name: String(p.name || '?').slice(0, 24), bot: Boolean(p.bot), matches: 0, wins: 0, roundsWon: 0, sinks: 0, deaths: 0, damage: 0, rescues: 0, bestStreak: 0 };
    }
    const r = night.players[k];
    r.matches += 1;
    if (p.won) r.wins += 1;
    r.roundsWon += num(p.roundsWon);
    r.sinks += num(p.sinks);
    r.deaths += num(p.deaths);
    r.damage += num(p.damage);
    r.rescues += num(p.rescues);
    r.bestStreak = Math.max(r.bestStreak, num(p.bestStreak));
  }
  for (const [k, c] of Object.entries(match.vs || {})) {
    const [a, b] = k.split('>');
    if (night.players[a] && night.players[b] && a !== b && num(c)) night.vs[k] = (night.vs[k] || 0) + num(c);
  }
  if (match.moment?.title) {
    night.moments.push({ match: night.matches, title: String(match.moment.title).slice(0, 48), name: String(match.moment.name || '').slice(0, 24) });
    if (night.moments.length > NIGHT.maxMoments) night.moments.shift();
  }
  return night;
}

// Sıralı tablo: galibiyet, sonra batırma, sonra az batma
export function nightTable(night) {
  return Object.entries(night?.players || {})
    .map(([key, p]) => ({ key, ...p }))
    .sort((a, b) => b.wins - a.wins || b.sinks - a.sinks || a.deaths - b.deaths || a.name.localeCompare(b.name));
}

function hasHumanRivals(night) {
  return Object.keys(night?.players || {}).filter(k => k.startsWith('h:')).length >= 2;
}

// İkili rekabetler (en kızışan önce). humansOnly verilmezse: 2+ gerçek oyuncu varsa sadece onlar
export function rivalries(night, humansOnly = hasHumanRivals(night)) {
  const pairs = new Map();
  for (const [k, c] of Object.entries(night?.vs || {})) {
    const [a, b] = k.split('>');
    if (humansOnly && (!a.startsWith('h:') || !b.startsWith('h:'))) continue;
    const id = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (!pairs.has(id)) {
      const [x, y] = id.split('|');
      pairs.set(id, { a: x, b: y, ab: 0, ba: 0 });
    }
    const pr = pairs.get(id);
    if (a === pr.a) pr.ab += c;
    else pr.ba += c;
  }
  return [...pairs.values()]
    .map(pr => {
      // Önde olan solda
      const flip = pr.ba > pr.ab;
      const left = flip ? pr.b : pr.a;
      const right = flip ? pr.a : pr.b;
      return {
        a: left,
        b: right,
        aName: night.players[left]?.name || left.slice(2),
        bName: night.players[right]?.name || right.slice(2),
        ab: flip ? pr.ba : pr.ab,
        ba: flip ? pr.ab : pr.ba,
        total: pr.ab + pr.ba
      };
    })
    .sort((x, y) => y.total - x.total || Math.abs(y.ab - y.ba) - Math.abs(x.ab - x.ba) || x.aName.localeCompare(y.aName));
}

// Seni en çok batıran (baş belan) ve en çok batırdığın (kurbanın)
export function nemesisOf(night, key) {
  let nem = null;
  let vic = null;
  for (const [k, c] of Object.entries(night?.vs || {})) {
    const [a, b] = k.split('>');
    if (b === key && (!nem || c > nem.n)) nem = { key: a, name: night.players[a]?.name || a.slice(2), n: c };
    if (a === key && (!vic || c > vic.n)) vic = { key: b, name: night.players[b]?.name || b.slice(2), n: c };
  }
  return { nemesis: nem, victim: vic };
}

const pad = (s, n) => {
  const str = String(s);
  return str.length >= n ? str.slice(0, n) : str + ' '.repeat(n - str.length);
};
const padL = (s, n) => {
  const str = String(s);
  return str.length >= n ? str : ' '.repeat(n - str.length) + str;
};

// Discord'a yapıştırılacak metin (kod bloğunda hizalı tablo; 2000 karakter sınırı)
export function nightDiscordText(night, now = Date.now()) {
  if (!night || !night.matches) return '';
  const rows = nightTable(night);
  const hh = (t) => {
    const d = new Date(t);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  const build = (maxRows, maxRiv, maxMom) => {
    const out = [];
    out.push(`**🌊 DERİN AV — GECE ÖZETİ** · ${night.matches} maç · ${hh(night.startedAt)}–${hh(night.updatedAt || now)}`);
    const nameW = Math.min(14, Math.max(6, ...rows.slice(0, maxRows).map(r => r.name.length)));
    out.push('```');
    out.push(`${pad('#', 3)}${pad('Oyuncu', nameW + 1)}${padL('Maç', 4)}${padL('G', 4)}${padL('Bat', 5)}${padL('Öl', 4)}${padL('Hasar', 7)}${padL('Seri', 5)}`);
    rows.slice(0, maxRows).forEach((r, i) => {
      out.push(`${pad(i + 1, 3)}${pad(r.name, nameW + 1)}${padL(r.matches, 4)}${padL(r.wins, 4)}${padL(r.sinks, 5)}${padL(r.deaths, 4)}${padL(r.damage, 7)}${padL(r.bestStreak, 5)}`);
    });
    if (rows.length > maxRows) out.push(`… +${rows.length - maxRows} oyuncu`);
    out.push('```');
    const riv = rivalries(night).slice(0, maxRiv);
    if (riv.length) {
      out.push('**⚔️ Rakiplik** (kim kimi batırdı)');
      for (const r of riv) out.push(`${r.aName} **${r.ab}** – **${r.ba}** ${r.bName}`);
    }
    const moms = night.moments.slice(-maxMom);
    if (moms.length) {
      out.push('**🎬 Gecenin anları**');
      for (const m of moms) out.push(`Maç ${m.match}: ${m.title}${m.name ? ` — ${m.name}` : ''}`);
    }
    return out.join('\n');
  };
  let txt = build(10, 5, 6);
  if (txt.length > NIGHT.discordMax) txt = build(8, 3, 3);
  if (txt.length > NIGHT.discordMax) txt = build(6, 2, 0);
  return txt.slice(0, NIGHT.discordMax);
}
