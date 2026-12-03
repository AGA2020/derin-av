// 📈 KAPTAN SEVİYESİ, XP & GÜNLÜK GÖREVLER
// Tamamen tarayıcıda (localStorage) tutulur — sunucu gerekmez.
// Saf mantık: depolama ve tarih dışarıdan verilir, böylece Node testlerinde de çalışır.

import { WEEKLY_EVENTS, WEEKLY_EVENT_MAP, WEEKLY_BONUS_XP } from './data.js?v=15.1';

export const PROGRESS_KEY = 'derinav_progress_v1';
export const MAX_LEVEL = 50;
export const XP_CAP_PER_MATCH = 900;
export const DAILY_BONUS_XP = 200;
export const DAILY_QUEST_COUNT = 3;

// Seviye N → N+1 için gereken XP (L1: 250, L10: 700, L30: 1700 ...)
export function xpToNext(level) {
  return 250 + (Math.max(1, level) - 1) * 50;
}

export function levelInfo(totalXp) {
  let xp = Math.max(0, Math.floor(totalXp || 0));
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpToNext(level)) {
    xp -= xpToNext(level);
    level += 1;
  }
  const need = level >= MAX_LEVEL ? 0 : xpToNext(level);
  return { level, into: level >= MAX_LEVEL ? 0 : xp, need, pct: need > 0 ? xp / need : 1, maxed: level >= MAX_LEVEL };
}

// 🎖️ Denizci rütbeleri (seviyeyle açılır)
export const RANKS = [
  { level: 1, icon: '⚓', name: 'Miço' },
  { level: 3, icon: '🧹', name: 'Tayfa' },
  { level: 6, icon: '🪢', name: 'Gabyar' },
  { level: 10, icon: '🔔', name: 'Lostromo' },
  { level: 15, icon: '🧭', name: 'Serdümen' },
  { level: 20, icon: '🎖️', name: 'İkinci Kaptan' },
  { level: 25, icon: '⛵', name: 'Kaptan' },
  { level: 35, icon: '🔱', name: 'Amiral' },
  { level: 50, icon: '🌊', name: 'Deniz Efsanesi' }
];

export function rankFor(level) {
  let r = RANKS[0];
  for (const rk of RANKS) if (level >= rk.level) r = rk;
  return r;
}

// 🎯 Günlük görev havuzu — `key`, maç sonu istatistik paketindeki alan adıdır.
export const DAILY_QUESTS = [
  { id: 'play3', icon: '⛵', text: '3 maç oyna', key: 'matches', target: 3, xp: 150 },
  { id: 'win1', icon: '🏆', text: '1 maç kazan', key: 'wins', target: 1, xp: 150 },
  { id: 'win2', icon: '🏆', text: '2 maç kazan', key: 'wins', target: 2, xp: 230 },
  { id: 'sink4', icon: '🌊', text: 'Toplam 4 rakip batır', key: 'sinks', target: 4, xp: 170 },
  { id: 'sink8', icon: '💀', text: 'Toplam 8 rakip batır', key: 'sinks', target: 8, xp: 250 },
  { id: 'dmg600', icon: '💥', text: 'Toplam 600 hasar ver', key: 'damage', target: 600, xp: 160 },
  { id: 'dmg1500', icon: '💥', text: 'Toplam 1500 hasar ver', key: 'damage', target: 1500, xp: 240 },
  { id: 'ambush2', icon: '🦈', text: '2 Sürpriz Çıkış isabeti yap', key: 'ambushes', target: 2, xp: 180 },
  { id: 'rescue1', icon: '🛟', text: '1 takım arkadaşını kurtar', key: 'rescues', target: 1, xp: 170 },
  { id: 'barrel2', icon: '🧨', text: '2 barut fıçısı patlat', key: 'barrels', target: 2, xp: 150 },
  { id: 'chest4', icon: '📦', text: '4 deniz sandığı topla', key: 'powerups', target: 4, xp: 140 },
  { id: 'survive4', icon: '👻', text: '4 turu hayatta bitir', key: 'survived', target: 4, xp: 160 },
  { id: 'prey3', icon: '🐟', text: 'Av olarak 3 turu hayatta bitir', key: 'preySurvived', target: 3, xp: 200 },
  { id: 'rounds5', icon: '🎯', text: '5 tur kazan', key: 'roundsWon', target: 5, xp: 180 },
  { id: 'mvp1', icon: '👑', text: '1 kez maçın MVP\'si ol', key: 'mvps', target: 1, xp: 200 },
  { id: 'online1', icon: '🌐', text: 'Gerçek bir oyuncuyla 1 online maç oyna', key: 'onlineMatches', target: 1, xp: 220 }
];
export const DAILY_QUEST_MAP = Object.fromEntries(DAILY_QUESTS.map(q => [q.id, q]));

