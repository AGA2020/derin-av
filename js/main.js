// DERİN AV — Main Controller (Web Worker Host Loop for Alt-Tab Safety, Client-Side Prediction for Zero-Lag Feel)

import {
  GAME_VERSION,
  CHANGELOG,
  ROUND_EVENT_MAP,
  BOAT_SKINS,
  ACHIEVEMENTS,
  ACHIEVEMENT_MAP,
  SKILL_TREE,
  SKILL_NODE_MAP,
  WORLD_W,
  WORLD_H,
  CHARACTERS,
  CHAR_MAP,
  HUNTER_ITEMS,
  PREY_ITEMS,
  FFA_ITEMS,
  ALL_ITEMS,
  SEA_MAPS,
  FLIGHT,
  getActiveCombo,
  getComboPartners,
  isMapAllowed,
  allowedMapIndices,
  WEEKLY_EVENT_MAP,
  WEEKLY_BONUS_XP,
  weeklyEventSettings,
  weeklySettingsMatch
} from './data.js?v=15.0';
import { sfx } from './audio.js?v=15.0';
import { NetClient, generateRoomCode, fetchCloudTelemetry, checkRoomAlive, paceSend, STATE_SEND_MS, LOBBY_STATE_SEND_MS } from './net.js?v=15.0';
import { GameSim } from './sim.js?v=15.0';
import { SeaRenderer } from './render.js?v=15.0';
import { Predictor, estimateMaxSpeed } from './predict.js?v=15.0';
import { SnapshotInterpolator } from './interp.js?v=15.0';
import { mountWorldChart, updateWorldChart, buildVoyageSvg, playVoyage, placeName, seaMiles, krokiSvg } from './worldmap.js?v=15.0';
import {
  loadProgress,
  saveProgress,
  levelInfo,
  rankFor,
  RANKS,
  MAX_LEVEL,
  DAILY_QUEST_MAP,
  DAILY_BONUS_XP,
  applyMatch,
  rerollQuest,
  dayKey,
  msUntilReset,
  weekStartKey,
  weeklyEventFor,
  weeklyTag,
  msUntilWeekReset
} from './progress.js?v=15.0';
import {
  FrameStats,
  PingStats,
  grade,
  diagnose,
  emptyNetAgg,
  addGuestSample,
  addHostSample,
  mergeNetAgg,
  AutoQuality
} from './netstats.js?v=15.0';
import {
  TutorialRunner,
  TUTORIAL_STEPS,
  TUTORIAL_XP,
  TUTORIAL_ACH,
  TIPS,
  matchHint,
  pickTip,
  loadSeenTips,
  saveSeenTips,
  claimTutorialReward
} from './tutorial.js?v=15.0';
import { KillcamRecorder, KillcamPlayer, planKillcam, KILLCAM } from './killcam.js?v=15.0';
import { MomentCollector } from './potg.js?v=15.0';
import { ClipRecorder, clipSupported, clipFileName } from './cliprec.js?v=15.0';
import { nightTable, rivalries, nemesisOf, nightDiscordText, nightKey } from './night.js?v=15.0';
import { shouldSpectate, pickSpectateTarget, cycleSpectate, spectateCandidates, SPECTATE } from './spectate.js?v=15.0';
import { PRESENCE, REJOIN, PeerPresence, saveRejoin, loadRejoin, isIdBusyElsewhere } from './rejoin.js?v=15.0';
import { encodeRules, decodeRules, rulesSummary, ruleShareText, normalizeFavs, addFav, removeFav, RULE_FAVS_MAX } from './rulecode.js?v=15.0';
import { teamOdds } from './balance.js?v=15.0';
import { cupTable, cupModes, cupNextMode, isFinalNext, cupDiscordText, CUP_MODE_LABEL } from './cup.js?v=15.0';

import { localStore } from './storage.js?v=15.0';

// Misafir (client) kendi teknesi için tahmin + sunucu uzlaştırması. seq sayacı oturum boyu korunur.
const predictor = new Predictor();
// Misafir: diğer oyuncular / mermiler host zamanında biraz geriden, ara değerlenerek çizilir.
const interp = new SnapshotInterpolator();

const $ = (id) => document.getElementById(id);

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// Inline Web Worker timer: tarayıcı sekmesi arka plana atılsa / Alt+Tab yapılsa bile
// host simülasyonunu 60Hz'de DURMADAN çalıştırır!
function createBackgroundTicker(intervalMs, onTick) {
  try {
    const code = `setInterval(() => postMessage(Date.now()), ${intervalMs});`;
    const blob = new Blob([code], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);
    worker.onmessage = (e) => onTick(e.data);
    return {
      stop() {
        worker.terminate();
        URL.revokeObjectURL(url);
      }
    };
  } catch (_) {
    const id = setInterval(() => onTick(Date.now()), intervalMs);
    return { stop() { clearInterval(id); } };
  }
}

// 🎯 Gerçek 3D (TPS) ayar yardımcıları
const TPS_DIST_ORDER = ['yakin', 'normal', 'genis'];
const TPS_DIST_LABEL = { yakin: '🔍 Yakın', normal: '🎥 Normal', genis: '🔭 Geniş' };
function readTpsSens() {
  const v = parseFloat(localStore.getItem('derinav_tps_sens'));
  return Number.isFinite(v) ? Math.max(0.4, Math.min(2.2, v)) : 1;
}

const app = {
  mode: 'menu', // menu | host | client | offline
  myName: localStore.getItem('derinav_name') || '',
  mySkin: localStore.getItem('derinav_skin') || 'auto',
  myId: null,
  roomCode: null,
  net: null,
  sim: null,
  hostTicker: null,
  lastSimNow: Date.now(),
  lobbyState: null,
  liveState: null,
  renderer: null,
  renderer3d: null,
  loading3d: false,
  viewMode: '3d', // 2D yalnızca WebGL açılmayan cihazlarda otomatik yedektir
  camStyle: localStore.getItem('derinav_cam_style') === '2.5d'
    ? '2.5d'
    : (localStore.getItem('derinav_cam_style') === 'tps' ? 'tps' : (window.innerWidth < 760 ? '2.5d' : 'tps')), // Varsayılan: Masaüstünde Gerçek 3D (TPS)!
  tpsYaw: 0,
  tpsPitch: 0.18,
  // 🎯 Gerçek 3D (TPS) oyuncu ayarları: fare hassasiyeti, nişan yardımı, kamera mesafesi
  tpsSens: readTpsSens(),
  tpsAssist: localStore.getItem('derinav_tps_assist') !== '0',
  tpsDist: TPS_DIST_ORDER.includes(localStore.getItem('derinav_tps_dist')) ? localStore.getItem('derinav_tps_dist') : 'normal',
  gfxQuality: ['low', 'medium', 'ultra'].includes(localStore.getItem('derinav_gfx_quality'))
    ? localStore.getItem('derinav_gfx_quality')
    : (window.innerWidth < 760 ? 'medium' : 'ultra'),
  keys: new Set(),
  mouseX: 0,
  mouseY: 0,
  localAim: 0,
  // Client-side prediction state (istemci lagını sıfırlar!)
  pred: null, // { x, y, vx, vy, round }
  lastSentMoveKey: '',
  draftPicks: [],
  draftFilter: 'all',
  draftRoundSeen: -1,
  lastBroadcast: 0,
  nextStateAt: 0, // host: bir sonraki 'state' yayınının zamanı (paceSend)
  lastInputSend: 0,
  lastLobbyPing: 0,
  hudCache: {},
  matchRecordedKey: '',
  verClicks: 0,
  verClickTimer: null,
  joinTimeout: null,
  lastHostPacketAt: 0,
  bootCurtain: true, // 🌊 açılış perdesi: 3D sahne hazır olana kadar menü arkası sade deniz
  bootWarmFrames: 0,
  presence: new PeerPresence(), // 🔌 host: misafirlerin son duyulma zamanı
  presenceCheckAt: 0,
  autoRejoinTries: 0, // misafir: kurucu sessizleşince kendiliğinden geri bağlanma denemesi
  pingMs: null,
  lastPingSent: 0,
  exitArmTimer: null,
  touchMove: { mx: 0, my: 0 },
  touchAimMode: false,
  touchAimActive: false,
  lastTouchAt: 0,
  touchJoy: null,
  lobbyPickerOpen: false,
  lobbyPickerSlot: 0,
  tutorial: null, // 🎓 İlk Dalış öğreticisi (TutorialRunner) — sadece çevrimdışı
  tutView: '', // panel en son hangi içerikle çizildi
  tipSeen: null, // 💡 görülen ilk kez ipuçları (Set)
  tipNextAt: 0,
  tipCheckAt: 0,
  kcRec: new KillcamRecorder(), // 🎥 son ~6 sn'lik oyun paketleri
  kc: null, // aktif killcam tekrarı { player, totalMs, elapsed }
  potgCol: new MomentCollector(), // 🏆 Maçın Anı klipleri
  potg: null, // aktif Maçın Anı tekrarı { player, totalMs, elapsed, pick }
  potgAutoKey: '', // bu maç sonu için otomatik tekrar gösterildi mi
  spec: null, // 👁️ seyirci modu { id } — izlenen oyuncu
  clipRec: null, // 🎬 aktif klip kaydı (ClipRecorder)
  specDeadAt: 0, // batış anı (seyirciye geçiş gecikmesi için)
  kcPendingAt: 0,
  kcPrevAlive: null,
  kcEnabled: true
};

// ============================================================
// 📊 KİŞİSEL KARİYER & 🔒 GİZLİ DENGE TELEMETRİ LOGU
// ============================================================

const CAREER_KEY = 'derinav_career_v1';
const ACH_KEY = 'derinav_ach_v1';
const TELEM_KEY = 'derinav_telemetry_pvp_v2'; // ☁️ Sadece online PvP (≥2 gerçek oyuncu) — buluta gider
const TELEM_SOLO_KEY = 'derinav_telemetry_solo_v2'; // 🤖 Solo/bot testleri — sadece bu tarayıcıda kalır
const HOST_UID_KEY = 'derinav_uid_v1';
const TELEM_PREFIX = 'derinav2v2/telemetry/aga2020/v4';

function getHostUid() {
  let uid = localStore.getItem(HOST_UID_KEY);
  if (!uid) {
    uid = 'u_' + Math.random().toString(36).slice(2, 10);
    localStore.setItem(HOST_UID_KEY, uid);
  }
  return uid;
}

function mergeTelemetryList(list) {
  const out = { version: GAME_VERSION, updatedAt: '', rounds: 0, roles: { hunterWins: 0, preyWins: 0, ffaRounds: 0 }, items: {}, chars: {}, maps: {}, skills: {} };
  for (const t of list) {
    if (!t || !t.items) continue;
    out.rounds += t.rounds || 0;
    if ((t.updatedAt || '') > out.updatedAt) out.updatedAt = t.updatedAt;
    out.roles.hunterWins += t.roles?.hunterWins || 0;
    out.roles.preyWins += t.roles?.preyWins || 0;
    out.roles.ffaRounds += t.roles?.ffaRounds || 0;
    for (const [k, v] of Object.entries(t.items || {})) {
      if (!out.items[k]) out.items[k] = { picks: 0, wins: 0 };
      out.items[k].picks += v.picks || 0;
      out.items[k].wins += v.wins || 0;
    }
    for (const [k, v] of Object.entries(t.chars || {})) {
      if (!out.chars[k]) out.chars[k] = { picks: 0, wins: 0 };
      out.chars[k].picks += v.picks || 0;
      out.chars[k].wins += v.wins || 0;
    }
    for (const [k, v] of Object.entries(t.maps || {})) {
      out.maps[k] = (out.maps[k] || 0) + (v || 0);
    }
    for (const [k, v] of Object.entries(t.skills || {})) {
      out.skills[k] = (out.skills[k] || 0) + (v || 0);
    }
    if (t.net) out.net = mergeNetAgg(out.net || emptyNetAgg(), t.net);
  }
  return out;
}

function loadCareer() {
  try {
    const raw = JSON.parse(localStore.getItem(CAREER_KEY) || 'null');
    if (raw && typeof raw === 'object') return raw;
  } catch (_) {}
  return { matches: 0, wins: 0, sinks: 0, damage: 0, bestDmg: 0, mvps: 0, ambushes: 0, rescues: 0, chars: {} };
}

function getUnlockedAchievements() {
  try {
    const arr = JSON.parse(localStore.getItem(ACH_KEY) || '[]');
    if (Array.isArray(arr)) return new Set(arr);
  } catch (_) {}
  return new Set();
}

function unlockAchievement(id, silent = false) {
  const def = ACHIEVEMENT_MAP[id];
  if (!def) return false;
  const set = getUnlockedAchievements();
  if (set.has(id)) return false;
  set.add(id);
  localStore.setItem(ACH_KEY, JSON.stringify([...set]));
  if (!silent) {
    sfx.play('win');
    showToast(`🏅 BAŞARIM AÇILDI: ${def.icon} ${def.name} (${def.reward})`);
  }
  if ($('screen-lobby')?.classList.contains('active')) renderLobby();
  return true;
}

function syncCareerAchievements(c, silent = false) {
  if (!c) return;
  if ((c.wins || 0) >= 1) unlockAchievement('first_win', silent);
  if ((c.wins || 0) >= 5) unlockAchievement('win_5', silent);
  if ((c.sinks || 0) >= 10) unlockAchievement('sinks_10', silent);
  if ((c.sinks || 0) >= 50) unlockAchievement('sinks_50', silent);
  if ((c.ambushes || 0) >= 5) unlockAchievement('ambush_king', silent);
  if ((c.rescues || 0) >= 3) unlockAchievement('rescue_hero', silent);
}

function recordCareerMatch(st, awards) {
  const key = `${app.roomCode}_${st.round}_${st.scores?.A}_${st.scores?.B}_${st.matchWinnerTeam}`;
  if (app.matchRecordedKey === key) return;
  app.matchRecordedKey = key;

  const meStat = awards.find(a => a.id === app.myId);
  if (!meStat) return;
  const c = loadCareer();
  c.matches += 1;
  const iWon = (st.mode === 'ffa' || st.mode === 'crown') ? st.matchWinnerTeam === app.myId : meStat.team === st.matchWinnerTeam;
  if (iWon) c.wins += 1;
  c.sinks += meStat.sinks || 0;
  c.damage += meStat.damage || 0;
  c.bestDmg = Math.max(c.bestDmg || 0, meStat.damage || 0);
  if (awards[0]?.id === app.myId) c.mvps += 1;
  c.ambushes += meStat.ambushes || 0;
  c.rescues += meStat.rescues || 0;
  c.chars = c.chars || {};
  c.chars[meStat.charId] = (c.chars[meStat.charId] || 0) + 1;
  localStore.setItem(CAREER_KEY, JSON.stringify(c));
  syncCareerAchievements(c, false);

  const humans = (st.players || []).filter(p => !p.isBot).length;
  app.lastXpResult = recordProgressMatch({
    won: iWon,
    sinks: meStat.sinks || 0,
    damage: meStat.damage || 0,
    ambushes: meStat.ambushes || 0,
    rescues: meStat.rescues || 0,
    barrels: meStat.barrels || 0,
    powerups: meStat.powerups || 0,
    survived: meStat.survived || 0,
    preySurvived: meStat.preySurvived || 0,
    roundsWon: meStat.roundsWon || 0,
    mvp: awards[0]?.id === app.myId,
    online: (app.mode === 'host' || app.mode === 'client') && humans >= 2,
    eventTag: st.eventTag || null // 🗓️ haftalık etkinlik maçı mı
  }, `${key}@${Date.now()}`); // aynı maçın 2. kez sayılmasını yukarıdaki matchRecordedKey kilidi önler
}

// ============================================================
// 📈 KAPTAN SEVİYESİ, XP & GÜNLÜK GÖREVLER (tarayıcıda kalıcı)
// ============================================================

function getProgress() {
  return loadProgress(localStore, dayKey());
}

function getMyLevel() {
  return levelInfo(getProgress().xp).level;
}

function isSkinLocked(sk, unlockedAch, lvl) {
  if (sk.lockedBy && !unlockedAch.has(sk.lockedBy)) return true;
  if (sk.lockedByLevel && lvl < sk.lockedByLevel) return true;
  if (sk.lockedByEvent && !getProgress().eventSkins.includes(sk.lockedByEvent)) return true;
  return false;
}

function skinLockText(sk) {
  if (sk.lockedByLevel) return `Kaptan Seviyesi ${sk.lockedByLevel} gerekir`;
  if (sk.lockedByEvent) {
    const ev = WEEKLY_EVENT_MAP[sk.lockedByEvent];
    return ev ? `🗓️ ${ev.icon} ${ev.name} haftalık etkinliğinin 3 görevini bitir` : 'Etkinlik ödülü';
  }
  const req = sk.lockedBy ? ACHIEVEMENT_MAP[sk.lockedBy] : null;
  return req ? `${req.icon} ${req.name} (${req.desc})` : 'Kilitli';
}

function fmtXp(n) {
  return Math.round(n).toLocaleString('tr-TR');
}

function lvlBadge(lvl, cls = '') {
  return `<span class="lvl-badge ${cls}" title="Kaptan Seviyesi">${lvl}</span>`;
}

function shareMyLevel() {
  const lvl = getMyLevel();
  if (app.mode === 'client') {
    app.net?.send({ type: 'setLevel', lvl });
  } else if (app.sim && app.myId) {
    app.sim.setLevel(app.myId, lvl);
    if (app.mode === 'host') broadcastLobby();
  }
}

function recordProgressMatch(m, matchKey) {
  const prog = getProgress();
  const res = applyMatch(prog, m, matchKey);
  if (!res) return app.lastXpResult || null;
  saveProgress(localStore, prog);
  res.daily = prog.daily;

  // Toast'lar sırayla gösterilir (tek toast alanı var)
  const msgs = res.completed.map(q => `🎯 GÖREV TAMAMLANDI: ${q.icon} ${q.text} (+${q.xp} XP)`);
  if (res.bonusXp) msgs.push(`🎁 GÜNLÜK SANDIK! 3/3 görev bitti (+${res.bonusXp} XP)`);
  (res.weeklyCompleted || []).forEach(q => msgs.push(`🗓️ ETKİNLİK GÖREVİ: ${q.icon} ${q.text} (+${q.xp} XP)`));
  if (res.weeklyBonusXp) {
    const sk = BOAT_SKINS.find(b => b.id === res.newEventSkin);
    msgs.push(`🏆 HAFTALIK ETKİNLİK TAMAM! +${res.weeklyBonusXp} XP${sk ? ` · Yeni kıyafet: ${sk.icon} ${sk.name}` : ''}`);
  }
  if (res.leveledUp) {
    const newSkins = BOAT_SKINS.filter(sk => sk.lockedByLevel && sk.lockedByLevel > res.before.level && sk.lockedByLevel <= res.after.level);
    const newRank = RANKS.find(r => r.level > res.before.level && r.level <= res.after.level);
    res.newSkins = newSkins;
    res.newRank = newRank ? rankFor(res.after.level) : null;
    const extra = newSkins.length ? ` · Yeni kıyafet: ${newSkins.map(sk => `${sk.icon} ${sk.name}`).join(', ')}` : '';
    msgs.push(`⬆️ SEVİYE ATLADIN! Kaptan Seviyesi ${res.after.level}${res.newRank ? ` · Yeni rütbe: ${res.newRank.icon} ${res.newRank.name}` : ''}${extra}`);
    shareMyLevel();
  }
  msgs.forEach((msg, i) => setTimeout(() => {
    if (i === msgs.length - 1 && res.leveledUp) sfx.play('win');
    showToast(msg);
  }, 600 + i * 2800));
  return res;
}

function renderMatchXp(res) {
  const el = $('match-xp-panel');
  if (!el) return;
  if (!res) { el.style.display = 'none'; return; }
  const rank = rankFor(res.after.level);
  const startPct = res.leveledUp ? 0 : Math.round(res.before.pct * 100);
  const endPct = Math.round(res.after.pct * 100);
  const pills = res.matchXp.lines.map(l => `<span class="xp-line">${l.label} <b>${l.xp > 0 ? '+' : ''}${l.xp}</b></span>`).join('');
  const quests = res.completed.map(q => `<span class="xp-line quest">🎯 ${q.icon} ${q.text} <b>+${q.xp}</b></span>`).join('');
  const bonus = (res.bonusXp ? `<span class="xp-line bonus">🎁 Günlük Sandık (3/3 görev) <b>+${res.bonusXp}</b></span>` : '') +
    (res.weeklyCompleted || []).map(q => `<span class="xp-line weekly">🗓️ ${q.icon} ${q.text} <b>+${q.xp}</b></span>`).join('') +
    (res.weeklyBonusXp ? `<span class="xp-line bonus">🏆 Haftalık Etkinlik (3/3) <b>+${res.weeklyBonusXp}</b></span>` : '') +
    (res.weeklyCounted && !(res.weeklyCompleted || []).length && !res.weeklyBonusXp ? '<span class="xp-line weekly">🗓️ Etkinlik maçı — görev ilerlemesi işlendi</span>' : '');
  const evSkin = res.newEventSkin ? BOAT_SKINS.find(b => b.id === res.newEventSkin) : null;
  el.innerHTML = `
    <div class="xp-head">
      <div class="xp-lvl">${lvlBadge(res.after.level, res.leveledUp ? 'pop' : '')}
        <div>
          <div class="xp-rank">${rank.icon} ${rank.name}${res.leveledUp ? ' <span class="xp-up">⬆️ SEVİYE ATLADIN!</span>' : ''}</div>
          <div class="xp-sub">${res.after.maxed ? 'Azami seviye!' : `${fmtXp(res.after.into)} / ${fmtXp(res.after.need)} XP`}</div>
        </div>
      </div>
      <div class="xp-gain">+${fmtXp(res.gained)} XP</div>
    </div>
    <div class="xp-bar big"><i style="width:${startPct}%"></i></div>
    <div class="xp-lines">${pills}${quests}${bonus}</div>
    ${res.newSkins?.length ? `<div class="xp-unlock">🎨 Yeni kıyafet açıldı: ${res.newSkins.map(sk => `${sk.icon} ${sk.name}`).join(', ')} — lobide seçebilirsin!</div>` : ''}
    ${evSkin ? `<div class="xp-unlock">🗓️ Etkinlik kıyafeti açıldı: ${evSkin.icon} ${evSkin.name} — lobide seçebilirsin!</div>` : ''}
  `;
  el.style.display = 'block';
  const bar = el.querySelector('.xp-bar i');
  setTimeout(() => { if (bar) bar.style.width = `${endPct}%`; }, 350);
}

function renderHomeProgress() {
  const el = $('home-progress');
  if (!el) return;
  const prog = getProgress();
  const info = levelInfo(prog.xp);
  const rank = rankFor(info.level);
  const done = prog.daily.quests.filter(q => q.done).length;
  el.innerHTML = `
    <div class="hp-left">
      ${lvlBadge(info.level)}
      <div class="hp-meta">
        <div class="hp-rank">${rank.icon} ${rank.name} <span>· Seviye ${info.level}</span></div>
        <div class="xp-bar"><i style="width:${Math.round(info.pct * 100)}%"></i></div>
        <div class="hp-xp">${info.maxed ? 'Azami seviye!' : `${fmtXp(info.into)} / ${fmtXp(info.need)} XP`}</div>
      </div>
    </div>
    <button id="btn-daily-home" class="btn-mini daily-pill ${done < prog.daily.quests.length ? 'has-todo' : ''}">🎯 Görevler ${done}/${prog.daily.quests.length}</button>
  `;
  $('btn-daily-home').onclick = openDailyModal;
  renderHomeWeekly(prog);
  // 🎓 Yeni oyuncuya (hiç maç yok, öğretici bitmemiş) İlk Dalış önerisi
  const cta = $('home-tutorial-cta');
  if (cta) cta.style.display = (!prog.tutorialDone && prog.matches === 0) ? '' : 'none';
  const tb = $('btn-tutorial');
  if (tb) tb.textContent = prog.tutorialDone ? '🎓 İlk Dalış ✓' : '🎓 İlk Dalış';
}

// ============================================================
// 🗓️ HAFTALIK ETKİNLİK
// ============================================================

function fmtWeekCountdown(ms) {
  const totalMin = Math.ceil(ms / 60000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  return d > 0 ? `${d} gün ${h} sa` : fmtCountdown(ms);
}

function currentWeekly() {
  const week = weekStartKey();
  return { week, ev: weeklyEventFor(week), tag: weeklyTag(week) };
}

function weeklyMetaLine(ev) {
  const map = SEA_MAPS.find(m => m.id === ev.map);
  const rev = ROUND_EVENT_MAP[ev.settings.eventMode];
  const modeName = { '2v2': '👥 2v2', '1v1': '⚔️ 1v1', ffa: '💀 Herkes Tek', crown: '👑 Altın Taç', raid: '💰 Sandık Baskını' }[ev.settings.mode] || ev.settings.mode;
  const extra = [
    ...(ev.settings.lives > 1 ? [`${'❤️'.repeat(ev.settings.lives)} ${ev.settings.lives} Kalp`] : []),
    ...(ev.settings.randomItems ? ['🎲 Sürpriz İtem'] : [])
  ];
  return [modeName, map ? `${map.icon} ${map.name}` : '', rev ? `${rev.icon} ${rev.name}` : '', ...extra].filter(Boolean).join(' · ');
}

function renderHomeWeekly(prog) {
  const el = $('home-weekly');
  if (!el) return;
  const { ev } = currentWeekly();
  const w = prog.weekly;
  const done = w.quests.filter(q => q.done).length;
  const sk = BOAT_SKINS.find(b => b.id === ev.skin);
  el.style.setProperty('--ev-col', ev.color);
  el.innerHTML = `
    <div class="hw-top">
      <span class="hw-kicker">🗓️ HAFTALIK ETKİNLİK · ⏳ ${fmtWeekCountdown(msUntilWeekReset())}</span>
      <span class="hw-prog ${w.bonusClaimed ? 'got' : ''}">${w.bonusClaimed ? '🏆 Tamamlandı' : `${done}/${w.quests.length} görev`}</span>
    </div>
    <div class="hw-title">${ev.icon} ${ev.name}</div>
    <div class="hw-meta">${weeklyMetaLine(ev)}</div>
    <div class="hw-reward">Ödül: 3 görev → <b>+${WEEKLY_BONUS_XP} XP</b>${sk ? ` ve <span class="skin-dot" style="--sk-col:${sk.hull}"></span> <b>${sk.icon} ${sk.name}</b> kıyafeti` : ''}</div>
    <div class="hw-actions">
      <button class="btn-mini primary" data-weekly="play">🗓️ Etkinliğe Katıl</button>
    </div>`;
  const prEl = el.querySelector('.hw-prog');
  prEl.setAttribute('role', 'button');
  prEl.tabIndex = 0;
  prEl.title = 'Etkinlik görevlerini gör';
  prEl.onclick = () => { sfx.play('ui'); openDailyModal(); };
  prEl.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); prEl.click(); } };
  el.querySelector('[data-weekly="play"]').onclick = () => {
    sfx.play('ui');
    openPlayChooser({ event: true });
  };
}

// ============================================================
// ▶ OYNA SEÇİCİ (Botlarla / Online Oda Kur / Odaya Katıl)
// ============================================================

function openPlayChooser({ event = false, join = false } = {}) {
  const pc = $('play-chooser');
  if (!pc) return;
  app.playEvent = event;
  pc.hidden = false;
  pc.classList.toggle('is-event', event);
  $('btn-play').setAttribute('aria-expanded', 'true');
  const evEl = $('play-chooser-event');
  if (event) {
    const { ev } = currentWeekly();
    evEl.innerHTML = `<span>🗓️ <b>${ev.icon} ${ev.name}</b> ayarlarıyla oyna</span><button class="pc-x" data-play="normal" title="Normal oyuna dön">✕</button>`;
    evEl.querySelector('.pc-x').onclick = () => { sfx.play('ui'); openPlayChooser(); };
  }
  evEl.hidden = !event;
  $('btn-show-join').hidden = event;
  $('play-join').hidden = event || !join;
  if (join && !event) $('input-code').focus();
  pc.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function closePlayChooser() {
  const pc = $('play-chooser');
  if (!pc) return;
  pc.hidden = true;
  app.playEvent = false;
  $('btn-play').setAttribute('aria-expanded', 'false');
}

function initPlayChooser() {
  $('btn-play').onclick = () => {
    sfx.play('ui');
    if ($('play-chooser').hidden || app.playEvent) openPlayChooser();
    else closePlayChooser();
  };
  const go = (startFn) => {
    const ev = app.playEvent;
    closePlayChooser();
    startFn();
    if (ev) applyWeeklyEvent();
  };
  $('btn-quick-solo').onclick = () => go(startQuickSolo);
  $('btn-host').onclick = () => go(startHostOnline);
  $('btn-show-join').onclick = () => {
    sfx.play('ui');
    const jr = $('play-join');
    if (jr.hidden) openPlayChooser({ join: true });
    else jr.hidden = true;
  };
}

// Kurucu lobisine bu haftanın etkinlik ayarlarını uygular (etiketle birlikte)
function applyWeeklyEvent() {
  if (!app.sim || app.sim.phase !== 'lobby') return false;
  const { ev, tag } = currentWeekly();
  const patch = weeklyEventSettings(ev);
  app.sim.updateSettings({ ...patch, eventTag: tag });
  if (!weeklySettingsMatch(app.sim.settings, ev)) {
    app.sim.updateSettings({ eventTag: null });
    broadcastLobby();
    renderLobby();
    warnModeFull(patch.mode);
    showToast(`⚠️ ${ev.icon} ${ev.name} bu lobide uygulanamadı (oyuncu sayısı moda uymuyor).`);
    return false;
  }
  broadcastLobby();
  renderLobby();
  showToast(`🗓️ ${ev.icon} ${ev.name} ayarları uygulandı — bu maçlar etkinlik görevlerine sayılır!`);
  return true;
}

function renderWeeklySection(prog) {
  const { ev } = currentWeekly();
  const w = prog.weekly;
  const done = w.quests.filter(q => q.done).length;
  const rows = w.quests.map((q, i) => {
    const def = ev.quests[i];
    const pct = Math.round((q.progress / def.target) * 100);
    return `
      <div class="quest-row weekly ${q.done ? 'done' : ''}">
        <div class="quest-ico">${q.done ? '✅' : def.icon}</div>
        <div class="quest-meta">
          <div class="quest-text">${def.text}</div>
          <div class="xp-bar"><i style="width:${pct}%"></i></div>
          <div class="quest-prog">${fmtXp(q.progress)} / ${fmtXp(def.target)}</div>
        </div>
        <div class="quest-side"><div class="quest-xp">+${def.xp} XP</div></div>
      </div>`;
  }).join('');
  const sk = BOAT_SKINS.find(b => b.id === ev.skin);
  return `
    <div class="ach-head"><span>🗓️ Haftalık Etkinlik: ${ev.icon} ${ev.name}</span><span>${done} / ${w.quests.length} · ⏳ ${fmtWeekCountdown(msUntilWeekReset())} sonra yeni etkinlik</span></div>
    <div class="weekly-desc">${ev.desc}<br><small>${weeklyMetaLine(ev)}</small></div>
    <div class="quest-list">${rows}</div>
    <div class="daily-bonus ${w.bonusClaimed ? 'got' : ''}">
      ${w.bonusClaimed
        ? `🏆 Bu haftanın etkinliği tamam!${sk ? ` ${sk.icon} ${sk.name} kıyafeti senin.` : ''}`
        : `🏆 3 görevi bitir → <b>+${WEEKLY_BONUS_XP} XP</b>${sk ? ` ve kalıcı <b>${sk.icon} ${sk.name}</b> kıyafeti` : ''}`}
    </div>
    <div class="daily-hint">💡 Sadece etkinlik ayarlarıyla oynanan maçlar sayılır: ana menüdeki etkinlik kartından ya da lobide <b>🗓️ Etkinlik</b> düğmesiyle başlat. Kurucu modu, haritayı, olayı ya da can ayarını değiştirirse maç etkinlik dışı olur.</div>`;
}

function fmtCountdown(ms) {
  const totalMin = Math.ceil(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}sa ${m}dk` : `${m}dk`;
}

function renderDailyBody() {
  const prog = getProgress();
  const info = levelInfo(prog.xp);
  const rank = rankFor(info.level);
  const d = prog.daily;
  const doneCount = d.quests.filter(q => q.done).length;

  const questRows = d.quests.map(q => {
    const def = DAILY_QUEST_MAP[q.id];
    const pct = Math.round((q.progress / def.target) * 100);
    const canReroll = !d.rerolled && !q.done;
    return `
      <div class="quest-row ${q.done ? 'done' : ''}">
        <div class="quest-ico">${q.done ? '✅' : def.icon}</div>
        <div class="quest-meta">
          <div class="quest-text">${def.text}</div>
          <div class="xp-bar"><i style="width:${pct}%"></i></div>
          <div class="quest-prog">${fmtXp(q.progress)} / ${fmtXp(def.target)}</div>
        </div>
        <div class="quest-side">
          <div class="quest-xp">+${def.xp} XP</div>
          ${canReroll ? `<button class="btn-mini quest-reroll" data-reroll="${q.id}" title="Günde 1 kez görevi değiştir">🔄 Değiştir</button>` : ''}
        </div>
      </div>
    `;
  }).join('');

  const rewards = [
    ...BOAT_SKINS.filter(sk => sk.lockedByLevel).map(sk => ({ level: sk.lockedByLevel, text: `${sk.icon} ${sk.name} kıyafeti`, color: sk.hull })),
    ...RANKS.filter(r => r.level > 1).map(r => ({ level: r.level, text: `${r.icon} ${r.name} rütbesi` }))
  ].sort((a, b) => a.level - b.level);
  const road = rewards.map(r => `
    <div class="road-item ${info.level >= r.level ? 'got' : ''}">
      <span class="road-lvl">Lv ${r.level}</span>
      ${r.color ? `<span class="skin-dot" style="--sk-col:${r.color}"></span>` : ''}
      <span class="road-text">${r.text}</span>
      <span class="road-state">${info.level >= r.level ? '✓' : '🔒'}</span>
    </div>
  `).join('');

  $('daily-body').innerHTML = `
    <div class="daily-level">
      ${lvlBadge(info.level, 'big')}
      <div class="hp-meta">
        <div class="hp-rank">${rank.icon} ${rank.name} <span>· Seviye ${info.level} / ${MAX_LEVEL}</span></div>
        <div class="xp-bar big"><i style="width:${Math.round(info.pct * 100)}%"></i></div>
        <div class="hp-xp">${info.maxed ? 'Azami seviye!' : `${fmtXp(info.into)} / ${fmtXp(info.need)} XP · Toplam ${fmtXp(prog.xp)} XP`}</div>
      </div>
    </div>
    <div class="ach-head"><span>🎯 Bugünün Görevleri</span><span>${doneCount} / ${d.quests.length} · ⏳ ${fmtCountdown(msUntilReset())} sonra yenilenir</span></div>
    <div class="quest-list">${questRows}</div>
    <div class="daily-bonus ${d.bonusClaimed ? 'got' : ''}">
      ${d.bonusClaimed ? '🎁 Günlük Sandık alındı! Yarın yeni görevlerle görüşürüz.' : `🎁 3 görevin hepsini bitir → <b>+${DAILY_BONUS_XP} XP</b> Günlük Sandık`}
    </div>
    <div class="daily-hint">💡 XP her maç sonunda kazanılır: batırma, kazanılan tur, kurtarma, pusu ve hasar. Gerçek oyuncularla online maçlarda <b>+%25</b> bonus!${d.rerolled ? '' : ' Beğenmediğin 1 görevi bugün değiştirebilirsin.'}</div>
    ${renderWeeklySection(prog)}
    <div class="ach-head"><span>🗺️ Seviye Ödülleri</span><span>Seviye ${info.level}</span></div>
    <div class="road-list">${road}</div>
  `;
  document.querySelectorAll('[data-reroll]').forEach(btn => {
    btn.onclick = () => {
      const p = getProgress();
      if (rerollQuest(p, btn.dataset.reroll)) {
        saveProgress(localStore, p);
        sfx.play('ui');
        showToast('🔄 Görev değiştirildi! (Bugünlük hakkın kullanıldı)');
        renderDailyBody();
        renderHomeProgress();
      } else {
        sfx.play('empty');
      }
    };
  });
}

function openDailyModal() {
  renderDailyBody();
  $('overlay-daily').classList.add('active');
  sfx.play('ui');
}

function loadTelemetry(key = TELEM_KEY) {
  try {
    const raw = JSON.parse(localStore.getItem(key) || 'null');
    if (raw && raw.items) return raw;
  } catch (_) {}
  return { version: GAME_VERSION, updatedAt: '', rounds: 0, roles: { hunterWins: 0, preyWins: 0, ffaRounds: 0 }, items: {}, chars: {}, maps: {}, skills: {} };
}

function recordRoundTelemetry(ev) {
  if (!ev || !ev.humans || ev.humans.length === 0) return;
  // Gerçek PvP = online oda + en az 2 gerçek oyuncu. Diğer her şey solo test sayılır ve buluta GİTMEZ.
  const isPvp = app.mode === 'host' && ev.humans.length >= 2;
  const key = isPvp ? TELEM_KEY : TELEM_SOLO_KEY;
  const t = loadTelemetry(key);
  t.version = GAME_VERSION;
  t.updatedAt = new Date().toISOString();
  t.rounds += 1;
  if (ev.mode === 'ffa' || ev.mode === 'crown') t.roles.ffaRounds += 1;
  else if (ev.winnerRole === 'hunter') t.roles.hunterWins += 1;
  else if (ev.winnerRole === 'prey') t.roles.preyWins += 1;

  t.maps[ev.mapId] = (t.maps[ev.mapId] || 0) + 1;
  for (const h of ev.humans) {
    if (!t.chars[h.charId]) t.chars[h.charId] = { picks: 0, wins: 0 };
    t.chars[h.charId].picks += 1;
    if (h.won) t.chars[h.charId].wins += 1;

    for (const itemId of h.items || []) {
      if (!t.items[itemId]) t.items[itemId] = { picks: 0, wins: 0 };
      t.items[itemId].picks += 1;
      if (h.won) t.items[itemId].wins += 1;
    }
    for (const skId of h.skills || []) {
      t.skills[skId] = (t.skills[skId] || 0) + 1;
    }
  }
  recordNetTelemetry(t); // 📡 odadaki herkesin bağlantı kalitesi (ping, FPS, paket yetişmeme)
  localStore.setItem(key, JSON.stringify(t));
  // Cloud retained MQTT sync — SADECE gerçek PvP (host başına ayrı kanal, kimse başkasının verisini ezmez!)
  if (isPvp) app.net?.publishRetained(`${TELEM_PREFIX}/${getHostUid()}`, t);
}

function careerLevelText() {
  const lv = getMyLevel();
  const r = rankFor(lv);
  return `${lv} · ${r.icon} ${r.name}`;
}

function openCareerModal() {
  const c = loadCareer();
  syncCareerAchievements(c, true);
  const unlocked = getUnlockedAchievements();
  const wr = c.matches > 0 ? Math.round((c.wins / c.matches) * 100) : 0;
  let favChar = '—';
  let favMax = 0;
  for (const [cid, cnt] of Object.entries(c.chars || {})) {
    if (cnt > favMax) { favMax = cnt; favChar = CHAR_MAP[cid]?.name || cid; }
  }
  const achCards = ACHIEVEMENTS.map(a => {
    const ok = unlocked.has(a.id);
    return `
      <div class="ach-card ${ok ? 'unlocked' : 'locked'}">
        <div class="ach-ico">${ok ? a.icon : '🔒'}</div>
        <div class="ach-meta">
          <div class="ach-name">${a.name} ${ok ? '✓' : ''}</div>
          <div class="ach-desc">${a.desc}</div>
          <div class="ach-reward">${a.reward}</div>
        </div>
      </div>
    `;
  }).join('');
  $('career-body').innerHTML = `
    <div class="career-grid">
      <div class="career-box"><span>📈 Kaptan Seviyesi</span><b>${careerLevelText()}</b></div>
      <div class="career-box"><span>Oynanan Maç</span><b>${c.matches}</b></div>
      <div class="career-box"><span>Galibiyet</span><b>${c.wins} (%${wr})</b></div>
      <div class="career-box"><span>👑 MVP Sayısı</span><b>${c.mvps}</b></div>
      <div class="career-box"><span>🌊 Toplam Batırma</span><b>${c.sinks}</b></div>
      <div class="career-box"><span>💥 En Yüksek Hasar</span><b>${c.bestDmg}</b></div>
      <div class="career-box"><span>🦈 Sürpriz Çıkış</span><b>${c.ambushes}</b></div>
      <div class="career-box"><span>🛟 Kurtarma</span><b>${c.rescues}</b></div>
      <div class="career-box"><span>⚓ Favori Çar</span><b>${favChar}</b></div>
    </div>
    <div class="ach-head"><span>🏅 Kalıcı Başarımlar &amp; Ödüller</span><span>${unlocked.size} / ${ACHIEVEMENTS.length}</span></div>
    <div class="ach-grid">${achCards}</div>
  `;
  $('overlay-career').classList.add('active');
  sfx.play('ui');
}

function renderTelemetryBody(t, cloudStatus) {
  const hW = t.roles.hunterWins || 0;
  const pW = t.roles.preyWins || 0;
  const totHP = hW + pW;
  const hPct = totHP > 0 ? Math.round((hW / totHP) * 100) : 0;

  const itemRows = FFA_ITEMS.map(it => {
    const d = t.items[it.id] || { picks: 0, wins: 0 };
    const wr = d.picks > 0 ? Math.round((d.wins / d.picks) * 100) : 0;
    return { name: `${it.icon} ${it.name}`, picks: d.picks, wins: d.wins, wr };
  }).sort((a, b) => a.picks - b.picks);

  const charRows = CHARACTERS.map(c => {
    const d = t.chars[c.id] || { picks: 0, wins: 0 };
    const wr = d.picks > 0 ? Math.round((d.wins / d.picks) * 100) : 0;
    return { name: `${c.icon} ${c.name}`, picks: d.picks, wins: d.wins, wr };
  }).sort((a, b) => b.picks - a.picks);

  $('admin-telem-body').innerHTML = `
    <div class="telem-summary">
      <span>Kaynak: <b>${cloudStatus}</b></span>
      <span>Toplam İnsan Turu: <b>${t.rounds}</b></span>
      <span>Avcı Kazanma: <b>${hW} (%${hPct})</b></span>
      <span>Av Kazanma: <b>${pW} (%${totHP > 0 ? 100 - hPct : 0})</b></span>
      <span>FFA Turu: <b>${t.roles.ffaRounds || 0}</b></span>
    </div>
    <h4 class="telem-h">📦 İtem Seçilme Sıralaması (En Az Seçilenler Üstte!)</h4>
    <div class="telem-list">
      ${itemRows.map(r => `<div class="telem-row ${r.picks === 0 ? 'zero' : ''}"><span>${r.name}</span><span>${r.picks} seçim · %${r.wr} WR</span></div>`).join('')}
    </div>
    <h4 class="telem-h">⚓ 6 Çar İstatistikleri</h4>
    <div class="telem-list">
      ${charRows.map(r => `<div class="telem-row ${r.picks === 0 ? 'zero' : ''}"><span>${r.name}</span><span>${r.picks} seçim · %${r.wr} WR</span></div>`).join('')}
    </div>
    ${renderNetTelemetry(t.net)}
  `;
}

// 📡 Gerçek maçlardaki bağlantı kalitesi (v10.2+ kurucuların tur sonu örnekleri)
function renderNetTelemetry(net) {
  if (!net || (!net.samples && !net.hostSamples)) {
    return `<h4 class="telem-h">📡 Bağlantı Kalitesi</h4><div class="telem-list"><div class="telem-row zero"><span>Henüz veri yok (v10.2+ online maçlarda tur sonunda toplanır)</span><span></span></div></div>`;
  }
  const n = net.samples || 0;
  const pct = (v) => (n > 0 ? Math.round(((v || 0) / n) * 100) : 0);
  const avg = (sum, cnt) => (cnt > 0 ? Math.round(sum / cnt) : '—');
  const hn = net.hostSamples || 0;
  const rows = [
    ['Misafir örneği (oyuncu × tur)', n],
    ['Ortalama ping', `${avg(net.pingSum, n)} ms`],
    ['Ping dağılımı', `<80: %${pct(net.ping?.lt80)} · 80-150: %${pct(net.ping?.lt150)} · 150-250: %${pct(net.ping?.lt250)} · 250+: %${pct(net.ping?.ge250)}`],
    ['Ortalama dalgalanma', `${avg(net.jitterSum, n)} ms`],
    ['Doğrudan bağlantı (P2P)', net.p2pKnown ? `%${Math.round((net.p2p / net.p2pKnown) * 100)} <small>(v10.5+)</small>` : '— (v10.5+ maçlarda ölçülür)'],
    ['Paket yetişmedi (ort.)', `%${n > 0 ? (net.extrapSum / n).toFixed(1) : '—'}`],
    ['Misafir FPS', `ort. ${avg(net.fpsSum, n)} · <30: %${pct(net.fps?.lt30)} · 30-50: %${pct(net.fps?.lt50)}`],
    ['Kurucu FPS / en uzun simülasyon arası', `${avg(net.hostFpsSum, net.hostFpsCount || 0)} fps · ${avg(net.hostTickGapSum, hn)} ms`],
    ['Kurucunun zorlandığı tur', `${net.hostStruggling || 0} / ${hn}`],
    ...gfxTelemetryRows(net)
  ];
  return `<h4 class="telem-h">📡 Bağlantı Kalitesi (gerçek maçlar)</h4><div class="telem-list">${rows.map(([k, v]) => `<div class="telem-row"><span>${k}</span><span>${v}</span></div>`).join('')}</div>`;
}

// 🎚️ Grafik kalitesi satırları (v10.7+ örnekleri): kalite dağılımı, düşük FPS hangi kalitede, otomatik düşürme etkisi
function gfxTelemetryRows(net) {
  const levels = [['ultra', 'Ultra'], ['medium', 'Orta'], ['low', 'Düşük'], ['2d', '2D']];
  const total = (g) => levels.reduce((a, [k]) => a + ((g && g[k]) || 0), 0);
  const dist = (g) => {
    const n = total(g);
    return levels.filter(([k]) => g?.[k]).map(([k, label]) => `${label} %${Math.round((g[k] / n) * 100)}`).join(' · ');
  };
  const gn = total(net.gfx);
  if (!gn && !total(net.hostGfx)) return [['🎚️ Grafik kalitesi', '— (v10.7+ maçlarda ölçülür)']];
  const rows = [];
  if (gn) {
    rows.push(['🎚️ Misafir grafik kalitesi', dist(net.gfx)]);
    // Her kalitede FPS'i 30'un altında kalan örnek oranı: düşük FPS'liler hangi kalitedeydi?
    const lt30 = levels
      .filter(([k]) => net.gfx[k])
      .map(([k, label]) => `${label} %${Math.round((((net.gfxLt30 && net.gfxLt30[k]) || 0) / net.gfx[k]) * 100)}`)
      .join(' · ');
    rows.push(['FPS <30 olan (kaliteye göre)', lt30]);
    const aq = net.autoQ || 0;
    const aqFps = net.autoQFpsCount > 0 ? `, sonrasında ort. ${Math.round(net.autoQFpsSum / net.autoQFpsCount)} FPS` : '';
    rows.push(['Otomatik düşürülen misafir', `${aq} / ${gn} örnek${aqFps}`]);
  }
  const hn = total(net.hostGfx);
  if (hn) rows.push(['Kurucu grafik kalitesi', `${dist(net.hostGfx)} <small>(otomatik düşürülen: ${net.hostAutoQ || 0} / ${hn})</small>`]);
  return rows;
}

let lastDisplayedTelem = null;
let telemTab = 'pvp'; // 'pvp' | 'solo'
let cloudTelemCache = null; // { merged, hosts } | { error: true }

function renderTelemetryTabs() {
  const pvpLabel = cloudTelemCache === null
    ? '☁️ Online PvP (yükleniyor...)'
    : cloudTelemCache.error
      ? '☁️ Online PvP (bulut okunamadı)'
      : `☁️ Online PvP (${cloudTelemCache.merged.rounds} tur · ${cloudTelemCache.hosts} host)`;
  const solo = loadTelemetry(TELEM_SOLO_KEY);
  return `
    <div class="telem-tabs">
      <button class="telem-tab ${telemTab === 'pvp' ? 'active' : ''}" data-telem-tab="pvp">${pvpLabel}</button>
      <button class="telem-tab ${telemTab === 'solo' ? 'active' : ''}" data-telem-tab="solo">🤖 Solo Testler (${solo.rounds} tur · sadece bu tarayıcı)</button>
    </div>
  `;
}

function refreshTelemetryView() {
  if (!$('overlay-admin').classList.contains('active')) return;
  let data;
  let source;
  if (telemTab === 'solo') {
    data = loadTelemetry(TELEM_SOLO_KEY);
    source = '🤖 Solo / Bot Testleri (buluta gönderilmez)';
  } else if (cloudTelemCache && !cloudTelemCache.error && cloudTelemCache.merged.rounds > 0) {
    data = cloudTelemCache.merged;
    source = `☁️ Bulut — ${cloudTelemCache.hosts} host birleşik`;
  } else {
    // Bulut boş/okunamadı: bu tarayıcının kendi PvP kaydını göster
    data = loadTelemetry(TELEM_KEY);
    source = cloudTelemCache === null
      ? '⏳ Bulut okunuyor...'
      : cloudTelemCache.error
        ? '⚠️ Bulut okunamadı — bu tarayıcının PvP kaydı'
        : 'ℹ️ Henüz online PvP turu yok (en az 2 gerçek oyuncu gerekir)';
  }
  lastDisplayedTelem = data;
  renderTelemetryBody(data, source);
  $('admin-telem-body').insertAdjacentHTML('afterbegin', renderTelemetryTabs());
  document.querySelectorAll('[data-telem-tab]').forEach(btn => {
    btn.onclick = () => { telemTab = btn.dataset.telemTab; refreshTelemetryView(); };
  });
}

function openTelemetryAdmin() {
  cloudTelemCache = null;
  $('overlay-admin').classList.add('active');
  refreshTelemetryView();
  fetchCloudTelemetry(TELEM_PREFIX, 3200).then((cloudList) => {
    cloudTelemCache = { merged: mergeTelemetryList(cloudList), hosts: cloudList.length };
    refreshTelemetryView();
  }).catch(() => {
    cloudTelemCache = { error: true };
    refreshTelemetryView();
  });
}

// 5-6 kişilik FFA lobisinden 2v2 / 1v1'e geçilemez: kaç kişinin çıkması gerektiğini söyle
function warnModeFull(mode) {
  const cap = mode === '1v1' ? 2 : 4;
  const humans = (app.sim?.slots || []).filter(s => s.id && !s.isBot).length;
  showToast(`⚠️ ${mode} en fazla ${cap} kişi — lobide ${humans} kişi var. Önce ${humans - cap} kişi çıkmalı.`);
  sfx.play('empty');
}

function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function setScreen(name) {
  const wasLobby = $('screen-lobby')?.classList.contains('active');
  ['screen-home', 'screen-lobby', 'screen-game'].forEach(id => {
    $(id).classList.toggle('active', id === `screen-${name}`);
  });
  if (name === 'home') renderHomeProgress();
  else {
    finishBootCurtain();
    app.renderer3d?.loadGameplayModels();
  }
  const gameEl = $('screen-game');
  const lobbyEl = $('screen-lobby');
  const homeEl = $('screen-home');
  const useHome3d = name === 'home' && app.viewMode === '3d' && Boolean(app.renderer3d);
  gameEl.classList.toggle('home-bg-active', useHome3d);
  homeEl?.classList.toggle('has-3d-diorama', useHome3d);
  if (name === 'lobby') {
    gameEl.classList.add('lobby-bg-active');
    lobbyEl.classList.add('has-live-cove');
    if (!wasLobby) {
      // 🏝️ Lobiye girince doğrudan Açık Dünya Isınma Koyunda başla!
      setLobbyRoam(true);
      showToast('🏝️ Isınma Koyundasın! WASD ile yüz · TAB ile Çar & Takım panelini aç!');
    }
    app.renderer?.resize();
    app.renderer3d?.resize();
  } else {
    gameEl.classList.remove('lobby-bg-active');
    lobbyEl.classList.remove('has-live-cove');
    if (app.lobbyRoam) setLobbyRoam(false);
    if (useHome3d) app.renderer3d?.resize();
  }
}

function setLobbyRoam(on) {
  app.lobbyRoam = Boolean(on);
  const lobbyEl = $('screen-lobby');
  if (lobbyEl) lobbyEl.classList.toggle('roam-mode', app.lobbyRoam);
  const isHostLike = app.mode === 'host' || app.mode === 'offline';
  const rCode = $('roam-code');
  if (rCode) rCode.textContent = app.roomCode || '----';
  const rCopy = $('btn-roam-copy');
  if (rCopy) rCopy.style.display = app.mode === 'offline' ? 'none' : '';
  const rBot = $('btn-roam-bot');
  if (rBot) rBot.style.display = isHostLike ? '' : 'none';
  const rWk = $('btn-roam-weekly');
  if (rWk) rWk.style.display = isHostLike ? '' : 'none';
  const rSet = $('btn-roam-settings');
  if (rSet) rSet.style.display = isHostLike ? '' : 'none';
  const rStart = $('btn-roam-start');
  if (rStart) rStart.style.display = isHostLike ? '' : 'none';
  if (!app.lobbyRoam) toggleLobbyItemPicker(false);
  if (!app.lobbyRoam && app.sim && app.sim.phase === 'lobby') {
    app.sim.setInput(app.myId, { mx: 0, my: 0, aim: app.localAim });
  }
  if (!app.lobbyRoam && app.mode === 'client' && app.liveState?.phase === 'lobby') {
    app.net?.send({ type: 'input', input: { mx: 0, my: 0, aim: Number(app.localAim.toFixed(2)) } });
  }
  app.renderer?.resize();
  app.renderer3d?.resize();
}

function isControllablePhase(st) {
  return Boolean(st && (st.phase === 'playing' || (st.phase === 'lobby' && app.lobbyRoam)));
}

function updateUrlRoom(code) {
  try {
    const u = new URL(window.location.href);
    if (code) u.searchParams.set('room', code);
    else u.searchParams.delete('room');
    window.history.replaceState({}, '', u.toString());
  } catch (_) {}
}

function getInviteUrl() {
  const u = new URL(window.location.href);
  u.searchParams.set('room', app.roomCode);
  return u.toString();
}

// ============================================================
// HOST BACKGROUND SIMULATION LOOP (ALT+TAB DONMA SORUNU ÇÖZÜMÜ)
// ============================================================

function startHostTicker() {
  stopHostTicker();
  app.lastSimNow = Date.now();
  app.nextStateAt = 0;
  app.hostTicker = createBackgroundTicker(16, (now) => {
    if (!app.sim) return;
    const rawDt = (now - app.lastSimNow) / 1000;
    app.lastSimNow = now;
    perf.hostTicks.add(now, rawDt * 1000); // 📊 simülasyon adım hızı ve en uzun ara
    // Clamp step to keep physics rock-solid even after micro-hiccups
    const dt = Math.min(0.05, Math.max(0.004, rawDt));

    if (app.sim.phase === 'playing' || app.sim.phase === 'lobby') {
      const mv = (app.sim.phase === 'playing' || app.lobbyRoam) ? getMoveVector() : { mx: 0, my: 0 };
      app.sim.setInput(app.myId, {
        mx: mv.mx,
        my: mv.my,
        aim: Number(app.localAim.toFixed(2)),
        fh: isFireHeld()
      });
    }

    app.sim.step(dt);
    checkGuestPresence(now);

    if (app.sim.phase === 'playing' || app.sim.phase === 'intro' || app.sim.phase === 'round_end' || app.sim.phase === 'match_end') {
      // ~30Hz network broadcast -> düşük gecikme + akıcı hareket (kredi usulü ritim, bkz. paceSend)
      const due = paceSend(now, app.nextStateAt, STATE_SEND_MS);
      if (due !== null) {
        app.nextStateAt = due;
        app.lastBroadcast = now;
        broadcastState();
      } else {
        app.hostStateDirty = true; // Ekran görüntüsü renderLoop'ta karede bir kez alınır
      }
    } else if (app.sim.phase === 'draft') {
      if (now - app.lastBroadcast >= 450) {
        app.lastBroadcast = now;
        broadcastLobby();
        renderDraftUI();
      }
    } else if (app.sim.phase === 'lobby') {
      // 🏝️ Isınma Koyu: 20Hz hafif canlı durum yayını (Host + Client akıcı gezer!)
      const due = paceSend(now, app.nextStateAt, LOBBY_STATE_SEND_MS);
      if (due !== null) {
        app.nextStateAt = due;
        app.lastBroadcast = now;
        broadcastState();
      } else {
        app.hostStateDirty = true; // Ekran görüntüsü renderLoop'ta karede bir kez alınır
      }
      if (app.mode === 'host' && now - app.lastLobbyPing >= 1500) {
        app.lastLobbyPing = now;
        broadcastLobby();
      }
    }
  });
}

function stopHostTicker() {
  if (app.hostTicker) {
    app.hostTicker.stop();
    app.hostTicker = null;
  }
}

// ============================================================
// LOBBY & MULTIPLAYER ROOM LIFECYCLE
// ============================================================

function initNet(isHost, roomCode, reuseId = null) {
  clearTimeout(app.joinTimeout);
  app.joinTimeout = null;
  if (app.net) app.net.disconnect();
  app.presence.reset();
  const joinDeadline = performance.now() + REJOIN.joinMs;
  let brokersReadyAt = null;
  let lastJoinAt = -Infinity;
  const sendJoin = () => {
    lastJoinAt = performance.now();
    net.send({ type: 'join', name: app.myName, skinId: app.mySkin, lvl: getMyLevel(), uid: getHostUid() });
  };
  const waitForJoin = () => {
    if (app.net !== net || app.joinAnswered) return;
    const now = performance.now();
    if (net.connected && !net.isStillSearching()) brokersReadyAt ??= now;
    if (now >= joinDeadline || (brokersReadyAt !== null && now - brokersReadyAt >= REJOIN.roomReplyMs)) {
      failGuestJoin(net);
      return;
    }
    if (net.connected && now - lastJoinAt >= REJOIN.retryMs) sendJoin();
    app.joinTimeout = setTimeout(waitForJoin, 500);
  };
  const net = new NetClient({
    clientId: isHost ? null : reuseId,
    onStatus: (status, text) => {
      if (app.net !== net) return;
      $('net-status').textContent = text;
      $('net-status').dataset.state = status;
      if (status === 'connected') {
        if (!isHost) {
          sendJoin();
        } else {
          broadcastLobby();
        }
      } else if (status === 'error' && !isHost) {
        queueMicrotask(() => failGuestJoin(net));
      }
    },
    onMessage: (msg) => {
      if (app.net !== net) return;
      if (app.mode === 'host') handleHostReceive(msg);
      else if (app.mode === 'client') handleClientReceive(msg);
    }
  });
  app.net = net;
  app.myId = net.clientId;
  app.roomCode = roomCode;
  if (!isHost) {
    app.joinTimeout = setTimeout(waitForJoin, 500);
    saveRejoin(sessionStore(), roomCode, app.myId);
  }
  net.connect(roomCode, isHost);
}

function failGuestJoin(net) {
  if (app.net !== net || app.mode !== 'client' || app.joinAnswered) return;
  clearTimeout(app.joinTimeout);
  if (app.autoRejoinTries > 0) {
    app.joinTimeout = setTimeout(() => {
      if (app.net === net && !app.joinAnswered) startAutoRejoin();
    }, REJOIN.retryMs);
    return;
  }
  const code = app.roomCode;
  leaveRoom();
  showToast(`⚠️ ${code} odasına bağlanılamadı. Oda kodunu ve bağlantını kontrol edip tekrar dene.`);
}

// ============================================================
// 🔌 KALDIĞIN YERDEN DÖN — kopan misafir aynı kimlikle eski yerine oturur
// ============================================================

function sessionStore() {
  try { return window.sessionStorage; } catch (_) { return null; }
}

// Kopyalanmış sekme aynı kaydı taşır: kimliği başka sekme kullanıyorsa ona cevap ver
const tabChannel = (() => {
  try {
    if (typeof BroadcastChannel === 'undefined') return null;
    const ch = new BroadcastChannel('derinav_tabs');
    ch.addEventListener('message', (e) => {
      if (e?.data?.q && e.data.q === app.myId && app.mode === 'client') ch.postMessage({ busy: e.data.q });
    });
    return ch;
  } catch (_) {
    return null;
  }
})();

// Kurucu: kopan / dönen oyuncuyu herkese duyur
function announcePresence(kind, id, name) {
  const label = String(name || 'Bir oyuncu').replace(/ \(Bot\)$/, '');
  showToast(presenceText(kind, label));
  app.net?.send({ type: 'presence', kind, id, name: label.slice(0, 20) });
}

function presenceText(kind, label) {
  if (kind === 'back') return `🔌 ${label} geri döndü — kaldığı yerden devam!`;
  if (kind === 'left') return `🚪 ${label} ayrıldı — yerine bot oynuyor`;
  return `🔌 ${label} koptu — dönene kadar yerine bot oynuyor`;
}

// Kurucu: sessiz kalan misafirin yeri lobide boşalır; maçta yerini bot devralır.
function checkGuestPresence(now) {
  if (app.mode !== 'host' || !app.sim) return;
  if (now - (app.presenceCheckAt || 0) < PRESENCE.checkMs) return;
  app.presenceCheckAt = now;
  const guests = app.sim.slots.filter(s => s.id && !s.isBot && s.id !== app.myId).map(s => s.id);
  const silent = app.presence.silent(guests, now);
  if (!silent.length) return;
  const inLobby = app.sim.phase === 'lobby';
  for (const id of silent) {
    const name = app.sim.slots.find(s => s.id === id)?.name;
    app.sim.removeHuman(id);
    app.presence.forget(id);
    if (inLobby) {
      app.net?.dropPeer(id);
      showToast(`🔌 ${name} bağlantısını kaybetti — lobideki yeri boşaldı`);
    } else {
      announcePresence('away', id, name);
    }
  }
  broadcastLobby();
  renderLobby();
}

// Misafir: kurucuyla bağlantı koptu → odadan atmak yerine aynı kimlikle geri bağlanmayı dene
function startAutoRejoin() {
  const code = app.roomCode;
  if (!code || (app.autoRejoinTries || 0) >= REJOIN.maxAutoTries) {
    app.autoRejoinTries = 0;
    leaveRoom();
    showToast('⚠️ Oda kurucusuyla bağlantı kesildi!');
    return;
  }
  app.autoRejoinTries = (app.autoRejoinTries || 0) + 1;
  showToast(app.autoRejoinTries === 1 ? '🔌 Bağlantı koptu — maça geri dönülüyor…' : `🔌 Yeniden deneniyor… (${app.autoRejoinTries}/${REJOIN.maxAutoTries})`);
  joinOnlineRoom(code, { rejoin: true });
}

// Misafir: arka planda da çalışan kalp atışı (rAF sekme gizliyken durur, setInterval durmaz)
setInterval(() => {
  if (app.mode !== 'client' || !app.net?.connected || !(app.lobbyState || app.liveState)) return;
  app.net.send({ type: 'hb' });
}, PRESENCE.heartbeatMs);

function createHostSim() {
  app.sim = new GameSim((ev) => {
    if (ev.type === 'sfx') {
      if (!ev.targetId || ev.targetId === app.myId) sfx.play(ev.name);
      if (app.mode === 'host') app.net?.send({ type: 'sfx', name: ev.name, targetId: ev.targetId || null, by: ev.by || null });
    } else if (ev.type === 'ach') {
      if (ev.playerId === app.myId) unlockAchievement(ev.id);
      else if (app.mode === 'host' && ev.playerId) app.net?.send({ type: 'ach', id: ev.id, targetId: ev.playerId });
    } else if (ev.type === 'round_telemetry') {
      recordRoundTelemetry(ev);
    } else if (ev.type === 'dummy_hit') {
      app.tutorial?.onSimEvent(ev, app.myId);
    } else if (ev.type === 'phase') {
      broadcastLobby();
      if (ev.phase === 'playing' || ev.phase === 'intro') broadcastState();
    }
  });
  app.sim.addHuman(app.myId, app.myName);
  app.sim.setLevel(app.myId, getMyLevel());
  if (app.mySkin) app.sim.pickSkin(app.myId, app.mySkin);
  // 🚪 Lobiden atılanlar (bu oda oturumu boyunca). clientId her bağlantıda yenilendiği için
  // tarayıcının kalıcı uid'si de tutulur; gizli sekme / temizlenmiş depolama ile aşılabilir (yumuşak ban).
  app.kicked = { ids: new Set(), uids: new Set() };
  app.peerUids = new Map();
  app.seatCommands = new Map();
  app.kickArm = null;
  startHostTicker();
}

function isKicked(id, uid) {
  if (!app.kicked) return false;
  return app.kicked.ids.has(id) || (!!uid && app.kicked.uids.has(uid));
}

function kickPlayer(id) {
  if (app.mode !== 'host' || !app.sim || app.sim.phase !== 'lobby') return;
  if (!id || id === app.myId) return;
  const slot = app.sim.slots.find(s => s.id === id && !s.isBot);
  if (!slot) return;
  const name = slot.name;
  app.kicked.ids.add(id);
  const uid = app.peerUids.get(id);
  if (uid) app.kicked.uids.add(uid);
  app.peerUids.delete(id);
  app.presence.forget(id);
  app.sim.removeHuman(id);
  app.net?.send({ type: 'kicked', to: id });
  setTimeout(() => app.net?.dropPeer?.(id), 1500); // 'kicked' mesajı ulaştıktan sonra doğrudan bağlantıyı kes
  app.kickArm = null;
  broadcastLobby();
  renderLobby();
  sfx.play('ui');
  showToast(`🚪 ${name} lobiden çıkarıldı.`);
}

function startHostOnline() {
  const name = ($('input-name').value || '').trim() || `Kaptan${Math.floor(10 + Math.random() * 89)}`;
  app.myName = name.slice(0, 14);
  localStore.setItem('derinav_name', app.myName);

  const code = generateRoomCode();
  app.mode = 'host';
  initNet(true, code);
  createHostSim();
  loadNightForSim();
  loadCupForSim();
  updateUrlRoom(code);

  app.lobbyState = app.sim.getLobbySnapshot();
  setScreen('lobby');
  renderLobby();
  sfx.play('ui');
}

function startQuickSolo() {
  const name = ($('input-name').value || '').trim() || 'Kaptan';
  app.myName = name.slice(0, 14);
  localStore.setItem('derinav_name', app.myName);

  if (app.net) app.net.disconnect();
  app.mode = 'offline';
  app.myId = 'local_host';
  app.roomCode = 'SOLO';
  createHostSim();
  loadNightForSim();
  app.sim.fillEmptyWithBots();
  $('net-status').textContent = 'Çevrimdışı Hızlı Maç (Botlarla)';
  $('net-status').dataset.state = 'connected';
  app.lobbyState = app.sim.getLobbySnapshot();
  setScreen('lobby');
  renderLobby();
  sfx.play('ui');
}

// ============================================================
// 🎓 İLK DALIŞ — OYNANARAK ÖĞRENİLEN ÖĞRETİCİ (çevrimdışı)
// ============================================================

function startTutorial() {
  const name = ($('input-name').value || '').trim() || 'Kaptan';
  app.myName = name.slice(0, 14);
  localStore.setItem('derinav_name', app.myName);

  if (app.net) app.net.disconnect();
  app.mode = 'offline';
  app.myId = 'local_host';
  app.roomCode = 'SOLO';
  createHostSim(); // botsuz: koyda sadece sen ve hedef kuklası
  app.tutorial = new TutorialRunner((cue) => {
    if (cue === 'ring') sfx.play('ping');
    else if (cue === 'step') sfx.play('round_start');
    else if (cue === 'graduate') completeTutorial();
  });
  app.tutorial.begin(app.sim, app.myId);
  app.tutView = '';
  document.body.classList.add('tutorial-on');
  $('net-status').textContent = '🎓 İlk Dalış (Çevrimdışı)';
  $('net-status').dataset.state = 'connected';
  app.lobbyState = app.sim.getLobbySnapshot();
  setScreen('lobby');
  renderLobby();
  renderTutorialPanel(true);
  sfx.play('ui');
}

function endTutorial() {
  app.tutorial = null;
  app.tutView = '';
  if ($('draft-tut-hint')) $('draft-tut-hint').style.display = 'none';
  document.body.classList.remove('tutorial-on');
  const el = $('tutorial-panel');
  if (el) { el.classList.remove('show'); el.innerHTML = ''; }
  if (app.sim) app.sim.tutorialMarker = null;
}

// Mezuniyet: bir kez +XP, başarım ve kıyafet
function completeTutorial() {
  const prog = getProgress();
  const gained = claimTutorialReward(prog);
  if (gained > 0) saveProgress(localStore, prog);
  app.tutorialXpPending = gained;
  applyTutorialXpToPanel();
  const newAch = unlockAchievement(TUTORIAL_ACH, true);
  app.tutorialReward = { xp: gained, ach: newAch };
  sfx.play('round_end');
  setTimeout(() => showToast(gained > 0
    ? `🎓 MEZUN OLDUN! +${gained} XP · 🎓 Akademi Laciverti kıyafeti açıldı`
    : '🎓 Mezuniyet maçını yine bitirdin — aferin kaptan!'), 300);
  renderTutorialPanel(true);
}

// Maç sonu XP paneline mezuniyet ödülünü ekle (maç kaydından önce ya da sonra gelebilir)
function applyTutorialXpToPanel() {
  const gained = app.tutorialXpPending || 0;
  const res = app.lastXpResult;
  if (!gained || !res || !app.matchRecordedKey) return;
  app.tutorialXpPending = 0;
  res.matchXp.lines.push({ label: '🎓 Mezuniyet ödülü', xp: gained });
  res.gained += gained;
  res.after = levelInfo(getProgress().xp);
  res.leveledUp = res.after.level > res.before.level;
  renderMatchXp(res);
}

function isTouchRecent() {
  if (app.touchAimMode || (app.lastTouchAt && performance.now() - app.lastTouchAt < 20000)) return true;
  try { return window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches; } catch (_) { return false; }
}

function renderTutorialPanel(force = false) {
  const el = $('tutorial-panel');
  const tut = app.tutorial;
  if (!el) return;
  if (!tut || !app.sim) {
    if (el.classList.contains('show')) { el.classList.remove('show'); el.innerHTML = ''; }
    return;
  }
  const step = tut.step;
  const idx = tut.stepIdx;
  const total = TUTORIAL_STEPS.length;
  const phase = app.sim.phase;
  let body = '';
  let actions = '';
  let progress = '';
  let title = `${step.icon} ${step.title}`;
  if (tut.finished) {
    const rw = app.tutorialReward || {};
    title = '🎓 Mezun Oldun!';
    body = `Artık denize hazırsın kaptan.${rw.xp ? ` <b>+${rw.xp} XP</b> ve <b>🎓 Akademi Laciverti</b> kıyafeti senin (lobide seçebilirsin).` : ''}<br>Sıradaki adım: arkadaşlarınla <b>online oda</b> kur ya da botlarla 2v2 oyna.`;
    actions = `
      <button class="btn-mini primary" data-tut="online">⚓ Online Oda Kur</button>
      <button class="btn-mini" data-tut="solo">🤖 Botlarla Oyna</button>
      <button class="btn-mini" data-tut="home">Ana Menü</button>`;
  } else if (step.id === 'match') {
    if (phase === 'lobby') {
      body = 'Mezuniyet maçından çıktın. Hazır olduğunda yeniden başlat.';
      actions = `<button class="btn-mini primary" data-tut="rematch">🔁 Maçı Yeniden Başlat</button>`;
    } else {
      body = matchHint(app.sim, app.myId) || step.text;
      progress = `Tur ${Math.min(app.sim.round, app.sim.totalRounds)}/${app.sim.totalRounds} · Skor ${app.sim.scores.A}-${app.sim.scores.B}`;
    }
    actions += `<button class="btn-mini danger" data-tut="exit">Öğreticiden Çık</button>`;
  } else {
    body = (isTouchRecent() && step.touch) ? step.touch : step.text;
    progress = tut.progressText();
    actions = step.info
      ? `<button class="btn-mini primary" data-tut="next">${idx + 1 === total - 1 ? '🎓 Mezuniyet Maçına Başla' : 'Devam'} <small>ENTER</small></button>`
      : `<button class="btn-mini" data-tut="next">Atla ⏭</button>`;
    actions += `<button class="btn-mini danger" data-tut="exit">Çık</button>`;
  }
  const key = `${tut.version}|${tut.finished}|${idx}|${phase}|${body}|${progress}`;
  if (!force && key === app.tutView) return;
  app.tutView = key;
  // İtem seçiminde ve VS ekranında panel kenara çekilir; seçim ipucu pencerenin içinde görünür
  const tucked = !tut.finished && step.id === 'match' && (phase === 'draft' || phase === 'intro');
  const dh = $('draft-tut-hint');
  if (dh) {
    dh.style.display = tucked && phase === 'draft' ? '' : 'none';
    if (tucked) dh.innerHTML = `<span class="tut-kicker">🎓 İLK DALIŞ</span> ${body}`;
  }
  el.classList.toggle('tucked', tucked);
  const dots = TUTORIAL_STEPS.map((s, i) => `<i class="${i < idx || tut.finished ? 'done' : i === idx ? 'cur' : ''}" title="${s.title}"></i>`).join('');
  el.classList.toggle('in-match', step.id === 'match' && phase !== 'lobby' && !tut.finished);
  el.classList.toggle('finished', tut.finished);
  el.innerHTML = `
    <div class="tut-head"><span class="tut-kicker">🎓 İLK DALIŞ · ${tut.finished ? 'TAMAMLANDI' : `ADIM ${idx + 1}/${total}`}</span><span class="tut-dots">${dots}</span></div>
    <div class="tut-title">${title}</div>
    <div class="tut-body">${body}</div>
    ${progress ? `<div class="tut-progress">${progress}</div>` : ''}
    <div class="tut-actions">${actions}</div>`;
  el.classList.add('show');
}

function handleTutorialAction(act) {
  const tut = app.tutorial;
  if (!tut || !app.sim) return;
  sfx.play('ui');
  if (act === 'next') {
    tut.next(app.sim, app.myId);
    if (app.sim.phase !== 'lobby') broadcastLobby();
  } else if (act === 'rematch') {
    app.hudCache = {};
    app.matchRecordedKey = '';
    app.draftRoundSeen = -1;
    tut.restartMatch(app.sim);
    broadcastLobby();
  } else if (act === 'exit' || act === 'home') {
    leaveRoom();
    return;
  } else if (act === 'online') {
    leaveRoom();
    startHostOnline();
    return;
  } else if (act === 'solo') {
    leaveRoom();
    startQuickSolo();
    return;
  }
  renderTutorialPanel(true);
}

function stepTutorial(dt) {
  const tut = app.tutorial;
  if (!tut || !app.sim) return;
  tut.update(app.sim, app.myId, dt);
  // Mezun olduktan sonra maç sonu ekranından çıkınca (rövanş / lobi) öğretici kapanır
  if (tut.finished && app.sim.phase !== 'match_end') {
    endTutorial();
    return;
  }
  renderTutorialPanel();
}

// ============================================================
// 💡 İLK KEZ İPUÇLARI (tüm maçlarda, her biri bir kez)
// ============================================================

function maybeShowTip(st, now) {
  if (!st || st.phase !== 'playing' || now < app.tipNextAt || now < app.tipCheckAt) return;
  app.tipCheckAt = now + 500;
  if (!app.tipSeen) app.tipSeen = loadSeenTips(localStore);
  const key = pickTip(st, app.myId, app.tipSeen);
  if (!key) return;
  app.tipSeen.add(key);
  saveSeenTips(localStore, app.tipSeen);
  const tip = TIPS[key];
  const el = $('tip-card');
  if (!el || !tip) return;
  el.innerHTML = `<b>💡 ${tip.icon} ${tip.title}</b><span>${tip.text}</span>`;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 8500);
  app.tipNextAt = now + 11000; // ipuçları üst üste binmesin
}

// ============================================================
// 🎥 KILLCAM — batınca son saniyelerin katilin gözünden yavaş çekim tekrarı
// ============================================================

function setKillcamEnabled(on, silent = false) {
  app.kcEnabled = Boolean(on);
  localStore.setItem('derinav_killcam_v1', app.kcEnabled ? '1' : '0');
  if (!app.kcEnabled && app.kc) stopKillcam();
  syncTpsOptsPanel();
  if (!silent) showToast(app.kcEnabled ? '🎥 Killcam açıldı (K ile kapatabilirsin)' : '🎥 Killcam kapatıldı (K ile tekrar açabilirsin)');
}

function startKillcam(me) {
  const rec = app.kcRec;
  const deathTs = rec.findDeathTs(app.myId);
  const newest = rec.buf.length ? rec.buf[rec.buf.length - 1].ts : NaN;
  const plan = planKillcam(me, deathTs, newest);
  if (!plan) return false;
  const player = new KillcamPlayer(rec.clip(plan.fromTs, plan.toTs), { myId: app.myId, deathTs, slow: plan.slow });
  if (player.done) return false;
  app.kc = { player, totalMs: player.totalRealMs(), elapsed: 0 };
  const recap = player.recap || me.deathRecap || {};
  const killerName = escapeHtmlLite(recap.killer || 'Deniz');
  const src = recap.src && recap.src !== recap.killer ? ` · ${escapeHtmlLite(recap.src)}` : '';
  const pov = player.viewerId !== app.myId ? '<span class="kc-pov">👁️ ONUN GÖZÜNDEN</span>' : '';
  $('kc-title').innerHTML = `<b>${killerName}</b> seni batırdı${src} ${pov}`;
  $('kc-fill').style.width = '0%';
  $('killcam').classList.add('show');
  document.body.classList.add('killcam-on');
  sfx.play('ui');
  return true;
}

function stopKillcam() {
  if (!app.kc) return;
  app.kc = null;
  if (app.clipRec?.kind === 'kc') finishClipRecord();
  $('killcam')?.classList.remove('show');
  document.body.classList.remove('killcam-on');
  const ph = app.liveState?.phase;
  if (ph && ph !== 'lobby' && $('screen-game').classList.contains('active')) syncPhaseScreens(ph);
}

// Her karede: batışı yakala, tekrarı başlat / ilerlet / bitir
function updateKillcam(now, dtMs) {
  const st = app.liveState;
  const me = st?.players?.find(p => p.id === app.myId);
  if (app.kc) {
    // Yeniden doğunca, sonraki tura geçilince ya da oyundan çıkınca tekrar hemen kapanır.
    // Batışın turu bitirdiği durumda tekrar tur sonu ekranında tamamlanır.
    const phaseOk = st && (st.phase === 'playing' || st.phase === 'round_end');
    if (!phaseOk || !me || me.alive || !$('screen-game').classList.contains('active')) {
      stopKillcam();
      return;
    }
    const pl = app.kc.player;
    if (pl.step(dtMs)) sfx.play('sink');
    app.kc.elapsed += dtMs;
    $('kc-fill').style.width = `${Math.round(Math.min(1, app.kc.elapsed / Math.max(1, app.kc.totalMs)) * 100)}%`;
    $('killcam').classList.toggle('slow', pl.rateAt(pl.t) < 1);
    if (pl.done) stopKillcam();
    return;
  }
  if (!st || st.phase !== 'playing' || !me) {
    app.kcPrevAlive = null;
    app.kcPendingAt = 0;
    return;
  }
  if (app.kcPrevAlive === true && !me.alive && app.kcEnabled) app.kcPendingAt = now + KILLCAM.startDelayMs;
  app.kcPrevAlive = Boolean(me.alive);
  if (me.alive) app.kcPendingAt = 0;
  if (app.kcPendingAt && now >= app.kcPendingAt) {
    app.kcPendingAt = 0;
    startKillcam(me);
  }
}

function joinOnlineRoom(rawCode, opts = {}) {
  const code = (rawCode || $('input-code').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (code.length < 3) {
    showToast('Lütfen geçerli bir oda kodu girin!');
    return;
  }
  // 🔌 Bu sekme bu odadan daha önce koptuysa eski kimlikle dön (kopyalanmış sekme o kimliği kullanmıyorsa)
  if (!('reuseId' in opts)) {
    const sameRoom = app.mode === 'client' && app.roomCode === code;
    const rec = loadRejoin(sessionStore(), code);
    if (opts.rejoin && sameRoom) {
      opts = { ...opts, reuseId: app.myId };
    } else if (rec) {
      const previousNet = app.net;
      isIdBusyElsewhere(tabChannel, rec.id).then(busy => {
        if (app.net === previousNet) joinOnlineRoom(code, { ...opts, reuseId: busy ? null : rec.id });
      });
      return;
    } else {
      opts = { ...opts, reuseId: null };
    }
  }
  const name = ($('input-name').value || '').trim() || `Tayfa${Math.floor(10 + Math.random() * 89)}`;
  app.myName = name.slice(0, 14);
  localStore.setItem('derinav_name', app.myName);

  stopHostTicker();
  clearTimeout(app.joinTimeout);
  app.joinAnswered = false;
  app.lastSeatPacketN = -Infinity;
  app.lastHostPacketAt = 0;
  // 🔌 Otomatik geri bağlanma: ekran son haliyle donuk kalır (lobiye atlayıp geri gelmez)
  if (opts.rejoin && app.mode === 'client' && (app.lobbyState || app.liveState)) {
    initNet(false, code, opts.reuseId);
    return;
  }
  app.mode = 'client';
  app.sim = null;
  app.pred = null;
  predictor.reset();
  interp.reset();
  app.pingMs = null;
  app.lastPingSent = 0;
  app.lobbyState = null;
  app.lastTeamPickSeq = undefined;
  app.liveState = null;
  app.lateJoinToast = false;
  if (!opts.rejoin) app.autoRejoinTries = 0;
  initNet(false, code, opts.reuseId);
  updateUrlRoom(code);
  setScreen('lobby');
  renderLobby();
  sfx.play('ui');
}

function leaveRoom() {
  clearTimeout(app.joinTimeout);
  app.joinTimeout = null;
  app.autoRejoinTries = 0;
  app.lastHostPacketAt = 0;
  app.pingMs = null;
  app.lastPingSent = 0;
  sfx.setMusicIntensity('off');
  const net = app.net;
  app.net = null;
  if (app.mode === 'client') net?.close({ type: 'leave' });
  else if (app.mode === 'host') net?.close({ type: 'hostClosed' });
  else net?.disconnect();
  stopHostTicker();
  app.mode = 'menu';
  app.sim = null;
  app.pred = null;
  predictor.reset();
  interp.reset();
  app.lobbyState = null;
  app.lastTeamPickSeq = undefined;
  app.liveState = null;
  app.roomCode = null;
  app.hudCache = {};
  app.lobbyRoam = false;
  app.prevMapVotes = null;
  endTutorial();
  stopKillcam();
  app.kcRec.reset();
  app.kcPendingAt = 0;
  app.kcPrevAlive = null;
  stopPotg(false);
  stopSpectate();
  app.potgCol.reset();
  app.potgAutoKey = '';
  $('overlay-invite').classList.remove('active');
  updateUrlRoom(null);
  setScreen('home');
}

function handleHostReceive(msg) {
  if (!app.sim) return;
  const sender = msg.from;
  const member = sender ? app.sim.slots.find(s => s.id === sender) : null;
  const awaySlot = member?.away ? member : null;
  const lastSeatCommand = app.seatCommands.get(sender);
  if ((msg.type === 'join' || msg.type === 'leave') && msg.n <= lastSeatCommand?.n) return;
  if (msg.type !== 'join' && msg.type !== 'pingRoom') {
    if (!member || (member.isBot && !awaySlot) || lastSeatCommand?.left) return;
    app.presence.seen(sender, Date.now());
  }
  // 🔌 Yerine bot oynayan misafirden yeniden ses geldi (sekmesine döndü / ağı düzeldi) → dümeni geri al
  if (awaySlot && msg.type !== 'join' && msg.type !== 'leave' && msg.type !== 'pingRoom' && !isKicked(sender, app.peerUids?.get(sender))) {
    app.sim.reclaimHuman(sender);
    announcePresence('back', sender, awaySlot.name);
    broadcastLobby();
    renderLobby();
  }
  switch (msg.type) {
    case 'pingRoom': {
      app.net?.send({ type: 'pongRoom', room: app.roomCode });
      break;
    }
    case 'join': {
      const uid = typeof msg.uid === 'string' ? msg.uid.slice(0, 24) : null;
      if (isKicked(sender, uid)) {
        app.net?.send({ type: 'kicked', to: sender });
        break;
      }
      if (app.sim.addHuman(sender, msg.name) < 0) {
        const cap = app.sim.settings.mode === '1v1' ? 2 : 6;
        app.net?.send({ type: 'roomFull', to: sender, cap });
        break;
      }
      app.seatCommands.set(sender, { n: msg.n, left: false });
      app.presence.seen(sender, Date.now());
      if (awaySlot) announcePresence('back', sender, awaySlot.name);
      if (uid) app.peerUids?.set(sender, uid);
      if (msg.skinId) app.sim.pickSkin(sender, msg.skinId);
      if (msg.lvl) app.sim.setLevel(sender, msg.lvl);
      broadcastLobby();
      if (app.sim.phase !== 'lobby') broadcastState();
      renderLobby();
      break;
    }
    case 'pickSkin': {
      app.sim.pickSkin(sender, msg.skinId);
      broadcastLobby();
      renderLobby();
      break;
    }
    case 'setLevel': {
      if (app.sim.setLevel(sender, msg.lvl)) {
        broadcastLobby();
        renderLobby();
      }
      break;
    }
    case 'leave': {
      app.presence.forget(sender);
      const leaving = app.sim.phase !== 'lobby' && !member.isBot ? member.name : null;
      app.sim.removeHuman(sender);
      app.seatCommands.set(sender, { n: msg.n, left: true });
      if (leaving) announcePresence('left', sender, leaving);
      app.net?.dropPeer?.(sender);
      broadcastLobby();
      renderLobby();
      break;
    }
    case 'pickChar': {
      app.sim.pickCharacter(sender, msg.charId);
      broadcastLobby();
      renderLobby();
      break;
    }
    case 'switchTeam': {
      app.sim.switchTeam(sender);
      broadcastLobby();
      renderLobby();
      break;
    }
    case 'mapVote': {
      if (app.sim.castMapVote(sender, msg.val)) {
        broadcastLobby();
        renderLobby();
        renderSettingsModal();
      }
      break;
    }
    case 'pickItems': {
      app.sim.setPlayerItems(sender, msg.items, msg.ready);
      broadcastLobby();
      renderDraftUI();
      break;
    }
    case 'unlockSkill': {
      if (app.sim.unlockSkill(sender, msg.skillId)) {
        broadcastLobby();
        renderDraftUI();
      }
      break;
    }
    case 'input': {
      if (!msg.input) break;
      app.sim.setInput(sender, msg.input);
      // SPACE, sıralı input ile aynı pakette gelir → istemci tahmini dash'i hangi seq'te yaptığını bilir
      if (Number.isFinite(msg.dash)) app.sim.triggerSpace(sender, msg.dash);
      break;
    }
    case 'useItem': {
      app.sim.triggerItem(sender, msg.slot, msg.aim);
      break;
    }
    case 'lobbyItem': {
      app.sim.setLobbyItem(sender, msg.slot, msg.itemId);
      break;
    }
    case 'space': {
      app.sim.triggerSpace(sender, msg.aim);
      break;
    }
    case 'dive': {
      app.sim.toggleDive(sender);
      break;
    }
    case 'emote': {
      app.sim.triggerEmote(sender, msg.idx);
      break;
    }
    case 'ping': {
      app.sim.triggerPing(sender, msg.x, msg.y);
      break;
    }
    case 'pingMs': {
      app.net?.send({ type: 'pongMs', to: sender, t: msg.t });
      break;
    }
    case 'netStats': {
      // 📊 Misafirin kendi ölçtüğü bağlantı kalitesi (ölçüm ekranı + tur sonu bulut telemetrisi)
      if (msg.s && typeof msg.s === 'object') perf.guestNet.set(sender, { ...msg.s, at: performance.now() });
      break;
    }
  }
}

function handleClientReceive(msg) {
  if (msg.type === 'lobby' || msg.type === 'state') {
    const members = msg.type === 'lobby' ? msg.data?.slots : msg.data?.players;
    const ownSeat = members?.some(p => p.id === app.myId && !p.isBot);
    if (ownSeat && Number.isFinite(msg.n)) app.lastSeatPacketN = Math.max(app.lastSeatPacketN, msg.n);
    if (!app.joinAnswered) {
      if (!ownSeat) return;
      app.joinAnswered = true;
      clearTimeout(app.joinTimeout);
      app.joinTimeout = null;
      if (app.autoRejoinTries > 0) {
        app.autoRejoinTries = 0;
        showToast('✅ Odaya geri döndün — kaldığın yerden devam!');
      }
    } else if (!ownSeat && msg.type === 'lobby' && msg.data?.phase === 'lobby' && msg.n > app.lastSeatPacketN) {
      startAutoRejoin();
      return;
    }
  }
  app.lastHostPacketAt = performance.now();
  switch (msg.type) {
    case 'presence': {
      if (msg.id === app.myId) {
        // Kendi bağlantın yarım koptu (kurucuya paket gitmedi ama ondan geliyor)
        if (msg.kind === 'away') showToast('⚠️ Bağlantın zayıf — sesin kurucuya ulaşmıyor, şimdilik yerine bot oynuyor');
        else if (msg.kind === 'back') showToast('✅ Bağlantın toparlandı — dümen yine sende!');
      } else if (msg.id && typeof msg.name === 'string') {
        showToast(presenceText(msg.kind, msg.name.slice(0, 20)));
      }
      break;
    }
    case 'pongMs': {
      if (msg.to === app.myId && typeof msg.t === 'number') {
        app.pingMs = Math.max(1, Math.min(999, Date.now() - msg.t));
        perf.ping.add(app.pingMs);
      }
      break;
    }
    case 'hostClosed': {
      leaveRoom();
      showToast('ℹ️ Oda kurucusu odadan ayrıldı.');
      break;
    }
    case 'kicked': {
      if (msg.to !== app.myId) break;
      if (app.joinTimeout) { clearTimeout(app.joinTimeout); app.joinTimeout = null; }
      leaveRoom();
      $('input-code').value = '';
      showToast('🚪 Oda kurucusu seni lobiden çıkardı.');
      break;
    }
    case 'roomFull': {
      if (msg.to !== app.myId) break;
      if (app.joinTimeout) { clearTimeout(app.joinTimeout); app.joinTimeout = null; }
      leaveRoom();
      showToast(`🚫 Oda dolu (${msg.cap || 6} kişi).`);
      break;
    }
    case 'lobby': {
      const prevJson = app.lobbyState ? JSON.stringify(app.lobbyState) : '';
      app.lobbyState = msg.data;
      checkVersionMismatch(app.lobbyState?.version);
      syncPhaseScreens(app.lobbyState.phase);
      if (app.lobbyState.phase === 'lobby') {
        if (JSON.stringify(app.lobbyState) !== prevJson) renderLobby();
      } else if (app.lobbyState.phase === 'draft') {
        renderDraftUI();
      }
      break;
    }
    case 'state': {
      app.liveState = msg.data;
      interp.push(msg.data, performance.now());
      app.kcRec.record(msg.data); // 🎥 killcam tamponu
      app.potgCol.record(msg.data); // 🏆 Maçın Anı
      if (app.liveState.phase === 'lobby') {
        reconcileClientPrediction(app.liveState);
        updateLobbyRoamHud(app.liveState);
      } else {
        syncPhaseScreens(app.liveState.phase);
        reconcileClientPrediction(app.liveState);
        updateHudFromState(app.liveState);
        if (!app.lateJoinToast && app.liveState.phase === 'playing' && lateJoinSlot(app.liveState)) {
          app.lateJoinToast = true;
          showToast('⏳ Maç sürüyor — bir sonraki turda sen de oynayacaksın! Bu arada takımını izle.');
        }
      }
      break;
    }
    case 'sfx': {
      // Kendi atış sesimizi zaten basar basmaz çaldık → host'tan dönen kopyayı atla
      if (msg.by === app.myId && consumeLocalFireSfx(msg.name)) break;
      if (!msg.targetId || msg.targetId === app.myId) {
        sfx.play(msg.name);
      }
      break;
    }
    case 'ach': {
      if (!msg.targetId || msg.targetId === app.myId) {
        unlockAchievement(msg.id);
      }
      break;
    }
  }
}

// ============================================================
// CLIENT-SIDE PREDICTION & SMOOTH RECONCILIATION (ZERO-LAG)
// ============================================================

function buildPredCtx(st, me) {
  return {
    map: SEA_MAPS[(st.mapIndex || 0) % SEA_MAPS.length],
    ch: CHAR_MAP[me.charId] || CHARACTERS[0],
    lobby: st.phase === 'lobby',
    fly: (me.fly || 0) > 0,
    sub: Boolean(me.submerged),
    tideSign: st.tide?.sign === -1 ? -1 : 1,
    wind: st.gale && st.gale.state === 'blow' ? { x: st.gale.dx * (st.gale.push || 0), y: st.gale.dy * (st.gale.push || 0) } : null,
    breakables: st.breakables || [],
    whirl: st.whirl || null, // 🌀
    fallbackMs: estimateMaxSpeed(me, st)
  };
}

function reconcileClientPrediction(st) {
  if (app.mode !== 'client' || !isControllablePhase(st)) {
    predictor.reset();
    app.pred = null;
    return;
  }
  const me = st.players?.find(p => p.id === app.myId);
  if (!me || !me.alive) {
    predictor.reset();
    app.pred = null;
    return;
  }
  // Host konumunu temel al, henüz işlenmemiş kendi input'larımızı yeniden oyna (geriye çekme yok)
  predictor.reconcile(me, st.round, buildPredCtx(st, me));
  app.pred = predictor;
}

function stepClientPrediction(dt, mv) {
  if (app.mode !== 'client' || !app.pred || !isControllablePhase(app.liveState)) return;
  const me = app.liveState.players?.find(p => p.id === app.myId);
  if (!me || !me.alive) return;
  predictor.step(dt, mv.mx, mv.my, buildPredCtx(app.liveState, me));
}

function broadcastLobby() {
  if (!app.sim) return;
  app.lobbyState = app.sim.getLobbySnapshot();
  if (app.mode === 'host' && app.net?.connected) {
    app.net.send({ type: 'lobby', data: app.lobbyState });
  }
  syncPhaseScreens(app.lobbyState.phase);
}

function toggleLobbyItemPicker(force) {
  app.lobbyPickerOpen = typeof force === 'boolean' ? force : !app.lobbyPickerOpen;
  const el = $('lobby-item-picker');
  if (!el) return;
  el.classList.toggle('open', app.lobbyPickerOpen);
  $('btn-roam-gear')?.classList.toggle('selected', app.lobbyPickerOpen);
  if (app.lobbyPickerOpen) renderLobbyItemPicker();
}

function renderLobbyItemPicker() {
  const el = $('lobby-item-picker');
  if (!el) return;
  const me = app.liveState?.players?.find(p => p.id === app.myId);
  const curId = me?.items?.[app.lobbyPickerSlot]?.id || '';
  el.innerHTML = `
    <div class="lip-head">
      <div class="lip-title">🎒 Isınma Koyunda 24 İtemi Canlı Dene (Hedef Kuklasında Test Et!)</div>
      <div class="lip-slot-tabs">
        <button class="lip-tab ${app.lobbyPickerSlot === 0 ? 'active' : ''}" data-lip-slot="0">Slot 1 [1]</button>
        <button class="lip-tab ${app.lobbyPickerSlot === 1 ? 'active' : ''}" data-lip-slot="1">Slot 2 [2]</button>
        <button class="lip-tab" id="btn-lip-close">✕</button>
      </div>
    </div>
    <div class="lip-grid">
      ${FFA_ITEMS.map(it => `
        <button class="lip-btn ${it.id === curId ? 'equipped' : ''} ${it.firearm ? 'firearm' : ''} ${it.melee ? 'melee' : ''}" data-lip-item="${it.id}" title="${it.desc}">
          <span>${it.icon}</span><span>${it.name}</span>
        </button>
      `).join('')}
    </div>
  `;
  el.querySelectorAll('[data-lip-slot]').forEach(b => {
    b.onclick = () => {
      app.lobbyPickerSlot = Number(b.dataset.lipSlot);
      sfx.play('ui');
      renderLobbyItemPicker();
    };
  });
  const closeBtn = $('btn-lip-close');
  if (closeBtn) closeBtn.onclick = () => { sfx.play('ui'); toggleLobbyItemPicker(false); };
  el.querySelectorAll('[data-lip-item]').forEach(b => {
    b.onclick = () => {
      const itemId = b.dataset.lipItem;
      const slot = app.lobbyPickerSlot;
      sfx.play('ui');
      if (app.sim) {
        app.sim.setLobbyItem(app.myId, slot, itemId);
      } else {
        app.net?.send({ type: 'lobbyItem', slot, itemId });
      }
      selectSlot(slot);
      toggleLobbyItemPicker(false);
    };
  });
}

function updateLobbyRoamHud(st) {
  if (!st || st.phase !== 'lobby') return;
  const g = st.lobbyGoals || { A: 0, B: 0 };
  const poloKey = `${g.A}_${g.B}`;
  if (app.hudCache._polo !== poloKey) {
    app.hudCache._polo = poloKey;
    const el = $('roam-polo-score');
    if (el) el.textContent = `🏐 ALTIN ${g.A} - ${g.B} TURKUAZ`;
  }
  const me = st.players?.find(p => p.id === app.myId);
  if (me?.items) {
    const itKey = `${me.items[0]?.id || ''}_${me.items[1]?.id || ''}`;
    if (app.hudCache._roamItems !== itKey) {
      app.hudCache._roamItems = itKey;
      for (let i = 0; i < 2; i++) {
        const def = ALL_ITEMS[me.items[i]?.id];
        const btn = document.querySelector(`[data-roam-slot="${i}"]`);
        if (btn && def) {
          const shortName = def.name.length > 13 ? def.name.slice(0, 12) + '…' : def.name;
          btn.innerHTML = `${def.icon} ${shortName} <small>[${i + 1}]</small>`;
        }
      }
      if (app.lobbyPickerOpen) renderLobbyItemPicker();
    }
  }
  const bKey = st.banner ? String(st.banner.id) : 'none';
  if (app.hudCache._roamBanner !== bKey) {
    app.hudCache._roamBanner = bKey;
    renderHudBanner(st.banner);
  }
}

function broadcastState() {
  if (!app.sim) return;
  const snapT0 = performance.now();
  app.liveState = app.sim.getStateSnapshot();
  const snapT1 = performance.now();
  app.liveState.ts = Math.round(snapT1); // misafir interpolasyonu için host zaman damgası
  app.kcRec.record(app.liveState); // 🎥 killcam tamponu
  app.potgCol.record(app.liveState); // 🏆 Maçın Anı
  perf.snapshotMs = perf.snapshotMs * 0.9 + (snapT1 - snapT0) * 0.1;
  app.hostStateDirty = false;
  if (app.mode === 'host' && app.net?.connected) {
    app.net.send({ type: 'state', data: app.liveState });
  }
  if (app.liveState.phase === 'lobby') {
    updateLobbyRoamHud(app.liveState);
  } else {
    syncPhaseScreens(app.liveState.phase);
    updateHudFromState(app.liveState);
  }
}

function syncPhaseScreens(phase) {
  if (phase === 'lobby') {
    app.hudCache = {};
    sfx.setMusicIntensity('off');
    setScreen('lobby');
    $('overlay-draft').classList.remove('active');
    $('overlay-intro').classList.remove('active');
    $('overlay-round').classList.remove('active');
    $('overlay-match').classList.remove('active');
  } else {
    setScreen('game');
    if (phase === 'match_end' && app.liveState) maybeAutoPotg(app.liveState);
    $('overlay-draft').classList.toggle('active', phase === 'draft');
    $('overlay-intro').classList.toggle('active', phase === 'intro');
    // 🎬 Son Vuruş Slow-Mo (0.95s) boyunca tur sonu penceresini gizle ki yavaş çekim görünsün!
    // 🎥 Killcam sürerken tur sonu penceresi bekler (tekrar bitince açılır)
    $('overlay-round').classList.toggle('active', phase === 'round_end' && !app.liveState?.slowMo && !app.kc);
    $('overlay-match').classList.toggle('active', phase === 'match_end' && !app.potg); // 🏆 tekrar bitince açılır
    if (phase !== 'playing') {
      sfx.setMusicIntensity('off');
      $('death-recap-card')?.classList.remove('show');
    }

    if (phase === 'draft') {
      const roundNum = (app.lobbyState?.round || app.liveState?.round || 1);
      if (app.draftRoundSeen !== roundNum) {
        if (roundNum === 1) {
          // 🔄 Yeni maç / Rematch başlarken önbellek ve kariyer kilidini sıfırla!
          app.hudCache = {};
          app.matchRecordedKey = '';
        }
        app.draftRoundSeen = roundNum;
        app.draftPicks = [];
        app.activeSlot = 0;
        app.eventCutsceneSeen = '';
      }
      renderDraftUI();
    } else if (phase === 'intro' && app.liveState) {
      renderIntroVS(app.liveState);
    } else if (phase === 'round_end' && app.liveState) {
      renderRoundEnd(app.liveState);
    } else if (phase === 'match_end' && app.liveState) {
      renderMatchEnd(app.liveState);
    }
  }
}

// ============================================================
// LOBBY RENDERING (2v2 TEAMS + 6 CHARACTERS)
// ============================================================

function renderLobby() {
  $('lobby-code').textContent = app.roomCode || '----';
  const isHostLike = app.mode === 'host' || app.mode === 'offline';
  syncNightButton();
  $('btn-start-match').style.display = isHostLike ? '' : 'none';
  $('btn-fill-bots').style.display = isHostLike ? '' : 'none';
  $('btn-open-settings').style.display = isHostLike ? '' : 'none';
  if ($('btn-weekly-apply')) $('btn-weekly-apply').style.display = isHostLike ? '' : 'none';
  $('btn-copy-link').style.display = app.mode === 'offline' ? 'none' : '';
  $('client-wait-msg').style.display = isHostLike ? 'none' : '';

  const st = app.lobbyState;
  if (!st) {
    $('team-a-slots').innerHTML = '<div class="slot-card empty">Oda bilgisi bekleniyor...</div>';
    $('team-b-slots').innerHTML = '<div class="slot-card empty">Oda bilgisi bekleniyor...</div>';
    $('lobby-rules-summary').innerHTML = '';
    return;
  }

  const mode = st.settings?.mode || '2v2';
  const isFfa = mode === 'ffa' || mode === 'crown';
  const isCrown = mode === 'crown';
  const isRaid = mode === 'raid';
  const ts = st.settings?.teamSize === 3 ? 3 : 2;
  const tsLabel = `${ts}v${ts}`;
  $('lobby-mode-kicker').textContent = mode === '1v1'
    ? 'İKİ İTEMLİ OYUN · 1v1 DÜELLO'
    : isRaid
      ? `İKİ İTEMLİ OYUN · 💰 SANDIK BASKINI (${tsLabel})`
      : isCrown
      ? 'İKİ İTEMLİ OYUN · 👑 ALTIN TAÇ'
      : isFfa
        ? 'İKİ İTEMLİ OYUN · HERKES TEK'
        : `İKİ İTEMLİ OYUN · ${tsLabel} TAKIM LOBİSİ`;
  $('btn-switch-team').style.display = isFfa ? 'none' : '';
  $('team-a-title').textContent = isFfa ? 'OYUNCULAR (1-3)' : 'TAKIM A (ALTIN)';
  $('team-a-role').textContent = isRaid ? '💰 Sol Sandık' : isCrown ? '👑 100 Puan Kazanır' : isFfa ? '💀 Herkes Tek' : '1. Tur: Avcılar 🎯';
  $('team-b-title').textContent = isFfa ? 'OYUNCULAR (4-6)' : 'TAKIM B (TURKUAZ)';
  $('team-b-role').textContent = isRaid ? '💰 Sağ Sandık' : isCrown ? '👑 Tacı Kap & Koru!' : isFfa ? '💀 Son Kalan Kazanır' : '1. Tur: Avlar 🌊';
  document.querySelectorAll('[data-qmode]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.qmode === mode);
    btn.disabled = !isHostLike;
    if (btn.dataset.qmode === '2v2') btn.textContent = `👥 ${tsLabel}`;
  });
  // 👥 Takım Boyutu: sadece takım modlarında; 4'ten fazla insan varken 2v2 kilitli
  const isTeamMode = mode === '2v2' || isRaid;
  const humanCount = (st.slots || []).filter(s => s.id && !s.isBot).length;
  const tsBar = $('lobby-quick-teamsize');
  if (tsBar) tsBar.style.display = isTeamMode ? '' : 'none';
  document.querySelectorAll('[data-qteam]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.qteam) === ts);
    btn.disabled = !isHostLike || (btn.dataset.qteam === '2' && humanCount > 4);
  });
  const curLives = String(st.settings?.lives || 1);
  document.querySelectorAll('[data-qlives]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.qlives === curLives);
    btn.disabled = !isHostLike;
  });
  renderLobbyRulesSummary(st);
  renderTeamTools(st, isHostLike, isTeamMode, humanCount);
  renderLobbyCup(st, humanCount);

  // 🚪 Sadece online Host, sadece lobi fazında oyuncu atabilir (iki tıklamalı onay)
  const canKick = app.mode === 'host' && st.phase === 'lobby';
  const kickArmed = (id) => app.kickArm && app.kickArm.id === id && performance.now() < app.kickArm.until;

  const renderSlot = (s) => {
    const ch = CHAR_MAP[s.charId] || CHARACTERS[0];
    const isMe = s.id === app.myId;
    if (!s.id) {
      return `
        <div class="slot-card empty">
          <span>Boş Oyuncu Yeri</span>
          ${isHostLike ? `<button class="btn-mini" data-add-bot="${s.idx}">+ Bot Ekle</button>` : ''}
        </div>
      `;
    }
    return `
      <div class="slot-card ${isMe ? 'me' : ''}">
        <div class="slot-avatar" style="background:${ch.color}22;border-color:${ch.color}">${getCharPortraitSvg(s.charId)}</div>
        <div class="slot-info">
          <div class="slot-name">${!s.isBot && s.lvl ? lvlBadge(s.lvl, 'sm') : ''}${escapeHtmlLite(s.name)} ${isMe ? '<span class="tag-me">SEN</span>' : ''} ${s.away ? '<span class="tag-bot tag-away" title="Bağlantısı koptu — dönene kadar yerine bot oynuyor">🔌 KOPTU</span>' : (s.isBot ? '<span class="tag-bot">BOT</span>' : '')} ${(s.wins || 0) > 0 ? `<span class="tag-wins" title="Bu akşamki maç galibiyeti">🏆 ${s.wins}</span>` : ''}</div>
          <div class="slot-char">${ch.name} · ${ch.roleTag}</div>
        </div>
        ${isHostLike && s.isBot ? `<button class="btn-mini danger" data-del-bot="${s.idx}">Çıkar</button>` : ''}
        ${canKick && !s.isBot && !isMe ? `<button class="btn-mini danger" data-kick="${escapeHtmlLite(s.id)}" title="Oyuncuyu lobiden at">${kickArmed(s.id) ? 'Emin misin?' : '🚪 At'}</button>` : ''}
      </div>
    `;
  };

  $('team-a-slots').innerHTML = st.slots.filter(s => s.team === 'A').map(renderSlot).join('');
  $('team-b-slots').innerHTML = st.slots.filter(s => s.team === 'B').map(renderSlot).join('');

  document.querySelectorAll('[data-add-bot]').forEach(btn => {
    btn.onclick = () => {
      if (!app.sim) return;
      app.sim.addBot(Number(btn.dataset.addBot));
      broadcastLobby();
      renderLobby();
      sfx.play('ui');
    };
  });
  document.querySelectorAll('[data-del-bot]').forEach(btn => {
    btn.onclick = () => {
      if (!app.sim) return;
      app.sim.removeBot(Number(btn.dataset.delBot));
      broadcastLobby();
      renderLobby();
      sfx.play('ui');
    };
  });
  document.querySelectorAll('[data-kick]').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.kick;
      if (kickArmed(id)) {
        kickPlayer(id);
        return;
      }
      app.kickArm = { id, until: performance.now() + 3000 };
      renderLobby();
      sfx.play('ui');
      setTimeout(() => {
        if (app.kickArm?.id === id && performance.now() >= app.kickArm.until) {
          app.kickArm = null;
          if (app.mode === 'host' && app.sim?.phase === 'lobby') renderLobby();
        }
      }, 3100);
    };
  });

  const mySlot = st.slots.find(s => s.id === app.myId);
  const myCharId = mySlot?.charId || 'kaptan';
  const mySkinId = mySlot?.skinId || app.mySkin || 'auto';

  // 🚩 Tekne Rengi & Köpük İzi Seçici (+3 Başarımla Açılan Gizli Kıyafet!)
  const skinRow = $('skin-picker-row');
  if (skinRow) {
    syncCareerAchievements(loadCareer(), true);
    const unlockedAch = getUnlockedAchievements();
    const myLvl = getMyLevel();
    skinRow.innerHTML = BOAT_SKINS.map(sk => {
      const isLocked = isSkinLocked(sk, unlockedAch, myLvl);
      const tip = isLocked ? `🔒 Açmak için: ${skinLockText(sk)}` : `${sk.icon} ${sk.name}`;
      return `
        <button class="skin-chip ${sk.id === mySkinId ? 'selected' : ''} ${isLocked ? 'locked' : ''}" data-skin="${sk.id}" data-locked="${isLocked ? '1' : '0'}" title="${tip}" style="--sk-col:${sk.hull || '#38bdf8'}">
          <span class="skin-dot"></span>${isLocked ? '🔒 ' : ''}${sk.icon} ${sk.name}
        </button>
      `;
    }).join('');
    document.querySelectorAll('[data-skin]').forEach(btn => {
      btn.onclick = () => {
        const skinId = btn.dataset.skin;
        if (btn.dataset.locked === '1') {
          const sk = BOAT_SKINS.find(s => s.id === skinId);
          sfx.play('empty');
          showToast(sk ? `🔒 Kilitli Kıyafet! Açmak için: ${skinLockText(sk)}` : '🔒 Bu kıyafet kilitli!');
          return;
        }
        app.mySkin = skinId;
        localStore.setItem('derinav_skin', skinId);
        sfx.play('ui');
        if (app.sim) {
          app.sim.pickSkin(app.myId, skinId);
          broadcastLobby();
          renderLobby();
        } else {
          app.net?.send({ type: 'pickSkin', skinId });
        }
      };
    });
  }

  $('char-grid').innerHTML = CHARACTERS.map(c => {
    const selected = c.id === myCharId;
    return `
      <button class="char-card ${selected ? 'selected' : ''}" data-char="${c.id}" style="--char-color:${c.color}">
        <div class="char-head">
          <span class="char-ico">${getCharPortraitSvg(c.id)}</span>
          <div>
            <div class="char-title">${c.name}</div>
            <div class="char-sub">${c.roleTag}</div>
          </div>
        </div>
        <p class="char-passive">${c.passive}</p>
        <div class="char-stats">
          <span>🫁 ${c.breath} · 🌊 ${c.hp}</span>
          <span>⚡ ${'★'.repeat(c.stats.speed)}</span>
        </div>
      </button>
    `;
  }).join('');

  document.querySelectorAll('[data-char]').forEach(btn => {
    btn.onclick = () => {
      const charId = btn.dataset.char;
      sfx.play('ui');
      if (app.sim) {
        app.sim.pickCharacter(app.myId, charId);
        broadcastLobby();
        renderLobby();
      } else {
        app.net?.send({ type: 'pickChar', charId });
      }
    };
  });
}

function buildMapPreviewHtml(map, round, totalRounds, voyageFrom = null) {
  if (!map) return '';
  const svg = krokiSvg(map); // 🧭 v14.7: tek kroki çizimi (worldmap.js)
  // ⛵ v14.4: Yolculuk — önceki duraktan (ilk turda Isınma Koyu) bu haritaya rota
  const voyage = voyageFrom ? buildVoyageSvg(voyageFrom, map.id) : '';
  const route = !voyageFrom
    ? ''
    : voyageFrom === map.id
      ? `<div class="mp-route">⚓ Aynı sularda kalıyoruz</div>`
      : `<div class="mp-route">⛵ ${placeName(voyageFrom)} ➜ ${map.icon} ${map.name} · ${seaMiles(voyageFrom, map.id)} deniz mili</div>`;
  return `
    ${voyage}
    ${svg}
    <div class="mp-copy">
      <div class="mp-kicker">🗺️ BU TURUN HARİTASI · TUR ${round}/${totalRounds}</div>
      <div class="mp-title">${map.icon || '🗺️'} ${map.name}</div>
      ${route}
      <div class="mp-sub">${map.subtitle || ''}</div>
    </div>
  `;
}

// ⛵ Bu turun yolculuğu nereden başlıyor? Önceki turun haritası, yoksa lobi limanı.
// (Sadece istemcide hesaplanır — ağ mesajı yok; aynı tur tekrar çizilirse aynı rota döner.)
function voyageFromFor(round, mapId) {
  const prev = app.voyage;
  if (prev && prev.round === round && prev.mapId === mapId) return prev.from;
  const from = prev && round > 1 && prev.round === round - 1 ? prev.mapId : 'port';
  app.voyage = { round, mapId, from };
  return from;
}

// ============================================================
// PRE-ROUND 2-ITEM DRAFT UI
// ============================================================

function renderDraftUI() {
  const st = app.lobbyState;
  if (!st || st.phase !== 'draft') return;

  const mySlot = st.slots.find(s => s.id === app.myId);
  if (!mySlot) return;

  const isCrown = st.settings?.mode === 'crown';
  const isRaid = st.settings?.mode === 'raid';
  // 💰 Sandık Baskını: takımlar A/B ama herkes simetrik (FFA eşya havuzu)
  const isFfa = st.settings?.mode === 'ffa' || isCrown || isRaid;
  // Rol host'tan gelir (uzatmada yazı-tura); eski host'larla uyum için tur numarasına geri düş
  const teamAIsHunter = st.hunterTeam ? st.hunterTeam === 'A' : st.round % 2 === 1;
  const myRole = isFfa
    ? 'ffa'
    : ((mySlot.team === 'A') ? (teamAIsHunter ? 'hunter' : 'prey') : (teamAIsHunter ? 'prey' : 'hunter'));
  const pool = isFfa ? FFA_ITEMS : (myRole === 'hunter' ? HUNTER_ITEMS : PREY_ITEMS);
  const map = SEA_MAPS[(st.mapIndex || 0) % SEA_MAPS.length];

  $('draft-round-badge').textContent = `TUR ${st.round} / ${st.totalRounds} · ${map.name.toUpperCase()}`;
  $('draft-timer').textContent = `${Math.max(0, st.phaseTimer)}s`;
  setIfChanged('draftMapCard', `${st.round}_${map.id}`, () => {
    const mc = $('draft-map-card');
    if (!mc) return;
    mc.style.setProperty('--mp-acc', map.accent || '#38bdf8');
    mc.innerHTML = buildMapPreviewHtml(map, st.round, st.totalRounds, voyageFromFor(st.round, map.id));
    playVoyage(mc.querySelector('.wv-svg'));
  });

  const bannerKey = `${st.round}_${st.settings?.mode}_${myRole}_${st.roundEvent || ''}`;
  setIfChanged('draftBanner', bannerKey, () => {
    const ev = st.roundEvent ? ROUND_EVENT_MAP[st.roundEvent] : null;
    const evHtml = ev ? `<div class="event-pill-inline" style="border-color:${ev.color};color:${ev.color}">🎲 TUR OLAYI: ${ev.icon} <b>${ev.name}</b> — ${ev.desc}</div>` : '';
    const roleBox = $('draft-role-banner');
    const roleCls = isFfa ? 'hunter' : myRole;
    roleBox.className = `role-banner ${roleCls}`;
    const draftModal = document.querySelector('#overlay-draft .draft-modal');
    if (draftModal) {
      draftModal.classList.toggle('role-hunter', roleCls === 'hunter');
      draftModal.classList.toggle('role-prey', roleCls === 'prey');
    }
    roleBox.innerHTML = (isRaid
      ? `<strong>💰 SANDIK BASKINI</strong> — Rakip sandıktan altın kap, kendi sandığına getir. <b>3 teslim</b> eden kazanır.`
      : isCrown
      ? `<strong>👑 ALTIN TAÇ</strong> — Tacı kap, <b>100 puana</b> ilk ulaşan kazanır.`
      : isFfa
        ? `<strong>💀 HERKES TEK</strong> — Son ayakta kalan kazanır.`
        : myRole === 'hunter'
          ? `<strong>🎯 AVCISIN</strong> — ${st.settings?.mode === '1v1' ? 'Avı' : 'Avları'} suya göm!`
          : `<strong>🌊 AVSIN</strong> — Süreyi tamamla veya ${st.settings?.mode === '1v1' ? 'Avcıyı' : 'Avcıları'} batır!`) + evHtml;
  });

  // 🌿 Yetenek Ağacı (Skill Tree) paneli — sadece puan/yetenek değiştiğinde yeniden çiz (sıfır titreşim!)
  const mySkills = mySlot.skills || [];
  const pts = mySlot.skillPoints || 0;
  const treeKey = `${st.round}_${Boolean(st.settings?.skillTree)}_${pts}_${mySkills.join(',')}`;
  setIfChanged('draftTree', treeKey, () => {
    const treeWrap = $('draft-skill-tree');
    if (!treeWrap) return;
    if (st.settings?.skillTree) {
      treeWrap.style.display = 'block';
      treeWrap.innerHTML = `
        <div class="skill-tree-head">
          <span>🌿 <b>Yetenek Ağacı</b></span>
          <span class="skill-pts-pill ${pts > 0 ? 'has-pts' : ''}">${pts > 0 ? `✨ ${pts} Puan` : 'Kullanıldı ✓'}</span>
        </div>
        <div class="skill-branches">
          ${SKILL_TREE.map(br => `
            <div class="skill-branch" style="--br-col:${br.color}">
              <div class="branch-title">${br.title}</div>
              <div class="branch-nodes">
                ${br.nodes.map((n, idx) => {
                  const owned = mySkills.includes(n.id);
                  const prereqOk = idx === 0 || mySkills.includes(br.nodes[idx - 1].id);
                  const canBuy = !owned && prereqOk && pts > 0;
                  return `
                    <button class="skill-node ${owned ? 'owned' : canBuy ? 'avail' : 'locked'}"
                      data-skill="${n.id}" ${canBuy ? '' : 'disabled'} title="${n.name}: ${n.desc}">
                      <span class="sk-ico">${n.icon}</span>
                      <span class="sk-txt"><b>${n.name}</b><small>${n.desc}</small></span>
                      ${owned ? '<span class="sk-check">✓</span>' : ''}
                    </button>
                  `;
                }).join('<span class="sk-arrow">→</span>')}
              </div>
            </div>
          `).join('')}
        </div>
      `;
      document.querySelectorAll('[data-skill]').forEach(btn => {
        btn.onclick = () => {
          const skillId = btn.dataset.skill;
          if (app.sim) {
            if (app.sim.unlockSkill(app.myId, skillId)) {
              broadcastLobby();
              renderDraftUI();
            }
          } else {
            app.net?.send({ type: 'unlockSkill', skillId });
          }
        };
      });
    } else {
      treeWrap.style.display = 'none';
    }
  });

  const isRandomMode = Boolean(st.settings?.randomItems);
  if (isRandomMode && mySlot.items.length === 2) {
    app.draftPicks = [...mySlot.items];
  }
  const locked = mySlot.readyItems && mySlot.items.length === 2;
  const itemsLocked = locked || isRandomMode;
  const picks = (locked || isRandomMode) ? mySlot.items : app.draftPicks;

  // İtem kartları & önizleme çubuğu: sadece seçim/filtre/rol değiştiğinde yeniden çiz (hover asla titremez!)
  const gridKey = `${st.round}_${myRole}_${app.draftFilter}_${locked}_${isRandomMode}_${picks.join(',')}`;
  setIfChanged('draftGrid', gridKey, () => {
    const renderSlotChip = (slotNum) => {
      const id = picks[slotNum];
      if (!id) return `<div class="preview-slot empty">SLOT ${slotNum + 1}: Boş</div>`;
      const def = ALL_ITEMS[id];
      return `
        <div class="preview-slot filled ${def.firearm ? 'firearm' : ''}">
          <span><b>${slotNum + 1}.</b> ${def.icon} ${def.name}</span>
          ${!itemsLocked ? `<button class="preview-x" data-rm-slot="${slotNum}" title="Kaldır">✕</button>` : ''}
        </div>
      `;
    };
    $('draft-loadout-preview').innerHTML = renderSlotChip(0) + renderSlotChip(1);
    document.querySelectorAll('[data-rm-slot]').forEach(btn => {
      btn.onclick = () => {
        app.draftPicks.splice(Number(btn.dataset.rmSlot), 1);
        sfx.play('ui');
        renderDraftUI();
      };
    });

    document.querySelectorAll('[data-dfilter]').forEach(b => {
      b.classList.toggle('active', b.dataset.dfilter === app.draftFilter);
    });
    const visiblePool = pool.filter(it => {
      if (app.draftFilter === 'firearm') return it.firearm;
      if (app.draftFilter === 'melee') return it.melee;
      if (app.draftFilter === 'util') return !it.firearm && !it.melee;
      return true;
    });

    // 🔗 İkili İtem Kombo Bannerı & Uyumlu İtem İşaretleri
    const activeCombo = getActiveCombo(picks);
    const partnerList = picks.length === 1 ? getComboPartners(picks[0]) : [];
    const partnerIds = new Set(partnerList.map(x => x.partnerId));
    const comboBanner = $('draft-combo-banner');
    if (comboBanner) {
      if (isRandomMode) {
        comboBanner.className = 'draft-combo-banner';
        comboBanner.innerHTML = `🎲 <b>SÜRPRİZ 2 İTEM MODU:</b> İtemlerin bu tur rastgele dağıtıldı!${activeCombo ? ` · 🔥 <b>KOMBO:</b> ${activeCombo.icon} ${activeCombo.name}!` : ' Yeteneğini seçip Onayla!'}`;
        comboBanner.style.display = 'block';
      } else if (activeCombo) {
        comboBanner.className = 'draft-combo-banner';
        comboBanner.innerHTML = `🔥 <b>İKİLİ KOMBO AKTİF:</b> ${activeCombo.icon} <b>${activeCombo.name}</b> — ${activeCombo.desc}`;
        comboBanner.style.display = 'block';
      } else if (partnerList.length > 0) {
        const names = partnerList.map(x => ALL_ITEMS[x.partnerId]?.name).filter(Boolean).join(', ');
        comboBanner.className = 'draft-combo-banner hint';
        comboBanner.innerHTML = `🔗 <b>KOMBO İPUCU:</b> <b>${names}</b> ile eşleştirirsen ekstra sinerji bonusu açılır!`;
        comboBanner.style.display = 'block';
      } else {
        comboBanner.style.display = 'none';
      }
    }

    $('draft-grid').innerHTML = visiblePool.map(it => {
      const idx = picks.indexOf(it.id);
      const isPicked = idx >= 0;
      const isPartner = !isPicked && partnerIds.has(it.id);
      return `
        <button class="item-card ${isPicked ? 'picked' : ''} ${isPartner ? 'combo-partner' : ''} ${it.firearm ? 'firearm' : ''} ${it.melee ? 'melee' : ''}" data-item="${it.id}" ${itemsLocked ? 'disabled' : ''}>
          <div class="item-top">
            <span class="item-ico">${it.icon}</span>
            <div class="item-badges">
              ${isPartner ? '<span class="badge-combo">🔗 KOMBO</span>' : ''}
              ${it.firearm
                ? (st.settings?.firearmMode === 'single'
                  ? '<span class="badge-firearm">🔥 TEK ATIM</span>'
                  : '<span class="badge-firearm">⏳ 20s DOLUM</span>')
                : it.melee
                  ? `<span class="badge-melee">⚔️ ${it.cooldown}s CD</span>`
                  : `<span class="badge-util">${it.category} · ${it.uses}x</span>`}
            </div>
          </div>
          <div class="item-name">${it.name}</div>
          <p class="item-desc">${it.desc}</p>
          ${isPicked ? `<div class="slot-badge">SLOT ${idx + 1} (${idx === 0 ? '[1] Seç · Sol Tık' : '[2] Seç · Sol/Sağ Tık'})</div>` : ''}
        </button>
      `;
    }).join('');

    document.querySelectorAll('[data-item]').forEach(btn => {
      btn.onclick = () => {
        if (itemsLocked) return;
        const id = btn.dataset.item;
        const idx = app.draftPicks.indexOf(id);
        if (idx >= 0) {
          app.draftPicks.splice(idx, 1);
        } else if (app.draftPicks.length < 2) {
          app.draftPicks.push(id);
        } else {
          app.draftPicks[1] = id;
        }
        sfx.play('ui');
        renderDraftUI();
      };
    });

    const btnLock = $('btn-lock-items');
    if (locked) {
      btnLock.disabled = true;
      btnLock.textContent = '✓ Onaylandı — Bekleniyor...';
    } else if (isRandomMode) {
      btnLock.disabled = picks.length !== 2;
      btnLock.textContent = '🎲 Sürpriz İtemlerle Hazırım';
    } else {
      btnLock.disabled = app.draftPicks.length !== 2;
      btnLock.textContent = app.draftPicks.length === 2
        ? '✓ Onayla ve Başla'
        : `2 İtem Seç (${app.draftPicks.length}/2)`;
    }
  });

  const readyKey = st.slots.map(s => `${s.id}:${s.readyItems}`).join('|') + `_${st.round}`;
  setIfChanged('draftReady', readyKey, () => {
    $('draft-ready-list').innerHTML = st.slots.map(s => {
      const r = isRaid ? `Takım ${s.team}` : isFfa ? 'FFA' : ((s.team === 'A') ? (teamAIsHunter ? 'Avcı' : 'Av') : (teamAIsHunter ? 'Av' : 'Avcı'));
      return `<span class="ready-pill ${s.readyItems ? 'ok' : ''}">${escapeHtmlLite(s.name)} (${r}) ${s.readyItems ? '✓' : '...'}</span>`;
    }).join('');
  });
}

// ============================================================
// LIVE HUD (DIRTY-CHECKED — ZERO DOM THRASHING!)
// ============================================================

function setIfChanged(key, val, applyFn) {
  if (app.hudCache[key] !== val) {
    app.hudCache[key] = val;
    applyFn();
  }
}

function renderHudBanner(banner) {
  const el = $('hud-banner');
  if (!el) return;
  el.classList.toggle('show', Boolean(banner));
  if (!banner) return;
  const color = banner.color || '#ffd166';
  const title = document.createElement('div');
  title.className = 'hb-title';
  title.style.color = color;
  title.textContent = banner.text;
  const sub = document.createElement('div');
  sub.className = 'hb-sub';
  sub.textContent = banner.sub || '';
  el.style.borderColor = color;
  el.replaceChildren(title, sub);
}

function updateHudFromState(st) {
  if (!st) return;
  const map = SEA_MAPS[(st.mapIndex || 0) % SEA_MAPS.length];
  const ev = st.roundEvent ? ROUND_EVENT_MAP[st.roundEvent] : null;
  const roundStr = `TUR ${st.round}/${st.totalRounds} · ${map.name}${ev ? ` · ${ev.icon} ${ev.name}` : ''}`;
  setIfChanged('round', roundStr, () => { $('hud-round').textContent = roundStr; });

  // 🔥 Seri / Özel Anons Bannerı
  const bKey = st.banner ? `${st.banner.id}` : 'none';
  setIfChanged('banner', bKey, () => renderHudBanner(st.banner));
  const isCrown = st.mode === 'crown';
  const isFfa = st.mode === 'ffa' || isCrown;
  setIfChanged('scoreMode', isFfa, () => {
    $('hud-score-badge-a').style.display = isFfa ? 'none' : '';
    $('hud-score-badge-b').style.display = isFfa ? 'none' : '';
  });
  setIfChanged('scoreA', st.scores.A, () => { $('hud-score-a').textContent = st.scores.A; });
  setIfChanged('scoreB', st.scores.B, () => { $('hud-score-b').textContent = st.scores.B; });

  const secs = Math.max(0, Math.ceil(st.phaseTimer));
  setIfChanged('timer', secs, () => {
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    $('hud-timer').textContent = `${mm}:${ss}`;
    $('hud-timer').classList.toggle('urgent', secs <= 15);
  });

  const me = st.players?.find(p => p.id === app.myId);
  if (me) {
    const ch = CHAR_MAP[me.charId] || CHARACTERS[0];
    const isRaid = st.mode === 'raid';
    const raidSc = st.raid?.scores || { A: 0, B: 0 };
    const roleKey = `${st.mode}_${me.role}_${me.alive}_${me.lives}_${me.respawnTimer}_${me.hasCrown}_${me.hasGold}_${raidSc.A}_${raidSc.B}`;
    setIfChanged('role', roleKey, () => {
      $('hud-role-pill').textContent = me.alive
        ? (isRaid
          ? (me.hasGold ? '💰 ALTIN SENDE — SANDIĞINA GÖTÜR!' : `💰 A ${raidSc.A} – ${raidSc.B} B · ${st.raid?.goal || 3} teslim kazanır`)
          : isCrown
          ? (me.hasCrown ? '👑 TAÇ SENDE!' : '👑 ALTIN TAÇ')
          : me.role === 'ffa'
            ? '💀 HERKES TEK'
            : me.role === 'hunter'
              ? '🎯 AVCISIN'
              : '🌊 AVSIN')
        : ((me.lives > 0 || isCrown || isRaid)
          ? `❤️ DOĞUYOR (${me.respawnTimer.toFixed(1)}s)`
          : '🌊 İZLEYİCİ');
      $('hud-role-pill').className = `hud-role-pill ${me.role === 'ffa' ? 'hunter' : me.role} ${me.alive ? '' : 'dead'}`;
    });

    // 🎯 Tur başı 2.2 sn büyük rol açılış anonsu (oyuncu denize inince anında rolünü görür!)
    if (st.phase === 'playing') {
      const splashKey = `${st.round}_${st.mode}_${me.role}`;
      if (app.roleSplashSeen !== splashKey) {
        app.roleSplashSeen = splashKey;
        const spEl = $('role-start-splash');
        if (spEl) {
          const isH = me.role === 'hunter' || me.role === 'ffa';
          const title = st.mode === 'raid' ? '💰 SANDIK BASKINI!' : isCrown ? '👑 ALTIN TAÇ!' : me.role === 'ffa' ? '💀 HERKES TEK!' : me.role === 'hunter' ? '🎯 AVCISIN!' : '🌊 AVSIN!';
          const sub = st.mode === 'raid' ? `Takım ${me.team}: rakip sandıktan altın kap, sandığına getir!` : isCrown ? 'Tacı kap ve 100 puana ulaş!' : me.role === 'ffa' ? 'Son ayakta kalan kazanır!' : me.role === 'hunter' ? 'Avları yakala ve suya göm!' : 'Kaç, saklan ve süre bitene kadar hayatta kal!';
          spEl.className = `role-start-splash ${isH ? 'hunter' : 'prey'} show`;
          spEl.innerHTML = `<div class="rss-map">${map.icon || '🗺️'} ${map.name.toUpperCase()}</div><div class="rss-title">${title}</div><div class="rss-sub">${sub}</div>`;
          clearTimeout(spEl._t);
          spEl._t = setTimeout(() => spEl.classList.remove('show'), 2200);
        }
      }
    } else if (app.roleSplashSeen) {
      app.roleSplashSeen = '';
      $('role-start-splash')?.classList.remove('show');
    }

    // ❤️ BÜYÜK MARİO KALP ÇUBUĞU (maxLives > 1 olduğunda daima net görünür!)
    const maxL = me.maxLives || 1;
    const curL = Math.max(0, me.lives ?? 1);
    const heartsKey = `${curL}_${maxL}`;
    setIfChanged('marioHearts', heartsKey, () => {
      const hEl = $('hud-hearts');
      if (!hEl) return;
      if (maxL > 1) {
        let html = '<span class="m-heart-lbl">CAN</span>';
        for (let i = 0; i < maxL; i++) {
          html += i < curL
            ? '<span class="m-heart">❤️</span>'
            : '<span class="m-heart lost">🖤</span>';
        }
        hEl.innerHTML = html;
        hEl.style.display = 'inline-flex';
        if (app.prevLives !== undefined && curL < app.prevLives) {
          hEl.classList.remove('shake');
          void hEl.offsetWidth;
          hEl.classList.add('shake');
        }
        app.prevLives = curL;
      } else {
        hEl.style.display = 'none';
        app.prevLives = undefined;
      }
    });

    const hpKey = `${me.hp}_${me.maxHp}_${me.breath}_${me.maxBreath}_${me.breathRegen}_${me.shield || 0}_${me.lives}_${me.maxLives}`;
    setIfChanged('hp', hpKey, () => {
      const pct = Math.max(0, Math.round((me.hp / me.maxHp) * 100));
      const bPct = Math.max(0, Math.round(((me.breath || 0) / (me.maxBreath || 70)) * 100));
      $('hud-hp-fill').style.width = `${pct}%`;
      $('hud-breath-fill').style.width = `${bPct}%`;
      $('hud-breath-fill').classList.toggle('regen', Boolean(me.breathRegen));
      const shTxt = me.shield > 0 ? ` (+${me.shield} 🛡️)` : '';
      const bStatus = me.breath <= 0 ? ' (KESİLDİ!)' : (me.breathRegen ? ' ↑' : '');
      $('hud-breath-text').textContent = `🫁 Nefes: ${me.breath}/${me.maxBreath}${bStatus}`;
      $('hud-hp-text').textContent = `${ch.icon} ${ch.name} · 🌊 ${me.hp}/${me.maxHp}${shTxt}`;
    });

    // 💀 "Nasıl Battım?" (Death Recap) kartı — batınca son 3 hasar kaynağını gösterir
    const showRecap = st.phase === 'playing' && !me.alive && Boolean(me.deathRecap);
    const recapKey = showRecap ? `${me.deathRecap.killer}_${(me.deathRecap.hits || []).map(h => `${h.src}:${h.dmg}`).join('|')}` : 'hide';
    setIfChanged('deathRecap', recapKey, () => {
      const drEl = $('death-recap-card');
      if (!drEl) return;
      if (showRecap) {
        const rec = me.deathRecap;
        const pills = (rec.hits || []).map(h =>
          `<span class="dr-pill">${escapeHtmlLite(h.src || 'Saldırı')}${h.by ? ` (${escapeHtmlLite(h.by)})` : ''} <b>-${h.dmg}</b></span>`
        ).join('');
        drEl.innerHTML = `<div class="dr-title">💀 Seni <u>${escapeHtmlLite(rec.killer || 'Deniz')}</u> batırdı!</div><div class="dr-hits">${pills}</div>`;
        drEl.classList.add('show');
      } else {
        drEl.classList.remove('show');
      }
    });

    // Active Buff / Debuff Status Pills!
    const effList = [];
    if (me.alive) {
      if (me.hasCrown) effList.push({ cls: 'buff', txt: `👑 TAÇ (${st.crownScores?.[me.id] || 0}/100)` });
      if (me.hasGold) effList.push({ cls: 'debuff', txt: '💰 ALTIN TAŞIYORSUN (GÖRÜNÜRSÜN · DALAMAZSIN)' });
      if (me.bounty) effList.push({ cls: 'debuff', txt: '💰 KELLE ÖDÜLÜN VAR!' });
      if (me.mirrorTimer > 0) effList.push({ cls: 'shield', txt: `🪞 AYNA ${me.mirrorTimer.toFixed(1)}s` });
      if (me.inShallow) effList.push({ cls: 'buff', txt: '🏖️ SIĞ SU (DALIŞ YOK)' });
      if (me.onLand) effList.push({ cls: 'buff', txt: '🏃 KARA / İSKELE (+%12 HIZ)' });
      if (me.onIce) effList.push({ cls: 'dive', txt: '⛸️ BUZ ÜSTÜ (DRİFT · DALIŞ YOK)' });
      if (me.submerged) effList.push({ cls: 'dive', txt: me.diveTime >= 1.0 ? '🦈 SÜRPRİZ HAZIR' : (map.arctic ? '❄️ BUZ SUYU (-%30 NEFES)' : '🤿 SU ALTINDA') });
      if (me.shield > 0) effList.push({ cls: 'shield', txt: `🛡️ KALKAN ${me.shield}` });
      if (me.speedBoostSec > 0) effList.push({ cls: 'buff', txt: `⚡ HIZ ${me.speedBoostSec.toFixed(1)}s` });
      if (me.slowSec > 0) effList.push({ cls: 'debuff', txt: `🕸️ YAVAŞ ${me.slowSec.toFixed(1)}s` });
      if (me.rootSec > 0) effList.push({ cls: 'debuff', txt: `⚓ ÇAPA ${me.rootSec.toFixed(1)}s` });
      if (me.stunSec > 0) effList.push({ cls: 'debuff', txt: `⚡ SERSEM ${me.stunSec.toFixed(1)}s` });
    }
    const effKey = effList.map(e => e.txt).join('|');
    setIfChanged('effects', effKey, () => {
      $('hud-effects').innerHTML = effList.map(e => `<span class="eff-pill ${e.cls}">${e.txt}</span>`).join('');
    });

    // 🚀 Uçuş süresi çubuğu (son 3 sn yanıp söner) + uçarken item yuvaları kilitli görünür
    const flying = me.alive && (me.fly || 0) > 0;
    const flyKey = flying ? me.fly.toFixed(1) : '0';
    setIfChanged('flight', flyKey, () => {
      const el = $('hud-flight');
      if (!el) return;
      el.classList.toggle('show', flying);
      el.classList.toggle('ending', flying && me.fly <= 3);
      document.querySelector('.hud-dock')?.classList.toggle('flying', flying);
      if (flying) {
        $('hud-flight-fill').style.width = `${Math.min(100, (me.fly / FLIGHT.duration) * 100)}%`;
        const hint = app.touchAimMode ? 'NİŞAN PARMAĞIYLA SERİ ATIŞ' : 'SOL TIK BASILI: SERİ ATIŞ';
        $('hud-flight-text').textContent = `🚀 UÇUŞ ${me.fly.toFixed(1)} sn · ${hint}`;
      }
    });

    for (let i = 0; i < 2; i++) {
      const it = me.items[i];
      if (!it) continue;
      const isSelected = (app.activeSlot ?? 0) === i;
      const slotKey = `${it.id}_${it.usesLeft}_${it.cd.toFixed(1)}_${isSelected ? 1 : 0}`;
      setIfChanged(`slot_${i}`, slotKey, () => {
        const slotEl = $(`hud-slot-${i}`);
        const def = ALL_ITEMS[it.id];
        const depleted = it.usesLeft <= 0;
        const onCd = it.cd > 0 && !depleted;
        const cdPct = onCd ? Math.min(100, Math.round((it.cd / (it.maxCd || 1)) * 100)) : 0;
        slotEl.className = `hud-item-slot ${isSelected ? 'selected' : ''} ${depleted ? 'depleted' : ''} ${it.firearm ? 'firearm' : ''} ${it.melee ? 'melee' : ''} ${onCd ? 'cooldown' : ''}`;
        slotEl.innerHTML = `
          ${onCd ? `<div class="cd-sweep" style="height:${cdPct}%"></div>` : ''}
          <div class="slot-key">${isSelected ? `${i + 1}·SEÇİLİ` : `${i + 1}`}</div>
          <div class="slot-ico">${def.icon}</div>
          <div class="slot-meta">
            <div class="slot-title">${def.name}</div>
            <div class="slot-uses">
              ${depleted
                ? '<span class="txt-spent">TÜKENDİ</span>'
                : onCd
                  ? `<span>${it.cd.toFixed(1)}s</span>`
                  : it.melee
                    ? '<span class="txt-melee">⚔️ HAZIR</span>'
                    : it.longCd
                      ? '<span class="txt-firearm">🔥 HAZIR</span>'
                      : it.firearm
                        ? `<span class="txt-firearm">${it.usesLeft}/1 TEK ATIM</span>`
                        : `<span>${it.usesLeft}/${it.maxUses} HAZIR</span>`}
            </div>
          </div>
        `;
      });
    }

    const spKey = `${me.role}_${me.spaceCd.toFixed(1)}`;
    setIfChanged('space', spKey, () => {
      const spEl = $('hud-slot-space');
      const spReady = me.spaceCd <= 0;
      const spPct = spReady ? 0 : Math.min(100, Math.round((me.spaceCd / (me.spaceMaxCd || 2.3)) * 100));
      const isRam = me.role === 'hunter' || me.role === 'ffa';
      spEl.className = `hud-item-slot space ${spReady ? '' : 'cooldown'}`;
      spEl.innerHTML = `
        ${!spReady ? `<div class="cd-sweep" style="height:${spPct}%"></div>` : ''}
        <div class="slot-key">SPACE</div>
        <div class="slot-ico">${isRam ? '🌊' : '💨'}</div>
        <div class="slot-meta">
          <div class="slot-title">${isRam ? 'Suya Bastır' : 'Dalga Kaçışı'}</div>
          <div class="slot-uses">${spReady ? 'HAZIR' : `${me.spaceCd.toFixed(1)}s`}</div>
        </div>
      `;
    });

    const diveKey = `${me.submerged}_${me.diveTime >= 1.0}_${(me.diveCd || 0).toFixed(1)}_${me.breath < 15}`;
    setIfChanged('dive', diveKey, () => {
      const dEl = $('hud-slot-dive');
      if (!dEl) return;
      const ready = !me.submerged && (me.diveCd || 0) <= 0 && me.breath >= 15;
      const dPct = (!me.submerged && (me.diveCd || 0) > 0) ? Math.min(100, Math.round((me.diveCd / 3.5) * 100)) : 0;
      dEl.className = `hud-item-slot dive ${me.submerged ? 'active-dive' : (ready ? '' : 'cooldown')}`;
      dEl.innerHTML = `
        ${dPct > 0 ? `<div class="cd-sweep" style="height:${dPct}%"></div>` : ''}
        <div class="slot-key">SHIFT/E</div>
        <div class="slot-ico">${me.submerged ? (me.diveTime >= 1.0 ? '🦈' : '🤿') : '🤿'}</div>
        <div class="slot-meta">
          <div class="slot-title">${me.submerged ? 'Yüzeye Çık' : 'Su Altı Dal'}</div>
          <div class="slot-uses">${me.submerged
            ? (me.diveTime >= 1.0 ? '<span class="txt-firearm">SÜRPRİZ HAZIR!</span>' : 'GİZLİ')
            : ((me.diveCd || 0) > 0 ? `${me.diveCd.toFixed(1)}s` : (me.breath < 15 ? 'NEFES AZ' : 'HAZIR'))}</div>
        </div>
      `;
    });
  }

  const teamKey = (st.players || []).map(p => `${p.id}:${p.name}:${p.alive}:${p.lives}:${p.hasCrown}:${p.bounty}:${st.ffaScores?.[p.id] || 0}:${st.crownScores?.[p.id] || 0}`).join('|') + `_${st.mode}`;
  setIfChanged('teams', teamKey, () => {
    const hIcons = (p) => (p.maxLives || 1) > 1 ? ` ${'❤️'.repeat(Math.max(0, p.lives || 0))}` : '';
    const isOut = (p) => !p.alive && (p.lives || 0) <= 0 && !isCrown;
    const players = st.players || [];
    if (isCrown || isFfa) {
      const scores = isCrown ? st.crownScores : st.ffaScores;
      const all = players.slice().sort((a, b) => (scores?.[b.id] || 0) - (scores?.[a.id] || 0));
      const chip = p => {
        const el = document.createElement('span');
        const icon = isCrown ? (p.hasCrown ? '👑' : '⚓') : (p.bounty ? '💰' : '💀');
        const state = isCrown ? (p.hasCrown ? 'alive' : '') : (isOut(p) ? 'sunk' : 'alive');
        el.className = `mini-p ${state}`;
        el.textContent = `${icon} ${p.name}${hIcons(p)}: `;
        const score = document.createElement('b');
        score.textContent = isCrown ? `${scores?.[p.id] || 0}/100` : (scores?.[p.id] || 0);
        el.append(score);
        if (isCrown) el.append(` (${st.ffaScores?.[p.id] || 0}🏆)`);
        return el;
      };
      const half = all.length > 4 ? Math.ceil(all.length / 2) : all.length;
      $('hud-team-a').replaceChildren(...all.slice(0, half).map(chip));
      $('hud-team-b').replaceChildren(...all.slice(half).map(chip));
    } else {
      const chip = p => {
        const el = document.createElement('span');
        el.className = `mini-p ${isOut(p) ? 'sunk' : 'alive'}`;
        el.title = p.name;
        el.textContent = `${p.bounty ? '💰' : (p.role === 'hunter' ? '🎯' : '🌊')} ${p.name}${hIcons(p)}`;
        return el;
      };
      $('hud-team-a').replaceChildren(...players.filter(p => p.team === 'A').map(chip));
      $('hud-team-b').replaceChildren(...players.filter(p => p.team === 'B').map(chip));
    }
  });

  const feedKey = (st.feed || []).map(f => f.id).join(',');
  setIfChanged('feed', feedKey, () => {
    const entries = (st.feed || []).map(f => {
      const el = document.createElement('div');
      el.className = `feed-item ${f.kind}`;
      el.textContent = f.text;
      return el;
    });
    $('hud-feed').replaceChildren(...entries);
  });

  // 🟢 Canlı Ping Göstergesi (HOST / SOLO / ms)
  const pingLabel = app.mode === 'offline'
    ? '🟢 SOLO'
    : app.mode === 'host'
      ? '🟢 HOST'
      : app.pingMs == null
        ? '🟡 --ms'
        : `${app.pingMs < 95 ? '🟢' : app.pingMs < 185 ? '🟡' : '🔴'} ${app.pingMs}ms`;
  const pingCls = app.mode !== 'client'
    ? 'good'
    : (app.pingMs == null || app.pingMs < 95 ? 'good' : app.pingMs < 185 ? 'warn' : 'bad');
  setIfChanged('pingPill', pingLabel, () => {
    const el = $('hud-ping');
    if (!el) return;
    el.textContent = pingLabel;
    el.className = `hud-ping-pill ${pingCls}`;
  });

  // 🎵 Dinamik Korsan & Fırtına Gerilim Müziği
  if (st.phase === 'playing') {
    const aliveCount = (st.players || []).filter(p => p.alive).length;
    const intense = Boolean(st.storm?.active || st.phaseTimer <= 25 || (aliveCount <= 2 && (st.players?.length || 0) >= 3));
    sfx.setMusicIntensity(intense ? 'intense' : 'calm');
  } else {
    sfx.setMusicIntensity('off');
  }
}

function getCharPortraitSvg(charId) {
  switch (charId) {
    case 'kaptan':
      return `<svg class="char-portrait-svg" viewBox="0 0 64 64" fill="none">
        <defs><linearGradient id="pk" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#92400e"/><stop offset="100%" stop-color="#451a03"/></linearGradient></defs>
        <rect width="64" height="64" rx="14" fill="url(#pk)"/>
        <path d="M12 24 Q32 8 52 24 L48 31 Q32 23 16 31 Z" fill="#1e293b" stroke="#fbbf24" stroke-width="2"/>
        <circle cx="32" cy="19" r="3.5" fill="#fbbf24"/>
        <path d="M17 29 Q32 24 47 29 L46 34 Q32 30 18 34 Z" fill="#dc2626"/>
        <circle cx="32" cy="40" r="13" fill="#f6c39b"/>
        <path d="M19 42 Q22 57 32 58 Q42 57 45 42 Q39 48 32 48 Q25 48 19 42 Z" fill="#3b2210"/>
        <path d="M24 44 Q32 47 40 44" stroke="#f8fafc" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="26.5" cy="37.5" r="2.6" fill="#0f172a"/><circle cx="27.3" cy="36.8" r="0.9" fill="#ffffff"/>
        <rect x="33.5" y="34.5" width="7.5" height="6" rx="2" fill="#0f172a"/>
        <line x1="20" y1="32" x2="43" y2="37" stroke="#0f172a" stroke-width="2"/>
      </svg>`;
    case 'kopekbaligi':
      return `<svg class="char-portrait-svg" viewBox="0 0 64 64" fill="none">
        <defs><linearGradient id="ps" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#be123c"/><stop offset="100%" stop-color="#4c0519"/></linearGradient></defs>
        <rect width="64" height="64" rx="14" fill="url(#ps)"/>
        <path d="M32 6 Q40 16 37 25 L26 25 Q26 14 32 6 Z" fill="#334155" stroke="#94a3b8" stroke-width="1.6"/>
        <circle cx="32" cy="38" r="17" fill="#475569" stroke="#cbd5e1" stroke-width="1.8"/>
        <ellipse cx="32" cy="42" rx="12" ry="10.5" fill="#f6c39b"/>
        <path d="M20 35 L25 38 L29 34 L32 38 L35 34 L39 38 L44 35" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/>
        <rect x="21" y="37" width="9" height="5.5" rx="2.5" fill="#0f172a" stroke="#fb7185" stroke-width="1.5"/>
        <rect x="34" y="37" width="9" height="5.5" rx="2.5" fill="#0f172a" stroke="#fb7185" stroke-width="1.5"/>
        <circle cx="26" cy="39.5" r="1.4" fill="#38bdf8"/><circle cx="39" cy="39.5" r="1.4" fill="#38bdf8"/>
        <path d="M25 47 Q32 51 39 47" stroke="#0f172a" stroke-width="2.2" stroke-linecap="round"/>
      </svg>`;
    case 'hayalet':
      return `<svg class="char-portrait-svg" viewBox="0 0 64 64" fill="none">
        <defs><linearGradient id="pg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#0e7490"/><stop offset="100%" stop-color="#082f49"/></linearGradient></defs>
        <rect width="64" height="64" rx="14" fill="url(#pg)"/>
        <path d="M16 54 L16 32 C16 18 48 18 48 32 L48 54 L41 48 L35 55 L29 48 L22 55 Z" fill="#a5f3fc" opacity="0.92" stroke="#e0f2fe" stroke-width="2"/>
        <ellipse cx="26" cy="34" rx="4.2" ry="5" fill="#082f49"/>
        <ellipse cx="38" cy="34" rx="4.2" ry="5" fill="#082f49"/>
        <circle cx="26" cy="34" r="2.2" fill="#38bdf8"/>
        <circle cx="38" cy="34" r="2.2" fill="#38bdf8"/>
        <ellipse cx="32" cy="43" rx="4" ry="2.8" fill="#0e7490"/>
      </svg>`;
    case 'fenerci':
      return `<svg class="char-portrait-svg" viewBox="0 0 64 64" fill="none">
        <defs><linearGradient id="pf" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#d97706"/><stop offset="100%" stop-color="#78350f"/></linearGradient></defs>
        <rect width="64" height="64" rx="14" fill="url(#pf)"/>
        <path d="M14 54 Q16 38 32 38 Q48 38 50 54 Z" fill="#facc15" stroke="#a16207" stroke-width="1.8"/>
        <path d="M16 30 Q32 10 48 30 Z" fill="#eab308" stroke="#fef08a" stroke-width="1.8"/>
        <circle cx="32" cy="38" r="12" fill="#f6c39b"/>
        <rect x="24" y="18" width="16" height="8" rx="4" fill="#334155"/>
        <circle cx="32" cy="22" r="4.5" fill="#fef08a" stroke="#ffffff" stroke-width="1.5"/>
        <circle cx="27" cy="37" r="2.3" fill="#0f172a"/><circle cx="37" cy="37" r="2.3" fill="#0f172a"/>
        <circle cx="27.8" cy="36.2" r="0.8" fill="#fff"/><circle cx="37.8" cy="36.2" r="0.8" fill="#fff"/>
        <path d="M27 44 Q32 47 37 44" stroke="#7c2d12" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    case 'ahtapot':
      return `<svg class="char-portrait-svg" viewBox="0 0 64 64" fill="none">
        <defs><linearGradient id="pa" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#7e22ce"/><stop offset="100%" stop-color="#3b0764"/></linearGradient></defs>
        <rect width="64" height="64" rx="14" fill="url(#pa)"/>
        <path d="M12 52 Q20 40 26 48 M52 52 Q44 40 38 48 M18 58 Q26 46 32 52 Q38 46 46 58" stroke="#c084fc" stroke-width="5" stroke-linecap="round"/>
        <ellipse cx="32" cy="27" rx="17" ry="15" fill="#a855f7" stroke="#e9d5ff" stroke-width="1.8"/>
        <circle cx="32" cy="40" r="11" fill="#f6c39b"/>
        <circle cx="26.5" cy="39" r="2.8" fill="#3b0764"/><circle cx="37.5" cy="39" r="2.8" fill="#3b0764"/>
        <circle cx="27.2" cy="38.2" r="1.1" fill="#fde047"/><circle cx="38.2" cy="38.2" r="1.1" fill="#fde047"/>
        <path d="M28 45 Q32 48 36 45" stroke="#581c87" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    default:
      return `<svg class="char-portrait-svg" viewBox="0 0 64 64" fill="none">
        <defs><linearGradient id="pd" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#059669"/><stop offset="100%" stop-color="#0284c7"/></linearGradient></defs>
        <rect width="64" height="64" rx="14" fill="url(#pd)"/>
        <path d="M16 32 Q22 14 34 15 Q46 16 49 28 Q38 22 26 24 Z" fill="#fef08a"/>
        <circle cx="32" cy="38" r="13" fill="#f3b685"/>
        <path d="M18 30 Q32 25 46 30 L45 34 Q32 30 19 34 Z" fill="#fb7185"/>
        <rect x="20" y="34" width="11" height="7" rx="3" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.8"/>
        <rect x="33" y="34" width="11" height="7" rx="3" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.8"/>
        <path d="M26 46 Q32 51 38 46" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
      </svg>`;
  }
}

function getEventCutsceneSvg(eventId) {
  switch (eventId) {
    case 'kraken_uyanisi':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <defs>
          <radialGradient id="cskr" cx="50%" cy="40%" r="58%"><stop offset="0%" stop-color="#f0abfc"/><stop offset="55%" stop-color="#9333ea"/><stop offset="100%" stop-color="#3b0764"/></radialGradient>
          <radialGradient id="csglow" cx="50%" cy="65%" r="50%"><stop offset="0%" stop-color="#d946ef" stop-opacity="0.55"/><stop offset="100%" stop-color="#020617" stop-opacity="0"/></radialGradient>
        </defs>
        <ellipse cx="320" cy="215" rx="280" ry="62" fill="url(#csglow)"/>
        <g class="cs-anim-tent"><path d="M85 268 Q115 110 175 162 T238 195" stroke="#a855f7" stroke-width="26" stroke-linecap="round"/><circle cx="132" cy="160" r="6" fill="#f5d0fe"/><circle cx="164" cy="156" r="5" fill="#f5d0fe"/></g>
        <g class="cs-anim-tent" style="animation-delay:0.25s"><path d="M555 268 Q525 110 465 162 T402 195" stroke="#a855f7" stroke-width="26" stroke-linecap="round"/><circle cx="508" cy="160" r="6" fill="#f5d0fe"/><circle cx="476" cy="156" r="5" fill="#f5d0fe"/></g>
        <g class="cs-anim-tent" style="animation-delay:0.12s"><path d="M168 272 Q195 165 248 205" stroke="#c084fc" stroke-width="20" stroke-linecap="round"/></g>
        <g class="cs-anim-tent" style="animation-delay:0.35s"><path d="M472 272 Q445 165 392 205" stroke="#c084fc" stroke-width="20" stroke-linecap="round"/></g>
        <g class="cs-anim-rise">
          <ellipse cx="320" cy="138" rx="92" ry="96" fill="url(#cskr)" stroke="#f5d0fe" stroke-width="4"/>
          <path d="M262 142 L302 158 L266 168 Z" fill="#fde047"/>
          <path d="M378 142 L338 158 L374 168 Z" fill="#fde047"/>
          <circle cx="282" cy="155" r="7" fill="#7f1d1d"/>
          <circle cx="358" cy="155" r="7" fill="#7f1d1d"/>
          <path d="M254 128 L306 144 M386 128 L334 144" stroke="#3b0764" stroke-width="8" stroke-linecap="round"/>
        </g>
        <path d="M40 245 Q180 218 320 245 T600 245" stroke="#38bdf8" stroke-width="7" stroke-linecap="round" opacity="0.8"/>
      </svg>`;
    case 'tsunami':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <defs><linearGradient id="csts" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#38bdf8"/><stop offset="52%" stop-color="#0284c7"/><stop offset="100%" stop-color="#082f49"/></linearGradient></defs>
        <g class="cs-anim-wave">
          <path d="M-40 258 Q40 48 250 28 Q420 14 475 95 Q385 75 352 135 Q332 182 440 212 L620 238 L620 272 L-40 272 Z" fill="url(#csts)" stroke="#bae6fd" stroke-width="5"/>
          <path d="M215 36 Q385 16 468 92 Q404 58 345 96" stroke="#ffffff" stroke-width="15" stroke-linecap="round"/>
          <circle cx="496" cy="112" r="12" fill="#e0f2fe"/><circle cx="534" cy="144" r="9" fill="#bae6fd"/><circle cx="468" cy="142" r="8" fill="#ffffff"/><circle cx="566" cy="168" r="7" fill="#e0f2fe"/>
        </g>
        <path d="M20 252 Q180 228 340 252 T620 252" stroke="#7dd3fc" stroke-width="8" stroke-linecap="round" opacity="0.88"/>
      </svg>`;
    case 'barut_yagmuru':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <g class="cs-anim-rain"><rect x="130" y="90" width="54" height="68" rx="12" fill="#b91c1c" stroke="#fca5a5" stroke-width="3.5"/><line x1="130" y1="110" x2="184" y2="110" stroke="#1e293b" stroke-width="7"/><line x1="130" y1="138" x2="184" y2="138" stroke="#1e293b" stroke-width="7"/></g>
        <g class="cs-anim-rain" style="animation-delay:0.35s"><rect x="445" y="75" width="54" height="68" rx="12" fill="#dc2626" stroke="#fed7aa" stroke-width="3.5"/><line x1="445" y1="95" x2="499" y2="95" stroke="#1e293b" stroke-width="7"/><line x1="445" y1="123" x2="499" y2="123" stroke="#1e293b" stroke-width="7"/></g>
        <g class="cs-anim-rain" style="animation-delay:0.65s"><rect x="290" y="55" width="60" height="74" rx="13" fill="#ea580c" stroke="#fef08a" stroke-width="4"/></g>
        <g class="cs-anim-bolt">
          <path d="M320 42 L344 106 L414 92 L362 142 L396 206 L320 168 L244 206 L278 142 L226 92 L296 106 Z" fill="#fde047" stroke="#fb923c" stroke-width="6" opacity="0.92"/>
          <circle cx="320" cy="130" r="24" fill="#fffbeb"/>
        </g>
      </svg>`;
    case 'seken_mermiler':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <polygon points="45,250 110,72 175,250" fill="#475569" stroke="#cbd5e1" stroke-width="4"/>
        <polygon points="465,250 535,62 600,250" fill="#475569" stroke="#cbd5e1" stroke-width="4"/>
        <polyline class="cs-anim-ricochet" points="35,65 135,148 498,118 240,224 595,186" stroke="#38bdf8" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="135" cy="148" r="18" fill="#fde047" opacity="0.9"/>
        <circle cx="498" cy="118" r="18" fill="#fde047" opacity="0.9"/>
        <circle cx="240" cy="224" r="16" fill="#fef08a" opacity="0.85"/>
        <circle cx="595" cy="186" r="16" fill="#ffffff" stroke="#38bdf8" stroke-width="6"/>
      </svg>`;
    case 'gece_sisi':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <circle cx="475" cy="76" r="46" fill="#fef08a" opacity="0.92"/>
        <circle cx="496" cy="64" r="38" fill="#071627"/>
        <circle cx="140" cy="54" r="4" fill="#e0f2fe"/><circle cx="235" cy="40" r="3.5" fill="#bae6fd"/><circle cx="330" cy="62" r="3" fill="#e0f2fe"/>
        <g class="cs-anim-mist">
          <path d="M55 198 Q125 126 225 156 Q310 104 415 154 Q525 140 570 198 Q570 235 495 235 L105 235 Q40 235 55 198 Z" fill="#94a3b8" opacity="0.48"/>
          <path d="M90 226 Q210 166 330 202 Q450 162 555 226" stroke="#e2e8f0" stroke-width="12" stroke-linecap="round" opacity="0.72"/>
        </g>
      </svg>`;
    case 'kasirga_hizi':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <g class="cs-anim-mist">
          <path d="M40 96 Q200 68 360 96 T600 84" stroke="#38bdf8" stroke-width="10" stroke-linecap="round" opacity="0.75"/>
          <path d="M60 198 Q220 168 380 198 T610 184" stroke="#7dd3fc" stroke-width="9" stroke-linecap="round" opacity="0.72"/>
          <path d="M25 148 L590 148" stroke="#bae6fd" stroke-width="4" stroke-dasharray="48 26" opacity="0.65"/>
        </g>
        <g class="cs-anim-bolt">
          <polygon points="355,14 235,148 315,148 275,266 435,112 348,112" fill="#fde047" stroke="#38bdf8" stroke-width="7" stroke-linejoin="round"/>
        </g>
      </svg>`;
    case 'derin_deniz':
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <polygon points="150,0 245,0 185,280 70,280" fill="#38bdf8" opacity="0.14"/>
        <polygon points="350,0 455,0 535,280 410,280" fill="#06d6a0" opacity="0.14"/>
        <g class="cs-anim-rise">
          <rect x="200" y="96" width="240" height="104" rx="46" fill="#0284c7" stroke="#5eead4" stroke-width="9"/>
          <rect x="228" y="116" width="78" height="64" rx="22" fill="#bae6fd" opacity="0.92"/>
          <rect x="334" y="116" width="78" height="64" rx="22" fill="#bae6fd" opacity="0.92"/>
          <path d="M442 146 L482 146 L482 42" stroke="#06d6a0" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>
        </g>
        <g class="cs-anim-bubble"><circle cx="145" cy="190" r="14" stroke="#7dd3fc" stroke-width="4"/></g>
        <g class="cs-anim-bubble" style="animation-delay:0.35s"><circle cx="515" cy="180" r="11" stroke="#5eead4" stroke-width="4"/></g>
        <g class="cs-anim-bubble" style="animation-delay:0.65s"><circle cx="185" cy="145" r="9" stroke="#bae6fd" stroke-width="3.5"/></g>
        <g class="cs-anim-bubble" style="animation-delay:0.2s"><circle cx="482" cy="110" r="12" stroke="#7dd3fc" stroke-width="4"/></g>
      </svg>`;
    default:
      return `<svg class="cs-scene-svg" viewBox="0 0 640 280" fill="none">
        <g class="cs-anim-bolt">
          <path d="M320 14 L334 72 M210 42 L252 88 M430 42 L388 88 M155 112 L212 128 M485 112 L428 128" stroke="#fde047" stroke-width="9" stroke-linecap="round"/>
        </g>
        <g class="cs-anim-chest">
          <rect x="200" y="128" width="240" height="112" rx="18" fill="#92400e" stroke="#ffd166" stroke-width="7"/>
          <path d="M192 128 Q320 58 448 128 Z" fill="#b45309" stroke="#ffd166" stroke-width="7"/>
          <rect x="296" y="116" width="48" height="54" rx="10" fill="#fde047" stroke="#78350f" stroke-width="4"/>
          <circle cx="246" cy="96" r="13" fill="#fde047"/><circle cx="392" cy="92" r="12" fill="#fde047"/>
          <circle cx="165" cy="164" r="11" fill="#c084fc"/><circle cx="478" cy="160" r="11" fill="#38bdf8"/>
        </g>
      </svg>`;
  }
}

function getEventShowcaseSvg(eventId) {
  switch (eventId) {
    case 'tsunami':
      return `<svg viewBox="0 0 120 88" fill="none">
        <defs><linearGradient id="tsg" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#38bdf8"/><stop offset="55%" stop-color="#0284c7"/><stop offset="100%" stop-color="#0c4a6e"/></linearGradient></defs>
        <path d="M6 76 Q14 26 52 16 Q82 10 92 28 Q74 24 68 38 Q64 50 86 58 L114 68 L114 80 L6 80 Z" fill="url(#tsg)" stroke="#bae6fd" stroke-width="2.2"/>
        <path d="M46 18 Q76 11 91 27 Q79 20 67 28" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round"/>
        <circle cx="96" cy="34" r="3.4" fill="#e0f2fe"/>
        <circle cx="104" cy="42" r="2.5" fill="#bae6fd"/>
        <circle cx="88" cy="40" r="2.2" fill="#ffffff"/>
        <path d="M12 72 Q42 64 72 72 T114 72" stroke="#7dd3fc" stroke-width="3" stroke-linecap="round" opacity="0.85"/>
      </svg>`;
    case 'kraken_uyanisi':
      return `<svg viewBox="0 0 120 88" fill="none">
        <defs><radialGradient id="krg" cx="50%" cy="40%" r="55%"><stop offset="0%" stop-color="#f0abfc"/><stop offset="100%" stop-color="#7e22ce"/></radialGradient></defs>
        <path d="M12 72 Q22 46 34 62 T54 58" stroke="#c084fc" stroke-width="7" stroke-linecap="round"/>
        <path d="M108 72 Q98 46 86 62 T66 58" stroke="#c084fc" stroke-width="7" stroke-linecap="round"/>
        <path d="M24 78 Q32 58 46 66" stroke="#a855f7" stroke-width="6" stroke-linecap="round"/>
        <path d="M96 78 Q88 58 74 66" stroke="#a855f7" stroke-width="6" stroke-linecap="round"/>
        <ellipse cx="60" cy="40" rx="26" ry="28" fill="url(#krg)" stroke="#f5d0fe" stroke-width="2"/>
        <path d="M46 42 L55 46 L46 49 Z" fill="#fde047"/>
        <path d="M74 42 L65 46 L74 49 Z" fill="#fde047"/>
        <circle cx="51" cy="45.5" r="2.2" fill="#450a0a"/>
        <circle cx="69" cy="45.5" r="2.2" fill="#450a0a"/>
        <path d="M8 78 Q34 70 60 78 T112 78" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round" opacity="0.75"/>
      </svg>`;
    case 'barut_yagmuru':
      return `<svg viewBox="0 0 120 88" fill="none">
        <g transform="rotate(-14 42 54)">
          <rect x="24" y="34" width="32" height="40" rx="8" fill="#b91c1c" stroke="#fca5a5" stroke-width="2"/>
          <line x1="24" y1="45" x2="56" y2="45" stroke="#334155" stroke-width="4"/>
          <line x1="24" y1="63" x2="56" y2="63" stroke="#334155" stroke-width="4"/>
        </g>
        <g transform="rotate(14 78 54)">
          <rect x="64" y="34" width="32" height="40" rx="8" fill="#dc2626" stroke="#fed7aa" stroke-width="2"/>
          <line x1="64" y1="45" x2="96" y2="45" stroke="#334155" stroke-width="4"/>
          <line x1="64" y1="63" x2="96" y2="63" stroke="#334155" stroke-width="4"/>
        </g>
        <path d="M60 10 L65 23 L79 20 L68 30 L74 42 L60 34 L46 42 L52 30 L41 20 L55 23 Z" fill="#fde047" stroke="#fb923c" stroke-width="2"/>
        <circle cx="60" cy="26" r="5" fill="#fffbeb"/>
      </svg>`;
    case 'seken_mermiler':
      return `<svg viewBox="0 0 120 88" fill="none">
        <polygon points="10,74 28,28 42,74" fill="#64748b" stroke="#cbd5e1" stroke-width="2"/>
        <polygon points="78,74 96,24 112,74" fill="#64748b" stroke="#cbd5e1" stroke-width="2"/>
        <polyline points="12,18 35,44 88,36 58,72" stroke="#38bdf8" stroke-width="4" stroke-dasharray="7 5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="35" cy="44" r="6" fill="#fde047" opacity="0.85"/>
        <circle cx="88" cy="36" r="6" fill="#fde047" opacity="0.85"/>
        <circle cx="58" cy="72" r="8" fill="#e0f2fe" stroke="#38bdf8" stroke-width="3"/>
      </svg>`;
    case 'gece_sisi':
      return `<svg viewBox="0 0 120 88" fill="none">
        <circle cx="82" cy="26" r="16" fill="#fef08a" opacity="0.9"/>
        <circle cx="88" cy="22" r="13" fill="#092038"/>
        <path d="M18 58 Q30 40 48 48 Q64 34 82 48 Q102 46 106 62 Q106 72 90 72 L26 72 Q14 72 18 58 Z" fill="#94a3b8" opacity="0.55"/>
        <path d="M26 68 Q46 52 68 62 Q86 52 100 68" stroke="#e2e8f0" stroke-width="4" stroke-linecap="round" opacity="0.8"/>
        <circle cx="32" cy="24" r="2" fill="#e0f2fe"/><circle cx="48" cy="18" r="1.6" fill="#e0f2fe"/>
      </svg>`;
    case 'kasirga_hizi':
      return `<svg viewBox="0 0 120 88" fill="none">
        <path d="M14 58 Q40 42 66 56 T108 46" stroke="#38bdf8" stroke-width="4.5" stroke-linecap="round"/>
        <path d="M18 72 Q46 56 74 68 T110 60" stroke="#7dd3fc" stroke-width="3.5" stroke-linecap="round" opacity="0.8"/>
        <polygon points="66,8 40,46 58,46 48,78 86,36 66,36" fill="#fde047" stroke="#38bdf8" stroke-width="2.5" stroke-linejoin="round"/>
      </svg>`;
    case 'derin_deniz':
      return `<svg viewBox="0 0 120 88" fill="none">
        <rect x="26" y="34" width="68" height="30" rx="14" fill="#0284c7" stroke="#80ffdb" stroke-width="3.5"/>
        <rect x="34" y="40" width="22" height="18" rx="6" fill="#bae6fd" opacity="0.9"/>
        <rect x="64" y="40" width="22" height="18" rx="6" fill="#bae6fd" opacity="0.9"/>
        <path d="M94 48 L104 48 L104 16" stroke="#06d6a0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="20" cy="24" r="5" stroke="#7dd3fc" stroke-width="2.5"/>
        <circle cx="32" cy="16" r="3.5" stroke="#80ffdb" stroke-width="2"/>
        <circle cx="88" cy="20" r="4" stroke="#7dd3fc" stroke-width="2"/>
      </svg>`;
    case 'hazine_firtinasi':
      return `<svg viewBox="0 0 120 88" fill="none">
        <path d="M60 8 L64 20 M34 16 L44 26 M86 16 L76 26" stroke="#fde047" stroke-width="3.5" stroke-linecap="round"/>
        <rect x="26" y="42" width="68" height="34" rx="7" fill="#92400e" stroke="#ffd166" stroke-width="3"/>
        <path d="M24 42 Q60 22 96 42 Z" fill="#b45309" stroke="#ffd166" stroke-width="3"/>
        <rect x="54" y="38" width="12" height="16" rx="3" fill="#fde047"/>
        <circle cx="42" cy="34" r="4.5" fill="#fde047"/><circle cx="76" cy="32" r="4" fill="#fde047"/>
        <circle cx="104" cy="48" r="3.5" fill="#c084fc"/><circle cx="16" cy="46" r="3.5" fill="#c084fc"/>
      </svg>`;
    default:
      return `<svg viewBox="0 0 120 88" fill="none">
        <circle cx="60" cy="44" r="28" fill="#0ea5e9" opacity="0.25" stroke="#38bdf8" stroke-width="3"/>
        <polygon points="60,18 68,38 90,40 73,53 78,74 60,62 42,74 47,53 30,40 52,38" fill="#ffd166"/>
      </svg>`;
  }
}

function renderIntroVS(st) {
  const map = SEA_MAPS[(st.mapIndex || 0) % SEA_MAPS.length];
  const ev = st.roundEvent ? ROUND_EVENT_MAP[st.roundEvent] : null;
  const inEventScene = Boolean(ev && st.phaseTimer <= 2.25);
  const vsBox = $('vs-modal-box');
  const csStage = $('event-cutscene-stage');

  if (vsBox) vsBox.style.display = inEventScene ? 'none' : '';
  if (csStage) {
    if (inEventScene) {
      csStage.style.display = 'flex';
      const csKey = `${st.round}_${ev.id}`;
      if (app.eventCutsceneSeen !== csKey) {
        app.eventCutsceneSeen = csKey;
        csStage.style.setProperty('--cs-col', ev.color || '#38bdf8');
        csStage.style.setProperty('--cs-glow', `${ev.color || '#38bdf8'}55`);
        csStage.innerHTML = `
          <div class="cs-letterbox top"><span class="cs-kicker">🎲 TUR ${st.round} ÖZEL OLAYI</span></div>
          <div class="cs-scene-wrap">${getEventCutsceneSvg(ev.id)}</div>
          <div class="cs-copy">
            <div class="cs-title">${ev.icon} ${ev.name.toUpperCase()}!</div>
            <div class="cs-desc">${ev.desc}</div>
          </div>
          <div class="cs-letterbox bottom"><div class="cs-fuse-track"><div class="cs-fuse-fill"></div></div></div>
        `;
        // Dedicated cinematic intro sound per event!
        const evSfx = ev.id === 'kraken_uyanisi' ? 'event_kraken'
          : ev.id === 'tsunami' ? 'tsunamiRoar'
          : ev.id === 'barut_yagmuru' ? 'shot_heavy'
          : ev.id === 'seken_mermiler' ? 'event_ricochet'
          : ev.id === 'gece_sisi' ? 'event_fog'
          : ev.id === 'kasirga_hizi' ? 'event_storm'
          : ev.id === 'derin_deniz' ? 'sink'
          : 'win';
        sfx.play(evSfx);
      }
      return;
    } else {
      csStage.style.display = 'none';
    }
  }

  const vsRemain = ev ? Math.max(0, Math.ceil(st.phaseTimer - 2.25)) : Math.max(0, Math.ceil(st.phaseTimer));
  setIfChanged('introTimer', vsRemain, () => {
    $('intro-countdown').textContent = vsRemain > 0 ? String(vsRemain) : '!';
  });

  const rosterKey = `${st.round}_${st.mode}_${st.roundEvent || ''}_${(st.players || []).map(p => p.id + ':' + (p.items || []).map(i => i.id).join(',')).join('|')}`;
  setIfChanged('introRoster', rosterKey, () => {
    $('intro-map-title').textContent = `TUR ${st.round}/${st.totalRounds} · ${map.icon || '🗺️'} ${map.name.toUpperCase()}`;
    const imc = $('intro-map-card');
    if (imc) {
      imc.style.setProperty('--mp-acc', map.accent || '#38bdf8');
      imc.innerHTML = buildMapPreviewHtml(map, st.round, st.totalRounds);
    }

    // Sade VS ekranı: Olay artık 2.2 sn tam ekran sinematik sahneyle duyurulacağı için VS kutusu kalabalıklaşmaz!
    const evBox = $('intro-event-showcase');
    if (evBox) evBox.style.display = 'none';

    const renderCard = (p) => {
      const ch = CHAR_MAP[p.charId] || CHARACTERS[0];
      const isMe = p.id === app.myId;
      const itemChips = (p.items || []).map(it => {
        const def = ALL_ITEMS[it.id];
        if (!def) return '';
        return `<span class="vs-item ${def.firearm ? 'firearm' : ''}">${def.icon} ${def.name}</span>`;
      }).join('');
      const combo = getActiveCombo((p.items || []).map(i => i.id));
      const comboHtml = combo ? `<div class="vs-combo-pill">🔥 KOMBO: ${combo.icon} ${combo.name}</div>` : '';
      return `
        <div class="vs-card ${isMe ? 'me' : ''}" style="--char-color:${ch.color}">
          <div class="vs-card-top">
            <div class="vs-avatar">${getCharPortraitSvg(p.charId)}</div>
            <div class="vs-meta">
              <div class="vs-name">${escapeHtmlLite(p.name)} ${isMe ? '<span class="tag-me">SEN</span>' : ''}</div>
              <div class="vs-char">${ch.name} · ${ch.roleTag}</div>
            </div>
          </div>
          <div class="vs-items">${itemChips}</div>
          ${comboHtml}
        </div>
      `;
    };

    const me = (st.players || []).find(p => p.id === app.myId);
    const myRole = me?.role || 'hunter';
    const isSolo = st.mode === 'ffa' || st.mode === 'crown';
    const vsModal = $('vs-modal-box');
    if (vsModal) {
      vsModal.classList.toggle('role-hunter', isSolo || myRole === 'hunter');
      vsModal.classList.toggle('role-prey', !isSolo && myRole === 'prey');
    }
    const heroBox = $('intro-role-hero');
    if (heroBox) {
      const heroCls = isSolo ? 'hunter' : myRole;
      const heroMain = st.mode === 'raid'
        ? `💰 SANDIK BASKINI — TAKIM ${me?.team || ''}`
        : st.mode === 'crown'
        ? '👑 ALTIN TAÇ TURU'
        : st.mode === 'ffa'
          ? '💀 HERKES TEK (FFA)'
          : myRole === 'hunter'
            ? '🎯 BU TUR AVCISIN!'
            : '🌊 BU TUR AVSIN!';
      const heroSub = st.mode === 'raid'
        ? `Rakip sandıktan altın kap, kendi sandığına getir — ${st.raid?.goal || 3} teslim eden turu alır!`
        : st.mode === 'crown'
        ? 'Tacı kap, 100 puana ilk ulaşan kazanır!'
        : st.mode === 'ffa'
          ? 'Herkes rakip — son ayakta kalan kazanır!'
          : myRole === 'hunter'
            ? (st.mode === '1v1' ? 'Görevin: Avı yakala ve suya göm!' : 'Görevin: Avları yakala ve suya göm!')
            : 'Görevin: Süre bitene kadar kaç, saklan veya Avcıyı batır!';
      heroBox.className = `vs-role-hero ${heroCls}`;
      heroBox.innerHTML = `<div class="vs-role-hero-main">${heroMain}</div><div class="vs-role-hero-sub">${heroSub}</div>`;
    }

    const body = $('intro-vs-body');
    if (st.mode === 'ffa' || st.mode === 'crown') {
      body.className = 'vs-body ffa';
      body.innerHTML = `
        <div class="vs-ffa-title">${st.mode === 'crown' ? '👑 ALTIN TAÇ — 100 PUANA İLK ULAŞAN KAZANIR!' : '💀 HERKES TEK — SON AYAKTA KALAN KAZANIR!'}</div>
        <div class="vs-ffa-grid">${(st.players || []).map(renderCard).join('')}</div>
      `;
    } else if (st.mode === 'raid') {
      const teamA = (st.players || []).filter(p => p.team === 'A');
      const teamB = (st.players || []).filter(p => p.team === 'B');
      const mineA = me?.team === 'A';
      body.className = 'vs-body teams';
      body.innerHTML = `
        <div class="vs-side hunter ${mineA ? 'my-side' : 'enemy-side'}">
          <div class="vs-side-head">💰 TAKIM A ${mineA ? '<span class="vs-my-team-badge">SENİN TAKIMIN</span>' : ''}</div>
          <div class="vs-side-cards">${teamA.map(renderCard).join('')}</div>
        </div>
        <div class="vs-center-emblem">VS</div>
        <div class="vs-side prey ${!mineA ? 'my-side' : 'enemy-side'}">
          <div class="vs-side-head">💰 TAKIM B ${!mineA ? '<span class="vs-my-team-badge">SENİN TAKIMIN</span>' : ''}</div>
          <div class="vs-side-cards">${teamB.map(renderCard).join('')}</div>
        </div>
      `;
    } else {
      const hunters = (st.players || []).filter(p => p.role === 'hunter');
      const prey = (st.players || []).filter(p => p.role === 'prey');
      const iAmHunter = myRole === 'hunter';
      body.className = 'vs-body teams';
      body.innerHTML = `
        <div class="vs-side hunter ${iAmHunter ? 'my-side' : 'enemy-side'}">
          <div class="vs-side-head">🎯 AVCILAR ${iAmHunter ? '<span class="vs-my-team-badge">SENİN TAKIMIN</span>' : ''}</div>
          <div class="vs-side-cards">${hunters.map(renderCard).join('')}</div>
        </div>
        <div class="vs-center-emblem">VS</div>
        <div class="vs-side prey ${!iAmHunter ? 'my-side' : 'enemy-side'}">
          <div class="vs-side-head">🌊 AVLAR ${!iAmHunter ? '<span class="vs-my-team-badge">SENİN TAKIMIN</span>' : ''}</div>
          <div class="vs-side-cards">${prey.map(renderCard).join('')}</div>
        </div>
      `;
    }
  });
}

function renderRoundEnd(st) {
  if (st.mode === 'ffa' || st.mode === 'crown') {
    const ico = st.mode === 'crown' ? '👑' : '💀';
    $('round-end-title').textContent = `${ico} ${st.roundWinnerName || 'TUR BİTTİ'} KAZANDI!`;
    $('round-end-reason').textContent = st.roundReason;
    const board = (st.players || [])
      .map(p => `${p.name}: ${st.ffaScores?.[p.id] || 0}`)
      .join('  ·  ');
    $('round-end-score').textContent = board;
    $('round-end-next').textContent = `${st.mode === 'crown' ? 'Yeni Altın Taç turu' : 'Yeni Deathmatch turu'} başlıyor! (${Math.max(0, Math.ceil(st.phaseTimer))}s)`;
    return;
  }
  if (st.mode === 'raid') {
    const sc = st.raid?.scores || { A: 0, B: 0 };
    $('round-end-title').textContent = st.roundWinnerTeam
      ? `💰 ${st.roundWinnerTeam === 'A' ? 'TAKIM A (ALTIN)' : 'TAKIM B (TURKUAZ)'} BASKINI KAZANDI!`
      : '💰 BERABERE!';
    $('round-end-reason').textContent = `${st.roundReason} (Altın: A ${sc.A} – ${sc.B} B)`;
    $('round-end-score').textContent = `TAKIM A  ${st.scores.A}  -  ${st.scores.B}  TAKIM B`;
    $('round-end-next').textContent = `Sonraki baskın turu başlıyor! (${Math.max(0, Math.ceil(st.phaseTimer))}s)`;
    return;
  }
  const winTeamLabel = st.roundWinnerTeam === 'A' ? 'TAKIM A (ALTIN)' : 'TAKIM B (TURKUAZ)';
  const winRoleLabel = st.roundWinnerRole === 'hunter' ? 'AVCILAR KAZANDI!' : 'AVLAR KAZANDI!';
  $('round-end-title').textContent = `${winTeamLabel} — ${winRoleLabel}`;
  $('round-end-reason').textContent = st.roundReason;
  $('round-end-score').textContent = `TAKIM A  ${st.scores.A}  -  ${st.scores.B}  TAKIM B`;
  $('round-end-next').textContent = `Sonraki turda ROLLER DEĞİŞİYOR! (${Math.max(0, Math.ceil(st.phaseTimer))}s)`;
}

function computeMatchAwards(st) {
  const list = (st.matchStats && st.matchStats.length)
    ? st.matchStats.map(s => ({ ...s }))
    : (st.players || []).map(p => ({
        id: p.id, name: p.name, team: p.team, charId: p.charId,
        sinks: p.sinks || 0, damage: 0, ambushes: 0, rescues: 0, barrels: 0, powerups: 0, survived: 0, deaths: 0
      }));

  // Calculate MVP score for each player
  for (const s of list) {
    const ffaBonus = (st.mode === 'ffa' || st.mode === 'crown') ? (st.ffaScores?.[s.id] || 0) * 140 : 0;
    s.mvpScore = ffaBonus + (s.golds || 0) * 160 + s.sinks * 120 + s.rescues * 95 + s.ambushes * 55 + s.barrels * 40 + s.survived * 50 + s.powerups * 20 + Math.round(s.damage * 0.45);
  }
  list.sort((a, b) => b.mvpScore - a.mvpScore);

  const used = new Set();
  const assignTitle = (s) => {
    const candidates = [
      { ok: s.rescues >= 1, title: '🛟 Can Kurtaran' },
      { ok: s.ambushes >= 1, title: '🦈 Köpekbalığı Pusucusu' },
      { ok: s.barrels >= 2, title: '🧨 Barut Delisi' },
      { ok: s.sinks >= 2, title: '🌊 Derinlerin Katili' },
      { ok: s.powerups >= 3, title: '📦 Hazine Avcısı' },
      { ok: s.damage >= 300, title: '💥 Topçu Başı' },
      { ok: s.survived >= 2 && s.deaths <= 1, title: '👻 Batmaz Gemi' },
      { ok: s.deaths >= 3, title: '⚓ Çapa Magneti' }
    ];
    for (const c of candidates) {
      if (c.ok && !used.has(c.title)) {
        used.add(c.title);
        return c.title;
      }
    }
    const fallbacks = ['⛵ Açık Deniz Kurdu', '🧭 Fırtına Kaptanı', '🌊 Dalga Savaşçısı', '🔱 Usta Denizci'];
    const pick = fallbacks.find(t => !used.has(t)) || '⛵ Denizci';
    used.add(pick);
    return pick;
  };

  for (const s of list) {
    s.title = assignTitle(s);
  }
  return list;
}

// 🏆 Maç sonu zafer sahnesi: 3D'de yüzen podyumda MVP dansı, 2D'de CSS podyum
function setupVictoryStage(st, awards, key) {
  const podium = awards.slice(0, 3).map(a => {
    const pl = (st.players || []).find(p => p.id === a.id) || (st.slots || []).find(s => s.id === a.id);
    return { id: a.id, name: a.name, charId: a.charId, skinId: pl?.skinId || 'auto' };
  });
  app.victoryStage = podium.length ? { key, podium } : null;
  app.stageOnly = false;
  applyStageLayout();

  const el = $('match-podium-2d');
  if (!el) return;
  if (!podium.length || is3dStage()) { el.style.display = 'none'; return; }
  const order = [1, 0, 2].filter(i => podium[i]);
  const medals = ['🥇', '🥈', '🥉'];
  el.innerHTML = `
    <div class="p2d-confetti">${Array.from({ length: 18 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
    <div class="p2d-row">
      ${order.map(i => {
        const p = podium[i];
        const sk = BOAT_SKINS.find(s => s.id === p.skinId);
        const col = sk?.hull || CHAR_MAP[p.charId]?.color || '#38bdf8';
        return `
          <div class="p2d-spot place-${i + 1}">
            ${i === 0 ? '<div class="p2d-crown">👑</div>' : ''}
            <div class="p2d-char" style="--c:${col}">${getCharPortraitSvg(p.charId)}</div>
            <div class="p2d-name">${medals[i]} ${i === 0 ? 'MVP · ' : ''}${escapeHtmlLite(p.name)}</div>
            <div class="p2d-block">${i + 1}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;
  el.style.display = 'block';
}

function is3dStage() {
  return app.viewMode === '3d' && Boolean(app.renderer3d);
}

function applyStageLayout() {
  const on = Boolean(app.victoryStage) && is3dStage();
  $('overlay-match').classList.toggle('has-stage', on);
  $('overlay-match').classList.toggle('stage-only', on && app.stageOnly);
  const btn = $('btn-stage-view');
  if (btn) {
    btn.style.display = on ? '' : 'none';
    btn.textContent = app.stageOnly ? '📋 Sonuçları Göster' : '🎬 Kutlamayı İzle';
  }
}

// ============================================================
// 👁️ SEYİRCİ MODU — elenince hayattaki oyuncuları izle (takım modunda sadece takım arkadaşları)
// ============================================================

function startSpectate(st) {
  const id = pickSpectateTarget(st, app.myId, null);
  if (!id) return false;
  app.spec = { id };
  document.body.classList.add('spectating');
  $('spec-card').classList.add('show');
  exitPointerLockSafe();
  renderSpecCard(st, true);
  return true;
}

function stopSpectate() {
  if (!app.spec) return;
  app.spec = null;
  document.body.classList.remove('spectating');
  $('spec-card')?.classList.remove('show');
}

function setSpecTarget(id, auto = false) {
  if (!app.spec || !id || id === app.spec.id) return;
  app.spec.id = id;
  if (!auto) sfx.play('ui');
  renderSpecCard(specState(app.liveState), true);
}

function cycleSpecTarget(dir) {
  if (!app.spec || !app.liveState || app.liveState.phase !== 'playing') return;
  setSpecTarget(cycleSpectate(specState(app.liveState), app.myId, app.spec.id, dir));
}

function renderSpecCard(st, force = false) {
  if (!app.spec || !st) return;
  const p = st.players?.find(pl => pl.id === app.spec.id);
  if (!p) return;
  const cands = spectateCandidates(st, app.myId);
  const idx = cands.findIndex(c => c.id === p.id);
  const me = st.players.find(pl => pl.id === app.myId);
  const buoy = me ? (st.rescueBuoys || []).find(rb => rb.name === me.name && rb.team === me.team) : null;
  const hpPct = Math.round(Math.max(0, Math.min(1, (p.hp || 0) / (p.maxHp || 1))) * 100);
  const brPct = Math.round(Math.max(0, Math.min(1, (p.breath || 0) / (p.maxBreath || 1))) * 100);
  const items = (p.items || []).map(it => {
    const def = ALL_ITEMS[it.id];
    return def ? `<span class="spec-item ${it.usesLeft <= 0 ? 'depleted' : ''}" title="${escapeHtmlLite(def.name)}">${def.icon}</span>` : '';
  }).join('');
  const key = [p.id, hpPct, brPct, p.alive ? 1 : 0, p.sinks, p.submerged ? 1 : 0, items, idx, cands.length, buoy ? `${buoy.pct}_${buoy.life}` : '', st.phase].join('|');
  const el = $('spec-card');
  if (!force && el.dataset.key === key) return;
  el.dataset.key = key;
  const teamTag = st.mode === 'ffa' || st.mode === 'crown' ? '' : '<span class="spec-tag">TAKIM ARKADAŞIN</span>';
  $('spec-count').textContent = cands.length > 1 && idx >= 0 ? `${idx + 1} / ${cands.length}` : '';
  $('spec-body').innerHTML = `
    <span class="spec-ico">${getCharPortraitSvg(p.charId)}</span>
    <div class="spec-info">
      <div class="spec-name">${escapeHtmlLite(p.name)} ${teamTag}${p.alive ? '' : ' <span class="spec-down">🌊 BATTI</span>'}${p.submerged ? ' <span class="spec-sub">🤿 dalışta</span>' : ''}</div>
      <div class="spec-bars">
        <div class="spec-bar hp" title="Batma Direnci"><i style="width:${hpPct}%"></i></div>
        <div class="spec-bar br" title="Nefes"><i style="width:${brPct}%"></i></div>
      </div>
      <div class="spec-meta"><span class="spec-items">${items}</span><span>🌊 ${p.sinks || 0} batırma</span></div>
    </div>
  `;
  const multi = cands.length > 1 && st.phase === 'playing';
  $('btn-spec-prev').style.visibility = multi ? '' : 'hidden';
  $('btn-spec-next').style.visibility = multi ? '' : 'hidden';
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  $('spec-hint').innerHTML = me?.lateJoin
    ? '⏳ Maç sürüyor — bir sonraki turda sen de oynayacaksın!'
    : buoy
    ? `🛟 Şamandıran: <b>%${Math.round((buoy.pct || 0) * 100)}</b> · ${buoy.life} sn — arkadaşın seni kurtarabilir!`
    : (multi ? (touch ? '◀ ▶ ile oyuncu değiştir' : '← → ile oyuncu değiştir · T ile işaret at') : (touch ? '' : 'T ile takımına işaret at'));
}

// Her karede: elenince seyirciye geç, hedefi güncel tut, doğunca / tur değişince çık
// ⏳ Maç ortası katılan: teknesi bir sonraki turda doğar; o zamana kadar "batmış" sayılıp takımını izler
function lateJoinSlot(st) {
  if (!st || (st.phase !== 'playing' && st.phase !== 'round_end')) return null;
  if (st.players?.some(p => p.id === app.myId)) return null;
  return app.lobbyState?.slots?.find(s => s.id === app.myId && !s.isBot) || null;
}

function specState(st) {
  const slot = lateJoinSlot(st);
  if (!slot) return st;
  const team = st.mode === 'ffa' || st.mode === 'crown' ? `F${slot.idx}` : slot.team;
  return { ...st, players: [...(st.players || []), { id: app.myId, name: slot.name, team, slotIdx: slot.idx, alive: false, respawnTimer: 0, lateJoin: true }] };
}

function updateSpectate(now) {
  const st = specState(app.liveState);
  const inGame = $('screen-game').classList.contains('active');
  const phaseOk = st && (st.phase === 'playing' || st.phase === 'round_end');
  const me = phaseOk ? st.players?.find(p => p.id === app.myId) : null;
  if (!inGame || !phaseOk || !me || me.alive) {
    app.specDeadAt = 0;
    stopSpectate();
    return;
  }
  if (!app.specDeadAt) app.specDeadAt = now;
  if (app.spec) {
    // Tur sonunda kamera son izlenen oyuncuda kalır (son vuruşun ağır çekimi)
    if (st.phase === 'playing') {
      if (!shouldSpectate(st, app.myId)) {
        stopSpectate();
        return;
      }
      const id = pickSpectateTarget(st, app.myId, app.spec.id);
      if (id && id !== app.spec.id) setSpecTarget(id, true);
    }
    $('spec-card').classList.toggle('show', st.phase === 'playing'); // tur sonu penceresinin arkasında kalmasın
    renderSpecCard(st);
    return;
  }
  if (st.phase !== 'playing' || app.kc || app.kcPendingAt || now - app.specDeadAt < SPECTATE.startDelayMs) return;
  if (shouldSpectate(st, app.myId)) startSpectate(st);
}

// ============================================================
// 🎬 KLİP KAYDI — tekrarı baştan oynat, başlık bandıyla videoya kaydet, indir / paylaş
// ============================================================

function syncClipButtons() {
  const ok = clipSupported();
  const busy = Boolean(app.clipRec);
  document.querySelectorAll('.clip-rec-btn').forEach(b => {
    b.style.display = ok ? '' : 'none';
    b.disabled = busy;
    b.classList.toggle('recording', busy);
    b.innerHTML = busy ? '⏺ Kaydediliyor…' : (b.dataset.label || '📥 Video');
  });
  document.body.classList.toggle('clip-recording', busy);
}

function startClipRecord(kind) {
  if (app.clipRec) return;
  if (!clipSupported()) {
    showToast('🎬 Bu tarayıcı video kaydını desteklemiyor (Chrome / Edge / Firefox dene)');
    return;
  }
  let opts;
  if (kind === 'potg') {
    if (!app.potg && !startPotg(app.liveState)) return;
    const pg = app.potg;
    pg.player.restart();
    pg.elapsed = 0;
    pg.hold = 0;
    const m = pg.pick.m;
    opts = { kind, badge: '🏆 MAÇIN ANI', title: m.title || 'MAÇIN ANI', sub: `${m.sub || m.name || ''}${m.round ? ` · Tur ${m.round}` : ''}`, color: '#ffd166' };
  } else {
    if (!app.kc) return;
    app.kc.player.restart();
    app.kc.elapsed = 0;
    const recap = app.kc.player.recap || {};
    opts = { kind, badge: '🎥 KILLCAM', title: `${recap.killer || 'Deniz'} → ${app.myName || 'Ben'}`, sub: recap.src && recap.src !== recap.killer ? recap.src : '', color: '#f87171' };
  }
  sfx.unlock();
  app.clipRec = new ClipRecorder({ ...opts, audioStream: sfx.captureStream() });
  syncClipButtons();
  sfx.play('ui');
}

// Render döngüsünde, tekrar karesi çizildikten hemen sonra
function captureClipFrame() {
  const rec = app.clipRec;
  if (!rec) return;
  const is3d = app.viewMode === '3d' && app.renderer3d;
  const sources = is3d ? [$('game-canvas-3d'), $('game-overlay-2d')] : [$('game-canvas')];
  const pl = rec.kind === 'potg' ? app.potg?.player : app.kc?.player;
  rec.frame(sources, { slow: Boolean(pl && !pl.done && pl.rateAt(pl.t) < 1) });
}

async function finishClipRecord() {
  const rec = app.clipRec;
  if (!rec) return;
  app.clipRec = null;
  let blob = null;
  try {
    blob = await rec.stop();
  } catch (_) {}
  sfx.releaseCaptureStream();
  syncClipButtons();
  if (!blob || blob.size < 2000 || rec.failed) {
    showToast('🎬 Klip kaydedilemedi — tekrar dene');
    return;
  }
  const name = clipFileName(rec.kind, rec.opts.title, new Date(), rec.mime || blob.type);
  deliverClip(blob, name);
}

async function deliverClip(blob, name) {
  const mb = (blob.size / 1048576).toFixed(1);
  // Mobilde paylaşım menüsü (Discord uygulamasına direkt), masaüstünde indirme
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (touch && typeof File === 'function' && navigator.canShare) {
    try {
      const file = new File([blob], name, { type: blob.type });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'Derin Av klibi' });
        showToast(`🎬 Klip paylaşıldı (${mb} MB)`);
        return;
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  showToast(`🎬 Klip indirildi (${mb} MB) — Discord'a sürükle bırak!`);
}

// ============================================================
// 📊 GECE ÖZETİ & RAKİPLİK
// ============================================================

// Online gece ile botlu hızlı maçlar karışmasın: ayrı kayıt
function nightLsKey() {
  return app.mode === 'host' ? 'derinav_night_online_v1' : 'derinav_night_solo_v1';
}

function loadNightForSim() {
  if (!app.sim) return;
  try {
    app.sim.loadNight(JSON.parse(localStore.getItem(nightLsKey()) || 'null'));
  } catch (_) {
    app.sim.loadNight(null);
  }
}

function saveNightFromSim() {
  if (!app.sim || app.tutorial) return; // eğitim maçı geceye yazılmaz
  localStore.setItem(nightLsKey(), JSON.stringify(app.sim.night));
}

function getNight() {
  const n = app.sim ? app.sim.night : (app.liveState?.night || app.lobbyState?.night || null);
  return n && n.matches ? n : null;
}

function syncNightButton() {
  const btn = $('btn-night-lobby');
  if (!btn) return;
  const n = getNight();
  btn.style.display = n ? '' : 'none';
  if (n) btn.textContent = `📊 Gece (${n.matches})`;
}

function fmtClock(t) {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function renderNightBody() {
  const night = getNight();
  const body = $('night-body');
  if (!night) {
    body.innerHTML = '<p class="night-empty">Bu gece henüz biten maç yok. İlk maçtan sonra tablo burada birikir.</p>';
    return;
  }
  const myKey = nightKey(app.myName, false);
  const rows = nightTable(night);
  const tbl = rows.map((r, i) => `
    <tr class="${r.key === myKey ? 'me' : ''} ${r.bot ? 'bot' : ''}">
      <td>${i === 0 ? '🏆' : i + 1}</td>
      <td class="nt-name">${escapeHtmlLite(r.name)}</td>
      <td>${r.matches}</td>
      <td><b>${r.wins}</b></td>
      <td>${r.sinks}</td>
      <td>${r.deaths}</td>
      <td>${r.damage}</td>
      <td>${r.rescues}</td>
      <td>${r.bestStreak || '–'}</td>
    </tr>`).join('');
  const riv = rivalries(night).slice(0, 6);
  const rivHtml = riv.length
    ? riv.map(r => `<div class="night-riv ${r.a === myKey || r.b === myKey ? 'me' : ''}"><span>${escapeHtmlLite(r.aName)}</span><b>${r.ab} – ${r.ba}</b><span>${escapeHtmlLite(r.bName)}</span></div>`).join('')
    : '<div class="night-muted">Henüz kimse kimseyi batırmadı.</div>';
  const nem = nemesisOf(night, myKey);
  const meLine = night.players[myKey] && (nem.nemesis || nem.victim)
    ? `<div class="night-me">${nem.nemesis ? `😈 Baş belan: <b>${escapeHtmlLite(nem.nemesis.name)}</b> (seni ${nem.nemesis.n} kez batırdı)` : ''}${nem.nemesis && nem.victim ? ' · ' : ''}${nem.victim ? `🎯 Kurbanın: <b>${escapeHtmlLite(nem.victim.name)}</b> (${nem.victim.n} kez)` : ''}</div>`
    : '';
  const moms = night.moments.slice(-8).reverse();
  const momHtml = moms.length
    ? moms.map(m => `<div class="night-mom"><span class="nm-no">Maç ${m.match}</span> ${escapeHtmlLite(m.title)}${m.name ? ` — <b>${escapeHtmlLite(m.name)}</b>` : ''}</div>`).join('')
    : '';
  const humansOnly = Object.keys(night.players).filter(k => k.startsWith('h:')).length >= 2;
  body.innerHTML = `
    <div class="night-head">🌊 <b>${night.matches}</b> maç · ${fmtClock(night.startedAt)}–${fmtClock(night.updatedAt)}</div>
    ${meLine}
    <div class="night-table-wrap">
      <table class="night-table">
        <thead><tr><th>#</th><th>Oyuncu</th><th title="Oynanan maç">Maç</th><th title="Kazanılan maç">🏆 G</th><th title="Batırma">🌊</th><th title="Batma">💀</th><th title="Hasar">💥</th><th title="Kurtarma">🛟</th><th title="En uzun batırma serisi">🔥 Seri</th></tr></thead>
        <tbody>${tbl}</tbody>
      </table>
    </div>
    <h3 class="night-h">⚔️ Rakiplik <small>${humansOnly ? 'gerçek oyuncular · kim kimi batırdı' : 'kim kimi batırdı'}</small></h3>
    ${rivHtml}
    ${momHtml ? `<h3 class="night-h">🎬 Gecenin Anları</h3>${momHtml}` : ''}
  `;
}

function openNightModal() {
  renderNightBody();
  const isHostLike = app.mode === 'host' || app.mode === 'offline';
  const reset = $('btn-night-reset');
  reset.style.display = isHostLike && getNight() ? '' : 'none';
  reset.textContent = '🔄 Sıfırla';
  reset.dataset.armed = '';
  $('btn-night-copy').style.display = getNight() ? '' : 'none';
  $('overlay-night').classList.add('active');
  sfx.play('ui');
}

// Panoya kopyala (izin yoksa eski yöntem)
async function copyText(txt) {
  if (!txt) return false;
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch (_) {
    try {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }
}

async function copyNightToClipboard() {
  const txt = nightDiscordText(getNight());
  if (!txt) return;
  const ok = await copyText(txt);
  showToast(ok ? '📋 Gece özeti kopyalandı — Discord kanalına yapıştır!' : 'Kopyalanamadı (tarayıcı izin vermedi)');
}

function resetNight() {
  const btn = $('btn-night-reset');
  if (btn.dataset.armed !== '1') {
    btn.dataset.armed = '1';
    btn.textContent = '⚠️ Emin misin? Tekrar bas';
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.dataset.armed = ''; btn.textContent = '🔄 Sıfırla'; }, 3500);
    return;
  }
  if (!app.sim) return;
  app.sim.resetNight();
  localStore.setItem(nightLsKey(), '');
  if (app.mode === 'host') broadcastLobby();
  $('overlay-night').classList.remove('active');
  syncNightButton();
  showToast('📊 Gece özeti sıfırlandı');
}

function renderMatchNightLine(st) {
  const el = $('match-night');
  if (!el) return;
  const night = (app.sim ? app.sim.night : st.night) || null;
  if (!night || !night.matches || app.tutorial) {
    el.style.display = 'none';
    return;
  }
  const lead = nightTable(night)[0];
  const riv = rivalries(night)[0];
  el.innerHTML = `
    <div class="mn-text">📊 <b>Gece:</b> ${night.matches}. maç · lider <b>${escapeHtmlLite(lead?.name || '')}</b> (${lead?.wins || 0} G)${riv ? ` · ⚔️ ${escapeHtmlLite(riv.aName)} ${riv.ab}–${riv.ba} ${escapeHtmlLite(riv.bName)}` : ''}</div>
    <button class="btn-mini" data-night-open>📊 Gece Özeti</button>
  `;
  el.style.display = '';
  el.querySelector('[data-night-open]').onclick = openNightModal;
}

function matchEndKey(st) {
  return `${st.mode}_${st.round}_${st.scores?.A}_${st.scores?.B}_${st.matchWinnerTeam}_${st.matchWinnerName}`;
}

// ============================================================
// 🏆 MAÇIN ANI — maç sonunda maçın en iyi anı, kahramanın gözünden yavaş çekim
// ============================================================

function setPotgEnabled(on, silent = false) {
  app.potgEnabled = Boolean(on);
  localStore.setItem('derinav_potg_v1', app.potgEnabled ? '1' : '0');
  syncTpsOptsPanel();
  if (!silent) showToast(app.potgEnabled ? '🏆 Maçın Anı açıldı — maç sonunda otomatik oynar' : '🏆 Maçın Anı otomatik oynamayacak (sonuç ekranından izleyebilirsin)');
}

function potgPick(st) {
  return app.potgCol.pick(st?.potg || null);
}

function startPotg(st) {
  const pick = potgPick(st);
  const player = app.potgCol.makePlayer(pick, app.myId);
  if (!player) return false;
  stopKillcam();
  app.potg = { player, pick, totalMs: player.totalRealMs(), elapsed: 0, hold: 0 };
  const m = pick.m;
  const isMe = m.pid === app.myId;
  const who = isMe ? '<span class="kc-pov">⭐ SENİN ANIN!</span>' : `<span class="kc-pov">👁️ ${escapeHtmlLite(m.name || '')} GÖZÜNDEN</span>`;
  $('potg-title').innerHTML = `<b>${escapeHtmlLite(m.title || 'MAÇIN ANI')}</b> ${who}`;
  $('potg-sub').textContent = `${m.sub || ''}${m.round ? ` · Tur ${m.round}` : ''}`;
  $('potg-fill').style.width = '0%';
  $('potg').classList.add('show');
  $('potg').classList.toggle('mine', isMe);
  document.body.classList.add('potg-on');
  $('overlay-match').classList.remove('active');
  sfx.play('round_start');
  return true;
}

function stopPotg(resync = true) {
  if (!app.potg) return;
  app.potg = null;
  if (app.clipRec?.kind === 'potg') finishClipRecord();
  $('potg')?.classList.remove('show');
  document.body.classList.remove('potg-on');
  if (resync && app.liveState?.phase === 'match_end' && $('screen-game').classList.contains('active')) syncPhaseScreens('match_end');
}

function updatePotg(now, dtMs) {
  const st = app.liveState;
  if (app.potg) {
    if (!st || st.phase !== 'match_end' || !$('screen-game').classList.contains('active')) {
      stopPotg(false);
      return;
    }
    const pl = app.potg.player;
    if (pl.step(dtMs)) sfx.play('sink');
    app.potg.elapsed += dtMs;
    $('potg-fill').style.width = `${Math.round(Math.min(1, app.potg.elapsed / Math.max(1, app.potg.totalMs)) * 100)}%`;
    $('potg').classList.toggle('slow', !pl.done && pl.rateAt(pl.t) < 1);
    if (pl.done) {
      app.potg.hold += dtMs; // son kare kısa bir an donar
      if (app.potg.hold > 700) stopPotg();
    }
    return;
  }
  maybeAutoPotg(st);
}

// Maç sonu ilk kez görüldüğünde (eğitim maçı hariç) otomatik oynat — sonuç ekranı açılmadan önce
function maybeAutoPotg(st) {
  if (app.potg || st?.phase !== 'match_end' || !st.matchStats || !$('screen-game').classList.contains('active')) return;
  const key = matchEndKey(st);
  if (app.potgAutoKey === key) return;
  app.potgAutoKey = key;
  if (app.potgEnabled && !app.tutorial) startPotg(st);
}

function renderMatchPotgCard(st) {
  const el = $('match-potg');
  if (!el) return;
  const pick = potgPick(st);
  const key = pick ? `${pick.m.id}_${pick.m.title}` : 'none';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  if (!pick) {
    el.style.display = 'none';
    el.innerHTML = '';
    return;
  }
  const m = pick.m;
  el.innerHTML = `
    <div class="mp-text">
      <span class="mp-badge">🏆 MAÇIN ANI</span>
      <b>${escapeHtmlLite(m.title || '')}</b>
      <small>${escapeHtmlLite(m.sub || '')}${m.round ? ` · Tur ${m.round}` : ''}</small>
    </div>
    <div class="mp-actions">
      <button class="btn-mini primary" data-potg-replay>▶ İzle</button>
      <button class="btn-mini clip-rec-btn" data-potg-rec title="Tekrarı video olarak kaydet (Discord'a sürükle-bırak)">📥 Video</button>
    </div>
  `;
  el.style.display = '';
  el.querySelector('[data-potg-replay]').onclick = () => {
    sfx.play('ui');
    if (app.stageOnly) { app.stageOnly = false; applyStageLayout(); }
    startPotg(app.liveState);
  };
  el.querySelector('[data-potg-rec]').onclick = () => {
    if (app.stageOnly) { app.stageOnly = false; applyStageLayout(); }
    startClipRecord('potg');
  };
  syncClipButtons();
}

function renderMatchEnd(st) {
  // Maç sonu ilk anda eski (tur sonu) anlık görüntüyle gelebilir — kesin sonuç (matchStats) gelene kadar bekle,
  // yoksa kariyer & XP aynı maçı iki kez sayar.
  if (st.phase !== 'match_end' || !st.matchStats) return;
  const meKey = matchEndKey(st);
  renderMatchPotgCard(st);
  setIfChanged('matchEnd', meKey, () => {
    const isSolo = st.mode === 'ffa' || st.mode === 'crown';
    if (isSolo) {
      $('match-end-title').textContent = `🏆 ${st.matchWinnerName || 'ŞAMPİYON'} KAZANDI!`;
      $('match-end-score').textContent = st.mode === 'crown' ? 'ALTIN TAÇ FİNAL SIRALAMASI' : 'DEATHMATCH FİNAL SIRALAMASI';
    } else {
      const winTeamLabel = st.matchWinnerTeam === 'A' ? 'TAKIM A (ALTIN)' : 'TAKIM B (TURKUAZ)';
      $('match-end-title').textContent = `🏆 ${winTeamLabel} ŞAMPİYON!`;
      $('match-end-score').textContent = `FİNAL SKORU: TAKIM A ${st.scores.A} - ${st.scores.B} TAKIM B`;
    }

    const awards = computeMatchAwards(st);
    recordCareerMatch(st, awards);
    saveNightFromSim();
    saveCupFromSim();
    renderMatchNightLine(st);
    renderMatchCup(st);
    renderMatchXp(app.lastXpResult);
    applyTutorialXpToPanel();
    setupVictoryStage(st, awards, meKey);
    const mvp = awards[0];
    if (mvp) {
      const mch = CHAR_MAP[mvp.charId] || CHARACTERS[0];
      $('match-mvp-banner').innerHTML = `
        <div class="mvp-crown">👑 MAÇIN MVP'Sİ</div>
        <div class="mvp-main">
          <span class="mvp-ico">${getCharPortraitSvg(mvp.charId)}</span>
          <div>
            <div class="mvp-name">${escapeHtmlLite(mvp.name)} <span class="mvp-title-badge">${mvp.title}</span></div>
            <div class="mvp-sub">🌊 ${mvp.sinks} Batırma · 💥 ${mvp.damage} Hasar · 🦈 ${mvp.ambushes} Pusu · 🛟 ${mvp.rescues} Kurtarma</div>
          </div>
        </div>
      `;
      $('match-mvp-banner').style.display = 'block';
    }

    const rows = awards.map((s, idx) => {
      const ch = CHAR_MAP[s.charId] || CHARACTERS[0];
      const teamTag = isSolo
        ? `🏆 ${st.ffaScores?.[s.id] || 0} Tur`
        : `Takım ${s.team}`;
      return `
        <div class="stat-card ${idx === 0 ? 'mvp' : ''}">
          <div class="stat-card-top">
            <div class="stat-player">
              <span class="stat-rank">#${idx + 1}</span>
              <span class="stat-ico">${getCharPortraitSvg(s.charId)}</span>
              <div>
                <div class="stat-name">${escapeHtmlLite(s.name)} <span class="stat-team">${teamTag}</span></div>
                <div class="stat-award">${s.title}</div>
              </div>
            </div>
            <div class="stat-pts">${s.mvpScore} Puan</div>
          </div>
          <div class="stat-pills">
            <span>🌊 Batırma: <b>${s.sinks}</b></span>
            <span>💥 Hasar: <b>${s.damage}</b></span>
            <span>🦈 Sürpriz: <b>${s.ambushes}</b></span>
            <span>🛟 Kurtarma: <b>${s.rescues}</b></span>
            <span>🧨 Fıçı: <b>${s.barrels}</b></span>
            <span>📦 Sandık: <b>${s.powerups}</b></span>
          </div>
        </div>
      `;
    }).join('');
    $('match-end-stats').innerHTML = rows;

    const isHostLike = app.mode === 'host' || app.mode === 'offline';
    $('btn-rematch').style.display = isHostLike ? '' : 'none';
    $('btn-back-lobby').style.display = isHostLike ? '' : 'none';
  });
}

// ============================================================
// INPUT & RENDER LOOP
// ============================================================

function selectSlot(slotIdx) {
  const idx = slotIdx === 1 ? 1 : 0;
  if ((app.activeSlot ?? 0) === idx) return;
  app.activeSlot = idx;
  sfx.unlock();
  sfx.play('ui');
  document.querySelectorAll('[data-roam-slot]').forEach(b => {
    b.classList.toggle('selected', Number(b.dataset.roamSlot) === idx);
  });
  if (app.liveState && app.liveState.phase === 'playing') {
    updateHudFromState(app.liveState);
  }
}

// 🚀 Büyük Hazine uçuşu: kendi oyuncum havada mı?
function amFlying() {
  const me = app.liveState?.players?.find(p => p.id === app.myId);
  return Boolean(me && me.alive && (me.fly || 0) > 0);
}

// Uçuşta seri atış: masaüstünde sol tık basılı, mobilde nişan parmağı ekranda
function isFireHeld() {
  if (!amFlying()) return false;
  return Boolean(app.fireHeld || (app.touchAimMode && app.touchAimActive));
}

function setFireHeld(v) {
  if (app.fireHeld === v) return;
  app.fireHeld = v;
  if (app.mode === 'client') sendClientInputNow();
}

function useSlot(slotIdx) {
  const st = app.liveState;
  if (!isControllablePhase(st)) return;
  if (amFlying()) return; // uçarken itemler kilitli (sol tık = seri atış)
  sfx.unlock();
  const aim = getAssistedAim();
  if (app.sim) {
    app.sim.triggerItem(app.myId, slotIdx, aim);
  } else {
    app.net?.send({ type: 'useItem', slot: slotIdx, aim: Number(aim.toFixed(2)) });
    playLocalFireSfx(st, slotIdx);
  }
  const me = st.players?.find(p => p.id === app.myId);
  const it = me?.items?.[slotIdx];
  if (it?.firearm && it.usesLeft > 0) {
    getActiveRenderer()?.triggerShake(9);
  }
}

// 🎯 Gerçek 3D nişan yardımı: nişangâhın yakınındaki görünür rakibe atışı hafifçe yöneltir.
// Kamera oynamaz, sadece o atışın yönü düzelir. 2.5D'de fare zaten tam hedefi gösterdiği için kapalı.
function getAssistedAim() {
  const base = app.localAim;
  if (!app.tpsAssist || !isTpsActive() || !app.renderer3d?.findAimAssistTarget) return base;
  const hit = app.renderer3d.findAimAssistTarget(app.liveState, app.myId, app.tpsYaw);
  return hit ? hit.angle : base;
}

// 🔊 Misafir: atış/savuruş sesini host'u beklemeden (ping kadar erken) çal.
// Sadece sesi her kullanımda koşulsuz çıkan item'lar (sim.js triggerItem ile aynı eşleme).
const ITEM_FIRE_SFX = {
  harpoon_cannon: 'shot_heavy',
  blunderbuss: 'shot_heavy',
  hand_mortar: 'shot_heavy',
  flare_gun: 'shot_pistol',
  flintlock: 'shot_pistol',
  capture_net: 'splash',
  ink_cloud: 'splash',
  decoy_buoy: 'splash',
  kelp_trail: 'splash',
  cutlass: 'slash',
  trident: 'slash',
  coral_dagger: 'slash',
  heavy_oar: 'oar_whack'
};
const localFire = { slotLockUntil: [0, 0], pending: [] };

function playLocalFireSfx(st, slotIdx) {
  if (!st || (st.phase !== 'playing' && st.phase !== 'lobby')) return;
  const me = st.players?.find(p => p.id === app.myId);
  const it = me?.items?.[slotIdx];
  const name = it && ITEM_FIRE_SFX[it.id];
  if (!name || !me.alive || me.stunTimer || it.usesLeft <= 0 || it.cd > 0) return;
  const now = performance.now();
  // Host henüz bekleme süresini bildirmediyse aynı slotu tekrar tekrar "ateşlemiş" gibi çalma
  if (now < localFire.slotLockUntil[slotIdx]) return;
  localFire.slotLockUntil[slotIdx] = now + Math.min(600, (app.pingMs || 150) + 150);
  sfx.play(name);
  localFire.pending = localFire.pending.filter(e => e.until > now);
  localFire.pending.push({ name, until: now + 1500 });
}

function consumeLocalFireSfx(name) {
  const now = performance.now();
  const i = localFire.pending.findIndex(e => e.name === name && e.until > now);
  if (i < 0) return false;
  localFire.pending.splice(i, 1);
  return true;
}

function isTpsForced() {
  return Boolean(app.liveState?.forceTps && app.liveState?.phase === 'playing');
}

function isTpsActive() {
  return Boolean(app.viewMode === '3d' && app.renderer3d && (app.camStyle === 'tps' || isTpsForced()));
}

function isPointerLocked() {
  const c3 = $('game-canvas-3d');
  return Boolean(c3 && document.pointerLockElement === c3);
}

function exitPointerLockSafe() {
  if (document.pointerLockElement) {
    try { document.exitPointerLock(); } catch (_) {}
  }
}

function getActiveRenderer() {
  return (app.viewMode === '3d' && app.renderer3d) ? app.renderer3d : app.renderer;
}

function updateViewToggleButtons() {
  const is3dEngine = app.viewMode === '3d' && Boolean(app.renderer3d);
  const tps = app.camStyle === 'tps' || isTpsForced();
  const pairs = [
    ['btn-view-home', tps ? '🎥 Gerçek 3D' : '📐 2.5D'],
    ['btn-view-lobby', tps ? '🎥 Gerçek 3D' : '📐 2.5D'],
    ['btn-view-game', tps ? '🎥 3D' : '📐 2.5D']
  ];
  for (const [id, label] of pairs) {
    const el = $(id);
    if (!el) continue;
    el.textContent = label;
    el.classList.toggle('is-3d', tps);
  }
  const c2 = $('game-canvas');
  const c3 = $('game-canvas-3d');
  const ov = $('game-overlay-2d');
  const camBtn = $('btn-cam-3d');
  const gfxGameBtn = $('btn-gfx-game');
  if (c2) c2.style.display = is3dEngine ? 'none' : 'block';
  if (c3) c3.style.display = is3dEngine ? 'block' : 'none';
  if (ov) ov.style.display = is3dEngine ? 'block' : 'none';
  if (camBtn) camBtn.style.display = (is3dEngine && !tps) ? '' : 'none';
  const tpsOptsBtn = $('btn-tps-opts');
  if (tpsOptsBtn) tpsOptsBtn.style.display = (is3dEngine && tps) ? '' : 'none';
  if (!(is3dEngine && tps)) toggleTpsOptsPanel(false);
  if (gfxGameBtn) gfxGameBtn.style.display = is3dEngine ? '' : 'none';
  updateGfxQualityButtons();
}

function setCamStyle(style, silent = false) {
  const target = style === 'tps' ? 'tps' : '2.5d';
  if (target === '2.5d' && isTpsForced()) {
    sfx.play('empty');
    showToast('🎥 Bu maçta "Sadece Gerçek 3D (Eşit TPS)" kuralı aktif!');
    return;
  }
  if (target === 'tps' && app.viewMode !== '3d') {
    setViewMode('3d', true);
  }
  app.camStyle = target;
  localStore.setItem('derinav_cam_style', target);
  if (target === 'tps') {
    app.tpsYaw = Number.isFinite(app.localAim) ? app.localAim : 0;
    app.tpsPitch = 0.18;
  } else {
    exitPointerLockSafe();
  }
  updateViewToggleButtons();
  if (!silent) {
    showToast(target === 'tps'
      ? '🎥 Gerçek 3D (Omuz Üstü TPS) açıldı! Ekrana tıkla: fareyi kilitle · [V] 2.5D'
      : '📐 2.5D (Taktiksel Kuş Bakışı) açıldı! · [V] Gerçek 3D');
  }
}

// ============================================================
// 🎯 GERÇEK 3D (TPS) AYARLARI: Hassasiyet · Nişan Yardımı · Kamera Mesafesi
// ============================================================
function cycleTpsDist() {
  const i = TPS_DIST_ORDER.indexOf(app.tpsDist);
  setTpsDist(TPS_DIST_ORDER[(i + 1) % TPS_DIST_ORDER.length]);
  sfx.play('ui');
  showToast(`${TPS_DIST_LABEL[app.tpsDist]} kamera · [C] değiştir`);
}

function setTpsDist(mode) {
  app.tpsDist = TPS_DIST_ORDER.includes(mode) ? mode : 'normal';
  localStore.setItem('derinav_tps_dist', app.tpsDist);
  syncTpsOptsPanel();
}

function syncTpsOptsPanel() {
  const sens = $('tps-sens');
  if (sens) sens.value = String(app.tpsSens);
  const sensVal = $('tps-sens-val');
  if (sensVal) sensVal.textContent = `${app.tpsSens.toFixed(1)}x`;
  const assist = $('tps-assist');
  if (assist) {
    assist.classList.toggle('on', app.tpsAssist);
    assist.textContent = app.tpsAssist ? '✅ Açık' : '⛔ Kapalı';
  }
  document.querySelectorAll('[data-tps-dist]').forEach(b => {
    b.classList.toggle('selected', b.dataset.tpsDist === app.tpsDist);
  });
  const kcBtn = $('tps-killcam');
  if (kcBtn) {
    kcBtn.classList.toggle('on', app.kcEnabled);
    kcBtn.textContent = app.kcEnabled ? '✅ Açık' : '⛔ Kapalı';
  }
  const pgBtn = $('tps-potg');
  if (pgBtn) {
    pgBtn.classList.toggle('on', app.potgEnabled);
    pgBtn.textContent = app.potgEnabled ? '✅ Açık' : '⛔ Kapalı';
  }
}

function toggleTpsOptsPanel(force) {
  const el = $('tps-opts');
  if (!el) return;
  const open = typeof force === 'boolean' ? force : !el.classList.contains('show');
  el.classList.toggle('show', open);
  if (open) {
    exitPointerLockSafe();
    syncTpsOptsPanel();
  }
}

function bindTpsOptsPanel() {
  const btn = $('btn-tps-opts');
  if (btn) btn.onclick = (e) => { e.stopPropagation(); sfx.play('ui'); toggleTpsOptsPanel(); };
  const sens = $('tps-sens');
  if (sens) {
    sens.oninput = () => {
      const v = parseFloat(sens.value);
      app.tpsSens = Number.isFinite(v) ? Math.max(0.4, Math.min(2.2, v)) : 1;
      localStore.setItem('derinav_tps_sens', String(app.tpsSens));
      syncTpsOptsPanel();
    };
  }
  const assist = $('tps-assist');
  if (assist) {
    assist.onclick = () => {
      app.tpsAssist = !app.tpsAssist;
      localStore.setItem('derinav_tps_assist', app.tpsAssist ? '1' : '0');
      sfx.play('ui');
      syncTpsOptsPanel();
    };
  }
  document.querySelectorAll('[data-tps-dist]').forEach(b => {
    b.onclick = () => { sfx.play('ui'); setTpsDist(b.dataset.tpsDist); };
  });
  const kcBtn = $('tps-killcam');
  if (kcBtn) kcBtn.onclick = () => { sfx.play('ui'); setKillcamEnabled(!app.kcEnabled); };
  const pgBtn = $('tps-potg');
  if (pgBtn) pgBtn.onclick = () => { sfx.play('ui'); setPotgEnabled(!app.potgEnabled); };
  const close = $('btn-tps-opts-close');
  if (close) close.onclick = () => toggleTpsOptsPanel(false);
  syncTpsOptsPanel();
}

// İlk Gerçek 3D maçında bir kez: kısa kontrol ipucu kartı
function maybeShowTpsTips() {
  if (localStore.getItem('derinav_tps_tips_v1') === '1') return;
  if (!isTpsActive() || app.liveState?.phase !== 'playing') return;
  localStore.setItem('derinav_tps_tips_v1', '1');
  const el = $('tps-tips');
  if (!el) return;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), 9000);
}

function updateGfxQualityButtons() {
  const q = app.gfxQuality || 'ultra';
  const labelMap = { low: '⚡ Düşük', medium: '⚖️ Orta', ultra: '✨ Ultra' };
  const iconMap = { low: '⚡', medium: '⚖️', ultra: '✨' };
  const cls = `q-${q}`;
  for (const id of ['btn-gfx-home', 'btn-gfx-lobby']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = labelMap[q];
    el.classList.remove('q-low', 'q-medium', 'q-ultra');
    el.classList.add(cls);
  }
  const gEl = $('btn-gfx-game');
  if (gEl) {
    gEl.textContent = iconMap[q];
    gEl.title = `Grafik Kalitesi: ${labelMap[q]} (Değiştirmek için tıkla)`;
    gEl.classList.remove('q-low', 'q-medium', 'q-ultra');
    gEl.classList.add(cls);
  }
}

function cycleGfxQuality() {
  const order = ['ultra', 'medium', 'low'];
  const next = order[(order.indexOf(app.gfxQuality) + 1) % order.length];
  app.gfxQuality = next;
  localStore.setItem('derinav_gfx_quality', next);
  app.renderer3d?.setQuality(next);
  updateGfxQualityButtons();
  sfx.play('ui');
  const msgMap = {
    low: '⚡ Grafik: Performans (Düşük — Maksimum FPS)',
    medium: '⚖️ Grafik: Dengeli (Orta Kalite)',
    ultra: '✨ Grafik: Ultra (Gökyüzü, Caustics & Tam Efektler)'
  };
  showToast(msgMap[next]);
}

async function setViewMode(mode, silent = false) {
  const target = mode === '3d' ? '3d' : '2d';
  if (target === '3d') {
    if (!app.renderer3d) {
      if (app.loading3d) return;
      app.loading3d = true;
      if (!silent) showToast('🧊 3D motoru yükleniyor...');
      try {
        const mod = await import('./render3d.js?v=15.0');
        app.renderer3d = new mod.SeaRenderer3D($('game-canvas-3d'), $('game-overlay-2d'));
        app.renderer3d.setQuality(app.gfxQuality, true);
        if ($('screen-home')?.classList.contains('active')) {
          $('screen-game').classList.add('home-bg-active');
          $('screen-home').classList.add('has-3d-diorama');
          app.renderer3d.resize();
        } else {
          app.renderer3d.loadGameplayModels();
        }
      } catch (err) {
        console.warn('3D WebGL init error:', err);
        finishBootCurtain(); // 2D yedeğe geç: perdeyi beklemeden çek
        app.viewMode = '2d';
        localStore.setItem('derinav_view_mode', '2d');
        updateViewToggleButtons();
        if (!silent) showToast('⚠️ Bu cihazda 3D WebGL açılamadı, 2D devam ediliyor.');
        app.loading3d = false;
        return;
      }
      app.loading3d = false;
    }
    app.viewMode = '3d';
    localStore.setItem('derinav_view_mode', '3d');
    updateViewToggleButtons();
    app.renderer3d?.resize();
    if (!silent) showToast('🧊 3D Görünüm aktif! (İstediğin an 2D’ye dönebilirsin)');
  } else {
    finishBootCurtain();
    app.viewMode = '2d';
    localStore.setItem('derinav_view_mode', '2d');
    $('screen-game')?.classList.remove('home-bg-active');
    $('screen-home')?.classList.remove('has-3d-diorama');
    updateViewToggleButtons();
    if (!silent) showToast('🎨 Klasik 2D Görünüm aktif!');
  }
}

function useSpace() {
  const st = app.liveState;
  if (!isControllablePhase(st)) return;
  if (amFlying()) return; // uçarken SPACE kilitli (tahmin de dash yapmasın)
  sfx.unlock();
  if (app.sim) {
    app.sim.triggerSpace(app.myId, app.localAim);
  } else {
    // SPACE, yeni sıra numaralı input ile aynı pakette gider; tahmin aynı seq ile kaydedilir
    const aim = Number(app.localAim.toFixed(2));
    sendClientInputNow({ dash: aim });
    if (app.pred) {
      const me = st.players?.find(p => p.id === app.myId);
      if (me) predictor.predictDash(aim, me, buildPredCtx(st, me));
    }
  }
}

function useDive() {
  const st = app.liveState;
  if (!isControllablePhase(st)) return;
  sfx.unlock();
  if (app.sim) {
    app.sim.toggleDive(app.myId);
  } else {
    app.net?.send({ type: 'dive' });
  }
}

function useEmote(idx) {
  const st = app.liveState;
  if (!isControllablePhase(st)) return;
  sfx.unlock();
  if (app.sim) {
    app.sim.triggerEmote(app.myId, idx);
  } else {
    app.net?.send({ type: 'emote', idx });
  }
}

function triggerTeamPing(usePlayerPos = false) {
  const st = app.liveState;
  if (!st || st.phase !== 'playing') return;
  sfx.unlock();
  const me = st.players?.find(p => p.id === app.myId);
  const specP = app.spec ? st.players?.find(p => p.id === app.spec.id) : null; // 👁️ seyircide işaret izlenen oyuncunun çevresine
  const activeR = getActiveRenderer();
  let wx = (specP || me)?.x ?? WORLD_W * 0.5;
  let wy = (specP || me)?.y ?? WORLD_H * 0.5;
  if (!usePlayerPos && isTpsActive() && !specP) {
    const sp = app.pred || me;
    wx = (sp?.x ?? WORLD_W * 0.5) + Math.cos(app.tpsYaw) * 260;
    wy = (sp?.y ?? WORLD_H * 0.5) + Math.sin(app.tpsYaw) * 260;
  } else if (!usePlayerPos && !app.touchAimMode && activeR) {
    const wm = activeR.screenToWorld(app.mouseX, app.mouseY);
    if (Number.isFinite(wm?.x) && Number.isFinite(wm?.y)) {
      wx = wm.x;
      wy = wm.y;
    }
  } else if (app.pred && !specP) {
    wx = app.pred.x;
    wy = app.pred.y;
  }
  if (app.sim) {
    app.sim.triggerPing(app.myId, wx, wy);
  } else {
    app.net?.send({ type: 'ping', x: Math.round(wx), y: Math.round(wy) });
  }
}

function getMoveVector() {
  if (isTpsActive() && isControllablePhase(app.liveState)) {
    let fwd = -app.touchMove.my;
    let strafe = app.touchMove.mx;
    if (app.keys.has('KeyW') || app.keys.has('ArrowUp')) fwd += 1;
    if (app.keys.has('KeyS') || app.keys.has('ArrowDown')) fwd -= 1;
    if (app.keys.has('KeyD') || app.keys.has('ArrowRight')) strafe += 1;
    if (app.keys.has('KeyA') || app.keys.has('ArrowLeft')) strafe -= 1;
    const cy = Math.cos(app.tpsYaw);
    const sy = Math.sin(app.tpsYaw);
    return {
      mx: cy * fwd - sy * strafe,
      my: sy * fwd + cy * strafe
    };
  }
  let mx = app.touchMove.mx;
  let my = app.touchMove.my;
  if (app.keys.has('KeyW') || app.keys.has('ArrowUp')) my -= 1;
  if (app.keys.has('KeyS') || app.keys.has('ArrowDown')) my += 1;
  if (app.keys.has('KeyA') || app.keys.has('ArrowLeft')) mx -= 1;
  if (app.keys.has('KeyD') || app.keys.has('ArrowRight')) mx += 1;
  return { mx, my };
}

function sendClientInputNow(extra = null) {
  if (app.mode !== 'client' || !isControllablePhase(app.liveState)) return;
  const mv = getMoveVector();
  app.lastInputSend = performance.now();
  app.lastSentMoveKey = `${mv.mx.toFixed(2)}_${mv.my.toFixed(2)}`;
  // Her input yeni seq alır; host snapshot'ta son işlediği seq'i geri yollar
  const seq = predictor.nextSeq();
  app.net?.send({
    type: 'input',
    // vd/rtt: host lag telafisi — rakipleri ne kadar geriden gördüğüm (ms) ve ping'im
    input: { mx: mv.mx, my: mv.my, aim: Number(app.localAim.toFixed(2)), seq, vd: Math.round(interp.viewLag || 0), rtt: app.pingMs || 0, ...(isFireHeld() ? { fh: 1 } : {}) },
    ...(extra || {})
  });
}

// ============================================================
// 📊 ÖLÇÜM EKRANI (I tuşu / ping rozetine tıkla) + MİSAFİR AĞ RAPORU
// "Lag" şikayetinin kaynağını ayırt eder: ping mi, dalgalı bağlantı mı, düşük FPS mi, zorlanan host mu?
// ============================================================

const NETSTATS_PREF_KEY = 'derinav_netstats_overlay';
const GUEST_REPORT_MS = 5000;

const perf = {
  frames: new FrameStats(),
  hostTicks: new FrameStats(),
  snapshotMs: 0,
  ping: new PingStats(),
  overlayOn: localStore.getItem(NETSTATS_PREF_KEY) === '1',
  lastOverlayAt: 0,
  lastReportAt: 0,
  guestNet: new Map(), // host: misafir id → son ağ raporu
  overlayWin: { at: 0 },
  reportWin: { at: 0 }
};

// Birikimli sayaçlardan (net.js / interp.js) son pencere içindeki hızlar
function windowRates(win, now) {
  const cur = { net: app.net?.stats ? { ...app.net.stats } : null, interp: { ...interp.stats } };
  let out = null;
  if (win.at && now > win.at) {
    const sec = (now - win.at) / 1000;
    const d = (k) => (cur.net && win.net ? Math.max(0, cur.net[k] - win.net[k]) : 0);
    const dv = Math.max(0, cur.interp.views - (win.interp?.views || 0));
    const de = Math.max(0, cur.interp.extrap - (win.interp?.extrap || 0));
    out = {
      rxKBs: d('rxBytes') / 1024 / sec,
      txKBs: d('txBytes') / 1024 / sec,
      stateRate: d('rxStates') / sec,
      txRate: d('txMsgs') / sec,
      dropped: d('droppedStates'),
      packMs: d('packCount') > 0 ? d('packMs') / d('packCount') : null,
      extrapPct: dv > 20 ? (de / dv) * 100 : null
    };
  }
  win.at = now;
  win.net = cur.net;
  win.interp = cur.interp;
  return out;
}

function collectMetrics(rates) {
  // Sekme arka plandayken tarayıcı çizim yapmaz → FPS ölçülemez (düşük FPS sanılmasın)
  const hidden = typeof document !== 'undefined' && document.hidden;
  const stale = performance.now() - lastFrameTime > 1000;
  const base = hidden || stale
    ? { fps: null, worstFrame: null }
    : { fps: perf.frames.fps, worstFrame: perf.frames.worstMs };
  if (app.mode === 'host') {
    return {
      role: 'host',
      ...base,
      tickRate: perf.hostTicks.fps,
      tickGap: perf.hostTicks.worstMs,
      snapshotMs: perf.snapshotMs,
      link: app.net?.linkInfo?.() || null,
      txRate: rates?.txRate,
      txKBs: rates?.txKBs,
      packMs: rates?.packMs,
      dropped: rates?.dropped
    };
  }
  if (app.mode === 'client') {
    return {
      role: 'client',
      ...base,
      ping: perf.ping.avg ?? app.pingMs,
      pingJitter: perf.ping.jitter,
      jitter: interp.buf.length ? interp.jitter : null,
      delay: interp.buf.length ? interp.delay : null,
      extrapPct: rates?.extrapPct,
      stateRate: rates?.stateRate,
      rxKBs: rates?.rxKBs,
      txKBs: rates?.txKBs,
      correction: app.pred ? (predictor.correctionAvg ?? null) : null,
      link: app.net?.linkInfo?.() || null,
      linkState: app.net?.linkInfo?.()?.state || null
    };
  }
  return { role: 'offline', ...base };
}

function ensureNetStatsEl() {
  let el = $('net-stats');
  if (!el) {
    el = document.createElement('div');
    el.id = 'net-stats';
    el.className = 'net-stats';
    el.setAttribute('aria-live', 'off');
    el.title = 'Ölçüm ekranı — I ile kapat';
    el.addEventListener('click', () => toggleNetStats(false));
    document.body.appendChild(el);
  }
  return el;
}

function toggleNetStats(force) {
  perf.overlayOn = typeof force === 'boolean' ? force : !perf.overlayOn;
  localStore.setItem(NETSTATS_PREF_KEY, perf.overlayOn ? '1' : '0');
  const el = ensureNetStatsEl();
  el.classList.toggle('show', perf.overlayOn);
  perf.lastOverlayAt = 0;
  perf.overlayWin = { at: 0 };
  // Açıkken ping daha sık ölçülsün
  app.lastPingSent = 0;
  // Açılır açılmaz boş kalmasın (sonraki yenilemeler renderLoop'ta 0.5 sn'de bir)
  if (perf.overlayOn) renderNetStats(performance.now());
}

function fmt(v, digits = 0, unit = '') {
  return v == null || !Number.isFinite(v) ? '—' : `${v.toFixed(digits)}${unit}`;
}

function statRow(label, metric, value, text) {
  const cls = metric ? grade(metric, value) : 'na';
  return `<div class="ns-row"><span class="ns-k">${label}</span><span class="ns-v ${cls}">${text}</span></div>`;
}

// 🔗 Misafir: kurucuya doğrudan (P2P) mı, sunucu üzerinden mi bağlı?
function linkRow(link) {
  const st = link?.state;
  const [cls, txt] = !link
    ? ['na', '—']
    : !link.supported
      ? ['warn', 'Sunucu üzerinden <small>(tarayıcı P2P desteklemiyor)</small>']
      : st === 'p2p'
        ? ['good', 'Doğrudan (P2P)']
        : st === 'connecting'
          ? ['na', 'Doğrudan bağlantı kuruluyor…']
          : st === 'relay'
            ? ['warn', 'Sunucu üzerinden <small>(doğrudan kurulamadı)</small>']
            : ['na', 'Sunucu üzerinden'];
  return `<div class="ns-row"><span class="ns-k">🔗 Bağlantı</span><span class="ns-v ${cls}">${txt}</span></div>`;
}

function renderNetStats(now) {
  const el = ensureNetStatsEl();
  const m = collectMetrics(windowRates(perf.overlayWin, now));
  const rows = [];
  if (m.role === 'client') {
    rows.push(statRow('📡 Ping', 'ping', m.ping, `${fmt(m.ping, 0, ' ms')}${m.pingJitter != null ? ` <small>±${fmt(m.pingJitter)}</small>` : ''}`));
    rows.push(linkRow(m.link));
    rows.push(statRow('📦 Kurucudan paket', 'stateRate', m.stateRate, `${fmt(m.stateRate, 0, '/sn')} <small>${fmt(m.rxKBs, 1, ' KB/sn')}</small>`));
    rows.push(statRow('〰️ Dalgalanma', 'jitter', m.jitter, fmt(m.jitter, 0, ' ms')));
    rows.push(statRow('⏳ Akıcılık gecikmesi', null, m.delay, fmt(m.delay, 0, ' ms')));
    rows.push(statRow('🔮 Paket yetişmedi', 'extrapPct', m.extrapPct, fmt(m.extrapPct, 1, '%')));
    rows.push(statRow('🎯 Tahmin düzeltme', 'correction', m.correction, fmt(m.correction, 1, ' px')));
  } else if (m.role === 'host') {
    rows.push(statRow('⏱️ Simülasyon', 'tickRate', m.tickRate, `${fmt(m.tickRate, 0, '/sn')} <small>en uzun ara ${fmt(m.tickGap, 0, ' ms')}</small>`));
    rows.push(statRow('📤 Gönderim', null, m.txRate, `${fmt(m.txRate, 0, '/sn')} <small>${fmt(m.txKBs, 1, ' KB/sn')} · sıkıştırma ${fmt(m.packMs, 1, ' ms')}</small>`));
    rows.push(statRow('🧩 Durum kopyası', null, m.snapshotMs, fmt(m.snapshotMs, 2, ' ms')));
    if (m.link) {
      const txt = !m.link.supported ? 'tarayıcı desteklemiyor' : `${m.link.open} misafir <small>(${m.link.total} denendi)</small>`;
      rows.push(`<div class="ns-row"><span class="ns-k">🔗 Doğrudan bağlı</span><span class="ns-v ${m.link.open > 0 ? 'good' : 'na'}">${txt}</span></div>`);
    }
    const guests = [];
    for (const [id, g] of perf.guestNet) {
      if (now - g.at > 15000) continue;
      const name = (app.liveState?.players || []).find(p => p.id === id)?.name || id.slice(0, 6);
      guests.push(`<div class="ns-guest"><span>${escapeHtmlLite(name)}</span><span class="${grade('ping', g.ping)}">${fmt(g.ping, 0, 'ms')}</span><span class="${grade('fps', g.fps)}">${fmt(g.fps, 0, 'fps')}</span><span class="${grade('extrapPct', g.extrapPct)}">${fmt(g.extrapPct, 0, '%')}</span></div>`);
    }
    if (guests.length) rows.push(`<div class="ns-sub">Misafirler <small>(ping · fps · paket yetişmedi)</small></div>${guests.join('')}`);
  }
  rows.push(statRow('🖥️ FPS', 'fps', m.fps, `${fmt(m.fps, 0)} <small>en kötü kare ${fmt(m.worstFrame, 0, ' ms')}</small>`));
  const fs = app.viewMode === '3d' ? app.renderer3d?.frameStats : null;
  if (fs && fs.calls > 0) {
    rows.push(statRow('🎨 Çizim', null, fs.calls, `${fs.calls} çağrı · ${fmt(fs.tris / 1000, 0, 'k')} üçgen <small>CPU ${fmt(fs.cpuMs, 1, ' ms')}</small>`));
    rows.push(statRow('🧱 GPU', null, fs.geos, `<small>${fs.geos} geo · ${fs.texs} doku · ${fs.progs} shader · ${fs.particles} partikül · gölge ${fs.shadow ? 'açık' : 'kapalı'} · ${app.gfxQuality}</small>`));
  }
  const dx = m.role === 'offline' ? { level: 'na', text: 'Çevrimdışı — ağ ölçümü yok' } : diagnose(m);
  el.innerHTML = `
    <div class="ns-title">📊 Ölçüm <small>${m.role === 'host' ? 'KURUCU' : m.role === 'client' ? 'MİSAFİR' : ''} · ${GAME_VERSION} · I ile kapat</small></div>
    ${rows.join('')}
    <div class="ns-dx ${dx.level}">${dx.text}</div>
  `;
}

function escapeHtmlLite(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Misafir 5 sn'de bir kendi ölçümünü kurucuya yollar (kurucunun ölçüm ekranı + tur sonu telemetri)
function maybeSendGuestReport(now) {
  if (app.mode !== 'client' || !app.net?.connected || !app.liveState) return;
  if (now - perf.lastReportAt < GUEST_REPORT_MS) return;
  perf.lastReportAt = now;
  const m = collectMetrics(windowRates(perf.reportWin, now));
  const r = (v, d = 0) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));
  app.net.send({
    type: 'netStats',
    s: { ping: r(m.ping), jitter: r(m.jitter), fps: r(m.fps), worstFrame: r(m.worstFrame), extrapPct: r(m.extrapPct, 1), stateRate: r(m.stateRate, 1), p2p: m.linkState === 'p2p' ? 1 : 0, ...gfxReport() }
  });
}

// 🎚️ Telemetri için: şu anki grafik kalitesi ('2d' = 3D kapalı) ve bu oturumda otomatik düşürüldü mü
function gfxReport() {
  const q = app.viewMode === '3d' && app.renderer3d ? app.gfxQuality : '2d';
  return { q, aq: autoQuality.downgrades > 0 ? 1 : 0 };
}

// Tur sonu: odadaki herkesin bağlantı kalitesini telemetriye ekle
function recordNetTelemetry(t) {
  if (app.mode !== 'host') return;
  t.net = mergeNetAgg(emptyNetAgg(), t.net);
  const now = performance.now();
  for (const g of perf.guestNet.values()) {
    if (now - g.at <= 20000) addGuestSample(t.net, g);
  }
  const hostFps = collectMetrics(null).fps; // arka plandaysa null → FPS ortalamasına girmez
  addHostSample(t.net, { fps: hostFps, tickGap: perf.hostTicks.worstMs, tickRate: perf.hostTicks.fps, ...gfxReport() });
}

let lastFrameTime = performance.now();

// 🎚️ OTOMATİK GRAFİK KALİTESİ: maçta/lobide FPS ~4 sn 40'ın altında kalırsa 3D kalite bir kademe düşer.
// Oyuncu kaliteyi grafik düğmesiyle kendisi seçtiyse (kayıtlı ayar varsa) hiç dokunulmaz.
// Düşürme yalnızca bu oturum içindir, kayıtlı ayar değişmez.
const autoQuality = new AutoQuality();
let autoQualityScreen = '';

function userPickedGfxQuality() {
  return localStore.getItem('derinav_gfx_quality') !== null;
}

function maybeAutoLowerQuality(now, frameGapMs) {
  const r3 = app.renderer3d;
  const inGame = $('screen-game').classList.contains('active') && !$('screen-home').classList.contains('active');
  const inLobbyRoam = $('screen-lobby').classList.contains('active') && app.liveState?.phase === 'lobby';
  const screen = inGame ? 'game' : (inLobbyRoam ? 'lobby' : '');
  const active = Boolean(screen) && app.viewMode === '3d' && Boolean(r3) && !document.hidden && !userPickedGfxQuality();
  // Ekran değişti ya da kare uzun süre gelmedi (sekme arka plandaydı) → yükleme takılmalarını sayma.
  // Eşik bilerek yüksek: çok yavaş bir bilgisayarda kareler 0.5 sn'yi aşabilir, onları da yakalamak isteriz.
  if (screen !== autoQualityScreen || frameGapMs > 1500) {
    autoQualityScreen = screen;
    autoQuality.reset(now);
  }
  const next = autoQuality.update(now, perf.frames.fps, app.gfxQuality, active);
  if (!next) return;
  app.gfxQuality = next;
  r3.setQuality(next, true); // silent → kayıtlı ayar değişmez
  updateGfxQualityButtons();
  const label = next === 'low' ? "Düşük'e" : "Orta'ya";
  showToast(`⚡ FPS düşük: grafik kalitesi ${label} düşürüldü (grafik düğmesinden değiştirebilirsin)`);
}

// ============================================================
// 🌊 AÇILIŞ PERDESİ — ana menü arka planı, 3D sahne tam hazır olunca tek seferde belirir
// ============================================================
const BOOT_CURTAIN = {
  warmFrames: 3, // modeller indikten sonra perde arkasında çizilen kare (harita GLB'lerle kurulur, gölgelendiriciler derlenir)
  maxMs: 7000 // yavaş bağlantıda en geç bu sürede perde çekilir; eksik modeller sonradan gelir
};

function stepBootCurtain(modelsReady) {
  if (modelsReady) app.bootWarmFrames = (app.bootWarmFrames || 0) + 1;
  if (app.bootWarmFrames >= BOOT_CURTAIN.warmFrames || performance.now() > BOOT_CURTAIN.maxMs) finishBootCurtain();
}

function finishBootCurtain() {
  if (!app.bootCurtain) return;
  app.bootCurtain = false;
  document.body.classList.remove('bg3d-warming');
  try { performance.mark('derinav-bg-ready', { detail: { models: Boolean(app.renderer3d?.homeModelsReady) } }); } catch (_) {}
}

function renderLoop(now) {
  const frameGapMs = now - lastFrameTime;
  perf.frames.add(now, frameGapMs);
  const dt = Math.min(0.05, frameGapMs / 1000);
  lastFrameTime = now;
  maybeAutoLowerQuality(now, frameGapMs);

  if (perf.overlayOn && now - perf.lastOverlayAt >= 500) {
    perf.lastOverlayAt = now;
    renderNetStats(now);
  }
  maybeSendGuestReport(now);

  // Host: simülasyon arka planda adım attıysa ekran durumunu karede bir kez al
  // (her 16ms tick'te tam snapshot kurmak yerine → daha az çöp toplama takılması)
  if (app.sim && app.hostStateDirty) {
    app.hostStateDirty = false;
    app.liveState = app.sim.getStateSnapshot();
  }
  if (app.tutorial) stepTutorial(dt);
  maybeShowTip(app.liveState, now);
  updateKillcam(now, frameGapMs);
  updatePotg(now, frameGapMs);
  updateSpectate(now);

  // 🔌 Host bağlantı kopması kontrolü (9.5 sn hiç paket gelmezse aynı kimlikle geri bağlanmayı dene)
  if (app.mode === 'client' && app.joinAnswered && app.lastHostPacketAt > 0 && now - app.lastHostPacketAt > 9500) {
    app.lastHostPacketAt = 0;
    startAutoRejoin();
  }

  // 🟢 Client canlı ms ping ölçümü (3.5 sn'de bir; ölçüm ekranı açıksa 1 sn'de bir, lobide de)
  const inRoomScreen = $('screen-game').classList.contains('active') || $('screen-lobby').classList.contains('active');
  if (app.mode === 'client' && app.net?.connected && inRoomScreen && now - app.lastPingSent >= (perf.overlayOn ? 1000 : 3500)) {
    app.lastPingSent = now;
    app.net.send({ type: 'pingMs', t: Date.now() });
  }

  const activeR = getActiveRenderer();
  const tpsOn = isTpsActive();
  const tpsCfg = tpsOn
    ? { active: true, yaw: app.tpsYaw, pitch: app.tpsPitch, locked: isPointerLocked(), activeSlot: app.activeSlot ?? 0, dist: app.tpsDist, assist: app.tpsAssist }
    : null;
  if (tpsOn && (!isControllablePhase(app.liveState) || app.lobbyPickerOpen)) {
    exitPointerLockSafe();
  }
  if ((!tpsOn || app.spec) && isPointerLocked()) {
    exitPointerLockSafe();
  }
  if (app.hudCache._lastTps !== tpsOn) {
    app.hudCache._lastTps = tpsOn;
    updateViewToggleButtons();
  }
  if (tpsOn && app.liveState?.phase === 'playing' && !app.hudCache._tpsTipsChecked) {
    app.hudCache._tpsTipsChecked = true;
    maybeShowTpsTips();
  }
  if (activeR && isControllablePhase(app.liveState)) {
    const me = app.liveState.players?.find(p => p.id === app.myId);
    if (me) {
      if (tpsOn) {
        app.localAim = app.tpsYaw;
      } else if (!app.touchAimMode || app.touchAimActive) {
        const worldMouse = activeR.screenToWorld(app.mouseX, app.mouseY);
        const sp = app.pred || activeR.smoothPos.get(me.id) || me;
        app.localAim = Math.atan2(worldMouse.y - sp.y, worldMouse.x - sp.x);
      }
    }

    if (app.mode === 'client') {
      const mv = getMoveVector();
      const moveKey = `${mv.mx.toFixed(2)}_${mv.my.toFixed(2)}`;
      // Hareket tuşu değiştiği an ANINDA gönder, yoksa 38ms'de bir aim güncelle.
      // Önce gönder (seq artar), sonra tahmin et: bu karenin hareketi doğru seq ile kaydedilir.
      if (moveKey !== app.lastSentMoveKey || now - app.lastInputSend >= 38) {
        sendClientInputNow();
      }
      stepClientPrediction(dt, mv);
    }
  }

  // Misafir: ara değerlenmiş (biraz gecikmeli ama akıcı) görüntü; faz geçişlerinde en güncel durum
  let viewState = app.liveState;
  if (app.mode === 'client' && app.liveState) {
    const v = interp.view(now, app.myId, app.pred ? { x: app.pred.x, y: app.pred.y } : null);
    if (v && v.phase === app.liveState.phase && v.round === app.liveState.round) viewState = v;
  }

  // Render canvas & HUD when tab is visible
  if ($('screen-home').classList.contains('active')) {
    if (app.viewMode === '3d' && app.renderer3d) {
      $('screen-game').classList.add('home-bg-active');
      $('screen-home').classList.add('has-3d-diorama');
      if (app.renderer3d.homeModelsReady || !app.bootCurtain) app.renderer3d.renderHomeDiorama(dt);
      if (app.bootCurtain) stepBootCurtain(app.renderer3d.homeModelsReady);
    } else if (app.renderer && !app.bootCurtain) {
      // 2D yalnızca 3D açılamazsa çizilir (açılışta 2.5D ara görüntü yok)
      app.renderer.renderHomeBg($('home-canvas'), dt);
    } else if (app.bootCurtain) {
      stepBootCurtain(false);
    }
  } else if ($('screen-lobby').classList.contains('active')) {
    if (activeR && app.liveState && app.liveState.phase === 'lobby') {
      updateLobbyRoamHud(app.liveState);
      activeR.render(viewState, app.myId, dt, app.localAim, app.lobbyRoam ? app.pred : null, app.lobbyRoam ? app.touchJoy : null, app.lobbyRoam ? tpsCfg : null);
    } else if (app.renderer) {
      app.renderer.renderHomeBg($('lobby-canvas'), dt);
    }
  } else if ($('screen-game').classList.contains('active')) {
    const gamePhase = app.lobbyState?.phase === 'draft' ? 'draft' : (app.liveState?.phase || app.lobbyState?.phase);
    const potgView = app.potg && activeR ? app.potg.player.view() : null;
    if (potgView) {
      // 🏆 Maçın Anı: kamera anın kahramanını izler (kayıttan)
      activeR.render(potgView, app.potg.player.viewerId, dt, NaN, null, null, null);
      captureClipFrame();
    } else if ((gamePhase === 'draft' || gamePhase === 'intro') && app.viewMode === '3d' && app.renderer3d) {
      const flyMapIdx = gamePhase === 'draft'
        ? (app.lobbyState?.mapIndex ?? app.liveState?.mapIndex ?? 0)
        : (app.liveState?.mapIndex ?? app.lobbyState?.mapIndex ?? 0);
      app.renderer3d.renderMapFlyover(flyMapIdx, dt);
    } else if (gamePhase === 'match_end' && app.victoryStage && is3dStage()) {
      app.renderer3d.renderVictoryStage({ ...app.victoryStage, compact: !app.stageOnly }, dt);
    } else if (activeR && app.liveState) {
      if (app.sim) {
        updateHudFromState(app.liveState);
      }
      const kcView = app.kc ? app.kc.player.view() : null;
      if (kcView) {
        // 🎥 Tekrar: kamera katili izler, nişan/tahmin/TPS yok (katilin baktığı yön kayıttan)
        activeR.render(kcView, app.kc.player.viewerId, dt, NaN, null, null, null);
        captureClipFrame();
      } else if (app.spec) {
        // 👁️ Seyirci: kamera ve görüş izlenen oyuncunun (nişan/tahmin/TPS yok)
        activeR.render(viewState, app.spec.id, dt, NaN, null, null, null);
      } else {
        activeR.render(viewState, app.myId, dt, app.localAim, app.pred, app.touchJoy, tpsCfg);
      }
    }
  }

  requestAnimationFrame(renderLoop);
}

// ============================================================
// EVENT WIRING & INITIALIZATION
// ============================================================

function renderLobbyRulesSummary(st) {
  const s = st.settings || {
    mode: '2v2',
    totalRounds: st.totalRounds || 4,
    roundDuration: 85,
    hpMult: 1,
    mapMode: 'rotate',
    firearmMode: 'long_cd',
    botLevel: 'normal',
    powerups: true,
    barrels: true,
    storm: true,
    rescue: true
  };
  const openMaps = allowedMapIndices(s.mode, s.teamSize).length;
  const mapLabel = s.mapMode === 'rotate'
    ? (openMaps < SEA_MAPS.length ? `🔄 Dönüşümlü (${openMaps} harita)` : '🔄 Dönüşümlü')
    : (SEA_MAPS[Number(s.mapMode)]?.name || 'Harita');
  const hpLabel = `%${Math.round((s.hpMult || 1) * 100)} Can`;
  const gunLabel = s.firearmMode === 'single' ? '🔥 Tek Atım' : '⏳ Silah 20s Dolum';
  const evMode = s.eventMode || (s.roundEvents === false ? 'off' : 'random');
  const evDef = ROUND_EVENT_MAP[evMode];
  const eventLabel = evMode === 'off'
    ? '🚫 Olay Kapalı'
    : evDef
      ? `${evDef.icon} ${evDef.name}`
      : '🎲 Rastgele Olay';
  const botLabel = s.botLevel === 'easy' ? '🙂 Bot: Kolay' : s.botLevel === 'hard' ? '😈 Bot: Zor' : '🤖 Bot: Normal';
  const hasBots = (st.slots || []).some(sl => sl.isBot);
  const tsl = s.teamSize === 3 ? '3v3' : '2v2';
  const modeLabel = s.mode === '1v1' ? '⚔️ 1v1' : s.mode === 'raid' ? `💰 Sandık Baskını ${tsl}` : s.mode === 'crown' ? '👑 Altın Taç' : s.mode === 'ffa' ? '💀 FFA' : `👥 ${tsl}`;
  const livesVal = s.lives || 1;
  const pills = [
    modeLabel,
    `🏁 ${s.totalRounds} Tur`,
    `⏱️ ${s.roundDuration}sn`,
    `${'❤️'.repeat(livesVal)} ${livesVal} Kalp`,
    ...(s.hpMult && s.hpMult !== 1 ? [`🛡️ ${hpLabel}`] : []),
    eventLabel,
    gunLabel,
    ...(s.randomItems ? ['🎲 Sürpriz İtem'] : []),
    ...(s.forceTps ? ['🎥 Sadece 3D TPS'] : []),
    ...(hasBots ? [botLabel] : []),
    ...(s.skillTree === false ? ['🌿 Ağaç Kapalı'] : []),
    ...(s.powerups === false ? ['📦 Sandık Kapalı'] : []),
    ...(s.barrels === false ? ['🧨 Fıçı Kapalı'] : []),
    ...(s.storm === false ? ['🌪️ Fırtına Kapalı'] : []),
    ...(s.mode === '2v2' && s.rescue === false ? ['🛟 Kurtarma Kapalı'] : [])
  ];
  const wk = currentWeekly();
  const evOn = Boolean(s.eventTag && s.eventTag === wk.tag);
  const evChip = evOn ? `<span class="rule-chip weekly-on">🗓️ ETKİNLİK MAÇI: ${wk.ev.icon} ${wk.ev.name}</span>` : '';
  for (const id of ['btn-weekly-apply', 'btn-roam-weekly']) {
    const b = $(id);
    if (!b) continue;
    b.classList.toggle('weekly-on', evOn);
    b.textContent = evOn ? `🗓️ ${wk.ev.icon} Etkinlik ✓` : '🗓️ Etkinlik';
  }
  const codeChip = st.settings
    ? `<button class="rule-chip rule-code-chip" data-copy-rule title="Kural kodunu kopyala — Discord'a at, arkadaşın kendi odasında aynı kuralları kursun">🔗 ${encodeRules(st.settings)}</button>`
    : '';
  const mapChip = `<button class="rule-chip rule-map-chip" data-open-map title="Haritaya oy ver: herkes oy verir, en çok oy alan oynanır">🗺️ ${mapLabel} · 🗳️ Oyla</button>`;
  $('lobby-rules-summary').innerHTML = evChip + mapChip + pills.map(p => `<span class="rule-chip">${p}</span>`).join('') + codeChip;
  renderMapPicker(st);
}

// ============================================================
// 🗳️ HARİTA OYLAMASI (v14.5): lobideki 🗺️ Harita penceresi — herkes oy verir, en çok oy alan oynanır
// ============================================================
function worldChartOpts(st, hint = '') {
  const s = st?.settings || {};
  const names = new Map((st?.slots || []).filter(sl => sl.id && !sl.isBot).map(sl => [sl.id, sl.name || 'Oyuncu']));
  const votes = Object.entries(st?.mapVotes || {})
    .filter(([id]) => names.has(id))
    .map(([id, val]) => ({ val: String(val), name: names.get(id), me: id === app.myId }));
  return {
    mapMode: String(s.mapMode ?? 'rotate'),
    allowed: allowedMapIndices(s.mode || '2v2', s.teamSize),
    weeklyMapId: currentWeekly().ev?.map,
    votes,
    hint
  };
}

function castMyMapVote(val) {
  const raw = String(val);
  const st = app.lobbyState;
  if (raw !== 'rotate' && st) {
    const map = SEA_MAPS[Number(raw)];
    if (!isMapAllowed(map, st.settings?.mode || '2v2', st.settings?.teamSize)) {
      showToast(`🔒 ${map?.name || 'Harita'} bu modda kapalı — ${map?.lockNote || 'denge için'}.`);
      sfx.play('empty');
      return;
    }
  }
  sfx.play('ui');
  if (app.sim) {
    app.sim.castMapVote(app.myId, raw);
    broadcastLobby();
    renderLobby();
    renderSettingsModal();
  } else {
    app.net?.send({ type: 'mapVote', val: raw });
  }
}

function mapPickLabel(st) {
  const mm = String(st?.settings?.mapMode ?? 'rotate');
  if (mm === 'rotate') return 'Dönüşümlü';
  return SEA_MAPS[Number(mm)]?.name || 'Harita';
}

const MAP_VOTE_SEEN_KEY = 'derinav_mapvote_seen';

// Düğme kendini anlatsın: "🗳️ Harita Oyla (2/4) · Mercan Plajı"
// Başkaları oy verdi ama sen vermediysen ya da pencereyi hiç açmadıysan düğme parlar; ilk seferde YENİ etiketi.
function renderMapPicker(st) {
  const humans = (st?.slots || []).filter(sl => sl.id && !sl.isBot);
  const ids = new Set(humans.map(h => h.id));
  const votes = st?.mapVotes || {};
  const n = Object.keys(votes).filter(id => ids.has(id)).length;
  const multi = humans.length > 1;
  const fresh = !localStore.getItem(MAP_VOTE_SEEN_KEY);
  const nudge = fresh || (multi && n > 0 && !votes[app.myId]);
  const count = multi && n ? ` (${n}/${humans.length})` : '';
  const html = `🗳️ Harita Oyla${count} · <b>${mapPickLabel(st)}</b>${fresh ? ' <span class="new-tag">YENİ</span>' : ''}`;
  for (const id of ['btn-roam-map', 'btn-open-map']) {
    const b = $(id);
    if (!b) continue;
    if (b.dataset.html !== html) {
      b.dataset.html = html;
      b.innerHTML = html;
    }
    b.classList.toggle('map-nudge', nudge);
  }
  notifyMapVotes(st);
  const ov = $('overlay-map');
  if (!ov?.classList.contains('active')) return;
  if (st?.phase && st.phase !== 'lobby') {
    ov.classList.remove('active');
    return;
  }
  const isHostLike = app.mode === 'host' || app.mode === 'offline';
  updateWorldChart($('map-vote-chart'), worldChartOpts(st, isHostLike
    ? 'Bir haritaya tıkla, oyunu ver. Tekrar tıklarsan oyun geri alınır. Eşitlikte mevcut harita kalır.'
    : 'Bir haritaya tıkla, oyunu ver. En çok oy alan harita oynanır; tekrar tıklarsan oyun geri alınır.'));
}

// Başkası oy verince kısa bildirim (ilk lobi görüntüsünde değil, sadece değişince)
function notifyMapVotes(st) {
  const cur = st?.phase === 'lobby' ? { ...(st.mapVotes || {}) } : {};
  const prev = app.prevMapVotes;
  app.prevMapVotes = cur;
  if (!prev) return;
  const names = new Map((st?.slots || []).filter(sl => sl.id && !sl.isBot).map(sl => [sl.id, sl.name || 'Oyuncu']));
  for (const [id, val] of Object.entries(cur)) {
    if (id === app.myId || prev[id] === val || !names.has(id)) continue;
    const m = val === 'rotate' ? null : SEA_MAPS[Number(val)];
    showToast(`🗳️ ${names.get(id)} oy verdi: ${m ? `${m.icon} ${m.name}` : '🔄 Dönüşümlü'}`);
  }
}

function openMapPicker() {
  const ov = $('overlay-map');
  if (!ov) return;
  if (!localStore.getItem(MAP_VOTE_SEEN_KEY)) localStore.setItem(MAP_VOTE_SEEN_KEY, '1');
  mountWorldChart($('map-vote-chart'));
  ov.classList.add('active');
  sfx.play('ui');
  renderMapPicker(app.lobbyState);
}

function initMapPicker() {
  const grp = $('map-vote-chart');
  if (!grp) return;
  mountWorldChart(grp);
  grp.querySelectorAll('.seg-btn').forEach(btn => {
    btn.onclick = () => castMyMapVote(btn.dataset.val);
  });
  for (const id of ['btn-roam-map', 'btn-open-map']) {
    if ($(id)) $(id).onclick = openMapPicker;
  }
  $('btn-close-map').onclick = () => $('overlay-map').classList.remove('active');
  $('overlay-map').onclick = (e) => {
    if (e.target === $('overlay-map')) $('overlay-map').classList.remove('active');
  };
}

function renderSettingsModal() {
  if (!app.sim) return;
  const s = app.sim.settings;
  document.querySelectorAll('.seg-group').forEach(grp => {
    const key = grp.dataset.setting;
    if (!key) return; // (🏆 kupa penceresinin kendi seçenekleri var)
    const cur = key === 'eventMode'
      ? String(s.eventMode || (s.roundEvents === false ? 'off' : 'random'))
      : String(s[key]);
    grp.querySelectorAll('.seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.val === cur);
    });
    // 🔒 Harita–Mod Kilidi: bu mod/takım boyutunda kilitli haritaları işaretle
    if (key === 'mapMode') {
      // 🗺️ Dünya Haritası: kilitli haritalar sisli, etkinlik haritası işaretli, seçilen rota parlak, 🗳️ oylar
      updateWorldChart(grp, worldChartOpts(app.sim.getLobbySnapshot()));
    }
  });
  document.querySelectorAll('.toggle-chip').forEach(btn => {
    const key = btn.dataset.toggle;
    const on = Boolean(s[key]);
    btn.classList.toggle('on', on);
  });
  renderRuleCodeBox();
}

// ============================================================
// 🏆 KUPA GECESİ
// ============================================================
const CUP_LS_KEY = 'derinav_cup_v1';

function getCup() {
  if (app.sim) return app.sim.cup;
  return (app.liveState?.phase === 'match_end' ? app.liveState?.cup : null) || app.lobbyState?.cup || null;
}

function saveCupFromSim() {
  if (!app.sim || app.mode !== 'host') return;
  localStore.setItem(CUP_LS_KEY, JSON.stringify(app.sim.cup || null));
}

function loadCupForSim() {
  if (!app.sim || app.mode !== 'host') return;
  let raw = null;
  try { raw = JSON.parse(localStore.getItem(CUP_LS_KEY) || 'null'); } catch (_) {}
  app.sim.loadCup(raw);
  if (app.sim.cup?.finished) app.sim.endCup(); // biten kupa yeni odada açılmaz
}

const cupModeLabel = (m) => CUP_MODE_LABEL[m] || m;
const MEDALS = ['🥇', '🥈', '🥉'];

function cupStatusLine(cup) {
  if (cup.finished) return `👑 KUPA ŞAMPİYONU: ${cup.champion?.name || '?'} (${cup.champion?.pts || 0} puan)`;
  const nm = cupNextMode(cup);
  return `🏆 KUPA · Maç ${cup.played + 1}/${cup.length} · ${isFinalNext(cup) ? '🏁 FİNAL ×2 · ' : ''}${cupModeLabel(nm)}`;
}

function renderLobbyCup(st, humanCount) {
  const el = $('lobby-cup');
  const cup = st.cup;
  const isHost = app.mode === 'host';
  const pill = $('roam-cup-pill');
  const rBtn = $('btn-roam-cup');
  if (rBtn) rBtn.style.display = isHost && (!cup || cup.finished) && st.phase === 'lobby' ? '' : 'none';
  if (pill) {
    pill.style.display = cup ? '' : 'none';
    if (cup) {
      const lead = cupTable(cup)[0];
      pill.textContent = cup.finished
        ? `👑 ${cup.champion?.name || '?'} kupayı aldı!`
        : `🏆 Maç ${cup.played + 1}/${cup.length}${isFinalNext(cup) ? ' · FİNAL' : ''}${lead && cup.played ? ` · 🥇 ${lead.name} ${lead.pts}` : ''}`;
      pill.classList.toggle('champ', Boolean(cup.finished));
    }
  }
  if (!cup && !isHost) { el.style.display = 'none'; return; }
  el.style.display = '';
  if (!cup) {
    const can = humanCount >= 2;
    el.className = 'lobby-cup idle';
    el.innerHTML = `<button class="btn ghost compact cup-start-btn" data-cup-open ${can ? '' : 'disabled'}>🏆 Kupa Gecesi Başlat${can ? '' : ' (en az 2 oyuncu)'}</button>`;
  } else {
    const rows = cupTable(cup).slice(0, 3);
    el.className = `lobby-cup${cup.finished ? ' champ' : ''}`;
    el.innerHTML = `
      <div class="lc-head">${escapeHtmlLite(cupStatusLine(cup))}</div>
      ${rows.length && cup.played ? `<div class="lc-top">${rows.map((r, i) => `${MEDALS[i]} ${escapeHtmlLite(r.name)} <b>${r.pts}</b>`).join(' · ')}</div>` : '<div class="lc-top">Puanlar ilk maçtan sonra burada.</div>'}
      <button class="btn-mini" data-cup-open>📋 Kupa Tablosu</button>`;
  }
}

function renderCupTable(cup, gains) {
  const rows = cupTable(cup);
  if (!rows.length) return '<div class="cup-empty">Henüz puan yok — ilk maçtan sonra tablo dolar.</div>';
  const meKey = `h:${String(app.myName || '').slice(0, 24)}`;
  return `
    <div class="night-table-wrap">
      <table class="night-table cup-table">
        <thead><tr><th>#</th><th class="nt-name">Oyuncu</th><th>Puan</th><th>Son</th><th>G</th><th>Bat</th><th>MVP</th></tr></thead>
        <tbody>${rows.map((r, i) => {
          const g = gains ? gains[r.key] : null;
          const last = g ? g.pts : (r.last || 0);
          return `<tr class="${r.key === meKey ? 'me' : ''}${cup.finished && i === 0 ? ' champ' : ''}">
            <td>${MEDALS[i] || i + 1}</td>
            <td class="nt-name">${escapeHtmlLite(r.name)}</td>
            <td><b>${r.pts}</b></td>
            <td class="cup-gain">${last ? `+${last}` : '–'}</td>
            <td>${r.wins}</td><td>${r.sinks}</td><td>${r.mvps}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>
    </div>`;
}

function renderCupHistory(cup) {
  const chips = cup.modes.map((m, i) => {
    const h = cup.history[i];
    const fin = i === cup.length - 1;
    const cls = h ? 'done' : i === cup.played ? 'next' : '';
    return `<span class="cup-step ${cls}">${fin ? '🏁' : `${i + 1}.`} ${cupModeLabel(h ? h.mode : m)}${h?.winner ? ` <small>→ ${escapeHtmlLite(h.winner)}</small>` : ''}${fin ? ' <small>×2</small>' : ''}</span>`;
  });
  return `<div class="cup-steps">${chips.join('')}</div>`;
}

function cupSetupHumans() {
  return (app.sim?.slots || []).filter(s => s.id && !s.isBot).length;
}

function renderCupModal() {
  const cup = getCup();
  const isHost = app.mode === 'host' && app.sim?.phase === 'lobby';
  const setup = isHost && (!cup || cup.finished);
  $('cup-setup').style.display = setup ? '' : 'none';
  if (setup) {
    const cs = app.cupSetup || (app.cupSetup = { length: 3, rotation: 'mix' });
    document.querySelectorAll('[data-cup] .seg-btn').forEach(b => {
      const key = b.parentElement.dataset.cup;
      b.classList.toggle('active', String(cs[key]) === b.dataset.val);
    });
    const humans = cupSetupHumans();
    const modes = cupModes(humans, cs.length, cs.rotation, app.sim.settings.mode);
    $('cup-preview').innerHTML = modes.map((m, i) => `<span class="cup-step">${i === modes.length - 1 ? '🏁' : `${i + 1}.`} ${cupModeLabel(m)}${i === modes.length - 1 ? ' <small>×2</small>' : ''}</span>`).join('<span class="cup-arrow">→</span>');
  }
  $('cup-body').innerHTML = cup
    ? `${cup.finished ? `<div class="cup-champ">👑 KUPA ŞAMPİYONU<b>${escapeHtmlLite(cup.champion?.name || '?')}</b><small>${cup.champion?.pts || 0} puan</small></div>` : `<div class="cup-status">${escapeHtmlLite(cupStatusLine(cup))}</div>`}
       ${renderCupHistory(cup)}
       ${renderCupTable(cup)}`
    : '';
  const humans = cupSetupHumans();
  const startBtn = $('btn-cup-start');
  startBtn.style.display = setup ? '' : 'none';
  startBtn.disabled = humans < 2;
  startBtn.textContent = humans < 2 ? '🏆 En az 2 oyuncu gerekli' : (cup?.finished ? '🏆 Yeni Kupa Başlat' : '🏆 Kupayı Başlat');
  $('btn-cup-copy').style.display = cup && cup.played ? '' : 'none';
  const endBtn = $('btn-cup-end');
  endBtn.style.display = isHost && cup ? '' : 'none';
  endBtn.dataset.armed = '';
  endBtn.textContent = cup?.finished ? '✕ Kupayı Kapat' : '✕ Kupayı Bitir';
}

function openCupModal() {
  renderCupModal();
  $('overlay-cup').classList.add('active');
  sfx.play('ui');
}

function startCupFromModal() {
  if (!app.sim || app.mode !== 'host') return;
  const cs = app.cupSetup || { length: 3, rotation: 'mix' };
  const res = app.sim.startCup(cs);
  if (!res.ok) {
    showToast(res.reason === 'humans' ? '🏆 Kupa için lobide en az 2 gerçek oyuncu olmalı.' : '🏆 Kupa sadece lobide başlatılabilir.');
    sfx.play('empty');
    return;
  }
  saveCupFromSim();
  broadcastLobby();
  renderLobby();
  $('overlay-cup').classList.remove('active');
  showToast(`🏆 Kupa başladı! ${app.sim.cup.length} maç · Maç 1: ${cupModeLabel(app.sim.settings.mode)}`);
  sfx.play('ui');
}

function endCupFromModal() {
  const btn = $('btn-cup-end');
  const cup = app.sim?.cup;
  if (!cup) return;
  if (!cup.finished && btn.dataset.armed !== '1') {
    btn.dataset.armed = '1';
    btn.textContent = '⚠️ Emin misin? Tekrar bas';
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.dataset.armed = ''; btn.textContent = '✕ Kupayı Bitir'; }, 3500);
    return;
  }
  app.sim.endCup();
  saveCupFromSim();
  broadcastLobby();
  renderLobby();
  $('overlay-cup').classList.remove('active');
  showToast(cup.finished ? '🏆 Kupa kapatıldı.' : '🏆 Kupa iptal edildi.');
  sfx.play('ui');
}

async function copyCupToClipboard() {
  const txt = cupDiscordText(getCup());
  if (!txt) return;
  const ok = await copyText(txt);
  showToast(ok ? '📋 Kupa tablosu kopyalandı — Discord kanalına yapıştır!' : 'Kopyalanamadı (tarayıcı izin vermedi)');
}

// Maç sonu ekranı: bu maçta kim kaç puan aldı + (son maçsa) şampiyon
function renderMatchCup(st) {
  const el = $('match-cup');
  if (!el) return;
  const cup = st.cup || app.sim?.cup || null;
  if (!cup || app.tutorial || !cup.played) { el.style.display = 'none'; return; }
  const gains = st.cupGains || app.sim?.lastCupGains || null;
  const lastH = cup.history[cup.history.length - 1];
  el.className = `match-cup${cup.finished ? ' champ' : ''}`;
  el.innerHTML = `
    ${cup.finished
      ? `<div class="cup-champ">👑 KUPA ŞAMPİYONU<b>${escapeHtmlLite(cup.champion?.name || '?')}</b><small>${cup.length} maçta ${cup.champion?.pts || 0} puan</small></div>`
      : `<div class="mc-head">🏆 KUPA · Maç ${cup.played}/${cup.length}${lastH?.final ? ' · 🏁 FİNAL (×2)' : ''} bitti · Sıradaki: ${isFinalNext(cup) ? '🏁 FİNAL ×2 · ' : ''}${cupModeLabel(cupNextMode(cup))}</div>`}
    ${renderCupTable(cup, gains)}
    <div class="mc-actions"><button class="btn-mini primary" data-cup-copy>📋 Discord'a Kopyala</button></div>`;
  el.style.display = '';
  el.querySelector('[data-cup-copy]').onclick = () => { sfx.play('ui'); copyCupToClipboard(); };
  if (cup.finished) sfx.play('win');
}

function initCupUI() {
  document.querySelectorAll('[data-cup] .seg-btn').forEach(b => {
    b.onclick = () => {
      const key = b.parentElement.dataset.cup;
      app.cupSetup = app.cupSetup || { length: 3, rotation: 'mix' };
      app.cupSetup[key] = key === 'length' ? Number(b.dataset.val) : b.dataset.val;
      renderCupModal();
      sfx.play('ui');
    };
  });
  $('btn-cup-start').onclick = startCupFromModal;
  $('btn-cup-end').onclick = endCupFromModal;
  $('btn-cup-copy').onclick = () => { sfx.play('ui'); copyCupToClipboard(); };
  $('btn-close-cup').onclick = () => $('overlay-cup').classList.remove('active');
  $('overlay-cup').onclick = (e) => { if (e.target === $('overlay-cup')) $('overlay-cup').classList.remove('active'); };
  $('lobby-cup').addEventListener('click', (e) => { if (e.target.closest('[data-cup-open]')) openCupModal(); });
  $('roam-cup-pill').onclick = openCupModal;
  if ($('btn-roam-cup')) $('btn-roam-cup').onclick = openCupModal;
}

// ============================================================
// ⚖️ DENGELİ TAKIM KUR
// ============================================================
function renderTeamTools(st, isHostLike, isTeamMode, humanCount) {
  const box = $('lobby-team-tools');
  const show = isTeamMode && st.phase === 'lobby';
  box.style.display = show ? '' : 'none';
  const canBalance = isHostLike && show && humanCount >= 2;
  $('team-tools-row').style.display = isHostLike && app.mode !== 'offline' ? '' : 'none'; // botlarla tek kişilik modda gereksiz
  for (const id of ['btn-balance-teams', 'btn-shuffle-teams']) $(id).disabled = !canBalance;
  $('btn-balance-teams').title = canBalance
    ? 'Takımları bu gecenin performansına ve seviyeye göre dengele (tekrar bas: başka adil dağılım)'
    : 'Dengelemek için lobide en az 2 gerçek oyuncu olmalı';
  const rb = $('btn-roam-balance');
  if (rb) rb.style.display = isHostLike && show && humanCount >= 2 ? '' : 'none';
  // Misafirler: kurucu takımları dağıtınca bildirim
  const tp = st.teamPick;
  if (app.mode === 'client' && tp && app.lastTeamPickSeq !== undefined && tp.seq !== app.lastTeamPickSeq) {
    showToast(teamPickText(st, tp));
  }
  app.lastTeamPickSeq = tp ? tp.seq : 0;
  if (!show) return;
  const odds = teamOdds(st.slots || [], st.night, st.settings?.botLevel);
  $('odds-a').textContent = `ALTIN %${odds.pctA}`;
  $('odds-b').textContent = `%${odds.pctB} TURKUAZ`;
  $('odds-fill').style.width = `${odds.pctA}%`;
  const gap = Math.abs(odds.pctA - 50);
  $('team-odds').classList.toggle('lopsided', gap >= 15);
  $('team-odds').classList.toggle('even', gap <= 5);
}

function teamNames(st, team) {
  const list = (st.slots || []).filter(s => s.team === team).map(s => (s.id ? (s.isBot ? '🤖' : s.name) : '🤖'));
  return list.join(' + ');
}

function teamPickText(st, tp) {
  const head = tp.kind === 'shuffle' ? '🎲 Takımlar karıştırıldı' : '⚖️ Dengeli takımlar';
  return `${head}: ${teamNames(st, 'A')} 🆚 ${teamNames(st, 'B')} · %${tp.pctA}–%${tp.pctB}`;
}

function doBalanceTeams(kind) {
  if (!app.sim) return;
  const res = app.sim.balanceTeams(kind);
  if (!res.ok) {
    showToast(res.reason === 'humans' ? '⚖️ Dengelemek için lobide en az 2 gerçek oyuncu olmalı.' : '⚖️ Takım dağıtımı sadece takım modlarında (2v2 / 3v3 / Baskın).');
    sfx.play('empty');
    return;
  }
  broadcastLobby();
  renderLobby();
  const st = app.sim.getLobbySnapshot();
  showToast(res.changed ? teamPickText(st, app.sim.teamPick) : `⚖️ Zaten en dengeli dağılım bu (%${res.pctA}–%${res.pctB}).`);
  sfx.play('ui');
}

// ============================================================
// 🔗 ÖZEL KURAL KODU & ⭐ FAVORİ KURALLAR
// ============================================================
const RULE_FAVS_KEY = 'derinav_rule_favs_v1';

function loadRuleFavs() {
  try {
    return normalizeFavs(JSON.parse(localStore.getItem(RULE_FAVS_KEY) || '[]'));
  } catch (_) {
    return [];
  }
}

function saveRuleFavs(list) {
  localStore.setItem(RULE_FAVS_KEY, JSON.stringify(list));
}

function renderRuleCodeBox() {
  if (!app.sim) return;
  const code = encodeRules(app.sim.settings);
  $('rule-code').textContent = code;
  const favs = loadRuleFavs();
  const favBtn = $('btn-rule-fav');
  const saved = favs.some(f => f.code === code);
  favBtn.textContent = saved ? '⭐ Favoride' : '⭐ Favorilere Ekle';
  favBtn.classList.toggle('on', saved);
  $('rule-favs').innerHTML = favs.length
    ? favs.map(f => `<span class="rule-fav${f.code === code ? ' current' : ''}">
        <button class="rule-fav-apply" data-fav-apply="${f.code}" title="${f.code}">⭐ ${escapeHtmlLite(f.name)}</button>
        <button class="rule-fav-del" data-fav-del="${f.code}" title="Favoriden çıkar">✕</button>
      </span>`).join('')
    : '<span class="rule-favs-empty">⭐ Sık oynadığınız kuralları favorilere ekleyin — tek tıkla geri gelir.</span>';
}

function setRuleMsg(txt, kind = '') {
  const el = $('rule-code-msg');
  el.textContent = txt;
  el.className = `rule-code-msg${kind ? ' ' + kind : ''}`;
}

// Kodu (ya da kodu içeren Discord mesajını) bu lobiye uygula
function applyRuleCode(text, source = 'code') {
  if (!app.sim || app.sim.phase !== 'lobby') return false;
  const patch = decodeRules(text);
  if (!patch) {
    setRuleMsg('❌ Kod geçersiz — harfleri kontrol et (örnek: DA-7XBE-EAJJ).', 'bad');
    sfx.play('empty');
    return false;
  }
  const want = encodeRules(patch);
  const modeOk = app.sim.updateSettings(patch);
  // 🗓️ Kod bu haftanın etkinlik kurallarıyla aynıysa etkinlik maçı say
  const wk = currentWeekly();
  if (weeklySettingsMatch(app.sim.settings, wk.ev)) app.sim.updateSettings({ eventTag: wk.tag });
  broadcastLobby();
  renderLobby();
  renderSettingsModal();
  const got = encodeRules(app.sim.settings);
  if (!modeOk) warnModeFull(patch.mode);
  if (got === want) {
    setRuleMsg(`✓ ${source === 'fav' ? 'Favori' : 'Kod'} uygulandı: ${rulesSummary(app.sim.settings)}`, 'ok');
    showToast(`🔗 Kurallar uygulandı — ${rulesSummary(app.sim.settings, 4)}`);
    sfx.play('ui');
  } else {
    setRuleMsg(`⚠️ Kısmen uygulandı (bu lobiye uymayan ayarlar atlandı): ${rulesSummary(app.sim.settings)}`, 'warn');
  }
  return got === want;
}

async function copyRuleCode(settings) {
  if (!settings) return;
  const ok = await copyText(ruleShareText(settings));
  showToast(ok ? `📋 ${encodeRules(settings)} kopyalandı — Discord'a yapıştır!` : 'Kopyalanamadı (tarayıcı izin vermedi)');
  if (ok) sfx.play('ui');
}

function initRuleCodeUI() {
  $('btn-rule-copy').onclick = () => copyRuleCode(app.sim?.settings);
  $('btn-rule-fav').onclick = () => {
    if (!app.sim) return;
    const code = encodeRules(app.sim.settings);
    const favs = loadRuleFavs();
    if (favs.some(f => f.code === code)) {
      saveRuleFavs(removeFav(favs, code));
      setRuleMsg('Favoriden çıkarıldı.');
    } else {
      const full = favs.length >= RULE_FAVS_MAX;
      saveRuleFavs(addFav(favs, app.sim.settings));
      setRuleMsg(full ? `⭐ Eklendi (en fazla ${RULE_FAVS_MAX} favori — en eskisi silindi).` : '⭐ Favorilere eklendi.', 'ok');
    }
    renderRuleCodeBox();
    sfx.play('ui');
  };
  const input = $('input-rule-code');
  const doApply = () => {
    if (applyRuleCode(input.value)) input.value = '';
  };
  $('btn-rule-apply').onclick = doApply;
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); doApply(); }
  });
  // Yazarken / yapıştırınca önizleme
  input.addEventListener('input', () => {
    const v = input.value.trim();
    if (!v) { setRuleMsg(''); return; }
    const patch = decodeRules(v);
    if (patch) setRuleMsg(`👀 ${rulesSummary(patch)} — Enter ile uygula`, 'ok');
    else if (v.replace(/[^0-9A-Za-z]/g, '').length >= 10) setRuleMsg('❌ Kod geçersiz — harfleri kontrol et.', 'bad');
    else setRuleMsg('');
  });
  $('rule-favs').addEventListener('click', (e) => {
    const ap = e.target.closest('[data-fav-apply]');
    const del = e.target.closest('[data-fav-del]');
    if (ap) applyRuleCode(ap.dataset.favApply, 'fav');
    else if (del) {
      saveRuleFavs(removeFav(loadRuleFavs(), del.dataset.favDel));
      renderRuleCodeBox();
      sfx.play('ui');
    }
  });
  // Lobi kural özetindeki 🔗 kod çipi (misafirler de kopyalayabilir)
  $('lobby-rules-summary').addEventListener('click', (e) => {
    if (e.target.closest('[data-open-map]')) {
      openMapPicker();
      return;
    }
    if (!e.target.closest('[data-copy-rule]')) return;
    const st = app.sim ? app.sim.getLobbySnapshot() : app.lobbyState;
    copyRuleCode(st?.settings);
  });
}

function checkVersionMismatch(hostVersion) {
  const banner = $('version-mismatch');
  if (!banner) return;
  if (hostVersion && hostVersion !== GAME_VERSION) {
    $('version-mismatch-text').textContent = `⚠️ Sürüm farklı! Host: ${hostVersion} · Sende: ${GAME_VERSION}`;
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}

function initVersionUI() {
  const btn = $('btn-version');
  if (btn) {
    btn.textContent = GAME_VERSION;
    btn.onclick = () => {
      // 🔒 Gizli 5 tıkla Denge Telemetri Panelini aç (normal 1 tık Yama Notları açar!)
      app.verClicks += 1;
      clearTimeout(app.verClickTimer);
      app.verClickTimer = setTimeout(() => { app.verClicks = 0; }, 1200);
      if (app.verClicks >= 5) {
        app.verClicks = 0;
        $('overlay-changelog').classList.remove('active');
        openTelemetryAdmin();
        return;
      }
      $('changelog-title').textContent = `Yama Notları (${GAME_VERSION})`;
      $('changelog-body').innerHTML = CHANGELOG.map(entry => `
        <div class="cl-entry">
          <div class="cl-ver">${entry.ver}</div>
          <ul>${entry.notes.map(n => `<li>${n}</li>`).join('')}</ul>
        </div>
      `).join('');
      $('overlay-changelog').classList.add('active');
      sfx.play('ui');
    };
  }
  const params = new URLSearchParams(window.location.search);
  if (params.get('admin') === '1') {
    setTimeout(openTelemetryAdmin, 250);
  }
  const closeBtn = $('btn-close-changelog');
  if (closeBtn) {
    closeBtn.onclick = () => $('overlay-changelog').classList.remove('active');
  }
  const overlay = $('overlay-changelog');
  if (overlay) {
    overlay.onclick = (e) => {
      if (e.target === overlay) overlay.classList.remove('active');
    };
  }
  const reloadBtn = $('btn-reload-ver');
  if (reloadBtn) {
    reloadBtn.onclick = () => {
      const u = new URL(window.location.href);
      u.searchParams.set('_r', Date.now());
      window.location.replace(u.toString());
    };
  }
}

// 🔗 Davet linki (?room=KOD): ana menü yerine doğrudan "Odaya Katıl" penceresi.
// Tek tık hem lobiye sokar hem de tarayıcının ses kilidini (autoplay) açar.
function initInviteFlow() {
  const urlRoom = new URLSearchParams(window.location.search).get('room');
  const code = (urlRoom || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (code.length < 3) {
    if (urlRoom) updateUrlRoom(null);
    return;
  }
  const overlay = $('overlay-invite');
  const status = $('invite-status');
  const nameInput = $('invite-name');
  $('invite-code').textContent = code;
  nameInput.value = app.myName || '';
  // 🔌 Bu sekme bu odadan koptuysa (sayfa yenilendi / ağ gitti) yer onu bekliyor
  $('btn-invite-go').textContent = loadRejoin(sessionStore(), code) ? '🔌 Maça Geri Dön' : '🚀 Odaya Katıl';
  status.textContent = 'Oda kontrol ediliyor…';
  status.classList.remove('ok');
  overlay.classList.add('active');
  setTimeout(() => (app.myName ? $('btn-invite-go') : nameInput).focus(), 50);

  const close = () => overlay.classList.remove('active');
  const join = () => {
    if (!overlay.classList.contains('active')) return;
    close();
    $('input-name').value = nameInput.value;
    sfx.unlock();
    joinOnlineRoom(code);
  };
  $('btn-invite-go').onclick = join;
  nameInput.onkeydown = (e) => { if (e.key === 'Enter') join(); };
  $('btn-invite-cancel').onclick = () => {
    close();
    $('input-code').value = code;
    openPlayChooser({ join: true });
    updateUrlRoom(null);
    sfx.play('ui');
  };

  // Ölü davet linkinde pencereyi açık bırakma — Host hâlâ canlı mı kontrol et!
  checkRoomAlive(code, 2600).then((alive) => {
    if (app.mode !== 'menu' || !overlay.classList.contains('active')) return;
    if (alive) {
      status.textContent = '✅ Oda aktif — kaptanın seni bekliyor!';
      status.classList.add('ok');
    } else {
      close();
      $('input-code').value = '';
      updateUrlRoom(null);
      showToast(`ℹ️ ${code} odası artık kapalı.`);
    }
  });
}

function init() {
  app.renderer = new SeaRenderer($('game-canvas'));
  initVersionUI();

  if (app.myName) $('input-name').value = app.myName;

  initInviteFlow();

  initPlayChooser();
  $('btn-join').onclick = () => joinOnlineRoom();
  $('btn-tutorial').onclick = startTutorial;
  $('btn-tutorial-cta').onclick = startTutorial;
  app.kcEnabled = localStore.getItem('derinav_killcam_v1') !== '0';
  app.potgEnabled = localStore.getItem('derinav_potg_v1') !== '0';
  $('btn-potg-skip').onclick = () => { sfx.play('ui'); stopPotg(); };
  $('btn-potg-rec').onclick = () => startClipRecord('potg');
  $('btn-kc-rec').onclick = () => startClipRecord('kc');
  syncClipButtons();
  $('btn-spec-prev').onclick = () => cycleSpecTarget(-1);
  $('btn-spec-next').onclick = () => cycleSpecTarget(1);
  $('btn-kc-skip').onclick = () => { sfx.play('ui'); stopKillcam(); };
  $('btn-kc-off').onclick = () => { sfx.play('ui'); setKillcamEnabled(false); };
  $('tutorial-panel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tut]');
    if (b) handleTutorialAction(b.dataset.tut);
  });
  $('btn-career-home').onclick = openCareerModal;
  $('btn-daily-lobby').onclick = openDailyModal;
  $('btn-night-lobby').onclick = openNightModal;
  $('btn-night-copy').onclick = () => { sfx.play('ui'); copyNightToClipboard(); };
  $('btn-night-reset').onclick = () => { sfx.play('ui'); resetNight(); };
  $('btn-close-night').onclick = () => $('overlay-night').classList.remove('active');
  $('overlay-night').onclick = (e) => { if (e.target === $('overlay-night')) $('overlay-night').classList.remove('active'); };
  $('btn-stage-view').onclick = () => {
    app.stageOnly = !app.stageOnly;
    sfx.play('ui');
    applyStageLayout();
  };
  // Kutlama modunda boş alana dokununca sonuçlar geri gelir
  $('overlay-match').addEventListener('click', (e) => {
    if (app.stageOnly && e.target === $('overlay-match')) {
      app.stageOnly = false;
      applyStageLayout();
    }
  });
  $('btn-close-daily').onclick = () => $('overlay-daily').classList.remove('active');
  $('overlay-daily').onclick = (e) => { if (e.target === $('overlay-daily')) $('overlay-daily').classList.remove('active'); };
  renderHomeProgress();
  $('btn-close-career').onclick = () => $('overlay-career').classList.remove('active');
  $('overlay-career').onclick = (e) => { if (e.target === $('overlay-career')) $('overlay-career').classList.remove('active'); };

  $('btn-close-admin').onclick = () => $('overlay-admin').classList.remove('active');
  $('overlay-admin').onclick = (e) => { if (e.target === $('overlay-admin')) $('overlay-admin').classList.remove('active'); };
  $('btn-copy-telem').onclick = async () => {
    const json = JSON.stringify(lastDisplayedTelem || loadTelemetry(), null, 2);
    try { await navigator.clipboard.writeText(json); showToast('Telemetri JSON kopyalandı!'); }
    catch (_) { prompt('Telemetri JSON:', json); }
  };
  $('btn-reset-telem').onclick = () => {
    if (telemTab === 'solo') {
      localStore.removeItem(TELEM_SOLO_KEY);
      showToast('Solo test kayıtları sıfırlandı');
    } else {
      localStore.removeItem(TELEM_KEY);
      showToast('Bu tarayıcının PvP kaydı sıfırlandı (bulut verisi korunur)');
    }
    refreshTelemetryView();
  };

  $('btn-copy-link').onclick = async () => {
    const link = getInviteUrl();
    try {
      await navigator.clipboard.writeText(link);
      showToast('Davet linki kopyalandı! Arkadaşlarına gönder.');
    } catch (_) {
      prompt('Davet linkini kopyala:', link);
    }
    sfx.play('ui');
  };

  $('btn-switch-team').onclick = () => {
    sfx.play('ui');
    if (app.sim) {
      app.sim.switchTeam(app.myId);
      broadcastLobby();
      renderLobby();
    } else {
      app.net?.send({ type: 'switchTeam' });
    }
  };

  if ($('btn-weekly-apply')) $('btn-weekly-apply').onclick = () => { sfx.play('ui'); applyWeeklyEvent(); };
  if ($('btn-roam-weekly')) $('btn-roam-weekly').onclick = () => { sfx.play('ui'); applyWeeklyEvent(); };
  $('btn-fill-bots').onclick = () => {
    if (!app.sim) return;
    app.sim.fillEmptyWithBots();
    broadcastLobby();
    renderLobby();
    sfx.play('ui');
  };

  initRuleCodeUI();
  initCupUI();
  $('btn-balance-teams').onclick = () => doBalanceTeams('balance');
  $('btn-shuffle-teams').onclick = () => doBalanceTeams('shuffle');
  if ($('btn-roam-balance')) $('btn-roam-balance').onclick = () => doBalanceTeams('balance');

  $('btn-open-settings').onclick = () => {
    if (!app.sim) return;
    setRuleMsg('');
    $('input-rule-code').value = '';
    renderSettingsModal();
    $('overlay-settings').classList.add('active');
    sfx.play('ui');
  };

  $('btn-close-settings').onclick = () => {
    $('overlay-settings').classList.remove('active');
    sfx.play('ui');
  };

  $('overlay-settings').onclick = (e) => {
    if (e.target === $('overlay-settings')) $('overlay-settings').classList.remove('active');
  };

  $('btn-preset-std').onclick = () => {
    if (!app.sim) return;
    app.sim.updateSettings({
      mode: app.sim.settings.mode, totalRounds: 4, roundDuration: 85, hpMult: 1, lives: 1, skillTree: true, randomItems: false, forceTps: false,
      mapMode: 'rotate', eventMode: 'random', firearmMode: 'long_cd', botLevel: 'normal', powerups: true, barrels: true, storm: true, rescue: true
    });
    broadcastLobby();
    renderLobby();
    renderSettingsModal();
    sfx.play('ui');
  };

  $('btn-preset-chaos').onclick = () => {
    if (!app.sim) return;
    app.sim.updateSettings({
      mode: 'ffa', totalRounds: 4, roundDuration: 85, hpMult: 1, lives: 3, skillTree: true, randomItems: false, forceTps: false,
      mapMode: '4', eventMode: 'random', firearmMode: 'long_cd', powerups: true, barrels: true, storm: true, rescue: true
    });
    broadcastLobby();
    renderLobby();
    renderSettingsModal();
    sfx.play('ui');
  };

  // 🗺️ Dünya Haritası: düğmeler tıklama bağlanmadan önce kurulmalı
  mountWorldChart(document.querySelector('#overlay-settings .seg-group.world-chart'));
  initMapPicker();

  document.querySelectorAll('.seg-group').forEach(grp => {
    const key = grp.dataset.setting;
    if (!key) return; // (🏆 kupa penceresinin kendi seçenekleri var)
    grp.querySelectorAll('.seg-btn').forEach(btn => {
      btn.onclick = () => {
        if (!app.sim) return;
        const raw = btn.dataset.val;
        if (key === 'mapMode' && raw !== 'rotate') {
          const st = app.sim.settings;
          const map = SEA_MAPS[Number(raw)];
          if (!isMapAllowed(map, st.mode, st.teamSize)) {
            showToast(`🔒 ${map?.name || 'Harita'} bu modda kapalı — ${map?.lockNote || 'denge için'}.`);
            sfx.play('empty');
            return;
          }
        }
        if (key === 'mapMode') {
          castMyMapVote(raw); // 🗳️ Host'un haritaya tıklaması da bir oy
          return;
        }
        const val = (key === 'firearmMode' || key === 'mode' || key === 'eventMode' || key === 'botLevel') ? raw : Number(raw);
        if (!app.sim.updateSettings({ [key]: val })) warnModeFull(val);
        broadcastLobby();
        renderLobby();
        renderSettingsModal();
        sfx.play('ui');
      };
    });
  });

  document.querySelectorAll('.toggle-chip').forEach(btn => {
    const key = btn.dataset.toggle;
    btn.onclick = () => {
      if (!app.sim) return;
      app.sim.updateSettings({ [key]: !app.sim.settings[key] });
      broadcastLobby();
      renderLobby();
      renderSettingsModal();
      sfx.play('ui');
    };
  });

  $('btn-start-match').onclick = () => {
    if (!app.sim) return;
    sfx.unlock();
    app.sim.startMatch();
    broadcastLobby();
  };

  $('btn-leave-lobby').onclick = leaveRoom;

  $('btn-lock-items').onclick = () => {
    if (app.draftPicks.length !== 2) return;
    sfx.play('ui');
    if (app.sim) {
      app.sim.setPlayerItems(app.myId, [...app.draftPicks], true);
      broadcastLobby();
      renderDraftUI();
    } else {
      app.net?.send({ type: 'pickItems', items: [...app.draftPicks], ready: true });
      $('btn-lock-items').disabled = true;
      $('btn-lock-items').textContent = '✓ Gönderildi...';
    }
  };

  $('btn-rematch').onclick = () => {
    if (!app.sim) return;
    app.hudCache = {};
    app.matchRecordedKey = '';
    app.draftRoundSeen = -1;
    app.sim.startMatch();
    broadcastLobby();
  };

  $('btn-back-lobby').onclick = () => {
    if (!app.sim) return;
    app.sim.backToLobby();
    broadcastLobby();
    renderLobby();
  };

  const toggleMute = () => {
    const next = !sfx.muted;
    sfx.setMuted(next);
    const ico = next ? '🔇' : '🔊';
    $('btn-mute').textContent = ico;
    if ($('btn-home-mute')) $('btn-home-mute').textContent = ico;
  };
  $('btn-mute').onclick = toggleMute;
  if ($('btn-home-mute')) $('btn-home-mute').onclick = toggleMute;

  const ambBtn = $('btn-ambient');
  if (ambBtn) {
    ambBtn.onclick = () => {
      const next = !sfx.ambientOn;
      sfx.setAmbient(next);
      ambBtn.style.opacity = next ? '1' : '0.45';
      showToast(next ? '🌊 Okyanus dalga sesi açıldı' : '🌊 Okyanus dalga sesi kapatıldı');
    };
  }

  const toggleMusic = () => {
    const next = !sfx.musicOn;
    sfx.setMusic(next);
    const op = next ? '1' : '0.45';
    if ($('btn-music')) $('btn-music').style.opacity = op;
    if ($('btn-home-music')) $('btn-home-music').style.opacity = op;
    showToast(next ? '🎵 Korsan gerilim müziği açıldı' : '🎵 Korsan gerilim müziği kapatıldı');
  };
  if ($('btn-music')) $('btn-music').onclick = toggleMusic;
  if ($('btn-home-music')) $('btn-home-music').onclick = toggleMusic;

  // ⛶ Tam Ekran Butonları (Ana Menü & Oyun İçi)
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
    sfx.play('ui');
  };
  if ($('btn-fullscreen')) $('btn-fullscreen').onclick = toggleFullscreen;
  if ($('btn-home-fs')) $('btn-home-fs').onclick = toggleFullscreen;
  if ($('btn-lobby-fs')) $('btn-lobby-fs').onclick = toggleFullscreen;

  // 🚪 Maç içinden güvenli çift-tıkla Lobiye Dön / Çık!
  const exitBtn = $('btn-game-exit');
  if (exitBtn) {
    exitBtn.onclick = () => {
      if (exitBtn.dataset.armed === '1') {
        clearTimeout(app.exitArmTimer);
        exitBtn.dataset.armed = '0';
        exitBtn.style.borderColor = '';
        if (app.sim) {
          app.sim.backToLobby();
          broadcastLobby();
          renderLobby();
        } else {
          leaveRoom();
        }
        sfx.play('ui');
      } else {
        exitBtn.dataset.armed = '1';
        exitBtn.style.borderColor = '#ef4444';
        showToast(app.sim ? '🚪 Lobiye dönmek için tekrar tıkla!' : '🚪 Odadan çıkmak için tekrar tıkla!');
        clearTimeout(app.exitArmTimer);
        app.exitArmTimer = setTimeout(() => {
          exitBtn.dataset.armed = '0';
          exitBtn.style.borderColor = '';
        }, 3000);
      }
    };
  }

  // ⌨️ Oda kodunda Enter'a basınca direkt katıl!
  $('input-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      joinOnlineRoom();
    }
  });

  // Lobide 1-tıkla Hızlı Mod Seçici (2v2 / 1v1 / Herkes Tek / Altın Taç)
  document.querySelectorAll('[data-qmode]').forEach(btn => {
    btn.onclick = () => {
      if (!app.sim) return;
      if (!app.sim.updateSettings({ mode: btn.dataset.qmode })) warnModeFull(btn.dataset.qmode);
      broadcastLobby();
      renderLobby();
      sfx.play('ui');
    };
  });

  // 👥 Lobide Takım Boyutu (2v2 / 3v3)
  document.querySelectorAll('[data-qteam]').forEach(btn => {
    btn.onclick = () => {
      if (!app.sim) return;
      if (!app.sim.updateSettings({ teamSize: Number(btn.dataset.qteam) })) {
        showToast('⚠️ Lobide 4\'ten fazla kişi var — 2v2\'ye inmek için önce biri çıkmalı.');
        sfx.play('empty');
      } else {
        sfx.play('ui');
      }
      broadcastLobby();
      renderLobby();
    };
  });

  // Lobide 1-tıkla Mario Kalp Seçici (❤️ 1 / ❤️❤️ 2 / ❤️❤️❤️ 3)
  document.querySelectorAll('[data-qlives]').forEach(btn => {
    btn.onclick = () => {
      if (!app.sim) return;
      app.sim.updateSettings({ lives: Number(btn.dataset.qlives) });
      broadcastLobby();
      renderLobby();
      sfx.play('ui');
    };
  });

  // Draft kategori filtreleri
  document.querySelectorAll('[data-dfilter]').forEach(btn => {
    btn.onclick = () => {
      app.draftFilter = btn.dataset.dfilter;
      sfx.play('ui');
      renderDraftUI();
    };
  });

  // 📖 Oyun İçi Rehber Modalı (Ana menü, lobi ve oyun içinden açılır)
  const openGuide = () => {
    $('overlay-guide').classList.add('active');
    sfx.play('ui');
  };
  const closeGuide = () => {
    $('overlay-guide').classList.remove('active');
  };
  ['btn-guide-home', 'btn-guide-lobby', 'btn-guide-game'].forEach(id => {
    const el = $(id);
    if (el) el.onclick = openGuide;
  });
  $('btn-close-guide').onclick = closeGuide;
  $('overlay-guide').onclick = (e) => {
    if (e.target === $('overlay-guide')) closeGuide();
  };
  document.querySelectorAll('[data-guide-tab]').forEach(tabBtn => {
    tabBtn.onclick = () => {
      const target = tabBtn.dataset.guideTab;
      document.querySelectorAll('[data-guide-tab]').forEach(b => b.classList.toggle('active', b === tabBtn));
      document.querySelectorAll('[data-guide-panel]').forEach(p => p.classList.toggle('active', p.dataset.guidePanel === target));
      sfx.play('ui');
    };
  });

  $('hud-slot-0').onclick = () => { selectSlot(0); useSlot(0); };
  $('hud-slot-1').onclick = () => { selectSlot(1); useSlot(1); };
  $('hud-slot-space').onclick = () => useSpace();
  $('hud-slot-dive').onclick = () => useDive();
  document.querySelectorAll('[data-emote]').forEach(btn => {
    btn.onclick = () => useEmote(Number(btn.dataset.emote));
  });
  if ($('btn-team-ping')) $('btn-team-ping').onclick = () => triggerTeamPing(true);

  // 🏝️ Serbest Gezinmeli Lobi (Isınma Koyu) butonları
  if ($('btn-lobby-roam')) {
    $('btn-lobby-roam').onclick = () => { sfx.unlock(); sfx.play('ui'); setLobbyRoam(true); };
  }
  if ($('btn-roam-panel')) {
    $('btn-roam-panel').onclick = () => { sfx.play('ui'); setLobbyRoam(false); };
  }
  if ($('btn-roam-copy')) {
    $('btn-roam-copy').onclick = () => $('btn-copy-link')?.click();
  }
  if ($('btn-roam-bot')) {
    $('btn-roam-bot').onclick = () => $('btn-fill-bots')?.click();
  }
  if ($('btn-roam-settings')) {
    $('btn-roam-settings').onclick = () => $('btn-open-settings')?.click();
  }
  if ($('btn-roam-start')) {
    $('btn-roam-start').onclick = () => $('btn-start-match')?.click();
  }
  if ($('btn-roam-leave')) {
    $('btn-roam-leave').onclick = () => $('btn-leave-lobby')?.click();
  }
  $('screen-lobby')?.addEventListener('click', (e) => {
    if (!app.lobbyRoam && e.target === $('screen-lobby')) {
      sfx.play('ui');
      setLobbyRoam(true);
    }
  });
  document.querySelectorAll('[data-roam-slot]').forEach(btn => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.roamSlot);
      selectSlot(idx);
      useSlot(idx);
    };
  });
  if ($('btn-roam-gear')) $('btn-roam-gear').onclick = () => { sfx.play('ui'); toggleLobbyItemPicker(); };
  if ($('btn-roam-space')) $('btn-roam-space').onclick = () => useSpace();
  if ($('btn-roam-dive')) $('btn-roam-dive').onclick = () => useDive();

  const INFO_MODALS = ['overlay-guide', 'overlay-settings', 'overlay-career', 'overlay-admin', 'overlay-changelog', 'overlay-daily', 'overlay-night', 'overlay-map', 'overlay-cup'];
  const isInfoModalOpen = () => INFO_MODALS.some(id => $(id)?.classList.contains('active'));

  window.addEventListener('keydown', (e) => {
    // 🎥 Killcam: SPACE / ESC / ENTER tekrarı geçer
    if (app.kc && (e.code === 'Space' || e.code === 'Escape' || e.code === 'Enter')) {
      e.preventDefault();
      stopKillcam();
      return;
    }
    // 👁️ Seyirci: ← → (A / D) izlenen oyuncuyu değiştirir
    if (app.spec && !app.kc && !e.repeat && ['ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(e.code)) {
      const tag = document.activeElement?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
        e.preventDefault();
        cycleSpecTarget(e.code === 'ArrowLeft' || e.code === 'KeyA' ? -1 : 1);
        return;
      }
    }
    // 🏆 Maçın Anı: SPACE / ESC / ENTER sonuçlara geçer
    if (app.potg && (e.code === 'Space' || e.code === 'Escape' || e.code === 'Enter')) {
      e.preventDefault();
      stopPotg();
      return;
    }
    if (e.code === 'Escape') {
      if (app.lobbyPickerOpen) { sfx.play('ui'); toggleLobbyItemPicker(false); return; }
      if ($('overlay-invite')?.classList.contains('active')) { $('btn-invite-cancel').click(); return; }
      let closed = false;
      for (const id of INFO_MODALS) {
        const el = $(id);
        if (el?.classList.contains('active')) {
          el.classList.remove('active');
          closed = true;
        }
      }
      if (closed) { sfx.play('ui'); return; }
      if ($('screen-lobby')?.classList.contains('active') && !app.lobbyRoam) {
        sfx.play('ui');
        setLobbyRoam(true);
        return;
      }
    }
    if (document.activeElement?.tagName === 'INPUT') return;
    if (isInfoModalOpen()) return;
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !e.repeat && app.tutorial?.step?.info && !app.tutorial.finished) {
      e.preventDefault();
      handleTutorialAction('next');
      return;
    }
    if (e.code === 'Tab' && $('screen-lobby')?.classList.contains('active')) {
      e.preventDefault();
      sfx.unlock();
      sfx.play('ui');
      setLobbyRoam(!app.lobbyRoam);
      return;
    }
    const had = app.keys.has(e.code);
    app.keys.add(e.code);
    if (!had && app.mode === 'client') sendClientInputNow();
    if (e.code === 'Digit1' && !e.repeat) selectSlot(0);
    if (e.code === 'Digit2' && !e.repeat) selectSlot(1);
    if (e.code === 'Digit3' && !e.repeat) useEmote(0);
    if (e.code === 'Digit4' && !e.repeat) useEmote(1);
    if (e.code === 'Digit5' && !e.repeat) useEmote(2);
    if (e.code === 'Digit6' && !e.repeat) useEmote(3);
    if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyE') && !e.repeat) {
      e.preventDefault();
      useDive();
    }
    if (e.code === 'Space') {
      e.preventDefault();
      useSpace();
    }
    if (e.code === 'KeyT' && !e.repeat) {
      triggerTeamPing(false);
    }
    if (e.code === 'KeyI' && !e.repeat) {
      toggleNetStats();
    }
    if (e.code === 'KeyK' && !e.repeat) {
      sfx.play('ui');
      setKillcamEnabled(!app.kcEnabled);
    }
    if (e.code === 'KeyV' && !e.repeat) {
      sfx.play('ui');
      setCamStyle(app.camStyle === 'tps' ? '2.5d' : 'tps');
    }
    if (e.code === 'KeyC' && !e.repeat && isTpsActive()) {
      cycleTpsDist();
    } else if (e.code === 'KeyC' && !e.repeat && app.viewMode === '3d' && app.renderer3d && !isTpsActive() && $('screen-game').classList.contains('active')) {
      const cm = app.renderer3d.toggleCameraMode();
      sfx.play('ui');
      showToast(cm === 'sinematik' ? '🎥 Sinematik Alçak 3D Kamera' : '🎥 Taktiksel Yüksek 3D Kamera');
    }
  });

  window.addEventListener('keyup', (e) => {
    app.keys.delete(e.code);
    if (app.mode === 'client') sendClientInputNow();
  });

  // Clear stuck keys if player Alt+Tabs away
  window.addEventListener('blur', () => {
    app.keys.clear();
    if (app.mode === 'client') sendClientInputNow();
  });

  // 📊 Ölçüm ekranı: ping rozetine tıklayınca da açılır/kapanır; son tercih hatırlanır
  if ($('hud-ping')) {
    $('hud-ping').style.cursor = 'pointer';
    $('hud-ping').title = 'Bağlantı Gecikmesi — tıkla: ölçüm ekranı (I)';
    $('hud-ping').addEventListener('click', () => toggleNetStats());
  }
  if (perf.overlayOn) toggleNetStats(true);

  // 📐 2.5D ↔ 🎥 Gerçek 3D (TPS) Kamera Anahtarları (Ana Menü, Lobi & Maç İçi — 2D yalnızca WebGL yedeği!)
  updateViewToggleButtons();
  setViewMode('3d', true);
  ['btn-view-home', 'btn-view-lobby', 'btn-view-game'].forEach(id => {
    const el = $(id);
    if (el) {
      el.onclick = () => {
        sfx.play('ui');
        setCamStyle(app.camStyle === 'tps' ? '2.5d' : 'tps');
      };
    }
  });

  bindTpsOptsPanel();

  // 🎥 Gerçek 3D (TPS) Pointer Lock Fare Bakışı (360° yatay + yumuşak dikey açı!)
  document.addEventListener('mousemove', (e) => {
    if (!isTpsActive() || !isPointerLocked()) return;
    if (!isControllablePhase(app.liveState) || isInfoModalOpen() || app.lobbyPickerOpen) return;
    const sens = app.tpsSens || 1;
    app.tpsYaw += (e.movementX || 0) * 0.0032 * sens;
    while (app.tpsYaw > Math.PI) app.tpsYaw -= Math.PI * 2;
    while (app.tpsYaw < -Math.PI) app.tpsYaw += Math.PI * 2;
    app.tpsPitch = clamp(app.tpsPitch + (e.movementY || 0) * 0.0024 * sens, -0.22, 0.52);
    app.localAim = app.tpsYaw;
  });
  ['btn-gfx-home', 'btn-gfx-lobby', 'btn-gfx-game'].forEach(id => {
    const el = $(id);
    if (el) el.onclick = cycleGfxQuality;
  });
  const cam3dBtn = $('btn-cam-3d');
  if (cam3dBtn) {
    cam3dBtn.onclick = () => {
      if (!app.renderer3d) return;
      const cm = app.renderer3d.toggleCameraMode();
      sfx.play('ui');
      showToast(cm === 'sinematik' ? '🎥 Sinematik Alçak 3D Kamera' : '🎥 Taktiksel Yüksek 3D Kamera');
    };
  }

  let moveTouch = null;
  let aimTouchId = null;

  const bindGameCanvas = (canvas) => {
    if (!canvas) return;
    canvas.addEventListener('mousemove', (e) => {
      if (performance.now() - app.lastTouchAt < 700) return;
      app.touchAimMode = false;
      app.touchAimActive = false;
      const rect = canvas.getBoundingClientRect();
      app.mouseX = e.clientX - rect.left;
      app.mouseY = e.clientY - rect.top;
    });

    canvas.addEventListener('mousedown', (e) => {
      // Mobilde dokunma sonrası gelen sentetik mousedown tek atımlık silahı yanlışlıkla harcamasın!
      if (performance.now() - app.lastTouchAt < 700) return;
      if (isInfoModalOpen()) return;
      if (app.lobbyPickerOpen) { toggleLobbyItemPicker(false); return; }
      // 🎥 Gerçek 3D (TPS): ilk sol tık fareyi kilitler (yanlışlıkla silah harcamaz!), kilitliyken ateş eder!
      if (isTpsActive() && isControllablePhase(app.liveState) && !isPointerLocked() && window.innerWidth >= 760) {
        if (e.button === 0) {
          sfx.unlock();
          toggleTpsOptsPanel(false);
          canvas.requestPointerLock?.();
          return;
        }
      }
      if (e.button === 0 && amFlying()) { sfx.unlock(); setFireHeld(true); return; }
      if (e.button === 0) useSlot(app.activeSlot ?? 0);
      if (e.button === 1) { e.preventDefault(); triggerTeamPing(false); }
      if (e.button === 2) useSlot(1);
    });

    canvas.addEventListener('wheel', (e) => {
      if (!isControllablePhase(app.liveState) || isInfoModalOpen()) return;
      e.preventDefault();
      selectSlot((app.activeSlot ?? 0) === 0 ? 1 : 0);
    }, { passive: false });

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('touchstart', (e) => {
      if (isInfoModalOpen()) return;
      e.preventDefault();
      app.lastTouchAt = performance.now();
      app.touchAimMode = true;
      const rect = canvas.getBoundingClientRect();
      for (const t of e.changedTouches) {
        const lx = t.clientX - rect.left;
        const ly = t.clientY - rect.top;
        if (moveTouch === null && lx < rect.width * 0.55) {
          moveTouch = { id: t.identifier, x: lx, y: ly };
          app.touchJoy = { bx: lx, by: ly, cx: lx, cy: ly };
        } else if (aimTouchId === null) {
          aimTouchId = t.identifier;
          app.mouseX = lx;
          app.mouseY = ly;
          app.touchAimActive = true;
        }
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', (e) => {
      if (!moveTouch && aimTouchId === null) return;
      e.preventDefault();
      app.lastTouchAt = performance.now();
      const rect = canvas.getBoundingClientRect();
      for (const t of e.touches) {
        const lx = t.clientX - rect.left;
        const ly = t.clientY - rect.top;
        if (moveTouch && t.identifier === moveTouch.id) {
          const dx = lx - moveTouch.x;
          const dy = ly - moveTouch.y;
          const len = Math.hypot(dx, dy) || 1;
          const maxR = 46;
          const mag = Math.min(1, len / maxR);
          app.touchMove.mx = (dx / len) * mag;
          app.touchMove.my = (dy / len) * mag;
          app.touchJoy = {
            bx: moveTouch.x,
            by: moveTouch.y,
            cx: moveTouch.x + (dx / len) * Math.min(len, maxR),
            cy: moveTouch.y + (dy / len) * Math.min(len, maxR)
          };
          if (aimTouchId === null && mag > 0.16) {
            app.touchAimActive = false;
            app.localAim = Math.atan2(dy, dx);
          }
        } else if (aimTouchId !== null && t.identifier === aimTouchId) {
          app.mouseX = lx;
          app.mouseY = ly;
          app.touchAimActive = true;
        }
      }
    }, { passive: false });

    const endTouches = (e) => {
      app.lastTouchAt = performance.now();
      const activeIds = new Set([...e.touches].map(t => t.identifier));
      if (moveTouch && !activeIds.has(moveTouch.id)) {
        moveTouch = null;
        app.touchMove = { mx: 0, my: 0 };
        app.touchJoy = null;
        if (app.mode === 'client') sendClientInputNow();
      }
      if (aimTouchId !== null && !activeIds.has(aimTouchId)) {
        aimTouchId = null;
        app.touchAimActive = false;
      }
    };
    canvas.addEventListener('touchend', endTouches, { passive: true });
    canvas.addEventListener('touchcancel', endTouches, { passive: true });
  };

  bindGameCanvas($('game-canvas'));
  bindGameCanvas($('game-canvas-3d'));
  // 🚀 Seri atış bırakma: fare canvas dışında bırakılsa / sekme değişse de dursun
  window.addEventListener('mouseup', (e) => { if (e.button === 0) setFireHeld(false); });
  window.addEventListener('blur', () => setFireHeld(false));

  window.__DERINAV_BOOTED = true;
  try { performance.mark('derinav-menu-ready'); } catch (_) {}
  requestAnimationFrame(renderLoop);
}

window.addEventListener('DOMContentLoaded', init);