export function dayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Yerel gece yarısına kalan süre (ms)
export function msUntilReset(date = new Date()) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);
  return Math.max(0, next.getTime() - date.getTime());
}

// 🗓️ HAFTALIK ETKİNLİK — hafta Pazartesi 00:00'da (yerel saat) başlar
export function weekStartKey(date = new Date()) {
  const back = (date.getDay() + 6) % 7; // Pazartesi = 0
  return dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - back));
}

export function weekKeyFromDay(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
  if (!m) return weekStartKey();
  return weekStartKey(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

// 1970-01-05 (ilk Pazartesi) ile bu hafta arasındaki hafta sayısı (yaz saatinden etkilenmez)
export function weekIndex(weekKey) {
  const [y, mo, d] = String(weekKey).split('-').map(Number);
  const days = Math.round(Date.UTC(y, mo - 1, d) / 86400000);
  return Math.floor((days - 4) / 7);
}

export function weeklyEventFor(weekKey) {
  const n = WEEKLY_EVENTS.length;
  return WEEKLY_EVENTS[((weekIndex(weekKey) % n) + n) % n];
}

// Lobi / maç etiketi: hangi haftanın hangi etkinliği (eski haftanın etiketi sayılmaz)
export function weeklyTag(weekKey) {
  return `${weekKey}:${weeklyEventFor(weekKey).id}`;
}

export function msUntilWeekReset(date = new Date()) {
  const back = (date.getDay() + 6) % 7;
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() - back + 7, 0, 0, 0, 0);
  return Math.max(0, next.getTime() - date.getTime());
}

function freshWeekly(week) {
  const ev = weeklyEventFor(week);
  return { week, eventId: ev.id, quests: ev.quests.map(q => ({ id: q.id, progress: 0, done: false })), bonusClaimed: false };
}

function normalizeWeekly(w, week) {
  const ev = weeklyEventFor(week);
  const valid = w && w.week === week && w.eventId === ev.id && Array.isArray(w.quests) &&
    w.quests.length === ev.quests.length && w.quests.every((q, i) => q && q.id === ev.quests[i].id);
  if (!valid) return freshWeekly(week);
  return {
    week,
    eventId: ev.id,
    quests: w.quests.map((q, i) => ({
      id: q.id,
      progress: Math.max(0, Math.min(ev.quests[i].target, Number(q.progress) || 0)),
      done: Boolean(q.done)
    })),
    bonusClaimed: Boolean(w.bonusClaimed)
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Aynı günde herkese aynı 3 görev gelir (arkadaşlarla ortak hedef) — her biri farklı istatistikten.
export function pickDailyQuests(day, count = DAILY_QUEST_COUNT) {
  const rnd = seededRandom(hashStr(`derinav-daily-${day}`));
  const pool = [...DAILY_QUESTS];
  const out = [];
  const usedKeys = new Set();
  while (out.length < count && pool.length) {
    const i = Math.floor(rnd() * pool.length);
    const [q] = pool.splice(i, 1);
    if (usedKeys.has(q.key)) continue;
    usedKeys.add(q.key);
    out.push(q.id);
  }
  return out;
}

function freshDaily(day) {
  return {
    day,
    quests: pickDailyQuests(day).map(id => ({ id, progress: 0, done: false })),
    rerolled: false,
    bonusClaimed: false
  };
}

export function defaultProgress(day) {
  return { xp: 0, matches: 0, lastMatchKey: '', tutorialDone: false, daily: freshDaily(day), weekly: freshWeekly(weekKeyFromDay(day)), eventSkins: [] };
}

// Bozuk / eski kayıtları tolere eder ve günü değiştiyse görevleri yeniler.
export function normalizeProgress(raw, day) {
  const p = (raw && typeof raw === 'object') ? raw : {};
  const out = {
    xp: Math.max(0, Math.floor(Number(p.xp) || 0)),
    matches: Math.max(0, Math.floor(Number(p.matches) || 0)),
    lastMatchKey: typeof p.lastMatchKey === 'string' ? p.lastMatchKey : '',
    tutorialDone: Boolean(p.tutorialDone), // 🎓 İlk Dalış öğreticisi bitti mi (mezuniyet XP'si bir kez)
    daily: null,
    weekly: normalizeWeekly(p.weekly, weekKeyFromDay(day)), // 🗓️ bu haftanın etkinlik görevleri
    eventSkins: Array.isArray(p.eventSkins) ? [...new Set(p.eventSkins.filter(id => WEEKLY_EVENT_MAP[id]))] : [] // kalıcı etkinlik kıyafetleri
  };
  const d = p.daily;
  const valid = d && d.day === day && Array.isArray(d.quests) &&
    d.quests.length === DAILY_QUEST_COUNT && d.quests.every(q => q && DAILY_QUEST_MAP[q.id]);
  out.daily = valid
    ? {
        day,
        quests: d.quests.map(q => ({
          id: q.id,
          progress: Math.max(0, Math.min(DAILY_QUEST_MAP[q.id].target, Number(q.progress) || 0)),
          done: Boolean(q.done)
        })),
        rerolled: Boolean(d.rerolled),
        bonusClaimed: Boolean(d.bonusClaimed)
      }
    : freshDaily(day);
  return out;
}

export function loadProgress(storage, day = dayKey()) {
  let raw = null;
  try { raw = JSON.parse(storage?.getItem(PROGRESS_KEY) || 'null'); } catch (_) {}
  return normalizeProgress(raw, day);
}

export function saveProgress(storage, prog) {
  try { storage?.setItem(PROGRESS_KEY, JSON.stringify(prog)); } catch (_) {}
}

// Maç sonu XP dökümü. `m`: { won, sinks, damage, ambushes, rescues, barrels, powerups, survived, roundsWon, mvp, online }
export function computeMatchXp(m) {
  const lines = [];
  const add = (label, xp) => { if (xp > 0) lines.push({ label, xp: Math.round(xp) }); };
  add('⛵ Maç tamamlandı', 60);
  if (m.won) add('🏆 Galibiyet', 80);
  add(`🌊 Batırma ×${m.sinks || 0}`, (m.sinks || 0) * 25);
  add(`🎯 Kazanılan tur ×${m.roundsWon || 0}`, (m.roundsWon || 0) * 15);
  add(`👻 Hayatta kalınan tur ×${m.survived || 0}`, (m.survived || 0) * 10);
  add(`🛟 Kurtarma ×${m.rescues || 0}`, (m.rescues || 0) * 30);
  add(`🦈 Sürpriz Çıkış ×${m.ambushes || 0}`, (m.ambushes || 0) * 15);
  add(`🧨 Fıçı ×${m.barrels || 0}`, (m.barrels || 0) * 8);
  add(`📦 Sandık ×${m.powerups || 0}`, (m.powerups || 0) * 4);
  add('💥 Hasar', Math.min(120, Math.floor((m.damage || 0) / 15)));
  if (m.mvp) add('👑 MVP', 50);
  let total = lines.reduce((a, l) => a + l.xp, 0);
  if (m.online) {
    const bonus = Math.round(total * 0.25);
    add('🌐 Online maç bonusu (+%25)', bonus);
    total += bonus;
  }
  if (total > XP_CAP_PER_MATCH) {
    lines.push({ label: '⚖️ Maç başı üst sınır', xp: XP_CAP_PER_MATCH - total });
    total = XP_CAP_PER_MATCH;
  }
  return { total, lines };
}

// Görev ilerlemesi için maç başına sayılacak değerler
export function questDeltas(m) {
  return {
    matches: 1,
    wins: m.won ? 1 : 0,
    sinks: m.sinks || 0,
    damage: m.damage || 0,
    ambushes: m.ambushes || 0,
    rescues: m.rescues || 0,
    barrels: m.barrels || 0,
    powerups: m.powerups || 0,
    survived: m.survived || 0,
    preySurvived: m.preySurvived || 0,
    roundsWon: m.roundsWon || 0,
    mvps: m.mvp ? 1 : 0,
    onlineMatches: m.online ? 1 : 0
  };
}

// Maçı ilerlemeye işler (prog yerinde değişir). Aynı maç iki kez sayılmaz.
export function applyMatch(prog, m, matchKey = '') {
  if (matchKey && prog.lastMatchKey === matchKey) return null;
  prog.lastMatchKey = matchKey;
  const before = levelInfo(prog.xp);
  const matchXp = computeMatchXp(m);
  const deltas = questDeltas(m);
  const completed = [];
  for (const q of prog.daily.quests) {
    if (q.done) continue;
    const def = DAILY_QUEST_MAP[q.id];
    q.progress = Math.min(def.target, q.progress + (deltas[def.key] || 0));
    if (q.progress >= def.target) {
      q.done = true;
      completed.push({ id: def.id, icon: def.icon, text: def.text, xp: def.xp });
    }
  }
  const questXp = completed.reduce((a, c) => a + c.xp, 0);
  let bonusXp = 0;
  if (!prog.daily.bonusClaimed && prog.daily.quests.every(q => q.done)) {
    prog.daily.bonusClaimed = true;
    bonusXp = DAILY_BONUS_XP;
  }

  // 🗓️ Haftalık etkinlik görevleri: sadece bu haftanın etkinlik ayarlarıyla oynanan maçlar sayılır
  const weeklyCompleted = [];
  let weeklyBonusXp = 0;
  let newEventSkin = null;
  const w = prog.weekly;
  const weeklyCounted = Boolean(w && m.eventTag && m.eventTag === weeklyTag(w.week));
  if (weeklyCounted) {
    const ev = WEEKLY_EVENT_MAP[w.eventId];
    w.quests.forEach((q, i) => {
      if (q.done) return;
      const def = ev.quests[i];
      q.progress = Math.min(def.target, q.progress + (deltas[def.key] || 0));
      if (q.progress >= def.target) {
        q.done = true;
        weeklyCompleted.push({ id: def.id, icon: def.icon, text: def.text, xp: def.xp });
      }
    });
    if (!w.bonusClaimed && w.quests.every(q => q.done)) {
      w.bonusClaimed = true;
      weeklyBonusXp = WEEKLY_BONUS_XP;
      if (!Array.isArray(prog.eventSkins)) prog.eventSkins = [];
      if (!prog.eventSkins.includes(ev.id)) {
        prog.eventSkins.push(ev.id);
        newEventSkin = ev.skin;
      }
    }
  }
  const weeklyXp = weeklyCompleted.reduce((a, c) => a + c.xp, 0) + weeklyBonusXp;
  const gained = matchXp.total + questXp + bonusXp + weeklyXp;
  prog.xp += gained;
  prog.matches += 1;
  const after = levelInfo(prog.xp);
  return {
    gained,
    matchXp,
    completed,
    bonusXp,
    weeklyCounted,
    weeklyCompleted,
    weeklyBonusXp,
    newEventSkin,
    before,
    after,
    leveledUp: after.level > before.level
  };
}

// Günde 1 kez, bitmemiş bir görevi başka bir görevle değiştir.
export function rerollQuest(prog, questId) {
  const d = prog.daily;
  if (d.rerolled) return false;
  const idx = d.quests.findIndex(q => q.id === questId);
  if (idx < 0 || d.quests[idx].done) return false;
  // Farklı türde görev gelsin (aynı görevin kolay sürümü değil)
  const usedKeys = new Set(d.quests.map(q => DAILY_QUEST_MAP[q.id].key));
  const usedIds = new Set(d.quests.map(q => q.id));
  const options = DAILY_QUESTS.filter(q => !usedIds.has(q.id) && !usedKeys.has(q.key));
  if (!options.length) return false;
  const rnd = seededRandom(hashStr(`derinav-reroll-${d.day}-${questId}`));
  const pick = options[Math.floor(rnd() * options.length)];
  d.quests[idx] = { id: pick.id, progress: 0, done: false };
  d.rerolled = true;
  return true;
}
