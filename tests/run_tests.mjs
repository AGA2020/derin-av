// İKİ İTEMLİ OYUN — Kalıcı Regresyon + 100 Maçlık Kaos & Stres Test Paketi
// Çalıştırma: node tests/run_tests.mjs

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GAME_VERSION,
  WORLD_W,
  WORLD_H,
  CHARACTERS,
  HUNTER_ITEMS,
  PREY_ITEMS,
  FFA_ITEMS,
  ALL_ITEMS,
  ROUND_EVENTS,
  SKILL_TREE,
  SKILL_NODE_MAP,
  SEA_MAPS,
  isMapAllowed,
  allowedMapIndices,
  BOAT_SKINS,
  WEEKLY_EVENTS,
  WEEKLY_BONUS_XP,
  weeklyEventSettings,
  weeklySettingsMatch
} from '../js/data.js';
import {
  xpToNext,
  levelInfo,
  rankFor,
  MAX_LEVEL,
  DAILY_QUESTS,
  DAILY_QUEST_MAP,
  DAILY_BONUS_XP,
  XP_CAP_PER_MATCH,
  pickDailyQuests,
  normalizeProgress,
  defaultProgress,
  loadProgress,
  saveProgress,
  computeMatchXp,
  applyMatch,
  rerollQuest,
  dayKey,
  msUntilReset,
  weekStartKey,
  weekKeyFromDay,
  weekIndex,
  weeklyEventFor,
  weeklyTag,
  msUntilWeekReset
} from '../js/progress.js';
import { GameSim, LAG_COMP, RAID, hasLineOfSight } from '../js/sim.js';
import { CUP, cupModes, newCup, scoreCupMatch, commitCupMatch, cupTable, normalizeCup, cupDiscordText, cupNextMode, isFinalNext } from '../js/cup.js';
import { playerPower, teamOdds, pickSplit, winChance, BALANCE } from '../js/balance.js';
import { encodeRules, decodeRules, extractRuleCode, formatRuleCode, rulesSummary, ruleShareText, normalizeFavs, addFav, removeFav, RULE_FIELDS, RULE_DEFAULTS, RULE_FAVS_MAX } from '../js/rulecode.js';
import {
  TutorialRunner,
  TUTORIAL_STEPS,
  TUTORIAL_RINGS,
  RING_RADIUS,
  FIRE_SPOT,
  TUTORIAL_MATCH_SETTINGS,
  TUTORIAL_XP,
  TUTORIAL_ACH,
  TIPS,
  matchHint,
  pickTip,
  loadSeenTips,
  saveSeenTips,
  claimTutorialReward
} from '../js/tutorial.js';
import { KillcamRecorder, KillcamPlayer, planKillcam, KILLCAM } from '../js/killcam.js';
import { MomentCollector, POTG, tsAtMatchTime } from '../js/potg.js';
import { shouldSpectate, spectateCandidates, pickSpectateTarget, cycleSpectate } from '../js/spectate.js';
import { pickClipMime, fitClipSize, clipFileName, clipSlug, clipExt, clipSupported, fixWebmDuration } from '../js/cliprec.js';
import { NIGHT, emptyNight, normalizeNight, commitMatch, nightTable, rivalries, nemesisOf, nightDiscordText, nightKey } from '../js/night.js';
import { SeaRenderer } from '../js/render.js';
import { Predictor, estimateMaxSpeed, integrateMove } from '../js/predict.js';
import { SnapshotInterpolator } from '../js/interp.js';
import { packMessage, unpackMessage, NetClient, paceSend, STATE_SEND_MS, LOBBY_STATE_SEND_MS } from '../js/net.js';
import { DupFilter } from '../js/rtc.js';
import {
  RollingRate,
  FrameStats,
  PingStats,
  grade,
  diagnose,
  emptyNetAgg,
  addGuestSample,
  addHostSample,
  mergeNetAgg,
  AutoQuality
} from '../js/netstats.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const failures = [];
let checksPassed = 0;

function check(cond, msg) {
  if (!cond) {
    failures.push(msg);
  } else {
    checksPassed++;
  }
}

function isNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

// ============================================================
// 1. SÜRÜM & ÖNBELLEK TUTARLILIĞI + HARİTA GEOMETRİ DENETİMİ
// ============================================================
console.log('=== 1/4: Sürüm, Veri ve Harita Geometri Denetimi ===');

const verNum = GAME_VERSION.replace(/^v/, '');
const versionFiles = ['index.html', 'js/main.js', 'js/sim.js', 'js/render.js', 'js/render3d.js', 'js/predict.js', 'js/interp.js', 'js/tutorial.js', 'js/killcam.js', 'js/potg.js', 'js/spectate.js', 'js/cliprec.js', 'js/night.js', 'js/rulecode.js', 'js/balance.js', 'js/cup.js', 'js/worldmap.js'];
for (const rel of versionFiles) {
  const txt = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const matches = [...txt.matchAll(/\?v=([0-9.a-z]+)/g)].map(m => m[1]);
  for (const m of matches) {
    check(m === verNum, `[SÜRÜM] ${rel} içinde eski '?v=${m}' bulundu (beklenen: ${verNum})`);
  }
}
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
check(indexHtml.includes(`>${GAME_VERSION}</button>`), `[SÜRÜM] index.html versiyon rozeti ${GAME_VERSION} ile eşleşmiyor`);

check(CHARACTERS.length === 6, `[VERİ] 6 çar bekleniyor, bulunan: ${CHARACTERS.length}`);
check(HUNTER_ITEMS.length === 12 && PREY_ITEMS.length === 12 && FFA_ITEMS.length === 24, `[VERİ] İtem sayıları hatalı`);
check(ROUND_EVENTS.length === 8, `[VERİ] 8 tur olayı bekleniyor, bulunan: ${ROUND_EVENTS.length}`);
check(SEA_MAPS.length === 9, `[VERİ] 9 harita bekleniyor, bulunan: ${SEA_MAPS.length}`);

// Harita geometri denetimi: spawn, barrel, powerup, breakable kayaya veya kumsala gömülü mü?
const geoSim = new GameSim();
for (const map of SEA_MAPS) {
  geoSim.breakables = [];
  const minY = map.beach ? map.beach.sandY + 20 : 25;
  for (const [label, list, rad] of [
    ['hunterSpawns', map.hunterSpawns, 20],
    ['preySpawns', map.preySpawns, 20],
    ['powerupSpots', map.powerupSpots, 18],
    ['barrelSpots', map.barrelSpots || [], 17],
    ['breakables', map.breakables || [], 28]
  ]) {
    for (let idx = 0; idx < list.length; idx++) {
      const pt = list[idx];
      const inBounds = pt.x >= 24 && pt.x <= WORLD_W - 24 && pt.y >= minY && pt.y <= WORLD_H - 24;
      check(inBounds, `[HARİTA] ${map.id}.${label}[${idx}] (${pt.x},${pt.y}) sınır/kumsal dışında!`);
      const hitsRock = geoSim._hitsObstacle(pt.x, pt.y, rad, map);
      check(!hitsRock, `[HARİTA] ${map.id}.${label}[${idx}] (${pt.x},${pt.y}) bir kaya/geminin içine gömülü!`);
    }
  }
}

// ============================================================
// 2. TÜM 20 İTEM + AYNA + DALIŞ + KRAKEN + BARİKAT MATRİSİ
// ============================================================
console.log('=== 2/4: Tüm 20 İtem Etkileşim Matrisi ===');

for (const itemDef of FFA_ITEMS) {
  try {
    const sim = new GameSim();
    sim.addHuman('p1', 'Tester1');
    sim.addHuman('p2', 'Tester2');
    sim.switchTeam('p2');
    sim.updateSettings({ mode: 'ffa', mapMode: '0', lives: 2, skillTree: true, roundEvents: true });
    sim.startMatch();
    sim.roundEvent = 'kraken_uyanisi';
    const slot1 = sim.slots.find(s => s.id === 'p1');
    slot1.skills = ['atk1', 'atk2', 'atk3', 'deep1', 'deep2', 'deep3', 'def1', 'def2', 'def3'];
    sim.setPlayerItems('p1', [itemDef.id, 'electric_net'], true);
    sim.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
    for (let i = 0; i < 85; i++) sim.step(0.05);
    sim.krakenSpawnTimer = 0.01;
    sim.step(0.05);

    const p1 = sim.players.find(p => p.id === 'p1');
    const p2 = sim.players.find(p => p.id === 'p2');
    p1.x = 350; p1.y = 360;
    p2.x = 480; p2.y = 360;
    p1.items[0] = { id: itemDef.id, usesLeft: 2, maxUses: 2, firearm: Boolean(itemDef.firearm), longCd: false, cd: 0 };

    // Normal atış
    sim.triggerItem('p1', 0, 0);
    for (let i = 0; i < 25; i++) sim.step(0.02);

    // Ayna kalkanına karşı atış
    p2.alive = true; p2.hp = p2.maxHp; p2.breath = p2.maxBreath; p2.mirrorTimer = 2.0;
    p1.items[0].usesLeft = 2; p1.items[0].cd = 0;
    sim.triggerItem('p1', 0, 0);
    for (let i = 0; i < 25; i++) sim.step(0.02);

    // Su altındaki hedefe karşı atış
    p2.alive = true; p2.mirrorTimer = 0; p2.submerged = true; p2.breath = 70;
    p1.items[0].usesLeft = 2; p1.items[0].cd = 0;
    sim.triggerItem('p1', 0, 0);
    for (let i = 0; i < 20; i++) sim.step(0.02);

    for (const p of sim.players) {
      check(isNum(p.x) && isNum(p.y) && isNum(p.hp) && isNum(p.breath), `[İTEM:${itemDef.id}] Oyuncu NaN değer üretti!`);
    }
    JSON.stringify(sim.getStateSnapshot());
    checksPassed++;
  } catch (err) {
    failures.push(`[İTEM:${itemDef.id}] Çöktü: ${err.stack || err.message}`);
  }
}

// 2a. 👥 6 kişilik FFA / Altın Taç lobisi + mod geçiş koruması + ek doğma noktaları
{
  const s6 = new GameSim();
  s6.updateSettings({ mode: 'ffa', mapMode: '0' });
  const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
  const idxs = ids.map(id => s6.addHuman(id, id));
  check(idxs.every(i => i >= 0) && new Set(idxs).size === 6, `[FFA6] 6 insan oyuncu ayrı slota oturmalı: ${idxs}`);
  check(s6.addHuman('a7', 'a7') === -1, '[FFA6] 7. oyuncu reddedilmeli (oda dolu)!');
  check(new Set(s6.slots.map(sl => sl.charId)).size === 6, '[FFA6] 6 oyuncunun çarları farklı olmalı!');
  check(s6.updateSettings({ mode: '2v2' }) === true && s6.settings.teamSize === 3, '[FFA6] 6 kişiyle takım moduna geçiş 3v3 açmalı!');
  check(s6.updateSettings({ mode: 'crown' }) === true && s6.settings.mode === 'crown', '[FFA6] FFA → Altın Taç geçişi 6 kişiyle serbest olmalı!');
  s6.updateSettings({ mode: 'ffa' });
  s6.startMatch();
  check(s6.getActiveSlots(true).length === 6 && !s6.slots.some(sl => sl.isBot), '[FFA6] Maç 6 insanla botsuz başlamalı!');
  for (const sl of s6.slots) s6.setPlayerItems(sl.id, s6._botPickItems('ffa'), true);
  for (let i = 0; i < 400 && s6.phase !== 'playing'; i++) s6.step(0.05);
  check(s6.phase === 'playing' && s6.players.length === 6, `[FFA6] 6 oyunculu tur başlamalı (faz: ${s6.phase}, oyuncu: ${s6.players.length})`);
  const posKeys = new Set(s6.players.map(p => `${Math.round(p.x / 40)}:${Math.round(p.y / 40)}`));
  check(posKeys.size === 6, '[FFA6] 6 oyuncu farklı noktalarda doğmalı!');
  for (const m of SEA_MAPS) {
    const extra = s6._soloExtraSpawns(m);
    check(extra.length === 2, `[FFA6] ${m.id}: 2 ek doğma noktası bekleniyor`);
    for (const sp of extra) {
      const inRock = m.rocks.some(o => o.type === 'rock'
        ? Math.hypot(sp.x - o.x, sp.y - o.y) < o.r + 30
        : sp.x > o.x - 30 && sp.x < o.x + o.w + 30 && sp.y > o.y - 30 && sp.y < o.y + o.h + 30);
      check(!inRock && sp.x > 40 && sp.x < WORLD_W - 40 && sp.y > 40 && sp.y < WORLD_H - 40, `[FFA6] ${m.id}: ek doğma noktası engel içinde/dışarıda (${sp.x},${sp.y})`);
      if (m.beach) check(sp.y > m.beach.sandY + 40, `[FFA6] ${m.id}: ek doğma noktası kumda!`);
    }
  }
  JSON.stringify(s6.getStateSnapshot());

  // 4 kişiye inince 2v2'ye geçiş serbest; 5./6. slottaki insanlar ilk 4 slota taşınır
  const s5 = new GameSim();
  s5.updateSettings({ mode: 'ffa' });
  ['b1', 'b2', 'b3', 'b4', 'b5'].forEach(id => s5.addHuman(id, id));
  check(s5.updateSettings({ mode: '2v2' }) === true && s5.settings.teamSize === 3
    && s5.getActiveSlots().filter(sl => sl.id && !sl.isBot).length === 5, '[3v3] 5 kişiyle takım modu seçilince 3v3 açılmalı');
  check(s5.updateSettings({ teamSize: 2 }) === false && s5.settings.teamSize === 3, '[3v3] 5 kişiyle 2v2’ye inilememeli');
  s5.removeHuman('b1');
  check(s5.updateSettings({ teamSize: 2 }) === true && s5.settings.teamSize === 2, '[FFA6] 4 kişiye inince 2v2 serbest olmalı!');
  const humansIn = s5.getActiveSlots().filter(sl => sl.id && !sl.isBot).map(sl => sl.id).sort().join(',');
  check(humansIn === 'b2,b3,b4,b5' && !s5.slots[4].id && !s5.slots[5].id, `[FFA6] 2v2’ye geçişte insanlar ilk 4 slota taşınmalı: ${humansIn}`);

  // Tek kişilik FFA: botlar yalnızca 4'e tamamlar
  const s1 = new GameSim();
  s1.updateSettings({ mode: 'ffa' });
  s1.addHuman('solo', 'Solo');
  s1.startMatch();
  check(s1.getActiveSlots(true).length === 4, '[FFA6] Tek kişilik FFA botlarla 4’e tamamlanmalı (6’ya değil)!');
}

// 2b. Host Tur Olayı Seçici (eventMode) doğrulama
{
  const evSim = new GameSim();
  evSim.addHuman('p1', 'Host');
  evSim.updateSettings({ eventMode: 'off' });
  evSim.startMatch();
  check(evSim.settings.eventMode === 'off' && evSim.settings.roundEvents === false && evSim.roundEvent === null, '[EVENT_MODE] off ayarında olay null olmalı!');
  evSim.backToLobby();
  evSim.updateSettings({ roundEvents: true });
  evSim.startDraft();
  check(evSim.settings.eventMode === 'random' && evSim.roundEvent !== null, '[EVENT_MODE] roundEvents:true geriye uyumluluğu random olmalı!');
  for (const ev of ROUND_EVENTS) {
    evSim.backToLobby();
    evSim.updateSettings({ eventMode: ev.id });
    evSim.startDraft();
    check(evSim.roundEvent === ev.id && evSim.settings.roundEvents === true, `[EVENT_MODE] ${ev.id} sabitlendiğinde doğrudan seçilmeli!`);
  }
}

// 2c. 🌊 Tsunami (8. Tur Olayı) mekanik doğrulama (Açıkta hasar, SHIFT dalış, Kaya siperi, Fıçı sürükleme)
{
  const tSim = new GameSim();
  tSim.addHuman('p1', 'Exposed');
  tSim.addHuman('p2', 'Diver');
  tSim.switchTeam('p2');
  tSim.updateSettings({ mode: 'ffa', mapMode: '0', eventMode: 'tsunami', lives: 2, barrels: true });
  tSim.startMatch();
  tSim.setPlayerItems('p1', ['electric_net', 'kelp_trail'], true);
  tSim.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
  for (let i = 0; i < 125; i++) tSim.step(0.05);

  const p1 = tSim.players.find(p => p.id === 'p1');
  const p2 = tSim.players.find(p => p.id === 'p2');
  // Open water spot (no rock directly west within 220px)
  p1.x = 260; p1.y = 200; p1.submerged = false; p1.charId = 'kaptan';
  p2.x = 260; p2.y = 800; p2.submerged = true; p2.breath = 70;
  const p1Before = p1.hp + p1.breath;
  const p2Before = p2.hp + p2.breath;

  tSim.tsunami = { id: 9999, dir: 'E', dx: 1, dy: 0, state: 'sweeping', timer: 0, maxTelegraph: 2.3, pos: 210, speed: 435, thickness: 78, hitIds: [] };
  tSim.barrels = [{ id: 8888, x: 260, y: 260, vx: 0, vy: 0, r: 19, hp: 30, maxHp: 30 }];
  for (let i = 0; i < 10; i++) tSim.step(0.03);

  check(p1.hp + p1.breath < p1Before && p1.x > 290, '[TSUNAMI] Açıkta yakalanan oyuncu hasar ve savrulma almalı!');
  check(p2.hp === p2.maxHp, '[TSUNAMI] Su altında (SHIFT) olan oyuncu hasar almamalı!');
  check((tSim.barrels[0]?.vx || 0) > 40, '[TSUNAMI] Barut fıçısı dalgayla sürüklenmeli!');

  // Rock shelter check: pick first circular rock on map 0 and stand right east of it
  const rock = tSim.currentMap.rocks.find(r => r.type === 'rock');
  if (rock) {
    p1.alive = true; p1.hp = p1.maxHp; p1.breath = p1.maxBreath; p1.vx = 0; p1.vy = 0; p1.submerged = false;
    p1.x = rock.x + rock.r + 30;
    p1.y = rock.y;
    const shBefore = p1.hp + p1.breath;
    tSim.tsunami = { id: 10000, dir: 'E', dx: 1, dy: 0, state: 'sweeping', timer: 0, maxTelegraph: 2.3, pos: p1.x - 45, speed: 435, thickness: 78, hitIds: [] };
    for (let i = 0; i < 10; i++) tSim.step(0.03);
    check(p1.hp + p1.breath >= shBefore - 0.1, '[TSUNAMI] Kaya arkasında siperde olan oyuncu hasar almamalı!');
  }
}

// 2c-2. 🌬️ Bora & ⚡ Şimşek (Fırtına Boğazı harita mekaniği)
{
  const gMap = SEA_MAPS.findIndex(m => m.id === 'firtina_bogazi');
  check(gMap >= 0 && Boolean(SEA_MAPS[gMap].gale), '[BORA] Fırtına Boğazı bora ayarı taşımalı');
  check(SEA_MAPS.filter(m => m.gale).length === 1, '[BORA] Bora yalnızca Fırtına Boğazı\'nda olmalı');
  const gSim = new GameSim();
  gSim.addHuman('p1', 'Açıkta');
  gSim.addHuman('p2', 'Dalgıç');
  gSim.switchTeam('p2');
  gSim.updateSettings({ mode: 'ffa', mapMode: String(gMap), eventMode: 'off', lives: 3, barrels: false });
  gSim.startMatch();
  gSim.setPlayerItems('p1', ['electric_net', 'kelp_trail'], true);
  gSim.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
  for (let i = 0; i < 125; i++) gSim.step(0.05);
  check(gSim.phase === 'playing', `[BORA] Test turu başlamalı (faz: ${gSim.phase})`);
  const cfg = gSim.currentMap.gale;
  const p1 = gSim.players.find(p => p.id === 'p1');
  const p2 = gSim.players.find(p => p.id === 'p2');
  const place = () => {
    for (const [p, y, sub] of [[p1, 420, false], [p2, 820, true]]) {
      p.alive = true; p.hp = p.maxHp; p.breath = p.maxBreath; p.x = 250; p.y = y; p.vx = 0; p.vy = 0;
      p.submerged = sub; p.stunTimer = 0; p.flyTimer = 0; p.diveCd = 0;
    }
  };

  // 1) Esiş: su üstündeki tekne rüzgâr yönüne sürüklenir, dalan sürüklenmez
  place();
  gSim.zones = [];
  gSim.galeTimer = 99;
  gSim.gale = { id: 1, dir: 'E', dx: 1, dy: 0, state: 'blow', timer: 5, max: 5, strikesLeft: 0, strikeCd: 9 };
  for (let i = 0; i < 10; i++) gSim.step(0.05);
  check(p1.x - 250 > 12, `[BORA] Su üstündeki tekne rüzgârla doğuya sürüklenmeli (dx=${(p1.x - 250).toFixed(1)})`);
  check(Math.abs(p2.x - 250) < 3, `[BORA] Dalan tekne rüzgârdan etkilenmemeli (dx=${(p2.x - 250).toFixed(1)})`);
  check(gSim.getStateSnapshot().gale?.state === 'blow' && gSim.getStateSnapshot().gale.push === cfg.push, '[BORA] Anlık görüntü bora durumunu ve ivmesini taşımalı');

  // 2) Şimşek: su üstündekine hasar + sersemletme, dalana dokunmaz
  place();
  gSim.gale = null;
  const p1Tot = p1.hp + p1.breath;
  gSim.zones = [p1, p2].map((p, i) => ({ id: 70000 + i, kind: 'lightning_warn', team: 'N', x: p.x, y: p.y, r: cfg.strikeR, life: 0.02, maxLife: cfg.strikeWarn }));
  gSim.step(0.05);
  check(p1.hp + p1.breath < p1Tot && p1.stunTimer > 0, '[ŞİMŞEK] Su üstündeki tekne hasar alıp sersemlemeli');
  check(p2.hp === p2.maxHp && p2.breath > p2.maxBreath - 2, '[ŞİMŞEK] Dalan tekne şimşekten korunmalı');
  check(gSim.pulses.some(pu => pu.kind === 'lightning'), '[ŞİMŞEK] Çakma efekti yayınlanmalı');

  // 3) Döngü: bekle → uyar → es (şimşek halkası düşer) → biter
  place();
  gSim.zones = [];
  gSim.gale = null;
  gSim.galeTimer = 0.01;
  gSim.step(0.05);
  check(gSim.gale?.state === 'warn', '[BORA] Sayaç bitince bora uyarısı başlamalı');
  for (let t = 0; t < cfg.warn + 0.1; t += 0.05) gSim.step(0.05);
  check(gSim.gale?.state === 'blow', '[BORA] Uyarıdan sonra bora esmeli');
  let sawStrike = false;
  for (let t = 0; t < cfg.blow + 0.2; t += 0.05) {
    p1.hp = p1.maxHp; p2.breath = p2.maxBreath; // kimse batmasın, döngü izlensin
    gSim.step(0.05);
    if (gSim.zones.some(z => z.kind === 'lightning_warn')) sawStrike = true;
  }
  check(sawStrike, '[BORA] Esiş sırasında şimşek uyarısı düşmeli');
  check(gSim.gale === null && gSim.galeTimer > cfg.every - 0.6, '[BORA] Esiş bitince bora kapanıp yeniden kurulmalı');

  // 4) Borasız haritada bora hiç başlamaz
  const nSim = new GameSim();
  nSim.addHuman('p1', 'A');
  nSim.addHuman('p2', 'B');
  nSim.switchTeam('p2');
  const calm = SEA_MAPS.findIndex(m => !m.gale);
  nSim.updateSettings({ mode: 'ffa', mapMode: String(calm), eventMode: 'off', lives: 3 });
  nSim.startMatch();
  nSim.setPlayerItems('p1', ['electric_net', 'kelp_trail'], true);
  nSim.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
  for (let i = 0; i < 600; i++) nSim.step(0.05);
  check(nSim.gale === null && !nSim.getStateSnapshot().gale, '[BORA] Borasız haritada bora olmamalı');

  // 5) İstemci tahmini rüzgârı aynalar (dalışta aynalamaz)
  const ctxBase = { map: SEA_MAPS[gMap], ch: CHARACTERS[0], lobby: false, fly: false, breakables: [] };
  const run = (extra) => {
    const s = { x: 250, y: 420, vx: 0, vy: 0, glide: 0, ms: 200 };
    for (let i = 0; i < 30; i++) integrateMove(s, 0, 0, 1 / 60, { ...ctxBase, ...extra });
    return s.x - 250;
  };
  check(run({ wind: { x: cfg.push, y: 0 }, sub: false }) > 5, '[BORA] Tahmin, su üstünde rüzgâr ivmesini uygulamalı');
  check(Math.abs(run({ wind: { x: cfg.push, y: 0 }, sub: true })) < 0.01, '[BORA] Tahmin, dalıştayken rüzgârı uygulamamalı');
  check(Math.abs(run({ wind: null })) < 0.01, '[BORA] Tahmin, rüzgâr yokken sürüklememeli');
}

// 2c-3. 🗺️ Harita kimlikleri: fener yalnız Hayalet Sis'te, Korsan Enkazı kırılır ganimetli enkaz, Hayalet Sis sürüklenen sis
{
  const startOn = (id) => {
    const sim = new GameSim();
    sim.addHuman('p1', 'A');
    sim.addHuman('p2', 'B');
    sim.switchTeam('p2');
    sim.updateSettings({ mode: 'ffa', mapMode: String(SEA_MAPS.findIndex(m => m.id === id)), eventMode: 'off', lives: 3 });
    sim.startMatch();
    sim.setPlayerItems('p1', ['electric_net', 'kelp_trail'], true);
    sim.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
    for (let i = 0; i < 125; i++) sim.step(0.05);
    return sim;
  };
  const dist2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  check(SEA_MAPS.filter(m => m.lighthouse).map(m => m.id).join() === 'hayalet_sis', '[KİMLİK] Deniz feneri yalnız Hayalet Sis\'te olmalı');

  // ⚓ Korsan Enkazı
  const wSim = startOn('korsan_enkazi');
  check(wSim.phase === 'playing' && wSim.currentMap.id === 'korsan_enkazi', '[ENKAZ] Test turu Korsan Enkazı\'nda başlamalı');
  const wrecks = wSim.breakables.filter(b => b.wreck);
  check(wrecks.length === 6 && wrecks.filter(b => b.loot).length === 2 && wrecks.every(b => b.maxHp === 70), `[ENKAZ] 6 enkaz parçası (2 ganimetli, 70 can) olmalı (${wrecks.length})`);
  check(wSim.getStateSnapshot().breakables.filter(b => b.loot).length === 2, '[ENKAZ] Anlık görüntü ganimet işaretini taşımalı');
  const plain = wrecks.find(b => !b.loot);
  const lootBr = wrecks.find(b => b.loot);
  wSim.powerups = [];
  wSim._damageBreakable(plain, 999);
  check(!wSim.breakables.includes(plain) && wSim.powerups.length === 0, '[ENKAZ] Ganimetsiz parça kırılır ama güç kutusu düşürmez');
  wSim._damageBreakable(lootBr, 999);
  check(!wSim.breakables.includes(lootBr) && wSim.powerups.some(pu => pu.x === lootBr.x && pu.y === lootBr.y), '[ENKAZ] Ganimetli parça kırılınca yerine güç kutusu düşmeli');

  // 👻 Hayalet Sis
  const fSim = startOn('hayalet_sis');
  const base = fSim.currentMap.fogs;
  check(fSim.phase === 'playing' && Array.isArray(fSim.fogs) && fSim.fogs.length === base.length, '[SİS] Sürüklenen sis listesi kurulmalı');
  const moved = Math.max(...fSim.fogs.map((f, i) => dist2(f, base[i])));
  check(moved > 20, `[SİS] Sis bulutları sürüklenmeli (en çok ${moved.toFixed(1)} px)`);
  check(fSim.fogs.every((f, i) => Math.abs(f.x - base[i].x) <= fSim.currentMap.fogDrift.amp + 1 && Math.abs(f.y - base[i].y) <= fSim.currentMap.fogDrift.amp * 0.7 + 1), '[SİS] Sis, tabanından genlikten fazla uzaklaşmamalı');
  check(base[0].x === 640 && base[0].y === 420, '[SİS] Harita verisindeki taban sis konumu değişmemeli');
  const snapFogs = fSim.getStateSnapshot().fogs;
  check(Array.isArray(snapFogs) && snapFogs.length === base.length && Math.abs(snapFogs[0].x - fSim.fogs[0].x) <= 1, '[SİS] Anlık görüntü sislerin anlık konumunu taşımalı');
  // Siste olma, sisin anlık konumuna göre hesaplanır
  const p1 = fSim.players.find(p => p.id === 'p1');
  const fog0 = fSim.fogs[0];
  p1.x = fog0.x; p1.y = fog0.y; p1.vx = 0; p1.vy = 0; p1.submerged = false;
  fSim.step(0.02);
  check(p1.inFog === true, '[SİS] Sisin anlık konumundaki oyuncu siste sayılmalı');
  check(startOn('akinti_koyu').getStateSnapshot().fogs === null, '[SİS] Sürüklenmeyen haritada anlık görüntü sis listesi taşımamalı');
}

// 2c-4. 🌗 Gelgit (Akıntı Koyu): akıntılar dönüşümlü ters akar
{
  const tIdx = SEA_MAPS.findIndex(m => m.id === 'akinti_koyu');
  check(SEA_MAPS.filter(m => m.tide).map(m => m.id).join() === 'akinti_koyu', "[GELGİT] Gelgit yalnız Akıntı Koyu'nda olmalı");
  const tSim2 = new GameSim();
  tSim2.addHuman('p1', 'A');
  tSim2.addHuman('p2', 'B');
  tSim2.switchTeam('p2');
  tSim2.updateSettings({ mode: 'ffa', mapMode: String(tIdx), eventMode: 'off', lives: 3 });
  tSim2.startMatch();
  tSim2.setPlayerItems('p1', ['electric_net', 'kelp_trail'], true);
  tSim2.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
  for (let i = 0; i < 125; i++) tSim2.step(0.05);
  const cfg = tSim2.currentMap.tide;
  const mid = tSim2.currentMap.currents[0]; // orta şerit: doğuya akar
  check(tSim2.phase === 'playing' && tSim2.tideSign === 1 && tSim2._currentsOf(tSim2.currentMap)[0].dirX === mid.dirX, '[GELGİT] Tur, haritadaki akıntı yönüyle başlamalı');
  const p1 = tSim2.players.find(p => p.id === 'p1');
  const drift = () => {
    p1.alive = true; p1.hp = p1.maxHp; p1.breath = p1.maxBreath; p1.submerged = false; p1.stunTimer = 0;
    p1.x = mid.x + mid.w / 2; p1.y = mid.y + mid.h / 2; p1.vx = 0; p1.vy = 0;
    const x0 = p1.x;
    for (let i = 0; i < 6; i++) tSim2.step(0.05);
    return p1.x - x0;
  };
  tSim2.tideTimer = 99;
  check(drift() * mid.dirX > 5, '[GELGİT] Dönmeden önce akıntı haritadaki yönde itmeli');
  // Uyarı → dönüş
  tSim2.tideTimer = cfg.warn - 0.01;
  tSim2.step(0.02);
  check(tSim2.tideWarned === true && tSim2.tideSign === 1, '[GELGİT] Dönüşten önce uyarı verilmeli');
  tSim2.tideTimer = 0.01;
  tSim2.step(0.02);
  check(tSim2.tideSign === -1 && !tSim2.tideWarned && Math.abs(tSim2.tideTimer - cfg.every) < 0.1, '[GELGİT] Sayaç bitince akıntılar ters dönmeli ve sayaç kurulmalı');
  check(tSim2.getStateSnapshot().tide?.sign === -1, '[GELGİT] Anlık görüntü gelgit yönünü taşımalı');
  check(tSim2.currentMap.currents[0].dirX === mid.dirX, '[GELGİT] Harita verisi değişmemeli');
  tSim2.tideTimer = 99;
  check(drift() * mid.dirX < -5, '[GELGİT] Dönünce akıntı ters yönde itmeli');
  // İstemci tahmini aynalar
  const ctxT = { map: tSim2.currentMap, ch: CHARACTERS[0], lobby: false, fly: false, breakables: [] };
  const runT = (tideSign) => {
    const s = { x: mid.x + mid.w / 2, y: mid.y + mid.h / 2, vx: 0, vy: 0, glide: 0, ms: 200 };
    for (let i = 0; i < 20; i++) integrateMove(s, 0, 0, 1 / 60, { ...ctxT, tideSign });
    return (s.x - (mid.x + mid.w / 2)) * mid.dirX;
  };
  check(runT(1) > 1 && runT(-1) < -1, '[GELGİT] Tahmin, gelgit yönüne göre akıntıyı çevirmeli');
  // Borasız/gelgitsiz haritada gelgit yok
  check(startOnPlain().getStateSnapshot().tide === null, '[GELGİT] Gelgitsiz haritada anlık görüntü gelgit taşımamalı');
  function startOnPlain() {
    const s = new GameSim();
    s.addHuman('p1', 'A'); s.addHuman('p2', 'B'); s.switchTeam('p2');
    s.updateSettings({ mode: 'ffa', mapMode: String(SEA_MAPS.findIndex(m => !m.tide)), eventMode: 'off', lives: 3 });
    s.startMatch();
    s.setPlayerItems('p1', ['electric_net', 'kelp_trail'], true);
    s.setPlayerItems('p2', ['mirror_shield', 'kelp_trail'], true);
    for (let i = 0; i < 125; i++) s.step(0.05);
    return s;
  }
}

// 2d. ⚔️ 4 Yakın Dövüş (Melee) Silahı doğrulama (Pala parry, Mızrak dalgıç, Kürek fıçı şutu, Hançer pusu kritiği)
{
  const mSim = new GameSim();
  mSim.addHuman('p1', 'Melee1');
  mSim.addHuman('p2', 'Melee2');
  mSim.switchTeam('p2');
  mSim.updateSettings({ mode: 'ffa', mapMode: '0', eventMode: 'off', lives: 2, barrels: true });
  mSim.startMatch();
  mSim.setPlayerItems('p1', ['cutlass', 'trident'], true);
  mSim.setPlayerItems('p2', ['heavy_oar', 'coral_dagger'], true);
  for (let i = 0; i < 125; i++) mSim.step(0.05);

  const p1 = mSim.players.find(p => p.id === 'p1');
  const p2 = mSim.players.find(p => p.id === 'p2');
  p1.x = 260; p1.y = 350; p1.vx = 0; p1.vy = 0; p1.submerged = false;
  p2.x = 345; p2.y = 350; p2.vx = 0; p2.vy = 0; p2.submerged = false;

  // 1) Cutlass slices incoming enemy projectile + hits enemy + stays at 99 uses with short CD
  mSim.projectiles.push({ id: 7777, kind: 'bullet', team: p2.team, ownerId: p2.id, x: 305, y: 350, vx: -500, vy: 0, r: 8, dist: 0, maxDist: 500, damage: 40 });
  const p2Before = p2.hp + p2.breath;
  mSim.triggerItem('p1', 0, 0);
  check(!mSim.projectiles.some(pr => pr.id === 7777), '[MELEE:cutlass] Korsan Palası havadaki düşman mermisini kesmeli!');
  check(p2.hp + p2.breath < p2Before, '[MELEE:cutlass] Korsan Palası menzildeki rakibe hasar vermeli!');
  check(p1.items[0].usesLeft === 99 && p1.items[0].cd > 2, '[MELEE:cutlass] Melee silah tükenmemeli ve kısa bekleme süresine girmeli!');

  // 2) Trident hits submerged enemy and forces them to surface!
  p2.x = 375; p2.y = 350; p2.submerged = true; p2.breath = 70;
  const p2SubBefore = p2.hp + p2.breath;
  mSim.triggerItem('p1', 1, 0);
  check(!p2.submerged && p2.hp + p2.breath < p2SubBefore, '[MELEE:trident] Poseidon Mızrağı su altındaki dalgıcı vurup yüzeye çıkarmalı!');

  // 3) Heavy Oar launches powder barrel at high speed + huge knockback!
  p1.x = 260; p1.y = 350; p1.vx = 0; p1.vy = 0;
  p2.x = 335; p2.y = 350; p2.vx = 0; p2.vy = 0; p2.submerged = false; p2.stunTimer = 0;
  mSim.barrels = [{ id: 8889, x: 280, y: 350, vx: 0, vy: 0, r: 19, hp: 30, maxHp: 30 }];
  mSim.triggerItem('p2', 0, Math.PI);
  check(mSim.barrels[0].vx < -600 && p1.vx < -400, '[MELEE:heavy_oar] Dev Kürek fıçıyı şutlamalı ve rakibi sert savurmalı!');

  // 4) Coral Dagger deals ambush crit (+50%) from fog/ink!
  p1.x = 260; p1.y = 350; p1.vx = 0; p1.vy = 0; p1.hp = p1.maxHp; p1.breath = p1.maxBreath; p1.firstHitUsed = true;
  p2.x = 320; p2.y = 350; p2.vx = 0; p2.vy = 0; p2.inFog = true; p2.stunTimer = 0;
  const p1CritBefore = p1.hp + p1.breath;
  mSim.triggerItem('p2', 1, Math.PI);
  check(p1CritBefore - (p1.hp + p1.breath) >= 40, '[MELEE:coral_dagger] Dalgıç Hançeri sisten pusu kritiği (+%50) vurmalı!');
}

// 2e. 🏝️ Serbest Gezinmeli Lobi (Isınma Koyu + Plaj Topu) doğrulama
{
  const lSim = new GameSim();
  lSim.addHuman('h1', 'Host');
  lSim.addHuman('h2', 'Misafir');
  lSim.switchTeam('h2');
  lSim.step(0.05);
  check(lSim.phase === 'lobby' && lSim.players.length === 2 && lSim.mapIndex === 3, '[LOBBY_ROAM] Lobide oyuncular Mercan Plajında canlı doğmalı!');

  // Live char switch updates swimmer immediately without losing position
  const p1 = lSim.players.find(p => p.id === 'h1');
  const p2 = lSim.players.find(p => p.id === 'h2');
  lSim.pickCharacter('h1', 'ahtapot');
  lSim.step(0.05);
  check(p1.charId === 'ahtapot', '[LOBBY_ROAM] Lobide çar değişimi anında sudaki karaktere yansımalı!');

  // Harmless knockback (0 damage!)
  p1.x = 760; p1.y = 465; p2.x = 810; p2.y = 465;
  const p2Hp = p2.hp;
  lSim.triggerItem('h1', 0, 0); // Heavy Oar whack!
  check(p2.hp === p2Hp && p2.alive && p2.vx > 200, '[LOBBY_ROAM] Lobide vuruşlar hasarsız ama itmeli olmalı!');

  // Beach ball shot & goal scoring!
  lSim.lobbyBall.x = 1430; lSim.lobbyBall.y = 465; lSim.lobbyBall.vx = 400; lSim.lobbyBall.vy = 0;
  lSim.step(0.08);
  check(lSim.lobbyGoals.A === 1 && Math.abs(lSim.lobbyBall.x - 800) < 5, '[LOBBY_ROAM] Plaj topu Doğu kalesine girince Takım A golü sayılmalı ve top merkeze dönmeli!');

  // Kalenin arkasından / yanından gol olmamalı!
  for (const p of lSim.players) { p.x = 800; p.y = 200; }
  lSim.lobbyBall.x = 50; lSim.lobbyBall.y = 465; lSim.lobbyBall.vx = 500; lSim.lobbyBall.vy = 0;
  for (let i = 0; i < 30; i++) lSim.step(1 / 60);
  check(lSim.lobbyGoals.B === 0 && lSim.lobbyBall.x < 87, '[LOBBY_ROAM] Batı kalesinin arkasından gelen top ağdan sekmeli, gol sayılmamalı!');
  lSim.lobbyBall.x = 1480; lSim.lobbyBall.y = 300; lSim.lobbyBall.vx = 0; lSim.lobbyBall.vy = 500;
  for (let i = 0; i < 30; i++) lSim.step(1 / 60);
  check(lSim.lobbyGoals.A === 1 && lSim.lobbyBall.y < 377, '[LOBBY_ROAM] Doğu kalesinin yanından gelen top yan ağdan sekmeli, gol sayılmamalı!');
  lSim.lobbyBall.x = 300; lSim.lobbyBall.y = 465; lSim.lobbyBall.vx = -500; lSim.lobbyBall.vy = 0;
  for (let i = 0; i < 30; i++) lSim.step(1 / 60);
  check(lSim.lobbyGoals.B === 1, '[LOBBY_ROAM] Batı kalesine önden giren top Takım B golü sayılmalı!');

  // 🎯 v10.8: Hedef Kuklası + 24 İtem Deneme (setLobbyItem)
  check(lSim.setLobbyItem('h1', 0, 'harpoon_cannon') === true && p1.items[0].id === 'harpoon_cannon', '[LOBBY_DUMMY] Lobide 24 itemden biri slota takılabilmeli!');
  p1.x = 700; p1.y = 335; p1.vx = 0; p1.vy = 0;
  const dmHpBefore = lSim.lobbyDummy.hp;
  lSim.triggerItem('h1', 0, 0);
  for (let i = 0; i < 20; i++) lSim.step(0.02);
  check(lSim.lobbyDummy.hp < dmHpBefore, '[LOBBY_DUMMY] Lobide ateşlenen Zıpkın Hedef Kuklasına hasar vurmalı!');
  check(lSim.getStateSnapshot().lobbyDummy?.maxHp === 200, '[LOBBY_DUMMY] Snapshot lobbyDummy içermeli!');
}

// 2f. 🧊 v10.8: Buzul Boğazı (7. harita), Sürpriz 2 İtem (randomItems) ve Ölüm Özeti (deathRecap) doğrulama
{
  // Sürpriz 2 İtem + Skill Tree kapalı → draft direkt atlanıp introya geçmeli ve herkesin 2 rastgele itemi olmalı!
  const rSim = new GameSim();
  rSim.addHuman('r1', 'Rastgele1');
  rSim.updateSettings({ mode: '1v1', mapMode: '6', randomItems: true, skillTree: false, eventMode: 'off' });
  rSim.fillEmptyWithBots();
  rSim.startMatch();
  check(rSim.mapIndex === 6 && rSim.currentMap.id === 'buzul_bogazi', '[V10.8] 7. harita buzul_bogazi seçilebilmeli!');
  check(rSim.phase === 'intro' && rSim.players.every(p => p.items.length === 2), `[V10.8] Sürpriz 2 İtem (Skill Tree kapalı) direkt introya geçmeli ve 2 item dağıtmalı (phase=${rSim.phase})!`);

  // Death Recap: oyuncu batınca killer ve son vuruşlar deathRecap içinde snapshot'a girmeli
  for (let i = 0; i < 120 && rSim.phase !== 'playing'; i++) rSim.step(0.05);
  const target = rSim.players[0];
  const attacker = rSim.players[1];
  target.breath = 0;
  target.hp = 15;
  rSim._applyDamage(target, 60, attacker.id, 0, 0, 'Zıpkın Topu');
  const snap = rSim.getStateSnapshot();
  const deadSnap = snap.players.find(p => p.id === target.id);
  check(!deadSnap.alive && deadSnap.deathRecap?.killer === attacker.name && deadSnap.deathRecap.hits.length >= 1, '[V10.8] Batan oyuncunun snapshotında deathRecap (killer + hits) olmalı!');

  // 🧊 v10.9: Buzul Boğazı özel mekanikleri (Kaygan buz drift + dalış engeli + soğuk su nefes + patlayan kristal buz)
  const bSim = new GameSim();
  bSim.addHuman('b1', 'Buzul1');
  bSim.updateSettings({ mode: '1v1', mapMode: '6', randomItems: true, skillTree: false, eventMode: 'off' });
  bSim.fillEmptyWithBots();
  bSim.startMatch();
  for (let i = 0; i < 120 && bSim.phase !== 'playing'; i++) bSim.step(0.05);
  const bp = bSim.players[0];
  const sheet = bSim.currentMap.iceSheets[0];
  bp.x = sheet.x; bp.y = sheet.y; bp.submerged = false; bp.breath = bp.maxBreath;
  bSim.step(0.05);
  check(bp.onIce === true, '[V10.9] Kaygan buz tabakasındayken onIce true olmalı!');
  bSim.toggleDive(bp.id);
  check(!bp.submerged, '[V10.9] Buz tabakası üstünde SHIFT ile dalış engellenmeli!');

  // Açık buzlu suda dalış nefesi normal sudan %30 hızlı tükenmeli (~28.6/sn)
  bp.x = 200; bp.y = 200; bp.onIce = false; bp.diveCd = 0; bp.breath = 70;
  bSim.toggleDive(bp.id);
  bSim.step(0.5);
  check(bp.submerged && bp.breath < 57, `[V10.9] Buzul suyunda dalış nefesi %30 hızlı tükenmeli (kalan: ${bp.breath.toFixed(1)})!`);

  // Patlayan kristal buzdağı yakındaki oyuncuyu yavaşlatıp hasar vermeli!
  bp.submerged = false; bp.slowTimer = 0; bp.hp = bp.maxHp; bp.breath = bp.maxBreath;
  const iceBr = bSim.breakables.find(b => b.ice);
  check(Boolean(iceBr), '[V10.9] Buzul Boğazında ice=true kırılabilir buzdağları olmalı!');
  if (iceBr) {
    bp.x = iceBr.x + 80; bp.y = iceBr.y;
    const beforeTotal = bp.hp + bp.breath;
    bSim._damageBreakable(iceBr, 100);
    check(bp.slowTimer > 1.0 && (bp.hp + bp.breath) < beforeTotal, '[V10.9] Patlayan kristal buzdağı yakındaki oyuncuyu dondurup hasar vermeli!');
  }

  // 🎥 v11.0: Sadece Gerçek 3D (forceTps) ayarı snapshot'a aktarılmalı
  const tpsSim = new GameSim();
  tpsSim.addHuman('t1', 'Tps1');
  tpsSim.updateSettings({ forceTps: true });
  check(tpsSim.settings.forceTps === true && tpsSim.getStateSnapshot().forceTps === true, '[V11.0] forceTps ayarı sim ve snapshot içinde korunmalı!');

  // 🏘️ v12.0: 8. Harita Korsan Limanı + Amfibi Kara/İskele Mekaniği (onLand koşu + dalış engeli + suya atlama)
  const kSim = new GameSim();
  kSim.addHuman('k1', 'Liman1');
  kSim.updateSettings({ mode: '1v1', mapMode: '7', randomItems: true, skillTree: false, eventMode: 'off' });
  kSim.fillEmptyWithBots();
  kSim.startMatch();
  for (let i = 0; i < 120 && kSim.phase !== 'playing'; i++) kSim.step(0.05);
  check(kSim.currentMap.id === 'korsan_limani' && kSim.currentMap.lands.length >= 5, '[V12.0] 8. harita korsan_limani yürünebilir kara/iskelelerle açılmalı!');
  const kp = kSim.players[0];
  kp.x = 150; kp.y = 320; kp.submerged = false; kp.breath = kp.maxBreath; // Batı taş rıhtımda!
  kSim.step(0.05);
  check(kp.onLand === true && kSim.getStateSnapshot().players.find(p => p.id === kp.id)?.onLand === true, '[V12.0] Taş rıhtım/iskelede onLand true olmalı!');
  kSim.toggleDive(kp.id);
  check(!kp.submerged, '[V12.0] Karada/iskelede SHIFT ile dalış engellenmeli!');
  kp.x = 520; kp.y = 385; // Derin yüzme kanalına atla!
  kSim.step(0.05);
  check(!kp.onLand, '[V12.0] Suya atlayınca onLand false olup yüzmeye geçmeli!');
  kSim.toggleDive(kp.id);
  check(kp.submerged === true, '[V12.0] Liman yüzme kanalında SHIFT ile suya dalınabilmeli!');

  // 🏖️ v12.0.1: Bekleme lobisinde (Mercan Plajı) kumsala çıkılabilmeli!
  const beachLobby = new GameSim();
  beachLobby.addHuman('b1', 'Plajci');
  beachLobby.step(0.05);
  const bpL = beachLobby.players[0];
  bpL.x = 800; bpL.y = 110;
  beachLobby.step(0.05);
  check(bpL.y < beachLobby.currentMap.beach.sandY && bpL.onLand === true, '[V12.0.1] Lobide altın plaj kumsalına çıkılıp koşulabilmeli!');
}

// 🪙 Uzatma turu adaleti: avcı takımı yazı-tura ile seçilmeli (eskiden 5. tur hep Takım A'ya avcılık veriyordu)
for (const mode of ['2v2', '1v1']) {
  let aHunter = 0;
  const TRIALS = 400;
  for (let t = 0; t < TRIALS; t++) {
    const s = new GameSim();
    s.addHuman('h1', 'AGA');
    s.updateSettings({ mode, totalRounds: 4 });
    s.fillEmptyWithBots();
    s.startMatch();
    s.round = 4;
    s.scores = { A: 2, B: 2 };
    s.phase = 'round_end';
    s._advanceAfterRound();
    const ht = s.getHunterTeam();
    if (ht === 'A') aHunter++;
    if (t === 0) {
      check(s.round === 5 && s.totalRounds === 5, `[UZATMA:${mode}] 2-2 beraberlikte 5. tur açılmalı!`);
      check(s.getLobbySnapshot().hunterTeam === ht, `[UZATMA:${mode}] Lobby snapshot'ındaki hunterTeam host'un rolüyle aynı olmalı!`);
      const hunterSlots = s.getActiveSlots(true).filter(sl => s.getTeamRole(sl.team) === 'hunter');
      check(hunterSlots.length > 0 && hunterSlots.every(sl => sl.team === ht), `[UZATMA:${mode}] Avcı slotları yazı-turada çıkan takımda olmalı!`);
    }
  }
  const share = aHunter / TRIALS;
  check(share > 0.38 && share < 0.62, `[UZATMA:${mode}] Uzatmada Takım A avcılık oranı ~%50 olmalı, bulunan: %${(share * 100).toFixed(1)}`);
}
{
  // Normal turlarda roller hâlâ sırayla değişmeli
  const s = new GameSim();
  s.addHuman('h1', 'AGA');
  s.fillEmptyWithBots();
  s.startMatch();
  const seq = [1, 2, 3, 4].map(r => { s.round = r; return s.getHunterTeam(); }).join('');
  check(seq === 'ABAB', `[ROLLER] 1-4. turlarda avcı sırası ABAB olmalı, bulunan: ${seq}`);
}

// 🗺️ 'Sırayla' harita modu: her maçta karışık sıra, 4 turluk maçlarda da 6 haritanın hepsi gelmeli
{
  const seen = new Array(SEA_MAPS.length).fill(0);
  for (let t = 0; t < 300; t++) {
    const s = new GameSim();
    s.addHuman('h1', 'AGA');
    s.updateSettings({ mapMode: 'rotate', totalRounds: 4 });
    s.fillEmptyWithBots();
    s.startMatch();
    const order = [...s.mapOrder].sort((a, b) => a - b).join(',');
    if (t === 0) check(order === SEA_MAPS.map((_, i) => i).join(','), '[HARİTA DÖNGÜSÜ] mapOrder tüm haritaların bir permütasyonu olmalı!');
    const used = new Set();
    for (let r = 1; r <= 4; r++) {
      s.round = r;
      s.startDraft();
      used.add(s.mapIndex);
      seen[s.mapIndex]++;
    }
    if (t === 0) check(used.size === 4, '[HARİTA DÖNGÜSÜ] 4 turluk maçta aynı harita tekrar etmemeli!');
  }
  const minSeen = Math.min(...seen);
  check(minSeen > (300 * 4 / SEA_MAPS.length) * 0.8, `[HARİTA DÖNGÜSÜ] 300 maçta her harita 1-4. turlarda yeterince gelmeli (en az: ${minSeen}, dağılım: ${seen.join('/')})`);
  const fixed = new GameSim();
  fixed.addHuman('h1', 'AGA');
  fixed.updateSettings({ mapMode: '2' });
  fixed.fillEmptyWithBots();
  fixed.startMatch();
  check(fixed.mapIndex === 2, '[HARİTA DÖNGÜSÜ] Sabit harita seçimi bozulmamalı!');
}

// 🤖 Bot zorluğu ayarı: varsayılan Normal, sadece geçerli değerler, lobi anlık görüntüsünde görünür
{
  const s = new GameSim();
  s.addHuman('h1', 'AGA');
  check(s.settings.botLevel === 'normal', '[BOT ZORLUĞU] Varsayılan bot zorluğu Normal olmalı!');
  s.updateSettings({ botLevel: 'hard' });
  check(s.settings.botLevel === 'hard', '[BOT ZORLUĞU] Zor seviyesi seçilebilmeli!');
  s.updateSettings({ botLevel: 'imkansiz' });
  check(s.settings.botLevel === 'hard', '[BOT ZORLUĞU] Geçersiz değer ayarı bozmamalı!');
  check(s.getLobbySnapshot().settings.botLevel === 'hard', '[BOT ZORLUĞU] Lobi anlık görüntüsü bot zorluğunu taşımalı!');
  s.fillEmptyWithBots();
  s.startMatch();
  s.updateSettings({ botLevel: 'easy' });
  check(s.settings.botLevel === 'hard', '[BOT ZORLUĞU] Maç başladıktan sonra bot zorluğu değiştirilememeli!');
}

// 🤖 Bot zekâsı: botlar eskiden hiç kullanmadığı 4 itemi kullanmalı, Normal'de av tarafı makul oranda kazanabilmeli,
// zorluk seviyeleri sıralı olmalı (Kolay botlara karşı av, Zor'a göre daha çok kazanır)
{
  const runBots = (level, mode, matches) => {
    const used = {};
    let rounds = 0;
    let preyWins = 0;
    let stuck = 0;
    for (let m = 0; m < matches; m++) {
      const s = new GameSim((ev) => {
        if (ev.type !== 'phase' || ev.phase !== 'round_end') return;
        rounds++;
        if (s.roundWinnerRole === 'prey') preyWins++;
      });
      s.updateSettings({ mode, botLevel: level });
      s.fillEmptyWithBots();
      s.startMatch();
      const orig = s.triggerItem.bind(s);
      s.triggerItem = (id, idx, a) => {
        const it = s.players.find(p => p.id === id)?.items[idx];
        const before = it ? `${it.usesLeft}|${it.cd}` : '';
        const r = orig(id, idx, a);
        if (it && `${it.usesLeft}|${it.cd}` !== before) used[it.id] = (used[it.id] || 0) + 1;
        return r;
      };
      let steps = 0;
      while (s.phase !== 'match_end' && steps < 60000) { s.step(0.05); steps++; }
      if (s.phase !== 'match_end') stuck++;
    }
    return { used, rounds, preyRate: rounds ? preyWins / rounds : 0, stuck };
  };
  const normal = runBots('normal', '1v1', 45);
  for (const id of ['electric_net', 'gravity_bomb', 'mirror_shield', 'kelp_trail']) {
    check((normal.used[id] || 0) > 0, `[BOT ZEKÂSI] Botlar '${id}' itemini hiç kullanmadı!`);
  }
  check(normal.stuck === 0, `[BOT ZEKÂSI] Normal bot maçlarında ${normal.stuck} maç takıldı!`);
  check(normal.preyRate > 0.15 && normal.preyRate < 0.7, `[BOT ZEKÂSI] Normal 1v1'de av kazanma oranı makul olmalı (bulunan: %${(normal.preyRate * 100).toFixed(1)})`);
  const easy = runBots('easy', '1v1', 45);
  const hard = runBots('hard', '1v1', 45);
  check(easy.stuck === 0 && hard.stuck === 0, '[BOT ZEKÂSI] Kolay/Zor bot maçları takılmamalı!');
  check(easy.preyRate > hard.preyRate, `[BOT ZEKÂSI] Kolay avcılara karşı av, Zor'a göre daha çok kazanmalı (Kolay %${(easy.preyRate * 100).toFixed(1)} · Zor %${(hard.preyRate * 100).toFixed(1)})`);
}

// ============================================================
// 3. 80 TAM MAÇLIK KAOS / STRES SİMÜLASYONU (HEADLESS FUZZ)
// ============================================================
console.log('=== 3/4: 80 Tam Maçlık Kaos & Stres Simülasyonu ===');

const MODES = ['2v2', '1v1', 'ffa', 'crown', 'raid'];
const LIVES_OPTS = [1, 2, 3];
const DUR_OPTS = [45, 60, 85, 120, 180];
let totalMatchesDone = 0;
let totalRoundsDone = 0;
let totalTicks = 0;
let chaosErrors = 0;
const MAX_CHAOS_ERRS = 20;

function recordChaosErr(msg) {
  if (chaosErrors < MAX_CHAOS_ERRS) failures.push(msg);
  chaosErrors++;
}

for (let m = 0; m < 80; m++) {
  const mode = MODES[m % MODES.length];
  const mapIdx = m % SEA_MAPS.length;
  const lives = LIVES_OPTS[m % LIVES_OPTS.length];
  const dur = DUR_OPTS[m % DUR_OPTS.length];
  const evDef = ROUND_EVENTS[m % ROUND_EVENTS.length];

  try {
    const sim = new GameSim();
    sim.addHuman('h1', 'AGA');
    if (m % 2 === 0) {
      sim.addHuman('h2', 'Arkadas');
      if (mode === '2v2' || mode === '1v1' || mode === 'raid') sim.switchTeam('h2');
    }
    const bigSolo = (mode === 'ffa' || mode === 'crown') && m % 8 >= 4; // 👥 5-6 kişilik FFA/Taç maçları
    if (bigSolo) sim.updateSettings({ mode });
    if (bigSolo) for (const id of ['h3', 'h4', 'h5', ...(m % 16 >= 8 ? ['h6'] : [])]) sim.addHuman(id, id);
    // 👥 v12.9: 5 kişilik takım lobisi kendiliğinden 3v3 olur (eksik tarafa bot)
    const bigTeam = (mode === '2v2' || mode === 'raid') && m % 8 >= 4;
    if (bigTeam) { sim.updateSettings({ mode }); for (const id of ['h3', 'h4', 'h5']) sim.addHuman(id, id); }
    sim.updateSettings({
      mode,
      mapMode: String(mapIdx),
      lives,
      roundDuration: dur,
      totalRounds: 2,
      skillTree: m % 3 !== 0,
      roundEvents: true,
      firearmMode: m % 4 === 0 ? 'long_cd' : 'single',
      powerups: true,
      barrels: true,
      storm: true,
      rescue: true
    });
    sim.fillEmptyWithBots();
    sim.startMatch();
    if (bigTeam && sim._humanCount() > 4) check(sim.settings.teamSize === 3 && sim.getActiveSlots(true).length === 6, `[KAOS m=${m}] 5 kişilik ${mode} lobisi 3v3 olmalı`);

    let ticks = 0;
    let lastRound = 0;
    let disconnectedOnce = false;
    const maxMatchTicks = 28000; // ~1400s simülasyon süresi tavanı (6 kişi FFA 180s uzatmaları dahil) -> sonsuz döngü tespiti!

    while (sim.phase !== 'match_end' && ticks < maxMatchTicks) {
      ticks++;
      totalTicks++;

      if (sim.phase === 'draft') {
        if (sim.round !== lastRound) {
          lastRound = sim.round;
          sim.roundEvent = evDef.id;
        }
        // İnsan oyuncular rastgele yetenek & 2 item seçip onaylasın
        for (const s of sim.getActiveSlots(true)) {
          if (s.id && !s.isBot && !s.readyItems) {
            if (s.skillPoints > 0) {
              const avail = Object.values(SKILL_NODE_MAP).filter(n => !s.skills.includes(n.id) && (!n.prereq || s.skills.includes(n.prereq)));
              if (avail.length > 0) sim.unlockSkill(s.id, avail[Math.floor(Math.random() * avail.length)].id);
            }
            const role = sim.getTeamRole(s.team);
            sim.setPlayerItems(s.id, sim._botPickItems(role), true);
          }
        }
      } else if (sim.phase === 'playing') {
        // Rastgele insan girdileri + dalış + space + item + emote + rastgele kopma!
        for (const p of sim.players) {
          if (!p.isBot && p.alive) {
            if (ticks % 12 === 0) {
              sim.setInput(p.id, {
                mx: (Math.random() - 0.5) * 2,
                my: (Math.random() - 0.5) * 2,
                aim: Math.random() * Math.PI * 2
              });
            }
            if (ticks % 23 === 0) sim.triggerItem(p.id, Math.random() < 0.5 ? 0 : 1, Math.random() * Math.PI * 2);
            if (ticks % 31 === 0) sim.triggerSpace(p.id, Math.random() * Math.PI * 2);
            if (ticks % 47 === 0) sim.toggleDive(p.id);
            if (ticks % 89 === 0) sim.triggerEmote(p.id, ticks % 4);
          }
        }
        // Her 10. maçta ortada bir insan oyuncuyu düşür (bot dönüşümünü stres test et!)
        if (m % 10 === 5 && !disconnectedOnce && ticks === 300) {
          disconnectedOnce = true;
          sim.removeHuman('h2');
        }
      }

      sim.step(0.05);

      if (sim.phase === 'round_end' && ticks % 20 === 0) {
        totalRoundsDone++;
      }

      // Her 25 karede katı değişmez (invariant) denetimi!
      if (ticks % 25 === 0) {
        const map = sim.currentMap;
        const minY = 0;
        for (const p of sim.players) {
          if (!isNum(p.x) || !isNum(p.y) || !isNum(p.vx) || !isNum(p.vy) || !isNum(p.hp) || !isNum(p.breath)) {
            recordChaosErr(`[KAOS m=${m} ${mode}/${map.id}] Oyuncu NaN: ${p.name}`);
          }
          if (p.alive && (p.x < 0 || p.x > WORLD_W || p.y < minY - 4 || p.y > WORLD_H + 4)) {
            recordChaosErr(`[KAOS m=${m} ${mode}/${map.id}] Oyuncu sınır/kumsal dışında: (${p.x.toFixed(1)}, ${p.y.toFixed(1)}) minY=${minY}`);
          }
        }
        for (const pr of sim.projectiles) {
          if (!isNum(pr.x) || !isNum(pr.y) || !isNum(pr.vx) || !isNum(pr.vy)) {
            recordChaosErr(`[KAOS m=${m}] Mermi NaN!`);
          }
        }
        if (sim.crown && (!isNum(sim.crown.x) || !isNum(sim.crown.y))) {
          recordChaosErr(`[KAOS m=${m}] Altın Taç NaN!`);
        }
        if (sim.crown && !sim.crown.holderId && sim._hitsObstacle(sim.crown.x, sim.crown.y, 10, map)) {
          recordChaosErr(`[KAOS m=${m} ${map.id}] Düşen Altın Taç engelin içinde kaldı! (${sim.crown.x.toFixed(1)}, ${sim.crown.y.toFixed(1)})`);
        }
        if (sim.kraken && (!isNum(sim.kraken.x) || !isNum(sim.kraken.y) || !isNum(sim.kraken.hp))) {
          recordChaosErr(`[KAOS m=${m}] Kraken NaN!`);
        }
      }
    }

    check(sim.phase === 'match_end', `[KAOS m=${m} ${mode}/${SEA_MAPS[mapIdx].id}/lives=${lives}/ev=${evDef.id}] Maç bitmedi (takılı kaldı! phase=${sim.phase}, round=${sim.round})`);
    // 📈 Seviye/görev sistemi için yeni maç istatistikleri
    for (const ms of Object.values(sim.matchStats)) {
      if (!isNum(ms.roundsWon) || !isNum(ms.preySurvived) || ms.preySurvived > ms.survived || ms.roundsWon > sim.round) {
        recordChaosErr(`[KAOS m=${m} ${mode}] Maç istatistiği hatalı: ${ms.name} roundsWon=${ms.roundsWon} preySurvived=${ms.preySurvived} survived=${ms.survived}`);
      }
    }
    // Snapshot serileştirme + Rematch + backToLobby stres testi
    JSON.stringify(sim.getStateSnapshot());
    JSON.stringify(sim.getLobbySnapshot());
    if (m % 5 === 0) {
      sim.startMatch(); // Rematch
      sim.step(0.05);
      sim.backToLobby();
      check(sim.phase === 'lobby' && sim.kraken === null && sim.crown === null, `[KAOS m=${m}] backToLobby temizlenmedi!`);
    }
    totalMatchesDone++;
  } catch (err) {
    recordChaosErr(`[KAOS m=${m} ${mode}/map=${mapIdx}/ev=${evDef.id}] Çöktü: ${err.stack || err.message}`);
  }
}

// ============================================================
// 4. RENDERER DUMAN TESTİ (6 HARİTA × 6 ÇAR × KRAKEN × TAÇ × FENER)
// ============================================================
console.log('=== 4/4: Renderer Duman Testi (Tüm Haritalar & Efektler) ===');

try {
  globalThis.window = { devicePixelRatio: 1, innerWidth: 1920, innerHeight: 1080 };
  const noop = () => {};
  const fakeGrad = { addColorStop: noop };
  const fakeCtx = new Proxy({}, {
    get(_, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => fakeGrad;
      if (prop === 'globalAlpha') return 1;
      return noop;
    },
    set() { return true; }
  });
  const fakeCanvas = { getContext: () => fakeCtx, clientWidth: 1920, clientHeight: 1080, width: 1920, height: 1080 };
  const renderer = new SeaRenderer(fakeCanvas);

  for (let mi = 0; mi < SEA_MAPS.length; mi++) {
    const sim = new GameSim();
    sim.addHuman('h1', 'AGA');
    sim.updateSettings({ mode: mi === 0 ? 'crown' : '2v2', mapMode: String(mi), lives: 3 });
    sim.fillEmptyWithBots();
    sim.startMatch();
    sim.roundEvent = mi === 1 ? 'kraken_uyanisi' : 'gece_sisi';
    sim.setPlayerItems('h1', ['harpoon_cannon', 'electric_net'], true);
    for (let i = 0; i < 85; i++) sim.step(0.05);
    if (sim.roundEvent === 'kraken_uyanisi') { sim.krakenSpawnTimer = 0.01; sim.step(0.05); }
    const snap = sim.getStateSnapshot();
    renderer.render(snap, 'h1', 0.016, 0.5, { x: snap.players[0].x, y: snap.players[0].y, vx: 0, vy: 0, round: 1 });
    checksPassed++;
  }
  // 🚀 v12.5: Uçan oyuncu + uçuş mermisi 2D yedek renderer'da çökmeden çizilmeli
  {
    const fsim = new GameSim();
    fsim.addHuman('h1', 'AGA');
    fsim.updateSettings({ mode: '2v2', mapMode: '0', randomItems: true, skillTree: false, eventMode: 'off' });
    fsim.fillEmptyWithBots();
    fsim.startMatch();
    for (let i = 0; i < 200 && fsim.phase !== 'playing'; i++) fsim.step(0.05);
    const fme = fsim.players.find(p => p.id === 'h1');
    fsim._startFlight(fme);
    fsim.setInput('h1', { mx: 0, my: 0, aim: 0, fh: 1 });
    for (let i = 0; i < 20; i++) fsim.step(1 / 60);
    const fsnap = fsim.getStateSnapshot();
    check(fsnap.players.find(p => p.id === 'h1').fly > 0 && fsnap.projectiles.some(pr => pr.kind === 'flybullet'), '[RENDERER] Uçuş snapshotı uçan oyuncu ve uçuş mermisi taşımalı');
    renderer.render(fsnap, 'h1', 0.016, 0, { x: fme.x, y: fme.y, vx: 0, vy: 0, round: 1 });
    checksPassed++;
  }
  // 💰 v12.8: Sandık Baskını (sandıklar, taşıyıcı, suya düşen altın) 2D yedek renderer'da çökmeden çizilmeli
  {
    const rsim = new GameSim();
    rsim.addHuman('h1', 'AGA');
    rsim.updateSettings({ mode: 'raid', mapMode: '7', randomItems: true, skillTree: false, eventMode: 'off' });
    rsim.fillEmptyWithBots();
    rsim.startMatch();
    for (let i = 0; i < 200 && rsim.phase !== 'playing'; i++) rsim.step(0.05);
    const rme = rsim.players.find(p => p.id === 'h1');
    rsim.raid.carriers[rme.id] = rme.team === 'A' ? 'B' : 'A';
    rsim.raid.loose.push({ id: 9001, owner: 'A', x: 800, y: 500, life: 5, grace: 0 });
    const rsnap = rsim.getStateSnapshot();
    check(rsnap.raid && rsnap.raid.loose.length === 1 && rsnap.players.find(p => p.id === 'h1').hasGold, '[RENDERER] Baskın snapshotı sandık, düşen altın ve taşıyıcıyı taşımalı');
    renderer.render(rsnap, 'h1', 0.016, 0, { x: rme.x, y: rme.y, vx: 0, vy: 0, round: 1 });
    checksPassed++;
  }
  renderer.renderHomeBg(fakeCanvas, 0.016);
  checksPassed++;
} catch (err) {
  failures.push(`[RENDERER] Çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 5. ONLINE LAG: İSTEMCİ TAHMİNİ + SUNUCU UZLAŞTIRMASI (v9.9)
// ============================================================
console.log('=== 5: Gecikmeli Ağda İstemci Tahmini (seq/ack replay) ===');
try {
  // Host ↔ misafir arası ~190ms ping (tek yön 80ms + 0-30ms sıralı jitter), 144Hz istemci, 60Hz host, 28Hz snapshot.
  const runLagScenario = (mapIdx, seed, noWhirl = false) => {
    let s = seed >>> 0;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const sim = new GameSim(() => {});
    sim.addHuman('c', 'C');
    sim.addHuman('h', 'H');
    sim.switchTeam('h');
    sim.updateSettings({ mode: 'ffa', mapMode: String(mapIdx), eventMode: 'off', roundEvents: false, storm: false, powerups: false, barrels: false });
    sim.startMatch();
    sim.setPlayerItems('c', ['electric_net', 'kelp_trail'], true);
    sim.setPlayerItems('h', ['electric_net', 'kelp_trail'], true);
    for (let i = 0; i < 400 && sim.phase !== 'playing'; i++) sim.step(0.05);
    const pc = sim.players.find(p => p.id === 'c');
    Object.assign(pc, { x: 800, y: 560, vx: 0, vy: 0 });
    Object.assign(sim.players.find(p => p.id === 'h'), { x: 150, y: 860 });

    const ctxFor = (st, me) => ({
      map: SEA_MAPS[(st.mapIndex || 0) % SEA_MAPS.length],
      ch: CHARACTERS.find(c => c.id === me.charId) || CHARACTERS[0],
      lobby: false,
      breakables: st.breakables || [],
      whirl: noWhirl ? null : (st.whirl || null),
      sub: Boolean(me.submerged),
      fallbackMs: estimateMaxSpeed(me, st)
    });
    const input = (t) => t < 0.2 ? [0, 0] : t < 1.6 ? [1, 0] : t < 2.4 ? [0, 1] : t < 2.9 ? [0, 0] : t < 3.9 ? [-1, -1] : [0, 0];
    const deliverAt = (t, last) => Math.max(last, t + (80 + rand() * 30) / 1000);
    const pred = new Predictor();
    const toHost = [];
    const toClient = [];
    const hostHist = [];
    const disp = [];
    let lastH = 0, lastC = 0, st = null, lastSendT = -1, lastKey = '', dashDone = false;
    let tHost = 0, tSnap = 0, tCli = 0;
    const T = 5.5;
    let snapOk = true;
    for (let t = 0; t < T; t += 0.0005) {
      while (toHost.length && toHost[0].at <= t) {
        const m = toHost.shift().msg;
        sim.setInput('c', m.input);
        if (Number.isFinite(m.dash)) sim.triggerSpace('c', m.dash);
      }
      while (toClient.length && toClient[0].at <= t) {
        st = toClient.shift().snap;
        const me = st.players.find(p => p.id === 'c');
        pred.reconcile(me, st.round, ctxFor(st, me));
      }
      if (t >= tHost) {
        tHost += 1 / 60;
        sim.step(1 / 60);
        hostHist.push({ t, x: pc.x, y: pc.y });
        if (t >= tSnap) {
          tSnap += 0.035;
          const snap = JSON.parse(JSON.stringify(sim.getStateSnapshot()));
          const me = snap.players.find(p => p.id === 'c');
          if (tSnap > 0.5 && !(isNum(me.seq) && isNum(me.seqAge) && isNum(me.ms) && isNum(me.glide))) snapOk = false;
          lastC = deliverAt(t, lastC);
          toClient.push({ at: lastC, snap });
        }
      }
      if (t >= tCli) {
        tCli += 1 / 144;
        const [mx, my] = input(t);
        let dash = null;
        if (!dashDone && t >= 3.3 && st) { dashDone = true; dash = Math.atan2(-1, -1); }
        const key = `${mx}_${my}`;
        if (key !== lastKey || t - lastSendT >= 0.038 || dash !== null) {
          lastKey = key;
          lastSendT = t;
          const msg = { input: { mx, my, aim: 0, seq: pred.nextSeq() } };
          if (dash !== null) msg.dash = dash;
          lastH = deliverAt(t, lastH);
          toHost.push({ at: lastH, msg });
          if (dash !== null) {
            const me = st.players.find(p => p.id === 'c');
            pred.predictDash(dash, me, ctxFor(st, me));
          }
        }
        if (st && pred.active) {
          const me = st.players.find(p => p.id === 'c');
          pred.step(1 / 144, mx, my, ctxFor(st, me));
          disp.push({ t, x: pred.x, y: pred.y, mx, my });
        }
      }
    }
    // İdeal ekran konumu: bu karenin input'u host'a vardığında host'un konumu
    const L = 0.095;
    let se = 0, n = 0, back = 0;
    for (let i = 1; i < disp.length; i++) {
      const d = disp[i];
      if (d.t + L > T - 0.05) break;
      const h = hostHist.find(hh => hh.t >= d.t + L) || hostHist[hostHist.length - 1];
      const e = Math.hypot(d.x - h.x, d.y - h.y);
      se += e * e;
      n++;
      const len = Math.hypot(d.mx, d.my);
      if (len > 0 && disp[i - 1].mx === d.mx && disp[i - 1].my === d.my) {
        const proj = ((d.x - disp[i - 1].x) * d.mx + (d.y - disp[i - 1].y) * d.my) / len;
        if (proj < -0.05) back += -proj;
      }
    }
    return { rms: Math.sqrt(se / Math.max(1, n)), back, snapOk, frames: disp.length };
  };

  // 🌀 8 = Girdap Gözü: tekne girdabın içinde başlar, tahmin girdap kuvvetini de aynı fonksiyonla hesaplamalı
  const gIdx = SEA_MAPS.findIndex(m => m.id === 'girdap_gozu');
  for (const mapIdx of [0, 3, gIdx]) {
    const r = runLagScenario(mapIdx, 7 + mapIdx);
    check(r.frames > 600, `[LAG] map${mapIdx}: tahmin hiç aktifleşmedi (${r.frames} kare)`);
    check(r.snapOk, `[LAG] map${mapIdx}: snapshot'ta seq/seqAge/ms/glide eksik`);
    check(r.rms < 6, `[LAG] map${mapIdx}: ~190ms pingde tahmin hatası çok yüksek (rms ${r.rms.toFixed(1)}px, sınır 6px)`);
    check(r.back < 2, `[LAG] map${mapIdx}: tuş basılıyken tekne geriye çekildi (${r.back.toFixed(1)}px rubber-band)`);
  }

  {
    const withW = runLagScenario(gIdx, 7 + gIdx);
    const noW = runLagScenario(gIdx, 7 + gIdx, true);
    check(noW.rms > withW.rms * 2, `[LAG] Girdap kuvveti tahminde yoksa hata belirgin artmalı (girdaplı ${withW.rms.toFixed(1)}px, girdapsız ${noW.rms.toFixed(1)}px)`);
  }

  // Eski/sıra dışı input paketi yeni input'u ezmemeli
  const so = new GameSim();
  so.addHuman('c', 'C');
  so.setInput('c', { mx: 1, my: 0, aim: 0, seq: 10 });
  so.setInput('c', { mx: -1, my: 0, aim: 0, seq: 9 });
  check(so.inputs.c.seq === 10 && so.inputs.c.mx === 1, '[LAG] Sıra dışı eski input (seq 9) yeni input\'u (seq 10) ezdi!');
} catch (err) {
  failures.push(`[LAG] Tahmin testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 6. ONLINE LAG: RAKİP İNTERPOLASYONU + PAKET SIKIŞTIRMA (v10.0)
// ============================================================
console.log('=== 6: Rakip İnterpolasyonu & Paket Sıkıştırma ===');
try {
  // Rakip 200 px/s sabit hızla gidiyor; host 35ms'de bir snapshot yolluyor, ağ 60-160ms arası
  // düzensiz ve bazen TOPLU teslim ediyor. Ekranda (144Hz) hız sabit kalmalı.
  const runInterp = (useInterp) => {
    let s = 99;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const ip = new SnapshotInterpolator();
    const arrivals = [];
    let lastAt = 0;
    for (let ts = 0; ts <= 6000; ts += 35) {
      // %10 ihtimalle 150ms'lik tıkanma → arkasından toplu teslim
      const lag = 60 + rand() * 40 + (rand() < 0.1 ? 150 : 0);
      lastAt = Math.max(lastAt, ts + lag);
      arrivals.push({
        at: lastAt,
        st: { ts, phase: 'playing', round: 1, players: [{ id: 'e', x: 100 + ts * 0.2, y: 300, vx: 200, vy: 0, aim: 0, alive: true }], projectiles: [] }
      });
    }
    let latest = null;
    let prevX = null;
    const speeds = [];
    for (let now = 0; now < 6000; now += 1000 / 144) {
      while (arrivals.length && arrivals[0].at <= now) {
        latest = arrivals.shift().st;
        ip.push(latest, now);
      }
      if (!latest || now < 1000) continue;
      const v = useInterp ? ip.view(now, 'me') : latest;
      const x = v.players[0].x;
      if (prevX !== null) speeds.push((x - prevX) / ((1000 / 144) / 1000));
      prevX = x;
    }
    const rms = Math.sqrt(speeds.reduce((a, sp) => a + (sp - 200) ** 2, 0) / speeds.length);
    return { rms, maxSpeed: Math.max(...speeds), minSpeed: Math.min(...speeds), delay: ip.delay };
  };
  const naive = runInterp(false);
  const smooth = runInterp(true);
  check(smooth.rms < 40, `[INTERP] Rakip hızı ekranda dalgalanıyor (rms ${smooth.rms.toFixed(0)} px/s, sınır 40)`);
  check(smooth.rms < naive.rms * 0.25, `[INTERP] İnterpolasyon ham görüntüden belirgin akıcı olmalı (${smooth.rms.toFixed(0)} vs ${naive.rms.toFixed(0)})`);
  check(smooth.minSpeed >= 0, `[INTERP] Rakip geriye zıpladı (min hız ${smooth.minSpeed.toFixed(0)} px/s)`);
  check(smooth.delay >= 45 && smooth.delay <= 140, `[INTERP] Gecikme sınır dışı: ${smooth.delay.toFixed(0)}ms`);

  // Mermi yalnızca iki snapshot'ta da varsa çizilir; kendi teknemize dokunulmaz
  const ip2 = new SnapshotInterpolator();
  ip2.push({ ts: 0, phase: 'playing', players: [{ id: 'me', x: 0, y: 0, alive: true }, { id: 'o', x: 0, y: 0, alive: true }], projectiles: [{ id: 1, x: 0, y: 0, vx: 700, vy: 0 }] }, 1000);
  ip2.push({ ts: 35, phase: 'playing', players: [{ id: 'me', x: 50, y: 0, alive: true }, { id: 'o', x: 10, y: 0, alive: true }], projectiles: [{ id: 1, x: 24, y: 0, vx: 700, vy: 0 }, { id: 2, x: 5, y: 5, vx: 0, vy: 0 }] }, 1035);
  const v2 = ip2.view(1035 + ip2.delay - 17.5, 'me');
  check(Math.abs(v2.players.find(p => p.id === 'o').x - 5) < 0.6, `[INTERP] Orta noktada rakip x≈5 olmalı (${v2.players.find(p => p.id === 'o').x})`);
  check(v2.players.find(p => p.id === 'me').x === 50, '[INTERP] Kendi teknemiz interpolasyona girmemeli');
  check(v2.projectiles.length === 1 && Math.abs(v2.projectiles[0].x - 12) < 0.6, '[INTERP] Mermi ara değerlenmeli, henüz doğmamış mermi gizlenmeli');

  // Kendi atışımız gecikmeye girmez: yeni doğmuş kendi mermimiz en son paketten, gelişinden bu yana
  // hızıyla ileri taşınarak hemen çizilir; kendi savuruşumuz tahmin edilen teknenin üstüne oturur.
  const ip4 = new SnapshotInterpolator();
  ip4.push({ ts: 0, phase: 'playing', players: [{ id: 'me', x: 0, y: 0, alive: true }], projectiles: [], meleeSwings: [] }, 1000);
  ip4.push({
    ts: 35,
    phase: 'playing',
    players: [{ id: 'me', x: 50, y: 0, alive: true }],
    projectiles: [{ id: 7, ownerId: 'me', x: 100, y: 0, vx: 600, vy: 0 }, { id: 8, ownerId: 'o', x: 300, y: 0, vx: 0, vy: 0 }],
    meleeSwings: [{ id: 9, ownerId: 'me', x: 50, y: 0, angle: 0, pct: 0.2 }, { id: 10, ownerId: 'o', x: 300, y: 0, angle: 0, pct: 0.2 }]
  }, 1035);
  const v4 = ip4.view(1035 + 50, 'me', { x: 80, y: 5 });
  const own = v4.projectiles.find(pr => pr.id === 7);
  check(own && Math.abs(own.x - 130) < 0.6, `[OWN] Kendi mermimiz gecikmesiz + 50ms ileri çizilmeli (x=${own?.x}, beklenen 130)`);
  check(!v4.projectiles.some(pr => pr.id === 8), '[OWN] Rakibin yeni mermisi hâlâ interpolasyon gecikmesine uymalı');
  const ownSw = v4.meleeSwings.find(ms => ms.id === 9);
  check(ownSw && ownSw.x === 80 && ownSw.y === 5, '[OWN] Kendi savuruşumuz tahmin edilen teknenin konumunda çizilmeli');
  const v4far = ip4.view(1035 + 900, 'me', null);
  check(Math.abs(v4far.projectiles.find(pr => pr.id === 7).x - 190) < 0.6, '[OWN] Kendi mermimizin ileri tahmini 150ms ile sınırlı olmalı');

  // Item sesleri kullananı (by) taşımalı → misafir kendi yerel çaldığı atış sesinin kopyasını atlar
  const sfxEvents = [];
  const bs = new GameSim((ev) => { if (ev.type === 'sfx') sfxEvents.push(ev); });
  bs.addHuman('p1', 'P1');
  bs.addHuman('p2', 'P2');
  bs.switchTeam('p2');
  bs.updateSettings({ mode: 'ffa', mapMode: '0', eventMode: 'off', roundEvents: false });
  bs.startMatch();
  bs.setPlayerItems('p1', ['flintlock', 'cutlass'], true);
  bs.setPlayerItems('p2', ['electric_net', 'kelp_trail'], true);
  for (let i = 0; i < 400 && bs.phase !== 'playing'; i++) bs.step(0.05);
  sfxEvents.length = 0;
  bs.triggerItem('p1', 0, 0);
  bs.triggerItem('p1', 1, 0);
  check(sfxEvents.some(e => e.name === 'shot_pistol' && e.by === 'p1'), `[OWN] Tabanca sesi by=p1 taşımalı: ${JSON.stringify(sfxEvents)}`);
  check(sfxEvents.some(e => e.name === 'slash' && e.by === 'p1'), '[OWN] Pala sesi by=p1 taşımalı');
  const bsSnap = bs.getStateSnapshot();
  check(bsSnap.projectiles.some(pr => pr.ownerId === 'p1') && bsSnap.meleeSwings.some(ms => ms.ownerId === 'p1'), '[OWN] Snapshot mermi/savuruş ownerId taşımalı');
  sfxEvents.length = 0;
  bs.step(1 / 60);
  check(!sfxEvents.some(e => e.by), '[OWN] triggerItem dışındaki sesler by taşımamalı (onEvent geri yüklenmeli)');

  // Sıkıştırma: gerçek bir maç snapshot'ı birebir geri açılmalı ve belirgin küçülmeli
  const zs = new GameSim();
  zs.updateSettings({ mode: 'ffa' });
  ['h1', 'h2', 'h3', 'h4'].forEach((id, i) => zs.addHuman(id, ['Şahin', 'Çağrı', 'Gülşen', 'Ömer'][i]));
  zs.startMatch();
  for (const sl of zs.slots) if (sl.id) zs.setPlayerItems(sl.id, zs._botPickItems('ffa'), true);
  for (let i = 0; i < 400 && zs.phase !== 'playing'; i++) zs.step(0.05);
  check(zs.phase === 'playing' && zs.players.length === 4, `[NET] Sıkıştırma testi maçı başlamadı (faz: ${zs.phase})`);
  for (let i = 0; i < 120; i++) zs.step(1 / 60);
  const json = JSON.stringify({ type: 'state', data: zs.getStateSnapshot(), from: 'p_test' });
  const packed = await packMessage(json);
  const unpacked = await unpackMessage(packed);
  check(packed[0] === 0, '[NET] Sıkıştırılmış paket 0x00 işaretiyle başlamalı');
  check(unpacked === json, '[NET] Sıkıştırılmış state birebir geri açılmalı (Türkçe karakterler dahil)');
  check(packed.length < json.length / 2.5, `[NET] Sıkıştırma yetersiz: ${json.length} → ${packed.length} bayt`);
  check((await unpackMessage(new TextEncoder().encode('{"type":"lobby"}'))) === '{"type":"lobby"}', '[NET] Düz JSON paket aynen okunmalı');

  // Ara değerlenmiş gerçek maç görüntüsü 2D renderer'da çökmeden çizilmeli (misafir render yolu)
  const noop = () => {};
  const fctx = new Proxy({}, {
    get(_, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => ({ addColorStop: noop });
      if (prop === 'globalAlpha') return 1;
      return noop;
    },
    set() { return true; }
  });
  const fcanvas = { getContext: () => fctx, clientWidth: 1280, clientHeight: 720, width: 1280, height: 720 };
  const r2 = new SeaRenderer(fcanvas);
  const ip3 = new SnapshotInterpolator();
  let viewsDrawn = 0;
  for (let k = 0; k < 40; k++) {
    for (let j = 0; j < 2; j++) zs.step(1 / 60);
    const snap = JSON.parse(JSON.stringify({ ...zs.getStateSnapshot(), ts: k * 35 }));
    ip3.push(snap, 500 + k * 35);
    const v = ip3.view(500 + k * 35 + 10, 'h1');
    if (v) {
      const me = v.players.find(p => p.id === 'h1');
      r2.render(v, 'h1', 1 / 60, 0.3, me ? { x: me.x, y: me.y } : null);
      viewsDrawn++;
    }
  }
  check(viewsDrawn === 40, `[INTERP] Ara değerlenmiş görüntü renderer'a verilemedi (${viewsDrawn}/40)`);
} catch (err) {
  failures.push(`[INTERP/NET] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 7. ÖLÇÜM EKRANI & AĞ TELEMETRİSİ (v10.2)
// ============================================================
console.log('=== 7: Ölçüm Ekranı & Ağ Telemetrisi ===');
try {
  const rr = new RollingRate(2000);
  for (let t = 0; t < 3000; t += 50) rr.add(t, 100); // 20 olay/sn × 100 bayt
  check(Math.abs(rr.perSec(3000) - 2000) < 120, `[STATS] RollingRate ~2000 B/sn olmalı (${rr.perSec(3000).toFixed(0)})`);
  check(rr.perSec(10000) === 0, '[STATS] Pencere dışı olaylar düşmeli');

  const fs2 = new FrameStats(2000);
  let tt = 0;
  for (let i = 0; i < 120; i++) { const d = i === 60 ? 95 : 1000 / 60; tt += d; fs2.add(tt, d); }
  check(fs2.fps > 50 && fs2.fps < 61, `[STATS] FPS ~58 olmalı (${fs2.fps.toFixed(1)})`);
  check(Math.round(fs2.worstMs) === 95, `[STATS] En kötü kare 95ms yakalanmalı (${fs2.worstMs})`);

  const ps = new PingStats(5);
  [100, 120, 100, 140, 100, 100].forEach(v => ps.add(v));
  check(Math.round(ps.avg) === 112 && Math.round(ps.jitter) === 25, `[STATS] Ping ort/dalgalanma hatalı (${ps.avg}, ${ps.jitter})`);

  check(grade('ping', 60) === 'good' && grade('ping', 150) === 'warn' && grade('ping', 300) === 'bad', '[STATS] Ping notlaması hatalı');
  check(grade('fps', 58) === 'good' && grade('fps', 40) === 'warn' && grade('fps', 20) === 'bad', '[STATS] FPS notlaması (büyük iyi) hatalı');
  check(grade('ping', null) === 'na', '[STATS] Ölçülmemiş değer "na" olmalı');

  // Teşhis: en baskın sorunu söylemeli
  const ok = diagnose({ role: 'client', ping: 50, jitter: 5, extrapPct: 0.5, stateRate: 28, fps: 60, worstFrame: 20, correction: 1 });
  check(ok.level === 'good', `[DX] Sağlıklı bağlantı "good" olmalı: ${JSON.stringify(ok)}`);
  const lowFps = diagnose({ role: 'client', ping: 50, jitter: 5, extrapPct: 0.5, stateRate: 28, fps: 22, worstFrame: 90 });
  check(lowFps.level === 'bad' && lowFps.text.includes('FPS'), `[DX] Düşük FPS teşhis edilmeli: ${lowFps.text}`);
  const wifi = diagnose({ role: 'client', ping: 70, jitter: 60, extrapPct: 14, stateRate: 26, fps: 60, worstFrame: 20 });
  check(wifi.text.includes('dalgalı'), `[DX] Dalgalı bağlantı teşhis edilmeli: ${wifi.text}`);
  const starve = diagnose({ role: 'client', ping: 300, jitter: 10, extrapPct: 2, stateRate: 6, fps: 60, worstFrame: 20 });
  check(starve.text.includes('paket az'), `[DX] Paket azlığı yüksek pingden önce gelmeli: ${starve.text}`);
  const hostBad = diagnose({ role: 'host', fps: 60, worstFrame: 20, tickRate: 30, tickGap: 140 });
  check(hostBad.level === 'bad' && hostBad.text.includes('kurucusu'), `[DX] Zorlanan kurucu teşhis edilmeli: ${hostBad.text}`);

  // Telemetri toplama + birleştirme
  const ag = emptyNetAgg();
  addGuestSample(ag, { ping: 60, jitter: 8, fps: 60, extrapPct: 1 });
  addGuestSample(ag, { ping: 200, jitter: 30, fps: 25, extrapPct: 9 });
  addGuestSample(ag, { ping: null }); // ölçülmemiş → sayılmaz
  addHostSample(ag, { fps: 58, tickGap: 25, tickRate: 60 });
  addHostSample(ag, { fps: 40, tickGap: 150, tickRate: 35 });
  check(ag.samples === 2 && ag.pingSum === 260 && ag.ping.lt80 === 1 && ag.ping.lt250 === 1, `[TELEM] Misafir örnekleri hatalı: ${JSON.stringify(ag)}`);
  check(ag.fps.ge50 === 1 && ag.fps.lt30 === 1 && ag.hostSamples === 2 && ag.hostStruggling === 1, '[TELEM] FPS/kurucu sayımları hatalı');
  addHostSample(ag, { fps: null, tickGap: 20, tickRate: 60 }); // arka plandaki kurucu: FPS ölçülemez
  check(ag.hostSamples === 3 && ag.hostFpsCount === 2 && ag.hostFpsSum === 98, '[TELEM] Ölçülemeyen kurucu FPS ortalamayı bozmamalı');
  const merged = mergeNetAgg(mergeNetAgg(emptyNetAgg(), ag), ag);
  check(merged.samples === 4 && merged.ping.lt80 === 2 && merged.hostStruggling === 2 && merged.hostFpsCount === 4, '[TELEM] Bulut birleştirme hatalı');
  check(mergeNetAgg(emptyNetAgg(), undefined).samples === 0, '[TELEM] Eski (net alanı olmayan) kayıtlarla birleştirme çökmemeli');

  // 🎚️ Grafik kalitesi telemetrisi (v10.7)
  const gq = emptyNetAgg();
  addGuestSample(gq, { ping: 60, fps: 22, q: 'ultra', aq: 0 });
  addGuestSample(gq, { ping: 60, fps: 55, q: 'medium', aq: 1 });
  addGuestSample(gq, { ping: 60, fps: 25, q: 'low', aq: 1 });
  addGuestSample(gq, { ping: 60, fps: 60, q: '2d', aq: 0 });
  addGuestSample(gq, { ping: 60, fps: 10, q: 'hacker', aq: 1 }); // bilinmeyen kalite → kalite sayılmaz
  addGuestSample(gq, { ping: 60, fps: 50 }); // eski sürüm misafir (q yok)
  check(gq.samples === 6 && gq.gfx.ultra === 1 && gq.gfx.medium === 1 && gq.gfx.low === 1 && gq.gfx['2d'] === 1 && !gq.gfx.hacker,
    `[TELEM] Kalite dağılımı hatalı: ${JSON.stringify(gq.gfx)}`);
  check(gq.gfxLt30.ultra === 1 && gq.gfxLt30.low === 1 && gq.gfxLt30.medium === 0, `[TELEM] FPS<30 kaliteye göre hatalı: ${JSON.stringify(gq.gfxLt30)}`);
  check(gq.autoQ === 2 && gq.autoQFpsSum === 80 && gq.autoQFpsCount === 2, `[TELEM] Otomatik düşürme sayımı hatalı: ${gq.autoQ}, ${gq.autoQFpsSum}/${gq.autoQFpsCount}`);
  addHostSample(gq, { fps: 35, tickGap: 20, tickRate: 60, q: 'medium', aq: 1 });
  addHostSample(gq, { fps: 60, tickGap: 20, tickRate: 60 }); // eski sürüm kurucu
  check(gq.hostGfx.medium === 1 && gq.hostAutoQ === 1, `[TELEM] Kurucu kalite sayımı hatalı: ${JSON.stringify(gq.hostGfx)}`);
  const gm = mergeNetAgg(mergeNetAgg(emptyNetAgg(), gq), gq);
  check(gm.gfx.ultra === 2 && gm.gfxLt30.low === 2 && gm.autoQ === 4 && gm.autoQFpsCount === 4 && gm.hostGfx.medium === 2 && gm.hostAutoQ === 2,
    `[TELEM] Kalite sayaçları bulutta birleşmeli: ${JSON.stringify({ gfx: gm.gfx, autoQ: gm.autoQ, hostGfx: gm.hostGfx })}`);
  // v10.6 ve öncesi bulut kaydı (kalite alanları yok) ile birleşme çökmemeli
  const oldRec = { samples: 3, pingSum: 300, ping: { lt150: 3 }, fps: { ge50: 3 } };
  const om = mergeNetAgg(mergeNetAgg(emptyNetAgg(), oldRec), gq);
  check(om.samples === 9 && om.gfx.ultra === 1 && om.autoQ === 2, '[TELEM] Eski bulut kaydıyla kalite birleştirmesi hatalı');
  const om2 = mergeNetAgg(oldRec, gq); // eski kayıt hedef olsa da
  check(om2.gfx.medium === 1 && om2.autoQ === 2, '[TELEM] Eski kayıt hedefken kalite birleştirmesi hatalı');

  // İnterpolatör: paket yetişmeyen kareler sayılmalı
  const ip5 = new SnapshotInterpolator();
  ip5.push({ ts: 0, phase: 'playing', players: [] }, 0);
  ip5.push({ ts: 35, phase: 'playing', players: [] }, 35);
  ip5.view(40, 'me');
  ip5.view(40 + 400, 'me'); // çok ileri → ileri tahmin
  check(ip5.stats.views === 2 && ip5.stats.extrap >= 1, `[STATS] İleri tahmin sayacı hatalı: ${JSON.stringify(ip5.stats)}`);
} catch (err) {
  failures.push(`[STATS] Ölçüm testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 7b. OTOMATİK GRAFİK KALİTESİ (v10.6)
// ============================================================
console.log('=== 7b: Otomatik Grafik Kalitesi ===');
try {
  // Her 100ms bir kare raporu varmış gibi sürer; değişim olursa [zaman, yeni kalite] kaydeder
  const drive = (aq, q, fromMs, toMs, fpsAt, activeAt = () => true) => {
    const changes = [];
    for (let t = fromMs; t <= toMs; t += 100) {
      const n = aq.update(t, fpsAt(t), q, activeAt(t));
      if (n) { changes.push([t, n]); q = n; }
    }
    return { q, changes };
  };

  // Sağlıklı FPS → hiç dokunma
  let r = drive(new AutoQuality(), 'ultra', 0, 30000, () => 60);
  check(r.changes.length === 0, `[AUTOQ] 60 FPS'te kalite düşmemeli (${JSON.stringify(r.changes)})`);

  // Isınma süresindeki yükleme takılması sayılmaz
  r = drive(new AutoQuality(), 'ultra', 0, 12000, t => (t < 3000 ? 12 : 60));
  check(r.changes.length === 0, `[AUTOQ] İlk 3 sn'deki takılma sayılmamalı (${JSON.stringify(r.changes)})`);

  // Kısa düşüşler (holdMs'den kısa) sayılmaz
  r = drive(new AutoQuality(), 'ultra', 0, 30000, t => ((t % 5000) < 2500 ? 25 : 60));
  check(r.changes.length === 0, `[AUTOQ] 2.5 sn'lik kısa düşüşler kaliteyi düşürmemeli (${JSON.stringify(r.changes)})`);

  // Sürekli düşük FPS → önce Orta, bekleme sonrası Düşük, sonra durur
  r = drive(new AutoQuality(), 'ultra', 0, 60000, () => 25);
  check(r.changes.length === 2 && r.changes[0][1] === 'medium' && r.changes[1][1] === 'low',
    `[AUTOQ] Sürekli düşük FPS: ultra → medium → low olmalı (${JSON.stringify(r.changes)})`);
  check(r.changes[0][0] >= 7000 && r.changes[0][0] <= 7200, `[AUTOQ] İlk düşüş ısınma+bekleme sonrası (~7 sn) olmalı (${r.changes[0]?.[0]})`);
  check(r.changes[1][0] - r.changes[0][0] >= 8000, `[AUTOQ] İki düşüş arasında en az 8 sn olmalı (${JSON.stringify(r.changes)})`);

  // En düşükte hiçbir şey yapmaz; bilinmeyen kalite de yok sayılır
  r = drive(new AutoQuality(), 'low', 0, 30000, () => 10);
  check(r.changes.length === 0, '[AUTOQ] Zaten Düşük kalitede değişiklik olmamalı');
  r = drive(new AutoQuality(), 'xyz', 0, 30000, () => 10);
  check(r.changes.length === 0, '[AUTOQ] Bilinmeyen kalite adı yok sayılmalı');

  // Ölçülemeyen FPS (0) düşük sayılmaz
  r = drive(new AutoQuality(), 'ultra', 0, 30000, () => 0);
  check(r.changes.length === 0, '[AUTOQ] FPS ölçülemiyorsa (0) kalite düşmemeli');

  // Pasifken (menü, 2D, elle seçilmiş kalite) sayaç ilerlemez; aktif olunca ısınma baştan
  r = drive(new AutoQuality(), 'ultra', 0, 20000, () => 20, t => t >= 15000);
  check(r.changes.length === 0, `[AUTOQ] Pasif dönem sayılmamalı, aktif olunca ısınma baştan başlamalı (${JSON.stringify(r.changes)})`);

  // reset() (ekran değişimi / arka plan sekmesi) düşük FPS sayacını sıfırlar
  const aq = new AutoQuality();
  drive(aq, 'ultra', 0, 6000, () => 20); // ısınma bitti, 3 sn düşük birikti
  aq.reset(6100);
  r = drive(aq, 'ultra', 6100, 10000, () => 20);
  check(r.changes.length === 0, `[AUTOQ] reset sonrası birikmiş düşük süre silinmeli (${JSON.stringify(r.changes)})`);
  check(aq.downgrades === 0, '[AUTOQ] Düşürme sayacı 0 olmalı');
} catch (err) {
  failures.push(`[AUTOQ] Otomatik kalite testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 8. MİSAFİR KURUCUNUN SUNUCUSUNU BULUR (v10.2) — sahte MQTT ile
// Eski hata: misafirin HiveMQ bağlantısı yavaşsa EMQX'e geçiyor, HiveMQ'daki kurucuyu hiç göremiyordu.
// ============================================================
console.log('=== 8: Misafir İki Sunucuda Kurucuyu Arar ===');
try {
  class FakeCli {
    constructor(url) { this.url = url; this.handlers = {}; this.published = []; this.ended = false; this.subs = []; }
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
    emit(ev, ...a) { (this.handlers[ev] || []).forEach(f => f(...a)); }
    subscribe(topic, _opts, cb) { this.subs.push(topic); if (cb) cb(null); }
    publish(topic, data, opts, ack) { this.published.push({ topic, msg: JSON.parse(String(data)), qos: opts.qos, ack }); }
    end() { this.ended = true; }
  }
  const made = [];
  globalThis.window = globalThis.window || {};
  const prevMqtt = window.mqtt;
  window.mqtt = { connect: (url) => { const c = new FakeCli(url); made.push(c); return c; } };
  const flush = () => new Promise(r => setTimeout(r, 0));
  const hostPacket = (o) => Buffer.from(JSON.stringify({ ...o, from: 'host_x' }));

  const statuses = [];
  const got = [];
  const nc = new NetClient({ onStatus: (s) => statuses.push(s), onMessage: (m) => got.push(m) });
  nc.connect('ab12', false);
  check(made.length === 2 && made[0].url.includes('hivemq') && made[1].url.includes('emqx'), `[BROKER] Misafir iki sunucuya birden bağlanmalı (${made.map(c => c.url)})`);
  const [hive, emqx] = made;

  // EMQX hızlı bağlanır → 'connected' bir kez, join EMQX'e gider; HiveMQ hâlâ bağlanıyor
  emqx.emit('connect');
  check(statuses.filter(s => s === 'connected').length === 1, '[BROKER] İlk hazır sunucuda "connected" bir kez bildirilmeli');
  nc.send({ type: 'join', name: 'Misafir' });
  await flush();
  check(emqx.published.some(p => p.msg.type === 'join' && p.topic.endsWith('/AB12/c2h')), '[BROKER] join hazır sunucuya (EMQX) gitmeli');
  check(nc.isStillSearching() === true, '[BROKER] Diğer sunucu bağlanırken arama sürüyor sayılmalı');

  // HiveMQ geç bağlanır → bekleyen join ona da tekrar yollanır (ikinci "connected" yok)
  hive.emit('connect');
  check(hive.published.some(p => p.msg.type === 'join'), '[BROKER] Geç bağlanan sunucuya join tekrar yollanmalı');
  check(statuses.filter(s => s === 'connected').length === 1, '[BROKER] Geç sunucu ikinci kez "connected" bildirmemeli');
  check(nc.isStillSearching() === false, '[BROKER] İki sunucu da hazırken "hâlâ bağlanıyor" denmemeli');

  // Kurucu HiveMQ'da cevap verir → HiveMQ kazanır, EMQX kapanır
  hive.emit('message', 'derinav2v2/r/AB12/h2c', hostPacket({ type: 'lobby', phase: 'lobby' }));
  await flush();
  check(got.length === 1 && got[0].type === 'lobby', '[BROKER] Kurucunun ilk paketi iletilmeli');
  check(nc.client === hive && nc.brokerIndex === 0 && emqx.ended && !hive.ended, '[BROKER] Kurucunun sunucusu (HiveMQ) seçilmeli, diğeri kapanmalı');

  // Artık her şey yalnızca kurucunun sunucusuna gider
  const hiveBefore = hive.published.length;
  const emqxBefore = emqx.published.length;
  nc.send({ type: 'input', input: { mx: 1, my: 0 } });
  await flush();
  check(hive.published.length === hiveBefore + 1 && emqx.published.length === emqxBefore, '[BROKER] Seçimden sonra mesajlar sadece kurucunun sunucusuna gitmeli');

  // Kapanan sunucudan gelen geç paket yok sayılır; kazanan yeniden bağlanınca tekrar join için "connected"
  emqx.emit('message', 'derinav2v2/r/AB12/h2c', hostPacket({ type: 'lobby' }));
  await flush();
  check(got.length === 1, '[BROKER] Kapatılan sunucudan gelen paket işlenmemeli');
  hive.emit('connect');
  check(statuses.filter(s => s === 'connected').length === 2, '[BROKER] Kurucunun sunucusuna yeniden bağlanınca tekrar "connected" (yeniden join) bildirilmeli');
  nc.send({ type: 'input', input: { mx: 0, my: 0 } });
  nc.close({ type: 'leave' });
  const leaving = hive.published.at(-1);
  check(leaving.msg.type === 'leave' && leaving.qos === 1 && !hive.ended, '[BROKER] Çıkış bildirimi hemen gönderilmeli, bağlantı onayı beklemeli');
  await flush();
  check(hive.published.at(-1) === leaving, '[BROKER] Ayrıldıktan sonra eski kuyruk gönderilmemeli');
  leaving.ack?.();
  check(hive.ended, '[BROKER] Çıkış onayı gelince bağlantı kapanmalı');

  // İki sunucu da başarısız → hata
  made.length = 0;
  const st2 = [];
  const nc2 = new NetClient({ onStatus: (s) => st2.push(s), onMessage: () => {} });
  nc2.guestFailMs = 40; // gerçekte 12 sn
  nc2.connect('CD34', false);
  made[0].emit('error');
  made[1].emit('error');
  check(!st2.includes('error') && !made[0].ended && !made[1].ended, '[BROKER] Tek hata sunucuyu bırakmamalı (mqtt.js yeniden dener; takılan el sıkışma tek denemede bitmesin)');
  await new Promise(r => setTimeout(r, 70));
  check(st2.includes('error') && made[0].ended && made[1].ended, '[BROKER] Süre dolup iki sunucuya da bağlanılamadıysa hata bildirilmeli');
  nc2.disconnect();

  // Kurucu yolu değişmedi: tek sunucu, c2h dinler
  made.length = 0;
  const nc3 = new NetClient({ onStatus: () => {}, onMessage: () => {} });
  nc3.connect('EF56', true);
  made[0].emit('connect');
  check(made.length === 1 && made[0].subs[0] === 'derinav2v2/r/EF56/c2h', '[BROKER] Kurucu tek sunucuya bağlanıp c2h dinlemeli');
  nc3.close({ type: 'hostClosed' });
  const hostClosed = made[0].published.at(-1);
  check(hostClosed.msg.type === 'hostClosed' && hostClosed.qos === 1, '[BROKER] Kurucu kapanışı da onaylı gönderilmeli');
  hostClosed.ack?.();
  check(made[0].ended, '[BROKER] Kurucu kapanış onayından sonra bağlantıyı kapatmalı');

  const nc4 = new NetClient();
  nc4.connect('GH78', true);
  made[1].emit('connect');
  nc4.close({ type: 'hostClosed' });
  await new Promise(r => setTimeout(r, 750));
  check(made[1].ended, '[BROKER] Kapanış onayı gelmese de bağlantı açık kalmamalı');
  window.mqtt = prevMqtt;
} catch (err) {
  failures.push(`[BROKER] Sunucu arama testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 9. KURUCU GÖNDERİM HIZI (v10.3)
// Gerçek oyunda misafirler kurucudan 28/sn yerine ~12/sn paket alıyordu:
// (a) 16 ms tick + "≥35 ms" eşiği ancak her 3. tick'te tutuyordu (~21/sn),
// (b) sıkıştırma sırayla yapılıyor, beklerken gelen paketler atılıyordu.
// ============================================================
console.log('=== 9: Kurucu Gönderim Hızı ===');
try {
  // (a) Ritim: 16 ms tick ile ~30/sn, düzensiz tick'le de ~30/sn, takılmadan sonra paket yağmuru yok
  const rateOf = (ticks, iv) => {
    let next = 0;
    const sends = [];
    for (const t of ticks) {
      const d = paceSend(t, next, iv);
      if (d !== null) { next = d; sends.push(t); }
    }
    return { sends, rate: (sends.length - 1) / ((sends[sends.length - 1] - sends[0]) / 1000) };
  };
  const even = Array.from({ length: 300 }, (_, i) => i * 16);
  const r33 = rateOf(even, STATE_SEND_MS).rate;
  check(r33 >= 29 && r33 <= 32, `[SEND] 16 ms tick ile maç yayını ~30/sn olmalı (${r33.toFixed(1)})`);
  const r50 = rateOf(even, LOBBY_STATE_SEND_MS).rate;
  check(r50 >= 18 && r50 <= 21, `[SEND] Isınma koyu yayını ~20/sn olmalı (${r50.toFixed(1)})`);
  let t = 0;
  let seed = 7;
  const jittery = [];
  while (t < 10000) { seed = (seed * 16807) % 2147483647; t += 14 + (seed % 600) / 100; jittery.push(t); }
  const rj = rateOf(jittery, STATE_SEND_MS).rate;
  check(rj >= 28 && rj <= 32, `[SEND] Düzensiz tick'le de ~30/sn olmalı (${rj.toFixed(1)})`);
  const stall = rateOf([0, 16, 32, 48, 350, 366, 382, 398, 414], STATE_SEND_MS).sends;
  check(stall.filter(x => x >= 350 && x < 380).length === 1, `[SEND] Takılmadan sonra art arda paket yağmamalı (${stall})`);

  // (b) Sıkıştırma paralel: arka arkaya gelen state'ler atılmadan, sırayla gider
  class RawCli {
    constructor() { this.handlers = {}; this.out = []; }
    on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
    emit(ev, ...a) { (this.handlers[ev] || []).forEach(f => f(...a)); }
    subscribe(_t, _o, cb) { if (cb) cb(null); }
    publish(_topic, data) { this.out.push(data); }
    end() {}
  }
  globalThis.window = globalThis.window || {};
  const prevMqtt = window.mqtt;
  let hostCli = null;
  window.mqtt = { connect: () => (hostCli = new RawCli()) };
  const hostNc = new NetClient({ onStatus: () => {}, onMessage: () => {} });
  hostNc.connect('SEND', true);
  hostCli.emit('connect');
  const decoded = async () => Promise.all(hostCli.out.map(async (d) => JSON.parse(await unpackMessage(typeof d === 'string' ? Buffer.from(d) : d))));

  for (let i = 1; i <= 3; i++) hostNc.send({ type: 'state', data: { n: i } });
  await hostNc._sendQ;
  let msgs = await decoded();
  check(msgs.length === 3 && msgs.map(m => m.data.n).join() === '1,2,3', `[SEND] Arka arkaya 3 state'in hepsi sırayla gitmeli (eskiden yalnız sonuncusu) (${msgs.map(m => m.data.n)})`);
  check(hostNc.stats.droppedStates === 0, '[SEND] Az birikmede paket atılmamalı');

  hostCli.out.length = 0;
  for (let i = 1; i <= 6; i++) hostNc.send({ type: 'state', data: { n: i } });
  hostNc.send({ type: 'lobby', phase: 'playing' });
  await hostNc._sendQ;
  msgs = await decoded();
  check(msgs.filter(m => m.type === 'state').map(m => m.data.n).join() === '4,5,6', `[SEND] Çok birikince yalnız en eski (bayat) state'ler atılmalı (${msgs.map(m => m.data?.n)})`);
  check(msgs[msgs.length - 1].type === 'lobby', '[SEND] Düz mesajlar sıralarını korumalı');
  check(hostNc.stats.droppedStates === 3 && hostNc.stats.packCount === 9, `[SEND] Sayaçlar doğru olmalı (atılan ${hostNc.stats.droppedStates}, sıkıştırılan ${hostNc.stats.packCount})`);
  hostNc.disconnect();
  window.mqtt = prevMqtt;
} catch (err) {
  failures.push(`[SEND] Gönderim hızı testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 10. LAG TELAFİSİ (v10.4): misafirin isabeti, rakibin MİSAFİR EKRANINDAKİ konumuna göre
// ============================================================
console.log('=== 10: Lag Telafisi ===');
try {
  const DT = 1 / 60;
  const makeDuel = () => {
    const sim = new GameSim(() => {});
    sim.addHuman('a', 'Atan');
    sim.addHuman('b', 'Hedef');
    sim.switchTeam('b');
    sim.updateSettings({ mode: 'ffa', mapMode: '0', eventMode: 'off', roundEvents: false, storm: false, powerups: false, barrels: false });
    sim.startMatch();
    sim.setPlayerItems('a', ['cutlass', 'kelp_trail'], true);
    sim.setPlayerItems('b', ['electric_net', 'kelp_trail'], true);
    for (let i = 0; i < 400 && sim.phase !== 'playing'; i++) sim.step(0.05);
    const a = sim.players.find(p => p.id === 'a');
    const b = sim.players.find(p => p.id === 'b');
    for (const p of [a, b]) Object.assign(p, { vx: 0, vy: 0, shield: 0, mirrorTimer: 0, submerged: false });
    sim.breakables = []; // rastgele çıkan tahta barikat/fıçı test atışını kesmesin
    sim.barrels = [];
    return { sim, a, b };
  };
  // b'nin geçmişi: hızla doğuya kayıyor (xAt(t))
  const fakeHistory = (sim, b, xAt, y) => {
    sim.lagHist = [];
    for (let k = 18; k >= 1; k--) {
      const t = sim.matchTime - k * DT;
      sim.lagHist.push({ t, pos: { b: [xAt(t), y], a: [0, 0] } });
    }
    b.x = xAt(sim.matchTime);
    b.y = y;
  };

  // (a) Geri sarma süreleri ve tavanlar
  {
    const { sim } = makeDuel();
    sim.setInput('a', { mx: 0, my: 0, aim: 0, seq: 1, vd: 100, rtt: 200 });
    check(sim._lagRewindMs('a', 'proj') === 100, '[LAGCOMP] Mermi: görüntü gecikmesi kadar geri sarılmalı');
    check(sim._lagRewindMs('a', 'melee') === LAG_COMP.meleeMaxMs, '[LAGCOMP] Kılıç: gecikme + ping, tavanla sınırlı');
    sim.setInput('a', { mx: 0, my: 0, aim: 0, seq: 2, vd: 999, rtt: 0 });
    check(sim._lagRewindMs('a', 'proj') === LAG_COMP.projMaxMs, '[LAGCOMP] Uçuk görüntü gecikmesi tavanla sınırlanmalı (hile koruması)');
    sim.setInput('a', { mx: 0, my: 0, aim: 0, seq: 3 });
    check(sim._lagRewindMs('a', 'proj') === 0 && sim._lagRewindMs('nobody', 'melee') === 0, '[LAGCOMP] Kurucu/bot/eski istemci: geri sarma yok');
  }

  // (b) Geçmiş kaydı adımlarla dolar, sınırlı kalır ve ara değer doğru çıkar
  {
    const { sim, b } = makeDuel();
    const y = b.y;
    let ok = true;
    for (let i = 0; i < 30; i++) {
      b.x = 500 + 600 * sim.matchTime; b.y = y; b.vx = 0; b.vy = 0;
      sim.step(DT);
      if (sim.lagHist.length > Math.ceil(LAG_COMP.historySec / DT) + 3) ok = false;
    }
    check(ok, `[LAGCOMP] Geçmiş ~${LAG_COMP.historySec * 1000} ms ile sınırlı kalmalı (${sim.lagHist.length} kayıt)`);
    const want = 500 + 600 * (sim.matchTime - 0.1);
    const got = sim._rewoundPos(b, 100);
    check(Math.abs(got.x - want) < 2, `[LAGCOMP] 100 ms önceki konum doğru ara değerlenmeli (${got.x.toFixed(1)} ≈ ${want.toFixed(1)})`);
    // Işınlanma (yeniden doğma) arasında ara değer uydurulmaz
    sim.lagHist.push({ t: sim.matchTime - 0.001, pos: { b: [3000, y] } });
    const tp = sim._rewoundPos(b, 1);
    check(Math.abs(tp.x - 3000) < 1 || Math.abs(tp.x - b.x) < 1, '[LAGCOMP] Işınlanmada iki konum arası "kayma" uydurulmamalı');
  }

  // (c) Mermi: misafirin ekranında rakibin TAM ÜSTÜNDE olan mermi isabet eder
  const projTrial = (vd) => {
    const { sim, a, b } = makeDuel();
    sim.setInput('a', { mx: 0, my: 0, aim: 0, seq: 1, vd, rtt: 180 });
    sim.setInput('b', { mx: 0, my: 0, aim: 0, seq: 1 });
    const y = 300; // açık su (kaya/fıçı yok)
    const X0 = 800;
    const tHit = sim.matchTime + DT - 0.1; // adım sonrası saate göre 100 ms önce
    fakeHistory(sim, b, (t) => X0 + 600 * (t - tHit), y); // şimdi rakip ~70 px ileride
    a.x = 500; a.y = y;
    sim.projectiles.push({ id: 99999, ownerId: 'a', team: a.team, kind: 'ball', itemId: 'flintlock', x: X0, y, vx: 0, vy: 0, r: 6, damage: 20, knockback: 0, traveled: 0, maxDist: 400, bouncesLeft: 0, color: '#fff' });
    const hp0 = b.hp + (b.breath || 0); // hasar önce nefes barından düşer
    sim.step(DT);
    return { hit: b.hp + (b.breath || 0) < hp0, gone: !sim.projectiles.some(pr => pr.id === 99999) };
  };
  const withComp = projTrial(100);
  const noComp = projTrial(0);
  check(withComp.hit && withComp.gone, '[LAGCOMP] Misafirin ekranında isabet eden mermi kurucuda da isabet etmeli');
  check(!noComp.hit, '[LAGCOMP] (karşılaştırma) Telafi olmadan aynı mermi ıskalıyordu');

  // (d) Kılıç: misafirin ekranında menzildeki rakibe savuruş isabet eder
  const meleeTrial = (vd, rtt) => {
    const { sim, a, b } = makeDuel();
    sim.setInput('a', { mx: 0, my: 0, aim: 0, seq: 1, vd, rtt });
    const y = 300; // açık su (kaya/fıçı yok)
    a.x = 700; a.y = y;
    const T = sim.matchTime - 0.2; // misafir rakibi 200 ms geriden görüyor (gecikme 90 + ping 110)
    fakeHistory(sim, b, (t) => 760 + 1200 * (t - T), y); // görülen anda 60 px önünde, şimdi ~300 px uzakta
    const hp0 = b.hp + (b.breath || 0); // hasar önce nefes barından düşer
    sim.triggerItem('a', 0, 0);
    return b.hp + (b.breath || 0) < hp0;
  };
  check(meleeTrial(90, 110), '[LAGCOMP] Misafirin ekranında menzildeki rakibe kılıç isabet etmeli');
  check(!meleeTrial(0, 0), '[LAGCOMP] (karşılaştırma) Telafi olmadan aynı savuruş ıskalıyordu');

  // (e) İstemci, rakipleri ne kadar geriden çizdiğini ölçer (input'la kurucuya gider)
  {
    const it = new SnapshotInterpolator();
    for (let i = 0; i < 90; i++) {
      const ts = 10000 + i * 33;
      it.push({ ts, players: [], projectiles: [] }, ts + 80);
      it.view(ts + 80 + 10, 'me');
    }
    check(it.viewLag >= it.minDelay * 0.6 && it.viewLag <= it.maxDelay + 40, `[LAGCOMP] Görüntü gecikmesi akıcılık gecikmesiyle uyumlu olmalı (${it.viewLag.toFixed(0)} ms, gecikme ${it.delay.toFixed(0)})`);
  }
} catch (err) {
  failures.push(`[LAGCOMP] Lag telafisi testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 11. 🔗 WEBRTC DOĞRUDAN BAĞLANTI (v10.5) — sahte MQTT sunucusu + sahte WebRTC ile
// Her mesaj iki yoldan gider (MQTT + P2P); alıcı ilk geleni alır, kopyayı atar.
// P2P kurulamazsa her şey MQTT'den eskisi gibi akar.
// ============================================================
console.log('=== 11: WebRTC Doğrudan Bağlantı ===');
try {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const MQTT_LAT = 60; // sunucu üzerinden (yavaş)
  const P2P_LAT = 5; // doğrudan (hızlı)

  // --- Sahte MQTT: URL başına bir sunucu, konu aboneliği, gecikmeli teslim ---
  const brokers = new Map();
  class FakeMqtt {
    constructor(url) {
      this.url = url; this.h = {}; this.subs = new Set(); this.ended = false;
      if (!brokers.has(url)) brokers.set(url, new Set());
      brokers.get(url).add(this);
      setTimeout(() => !this.ended && this.emit('connect'), 5);
    }
    on(ev, fn) { (this.h[ev] ||= []).push(fn); return this; }
    emit(ev, ...a) { (this.h[ev] || []).forEach(f => f(...a)); }
    subscribe(t, _o, cb) { this.subs.add(t); if (cb) cb(null); }
    publish(topic, data) {
      const payload = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);
      for (const c of brokers.get(this.url)) {
        if (c !== this && !c.ended && c.subs.has(topic)) setTimeout(() => !c.ended && c.emit('message', topic, payload), MQTT_LAT);
      }
    }
    end() { this.ended = true; }
  }

  // --- Sahte WebRTC: teklif/cevap SDP'si içinde bağlantı numarası taşınır ---
  const pcs = new Map();
  let pcCounter = 0;
  const fakeRtc = { dropUnreliable: false, created: 0 };
  class FakeDC {
    constructor(pc, label, opts) {
      this.pc = pc; this.label = label; this.id = opts.id; this.unreliable = opts.maxRetransmits === 0;
      this.readyState = 'connecting'; this.bufferedAmount = 0; this.binaryType = 'blob';
    }
    send(d) {
      if (this.readyState !== 'open') throw new Error('kanal kapalı');
      if (this.unreliable && fakeRtc.dropUnreliable) return;
      const target = this.pc.partner?.channels.get(this.id);
      const data = typeof d === 'string' ? d : new Uint8Array(d).slice().buffer;
      setTimeout(() => target && target.readyState === 'open' && target.onmessage?.({ data }), P2P_LAT);
    }
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      this.onclose?.();
      this.pc.partner?.channels.get(this.id)?.close();
    }
  }
  class FakePC {
    constructor() {
      this.id = ++pcCounter; pcs.set(this.id, this); fakeRtc.created += 1;
      this.channels = new Map(); this.h = {};
      this.iceGatheringState = 'complete'; this.connectionState = 'new'; this.partner = null;
    }
    createDataChannel(label, opts) { const dc = new FakeDC(this, label, opts); this.channels.set(opts.id, dc); return dc; }
    async createOffer() { return { type: 'offer', sdp: `pc:${this.id}` }; }
    async createAnswer() { return { type: 'answer', sdp: `pc:${this.id}` }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription(d) {
      this.remote = pcs.get(Number(String(d.sdp).slice(3)));
      if (d.type === 'answer' && this.remote) {
        this.partner = this.remote; this.remote.partner = this;
        setTimeout(() => {
          for (const pc of [this, this.remote]) {
            pc.connectionState = 'connected';
            for (const dc of pc.channels.values()) { dc.readyState = 'open'; dc.onopen?.(); }
          }
        }, 2);
      }
    }
    addEventListener(ev, fn) { (this.h[ev] ||= []).push(fn); }
    removeEventListener() {}
    close() { this.connectionState = 'closed'; for (const dc of this.channels.values()) dc.close(); }
  }

  globalThis.window = globalThis.window || {};
  const prevMqtt = window.mqtt;
  window.mqtt = { connect: (url) => new FakeMqtt(url) };

  const hostGot = [];
  const guestGot = [];
  const host = new NetClient({ onMessage: (m) => hostGot.push(m), rtc: FakePC });
  host.connect('P2PT', true);
  let guest = null;
  guest = new NetClient({
    onStatus: (s) => { if (s === 'connected') guest.send({ type: 'join', name: 'Misafir' }); },
    onMessage: (m) => guestGot.push({ ...m, at: Date.now() }),
    rtc: FakePC
  });
  guest.connect('P2PT', false);
  await sleep(120);
  check(hostGot.some(m => m.type === 'join'), '[P2P] join MQTT üzerinden kurucuya ulaşmalı');

  // Kurucunun ilk mesajı → misafir kurucuyu tanır ve doğrudan bağlantı teklif eder
  host.send({ type: 'lobby', phase: 'lobby' });
  await sleep(250);
  check(guest.linkInfo().state === 'p2p', `[P2P] Misafir kurucuya doğrudan bağlanmalı (${guest.linkInfo().state})`);
  check(host.linkInfo().open === 1, `[P2P] Kurucu 1 doğrudan misafir görmeli (${JSON.stringify(host.linkInfo())})`);

  // State: iki yoldan gider, misafir BİR kez ve P2P'nin hızıyla alır
  guestGot.length = 0;
  const t0 = Date.now();
  host.send({ type: 'state', data: { ts: 1000, phase: 'playing', players: [] } });
  await sleep(150);
  const st1 = guestGot.filter(m => m.type === 'state');
  check(st1.length === 1, `[P2P] State misafire bir kez işlenmeli (kopya ayıklanmalı) (${st1.length})`);
  check(st1.length === 1 && st1[0].at - t0 < MQTT_LAT, `[P2P] State doğrudan yoldan, sunucudan önce gelmeli (${st1[0] ? st1[0].at - t0 : '—'} ms)`);
  check(guest.stats.rxP2P > 0 && guest.stats.dupes > 0, `[P2P] Sayaçlar: P2P ${guest.stats.rxP2P}, ayıklanan kopya ${guest.stats.dupes}`);

  // Input: misafirden kurucuya bir kez
  hostGot.length = 0;
  guest.send({ type: 'input', input: { mx: 1, my: 0, seq: 5 } });
  guest.send({ type: 'useItem', slot: 0, aim: 0.5 });
  await sleep(150);
  check(hostGot.filter(m => m.type === 'input').length === 1 && hostGot.filter(m => m.type === 'useItem').length === 1, '[P2P] Misafir mesajları kurucuda bir kez işlenmeli');
  check(host.stats.rxP2P >= 2, '[P2P] Kurucu misafir mesajlarını doğrudan yoldan almalı');

  // Hedefli mesaj (ping cevabı) yalnız o misafire, bir kez
  guestGot.length = 0;
  host.send({ type: 'pongMs', to: guest.clientId, t: 1 });
  await sleep(120);
  check(guestGot.filter(m => m.type === 'pongMs').length === 1, '[P2P] Hedefli mesaj bir kez gelmeli');

  // Doğrudan yolda paket kaybı: güvenilmez kanal düşse de state sunucudan gelir
  fakeRtc.dropUnreliable = true;
  guestGot.length = 0;
  host.send({ type: 'state', data: { ts: 2000, phase: 'playing', players: [] } });
  await sleep(150);
  check(guestGot.filter(m => m.type === 'state').length === 1, '[P2P] Doğrudan yolda kaybolan state sunucu yolundan yine gelmeli');
  fakeRtc.dropUnreliable = false;

  // Yollar arası sıra karışıklığı: daha yenisi işlendikten sonra gelen eski state atılır
  guestGot.length = 0;
  guest._accept({ type: 'state', from: guest.hostId, data: { ts: 1500 } }, 'mqtt');
  check(guestGot.length === 0 && guest.stats.staleStates === 1, '[P2P] Geç kalmış eski state işlenmemeli');
  // Kurucu sayfayı yeniledi (yeni kimlik, saat sıfırdan) → state kabul edilir
  guest._accept({ type: 'state', from: 'yeni_kurucu', data: { ts: 10 } }, 'mqtt');
  check(guestGot.length === 1, "[P2P] Yeni kurucunun (sıfırlanmış saat) state'i kabul edilmeli");
  guest._lastState = { from: guest.hostId, ts: 2000 };

  // Kimlik sahteciliği: P2P kanalından başkası adına mesaj geçmez
  hostGot.length = 0;
  host._onP2PData(JSON.stringify({ type: 'useItem', from: 'baska_biri', n: 1, slot: 0 }), guest.clientId);
  await sleep(10);
  check(hostGot.length === 0, '[P2P] Doğrudan kanaldan başkası adına mesaj kabul edilmemeli');

  // WebRTC'siz misafir (eski tarayıcı) aynı odada sorunsuz oynar (yalnız MQTT)
  const g2Got = [];
  let g2 = null;
  g2 = new NetClient({
    onStatus: (s) => { if (s === 'connected') g2.send({ type: 'join', name: 'Eski' }); },
    onMessage: (m) => g2Got.push(m),
    rtc: null
  });
  g2.connect('P2PT', false);
  await sleep(120);
  host.send({ type: 'lobby', phase: 'lobby' });
  await sleep(100);
  guestGot.length = 0;
  host.send({ type: 'state', data: { ts: 3000, phase: 'playing', players: [] } });
  await sleep(150);
  check(g2Got.filter(m => m.type === 'state').length === 1 && g2.linkInfo().state === 'off', '[P2P] WebRTC desteklemeyen misafir sunucu yolundan oynamalı');
  check(guestGot.filter(m => m.type === 'state').length === 1, '[P2P] Doğrudan bağlı misafir etkilenmemeli');
  check(host.linkInfo().open === 1, '[P2P] Kurucu yalnız doğrudan bağlananı saymalı');

  // Misafir ayrılınca kurucudaki doğrudan bağlantı kapanır
  guest.disconnect();
  await sleep(20);
  check(host.linkInfo().total === 0, `[P2P] Ayrılan misafirin bağlantısı kurucuda kapanmalı (${JSON.stringify(host.linkInfo())})`);

  // Tekrarlanan numara filtresi
  const df = new DupFilter(4);
  check(df.accept('a', 1) && !df.accept('a', 1) && df.accept('a', 3) && df.accept('a', 2) && df.accept('b', 1), '[P2P] Kopya filtresi: aynı numara bir kez, sırasız gelen kabul');
  for (let i = 4; i <= 20; i++) df.accept('a', i);
  check(!df.accept('a', 5) && df.accept('a', 18) === false && df.accept('a', 21), '[P2P] Kopya filtresi: pencereden çok eski numara atılmalı');
  check(df.accept('x', undefined), '[P2P] Numarasız (eski sürüm) mesaj geçmeli');

  g2.disconnect();
  host.disconnect();
  window.mqtt = prevMqtt;
} catch (err) {
  failures.push(`[P2P] Doğrudan bağlantı testi çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 12. KAPTAN SEVİYESİ, XP & GÜNLÜK GÖREVLER
// ============================================================
console.log('=== 12: Kaptan Seviyesi & Günlük Görevler ===');
try {
  // Seviye eğrisi
  check(xpToNext(1) === 250 && xpToNext(2) === 300, '[SEVİYE] XP eğrisi beklenen değerde değil');
  check(levelInfo(0).level === 1 && levelInfo(249).level === 1 && levelInfo(250).level === 2, '[SEVİYE] Seviye 2 eşiği hatalı');
  check(levelInfo(250).into === 0 && levelInfo(260).into === 10 && levelInfo(260).need === 300, '[SEVİYE] Seviye içi XP hatalı');
  const huge = levelInfo(10_000_000);
  check(huge.level === MAX_LEVEL && huge.maxed && huge.pct === 1, '[SEVİYE] Azami seviyede durmalı');
  check(levelInfo(-50).level === 1 && levelInfo(NaN).level === 1, '[SEVİYE] Negatif/NaN XP seviye 1 olmalı');
  let prevLvl = 1;
  let monotonic = true;
  for (let xp = 0; xp < 80000; xp += 137) { const l = levelInfo(xp).level; if (l < prevLvl) monotonic = false; prevLvl = l; }
  check(monotonic, '[SEVİYE] XP artınca seviye düşmemeli');
  check(rankFor(1).name === 'Miço' && rankFor(10).name === 'Lostromo' && rankFor(49).name === 'Amiral' && rankFor(50).name === 'Deniz Efsanesi', '[SEVİYE] Rütbeler hatalı');

  // Seviye ödülü kıyafetler
  const lvlSkins = BOAT_SKINS.filter(sk => sk.lockedByLevel);
  check(lvlSkins.length === 5 && lvlSkins.every(sk => sk.lockedByLevel > 1 && sk.lockedByLevel <= MAX_LEVEL && /^#[0-9a-f]{6}$/i.test(sk.hull)), '[SEVİYE] Seviye kıyafetleri hatalı');
  check(new Set(BOAT_SKINS.map(sk => sk.id)).size === BOAT_SKINS.length, '[SEVİYE] Kıyafet kimlikleri benzersiz olmalı');

  // Görev havuzu & günlük seçim
  const statKeys = new Set(['matches', 'wins', 'sinks', 'damage', 'ambushes', 'rescues', 'barrels', 'powerups', 'survived', 'preySurvived', 'roundsWon', 'mvps', 'onlineMatches']);
  check(DAILY_QUESTS.every(q => statKeys.has(q.key) && q.target > 0 && q.xp > 0), '[GÖREV] Havuzda geçersiz görev var');
  check(new Set(DAILY_QUESTS.map(q => q.id)).size === DAILY_QUESTS.length, '[GÖREV] Görev kimlikleri benzersiz olmalı');
  let pickOk = true;
  const seenIds = new Set();
  const start = new Date(2026, 0, 1);
  for (let i = 0; i < 400; i++) {
    const day = dayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    const ids = pickDailyQuests(day);
    ids.forEach(id => seenIds.add(id));
    const keys = ids.map(id => DAILY_QUEST_MAP[id]?.key);
    if (ids.length !== 3 || new Set(keys).size !== 3 || keys.some(k => !k)) pickOk = false;
    if (JSON.stringify(ids) !== JSON.stringify(pickDailyQuests(day))) pickOk = false;
  }
  check(pickOk, '[GÖREV] Günlük seçim 3 farklı istatistikli ve deterministik olmalı');
  check(seenIds.size === DAILY_QUESTS.length, `[GÖREV] 400 günde tüm görevler çıkmalı (çıkan: ${seenIds.size}/${DAILY_QUESTS.length})`);
  check(dayKey(new Date(2026, 10, 29, 23, 59)) === '2026-11-29', '[GÖREV] Gün anahtarı yerel tarih olmalı');
  check(msUntilReset(new Date(2026, 10, 29, 23, 0, 0)) === 3600000, '[GÖREV] Gece yarısı geri sayımı hatalı');

  // Maç XP hesabı
  const plain = computeMatchXp({});
  check(plain.total === 60, `[XP] Boş maç sadece katılım XP'si vermeli (verilen: ${plain.total})`);
  const good = { won: true, sinks: 3, roundsWon: 2, survived: 2, preySurvived: 1, rescues: 1, ambushes: 1, barrels: 1, powerups: 2, damage: 600, mvp: true };
  const goodXp = computeMatchXp(good);
  check(goodXp.total === goodXp.lines.reduce((a, l) => a + l.xp, 0), '[XP] Döküm toplamı eşleşmeli');
  const onlineXp = computeMatchXp({ ...good, online: true });
  check(onlineXp.total === goodXp.total + Math.round(goodXp.total * 0.25), '[XP] Online bonusu %25 olmalı');
  const capXp = computeMatchXp({ won: true, sinks: 400, damage: 99999, online: true });
  check(capXp.total === XP_CAP_PER_MATCH && capXp.total === capXp.lines.reduce((a, l) => a + l.xp, 0), '[XP] Maç başı üst sınır uygulanmalı');

  // Maç uygulama + görev ilerlemesi + günlük sandık
  const day = '2026-11-29';
  const prog = defaultProgress(day);
  prog.daily.quests = [
    { id: 'play3', progress: 0, done: false },
    { id: 'sink4', progress: 0, done: false },
    { id: 'win1', progress: 0, done: false }
  ];
  const r1 = applyMatch(prog, { won: false, sinks: 2 }, 'k1');
  check(r1 && r1.completed.length === 0 && prog.daily.quests[0].progress === 1 && prog.daily.quests[1].progress === 2, '[GÖREV] İlk maç ilerlemesi hatalı');
  check(applyMatch(prog, { won: true, sinks: 9 }, 'k1') === null, '[GÖREV] Aynı maç anahtarı iki kez sayılmamalı');
  const r2 = applyMatch(prog, { won: true, sinks: 5 }, 'k2');
  check(r2.completed.map(c => c.id).sort().join(',') === 'sink4,win1' && prog.daily.quests[1].progress === 4, '[GÖREV] Batırma/galibiyet görevleri tamamlanmalı ve hedefte durmalı');
  check(r2.bonusXp === 0 && !prog.daily.bonusClaimed, '[GÖREV] 3/3 olmadan sandık verilmemeli');
  const xpBefore = prog.xp;
  const r3 = applyMatch(prog, { won: false }, 'k3');
  check(r3.completed.length === 1 && r3.bonusXp === DAILY_BONUS_XP && prog.daily.bonusClaimed, '[GÖREV] 3/3 bitince Günlük Sandık verilmeli');
  check(prog.xp - xpBefore === r3.gained && r3.gained === r3.matchXp.total + DAILY_QUEST_MAP.play3.xp + DAILY_BONUS_XP, '[GÖREV] Kazanılan XP toplamı hatalı');
  const r4 = applyMatch(prog, { won: true }, 'k4');
  check(r4.bonusXp === 0 && r4.completed.length === 0, '[GÖREV] Sandık ve görevler ikinci kez verilmemeli');
  check(prog.matches === 4, '[GÖREV] Maç sayacı hatalı');
  check(r4.after.level >= r4.before.level, '[SEVİYE] Seviye geriye gitmemeli');

  // Seviye atlama bayrağı
  const lp = defaultProgress(day);
  lp.xp = 240;
  const lr = applyMatch(lp, { won: true }, 'lv');
  check(lr.leveledUp && lr.before.level === 1 && lr.after.level >= 2, '[SEVİYE] Seviye atlama algılanmalı');

  // Görev değiştirme (günde 1)
  const rp = defaultProgress(day);
  const firstId = rp.daily.quests[0].id;
  check(rerollQuest(rp, firstId) && rp.daily.quests[0].id !== firstId && rp.daily.rerolled, '[GÖREV] Görev değiştirilebilmeli');
  check(DAILY_QUEST_MAP[rp.daily.quests[0].id].key !== DAILY_QUEST_MAP[firstId].key, '[GÖREV] Değiştirme aynı görevin kolay sürümünü vermemeli');
  let rerollAllOk = true;
  for (let i = 0; i < 120; i++) {
    const dk = dayKey(new Date(2026, 0, 1 + i));
    for (let qi = 0; qi < 3; qi++) {
      const pp = defaultProgress(dk);
      const oldKey = DAILY_QUEST_MAP[pp.daily.quests[qi].id].key;
      if (!rerollQuest(pp, pp.daily.quests[qi].id) || DAILY_QUEST_MAP[pp.daily.quests[qi].id].key === oldKey) rerollAllOk = false;
    }
  }
  check(rerollAllOk, '[GÖREV] Her gün her görev farklı türle değiştirilebilmeli');
  check(new Set(rp.daily.quests.map(q => DAILY_QUEST_MAP[q.id].key)).size === 3, '[GÖREV] Değiştirilen görev farklı istatistikte olmalı');
  check(!rerollQuest(rp, rp.daily.quests[1].id), '[GÖREV] Günde yalnızca 1 değiştirme hakkı olmalı');
  const rp2 = defaultProgress(day);
  rp2.daily.quests[0].done = true;
  check(!rerollQuest(rp2, rp2.daily.quests[0].id), '[GÖREV] Bitmiş görev değiştirilememeli');

  // Kayıt/yükleme, gün değişimi ve bozuk veri toleransı
  const mem = new Map();
  const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  const sp = loadProgress(storage, day);
  applyMatch(sp, { won: true, sinks: 1 }, 's1');
  saveProgress(storage, sp);
  const back = loadProgress(storage, day);
  check(back.xp === sp.xp && back.matches === 1 && JSON.stringify(back.daily) === JSON.stringify(sp.daily), '[KAYIT] İlerleme kaydedilip aynen yüklenmeli');
  const nextDay = loadProgress(storage, '2026-11-30');
  check(nextDay.xp === sp.xp && nextDay.daily.day === '2026-11-30' && nextDay.daily.quests.every(q => q.progress === 0 && !q.done) && !nextDay.daily.rerolled && !nextDay.daily.bonusClaimed, '[KAYIT] Yeni günde XP korunmalı, görevler sıfırlanmalı');
  mem.set('derinav_progress_v1', '{bozuk json');
  const broken = loadProgress(storage, day);
  check(broken.xp === 0 && broken.daily.quests.length === 3, '[KAYIT] Bozuk kayıt sıfırdan başlamalı');
  const weird = normalizeProgress({ xp: '500', daily: { day, quests: [{ id: 'yok', progress: 1 }] } }, day);
  check(weird.xp === 500 && weird.daily.quests.every(q => DAILY_QUEST_MAP[q.id]), '[KAYIT] Bilinmeyen görev kimliği yeni görevlerle değişmeli');
  const clamp = normalizeProgress({ xp: 10, daily: { day, quests: [{ id: 'play3', progress: 99 }, { id: 'sink4', progress: -4 }, { id: 'win1', progress: 'x' }] } }, day);
  check(clamp.daily.quests[0].progress === 3 && clamp.daily.quests[1].progress === 0 && clamp.daily.quests[2].progress === 0, '[KAYIT] Görev ilerlemesi sınırlar içinde tutulmalı');

  // Lobi seviye rozeti (sim)
  const ls = new GameSim();
  ls.addHuman('h1', 'AGA');
  check(ls.setLevel('h1', 17) && ls.getLobbySnapshot().slots.find(sl => sl.id === 'h1').lvl === 17, '[LOBİ] Seviye lobi paketinde görünmeli');
  check(ls.setLevel('h1', 9999) && ls.slots.find(sl => sl.id === 'h1').lvl === 50 && ls.setLevel('h1', 'x') && ls.slots.find(sl => sl.id === 'h1').lvl === 1, '[LOBİ] Seviye 1..50 arasında sınırlanmalı');
  check(!ls.setLevel('yok', 5), '[LOBİ] Olmayan oyuncuya seviye yazılmamalı');
  ls.fillEmptyWithBots();
  check(ls.getLobbySnapshot().slots.filter(sl => sl.isBot).every(sl => sl.lvl === 0), '[LOBİ] Botların seviye rozeti olmamalı');
} catch (err) {
  failures.push(`[SEVİYE] Test çöktü: ${err.stack || err.message}`);
}

// 🚀 v12.5: Büyük Hazine → 10 sn uçuş (sadece açan uçar, takım tam cephane, kilitler, karşı hamleler)
try {
  const fs2 = new GameSim();
  fs2.addHuman('f1', 'Ucan');
  fs2.updateSettings({ mode: '2v2', mapMode: '0', randomItems: true, skillTree: false, eventMode: 'off' });
  fs2.fillEmptyWithBots();
  fs2.startMatch();
  for (let i = 0; i < 160 && fs2.phase !== 'playing'; i++) fs2.step(0.05);
  const fp = fs2.players.find(p => p.id === 'f1');
  const mate = fs2.players.find(p => p.team === fp.team && p.id !== fp.id);
  const foes = fs2.players.filter(p => p.team !== fp.team);
  // Herkesi güvenli noktalara diz (botlar test sırasında karışmasın)
  const park = (p, x, y) => { p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.submerged = false; p.hp = p.maxHp; p.alive = true; p.breath = 0; p.shield = 0; p.firstHitAvail = false; p.mirrorTimer = 0; p.diveCd = 99; };
  fs2.storm.active = false;
  for (const it of [...fp.items, ...(mate ? mate.items : [])]) { it.usesLeft = 0; it.cd = 3; }
  const mateHp = mate ? mate.hp : 0;
  const mateShield = mate ? (mate.shield || 0) : 0;
  park(fp, 900, 700);
  foes.forEach((f, i) => park(f, 150 + i * 60, 150));
  fs2.megaChest = { x: fp.x, y: fp.y, r: 74, progress: 2.49, duration: 2.5, team: fs2.isSoloMode() ? fp.id : fp.team, contested: false };
  if (mate) park(mate, 100, WORLD_H - 120);
  fs2.megaChestSpawned = true;
  fs2.step(0.05);
  check(fs2.megaChest === null, '[V12.5] Büyük Hazine dolunca açılmalı');
  check(fp.flyTimer > 9 && fp.flyTimer <= 10, `[V12.5] Sandığı açan 10 sn uçmalı (flyTimer=${fp.flyTimer})`);
  check(!mate || mate.flyTimer === 0, '[V12.5] Takım arkadaşı uçmamalı');
  check(fp.items.every(it => it.usesLeft === it.maxUses && it.cd === 0), '[V12.5] Uçan oyuncu da tam cephane almalı');
  check(!mate || mate.items.every(it => it.usesLeft === it.maxUses && it.cd === 0), '[V12.5] Takım arkadaşları tam cephane almalı');
  check(!mate || ((mate.shield || 0) === mateShield && mate.hp <= mateHp), '[V12.5] Eski kalkan/HP ödülü verilmemeli');
  const snapF = fs2.getStateSnapshot().players.find(p => p.id === fp.id);
  check(snapF.fly > 9 && typeof snapF.fb === 'number', '[V12.5] Snapshot uçuş süresi (fly) ve saçılma (fb) taşımalı');

  // Kilitler: item, SPACE, dalış
  const usesBefore = fp.items.map(it => it.usesLeft);
  fs2.triggerItem(fp.id, 0, 0);
  fs2.triggerItem(fp.id, 1, 0);
  check(fp.items.every((it, i) => it.usesLeft === usesBefore[i]), '[V12.5] Uçarken itemler kullanılamamalı');
  const spaceBefore = fp.spaceCd;
  fs2.triggerSpace(fp.id, 0);
  check(fp.spaceCd === spaceBefore && !fp.ramActive, '[V12.5] Uçarken SPACE kilitli olmalı');
  fp.diveCd = 0;
  fs2.toggleDive(fp.id);
  check(!fp.submerged, '[V12.5] Uçarken dalış kilitli olmalı');

  // Seri atış: basılı tutunca uçuş mermisi çıkar, saçılma büyür
  fs2.projectiles = [];
  fs2.setInput(fp.id, { mx: 0, my: 0, aim: 0, fh: 1 });
  for (let i = 0; i < 30; i++) fs2.step(1 / 60);
  const fb = fs2.projectiles.filter(pr => pr.kind === 'flybullet' && pr.ownerId === fp.id);
  check(fb.length >= 2, `[V12.5] Sol tık basılıyken seri atış yapmalı (${fb.length} mermi)`);
  check(fp.flyBloom > 0.2, `[V12.5] Seri atışta saçılma artmalı (bloom=${fp.flyBloom.toFixed(2)})`);
  fs2.setInput(fp.id, { mx: 0, my: 0, aim: 0, fh: 0 });
  for (let i = 0; i < 60; i++) fs2.step(1 / 60);
  check(fp.flyBloom < 0.05, '[V12.5] Ateş bırakılınca saçılma sönmeli');

  // Uçuş mermisi: dalgıcı vurmaz, yüzeydekini vurur, mesafeyle hasar düşer
  const foe = foes[0];
  fs2.projectiles = [];
  fs2.barrels = [];
  fs2.kraken = null;
  park(foe, 1400, 300);
  foe.stunTimer = 5; foe.spaceCd = 99; // hedef bot yetenekle (Hayalet ışınlanması vb.) kaçmasın
  foe.submerged = true; foe.breath = foe.maxBreath;
  const hpSub = foe.hp;
  fs2._spawnProjectile(fp, { kind: 'flybullet', firearm: false, x: foe.x - 30, y: foe.y, vx: 820, vy: 0, r: 5, maxDist: 540, damage: 6, knockback: 0, falloff: true, ignoreObstacles: true, bouncesLeft: 0 });
  fs2.step(1 / 60);
  check(foe.hp === hpSub, '[V12.5] Uçuş mermisi su altındakini vurmamalı');
  foe.submerged = false; foe.breath = 0;
  fs2.projectiles = [];
  const hpNear = foe.hp;
  fs2._spawnProjectile(fp, { kind: 'flybullet', firearm: false, x: foe.x - 20, y: foe.y, vx: 820, vy: 0, r: 5, maxDist: 540, damage: 6, knockback: 0, falloff: true, ignoreObstacles: true, bouncesLeft: 0 });
  fs2.step(1 / 60);
  const nearDmg = hpNear - foe.hp;
  check(nearDmg > 5, `[V12.5] Yakın uçuş mermisi tam hasar vermeli (${nearDmg.toFixed(2)})`);
  fs2.projectiles = [];
  foe.hp = foe.maxHp;
  const hpFar = foe.hp;
  fs2._spawnProjectile(fp, { kind: 'flybullet', firearm: false, x: foe.x - 20, y: foe.y, vx: 820, vy: 0, r: 5, maxDist: 540, damage: 6, knockback: 0, falloff: true, ignoreObstacles: true, bouncesLeft: 0, traveled: 520 });
  fs2.step(1 / 60);
  const farDmg = hpFar - foe.hp;
  check(farDmg > 0 && farDmg < nearDmg * 0.75, `[V12.5] Uzak uçuş mermisi düşük hasar vermeli (yakın ${nearDmg.toFixed(2)} / uzak ${farDmg.toFixed(2)})`);

  // Uçan oyuncu %15 fazla hasar alır
  const ref = foes[1] || foe;
  fp.hp = fp.maxHp; fp.shield = 0; fp.breath = 0; fp.firstHitAvail = false;
  fs2._applyDamage(fp, 20, ref.id, 0, 0, 'test');
  const flyLoss = fp.maxHp - fp.hp;
  check(Math.abs(flyLoss - 23) < 0.6, `[V12.5] Uçan oyuncu rakipten %15 fazla hasar almalı (${flyLoss.toFixed(2)})`);

  // Yerdeki tuzak uçanı tutmaz
  fs2.traps = [{ id: 99901, kind: 'anchor', ownerId: foe.id, team: foe.team, x: fp.x, y: fp.y, r: 60, damage: 20, rootDur: 2, armTimer: 0, life: 10 }];
  const hpTrap = fp.hp;
  fs2.step(1 / 60);
  check(fp.rootTimer === 0 && fp.hp >= hpTrap - 0.5 && fs2.traps.length === 1, '[V12.5] Yerdeki tuzak uçan oyuncuyu tutmamalı');
  fs2.traps = [];

  // Engellerin üstünden geçer, süre bitince boş noktaya iner
  const rock = (fs2.currentMap.rocks || []).find(o => o.type === 'rock' && o.r >= 30);
  check(Boolean(rock), '[V12.5] Test haritasında kaya olmalı');
  if (rock) {
    // Diğer oyuncular karışmasın (sersemletme/yavaşlatma)
    for (const o of fs2.players) if (o !== fp) { o.alive = false; o.respawnTimer = 99; }
    fs2.projectiles = [];
    fp.stunTimer = 0; fp.slowTimer = 0; fp.slowFactor = 1; fp.rootTimer = 0;
    fp.x = rock.x - rock.r - 60; fp.y = rock.y; fp.vx = 0; fp.vy = 0;
    fs2.setInput(fp.id, { mx: 1, my: 0, aim: 0, fh: 0 });
    let crossed = false;
    for (let i = 0; i < 300 && !crossed; i++) {
      fs2.step(1 / 60);
      if (fp.x > rock.x) crossed = true;
    }
    check(crossed, '[V12.5] Uçan oyuncu kayanın üstünden geçebilmeli');
    fp.x = rock.x; fp.y = rock.y; fp.vx = 0; fp.vy = 0;
    fs2.setInput(fp.id, { mx: 0, my: 0, aim: 0, fh: 0 });
    fp.flyTimer = 0.01;
    fs2.step(1 / 60);
    check(fp.flyTimer === 0, '[V12.5] Süre bitince uçuş kapanmalı');
    check(!fs2._hitsObstacle(fp.x, fp.y, fp.r, fs2.currentMap), '[V12.5] Kaya üstünde biten uçuş boş noktaya inmeli');
  }

  // Ölüm/yeniden doğuşta uçuş sıfırlanır
  fs2._startFlight(fp);
  fp.hp = 1; fp.shield = 0; fp.breath = 0;
  fs2._applyDamage(fp, 50, foe.id, 0, 0, 'test');
  check(!fp.alive && fp.flyTimer === 0, '[V12.5] Batınca uçuş sıfırlanmalı');

  // Bot uçarken ateş eder
  const bot = fs2.players.find(p => p.isBot && p.team !== fp.team) || fs2.players.find(p => p.isBot);
  const enemyOfBot = mate || fs2.players.find(p => p.team !== bot.team);
  for (const o of fs2.players) if (o !== bot && o !== enemyOfBot) { o.alive = false; o.respawnTimer = 99; }
  // Haritaya göre arada kaya kalmasın: görüş hattı açık bir satır seç
  let laneY = 600;
  for (let y = 300; y <= 1300; y += 50) {
    const m = fs2.currentMap;
    if (hasLineOfSight(m, 1000, y, 1250, y) && !fs2._hitsObstacle(1000, y, 40, m) && !fs2._hitsObstacle(1250, y, 40, m)) { laneY = y; break; }
  }
  park(bot, 1000, laneY);
  bot.stunTimer = 0; bot.slowFactor = 1;
  if (enemyOfBot) {
    park(enemyOfBot, 1250, laneY);
    // Hedef kıpırdamasın / görünmez olmasın (sis, mürekkep, item): sabit, hep görünür hedef
    enemyOfBot.isBot = false;
    fs2.inputs[enemyOfBot.id] = { mx: 0, my: 0, aim: 0 };
    enemyOfBot.revealTimer = 99;
    enemyOfBot.hp = enemyOfBot.maxHp = 99999;
  }
  bot.blindTimer = 0;
  fs2.zones = [];
  fs2.projectiles = [];
  let botShots = 0;
  const origFire = fs2._fireFlightGun.bind(fs2);
  fs2._fireFlightGun = (pp) => { if (pp === bot) botShots++; origFire(pp); };
  fs2._startFlight(bot);
  for (let i = 0; i < 90; i++) fs2.step(1 / 60);
  check(botShots >= 2, `[V12.5] Bot uçarken seri atış yapmalı (atış=${botShots})`);
} catch (err) {
  failures.push(`[V12.5 UÇUŞ] Test çöktü: ${err.stack || err.message}`);
}

console.log('=== 13: Sandık Baskını (2v2 Altın Kapmaca) ===');
try {
  // Kapasite: 5 kişiyle Baskın'a geçilemez
  const cap = new GameSim();
  cap.updateSettings({ mode: 'ffa' });
  for (const id of ['a', 'b', 'c', 'd', 'e']) cap.addHuman(id, id);
  check(cap.updateSettings({ mode: 'raid' }) === true && cap.settings.teamSize === 3, '[BASKIN] 5 kişiyle Baskın 3v3 olarak açılmalı');
  check(cap.updateSettings({ mode: '1v1' }) === false && cap.settings.mode === 'raid', '[BASKIN] 5 kişiyle 1v1’e geçilmemeli');

  const rs = new GameSim();
  rs.addHuman('r1', 'Baskinci');
  check(rs.updateSettings({ mode: 'raid', mapMode: '0', randomItems: true, skillTree: false, eventMode: 'off' }) && rs.settings.mode === 'raid', '[BASKIN] Mod seçilebilmeli');
  rs.fillEmptyWithBots();
  rs.startMatch();
  for (let i = 0; i < 200 && rs.phase !== 'playing'; i++) rs.step(0.05);
  check(rs.phase === 'playing' && rs.raid, '[BASKIN] Tur başlamalı ve baskın durumu kurulmalı');
  const ch = rs.raid.chests;
  check(ch.A.x < WORLD_W / 2 && ch.B.x > WORLD_W / 2, '[BASKIN] Takım A sandığı solda, B sağda olmalı');
  check(rs.players.length === 4 && rs.players.every(p => p.role === 'ffa'), '[BASKIN] 4 oyuncu, herkes simetrik rol');
  check(rs.players.filter(p => p.team === 'A').every(p => p.x < WORLD_W / 2) && rs.players.filter(p => p.team === 'B').every(p => p.x > WORLD_W / 2), '[BASKIN] Takımlar kendi sandığının tarafında doğmalı');
  check(rs.phaseTimer >= RAID.minRoundSec - 1, `[BASKIN] Tur süresi en az ${RAID.minRoundSec} sn olmalı`);
  check(rs.getHunterTeam() === null, '[BASKIN] Avcı takım olmamalı');
  for (const map of SEA_MAPS) {
    const rr = rs._setupRaid(map);
    check(['A', 'B'].every(t => !rs._hitsObstacle(rr.chests[t].x, rr.chests[t].y, RAID.chestR, map)), `[BASKIN] ${map.id} sandığı engel içinde olmamalı`);
  }

  const me = rs.players.find(p => p.id === 'r1');
  const myTeam = me.team;
  const foeTeam = myTeam === 'A' ? 'B' : 'A';
  const foe = rs.players.find(p => p.team === foeTeam);
  for (const o of rs.players) if (o !== me) { o.alive = false; o.respawnTimer = 999; }
  const park = (p, x, y) => { p.x = x; p.y = y; p.vx = 0; p.vy = 0; p.submerged = false; p.alive = true; p.respawnTimer = 0; p.hp = p.maxHp; p.flyTimer = 0; };
  rs.setInput('r1', { mx: 0, my: 0, aim: 0 });

  // Rakip sandıktan kap
  park(me, ch[foeTeam].x, ch[foeTeam].y);
  rs.step(0.05);
  check(rs.raid.carriers[me.id] === foeTeam, '[BASKIN] Rakip sandığa değince altın kapılmalı');
  check(rs.getStateSnapshot().players.find(p => p.id === 'r1').hasGold === true, '[BASKIN] Snapshot taşıyıcıyı göstermeli');
  check(me.revealTimer > 0, '[BASKIN] Taşıyıcı herkese görünür olmalı');
  me.diveCd = 0; me.breath = me.maxBreath; me.inShallow = false; me.onIce = false;
  rs.toggleDive(me.id);
  check(!me.submerged, '[BASKIN] Altınla dalınamamalı');

  // Kendi sandığına teslim
  park(me, ch[myTeam].x, ch[myTeam].y);
  rs.step(0.05);
  check(rs.raid.scores[myTeam] === 1 && !rs.raid.carriers[me.id], '[BASKIN] Kendi sandığına teslim 1 puan vermeli');
  check(rs._stat(me.id).golds === 1, '[BASKIN] Teslim istatistiği tutulmalı');

  // Batınca altın suya düşer, rakip dokununca geri döner
  park(me, ch[foeTeam].x, ch[foeTeam].y);
  rs.step(0.05);
  park(me, 800, 500);
  me.shield = 0; me.firstHitAvail = false; me.mirrorTimer = 0;
  rs._applyDamage(me, 99999, null);
  if (me.alive) { me.hp = 0; rs._applyDamage(me, 99999, null); }
  check(!me.alive && rs.raid.loose.length === 1 && rs.raid.loose[0].owner === foeTeam && !rs.raid.carriers[me.id], '[BASKIN] Batan taşıyıcının altını suya düşmeli');
  const g = rs.raid.loose[0];
  park(foe, g.x, g.y);
  rs.setInput(foe.id, { mx: 0, my: 0, aim: 0 });
  for (let i = 0; i < 14; i++) { park(foe, g.x, g.y); rs.step(0.05); }
  check(rs.raid.loose.length === 0 && !rs.raid.carriers[foe.id], '[BASKIN] Sahibi takım dokununca altın sandığına dönmeli');
  foe.alive = false; foe.respawnTimer = 999;

  // Kimse dokunmazsa kendiliğinden döner
  rs.raid.loose.push({ id: 99901, owner: foeTeam, x: 800, y: 300, life: 0.1, grace: 0 });
  rs.step(0.05); rs.step(0.05); rs.step(0.05);
  check(!rs.raid.loose.some(l => l.id === 99901), '[BASKIN] Sahipsiz altın süre dolunca dönmeli');

  // 3. teslim turu bitirir
  for (let i = 0; i < 80 && !me.alive; i++) rs.step(0.05);
  rs.raid.scores[myTeam] = RAID.goal - 1;
  park(me, ch[foeTeam].x, ch[foeTeam].y);
  rs.step(0.05);
  park(me, ch[myTeam].x, ch[myTeam].y);
  rs.step(0.05);
  check(rs.phase === 'round_end' && rs.roundWinnerTeam === myTeam && rs.scores[myTeam] === 1, `[BASKIN] ${RAID.goal}. teslim turu kazandırmalı`);

  // Süre biterse eşit skor berabere
  for (let i = 0; i < 400 && rs.phase !== 'playing'; i++) {
    for (const sl of rs.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) rs.setPlayerItems(sl.id, rs._botPickItems('ffa'), true);
    rs.step(0.05);
  }
  check(rs.phase === 'playing' && rs.raid.scores.A === 0 && rs.raid.scores.B === 0, '[BASKIN] Yeni turda altın skoru sıfırlanmalı');
  for (const o of rs.players) { o.alive = false; o.respawnTimer = 999; }
  rs.raid.scores.A = 1; rs.raid.scores.B = 1;
  rs.raid.sinks = { A: 0, B: 0 };
  rs.phaseTimer = 0.01;
  rs.step(0.05);
  check(rs.phase === 'round_end' && rs.roundWinnerTeam === null, '[BASKIN] Altın ve batırma eşitse berabere olmalı');
  for (let i = 0; i < 400 && rs.phase !== 'playing'; i++) {
    for (const sl of rs.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) rs.setPlayerItems(sl.id, rs._botPickItems('ffa'), true);
    rs.step(0.05);
  }
  for (const o of rs.players) { o.alive = false; o.respawnTimer = 999; }
  rs.raid.scores.A = 2; rs.raid.scores.B = 2;
  rs.raid.sinks = { A: 1, B: 4 };
  rs.phaseTimer = 0.01;
  rs.step(0.05);
  check(rs.phase === 'round_end' && rs.roundWinnerTeam === 'B', '[BASKIN] Altın eşitse daha çok batıran takım kazanmalı');
  check(rs.storm.active === false, '[BASKIN] Fırtına çemberi kapalı olmalı (sandıklar kenarda)');

  // Botlar tam maçı kendi başına oynayıp altın taşıyabilmeli
  const bs = new GameSim();
  bs.updateSettings({ mode: 'raid', mapMode: '2', roundEvents: false });
  bs.fillEmptyWithBots();
  bs.startMatch();
  let botGold = 0;
  for (let i = 0; i < 14000 && bs.phase !== 'match_end'; i++) {
    bs.step(0.05);
    if (bs.raid) botGold = Math.max(botGold, bs.raid.scores.A + bs.raid.scores.B);
  }
  check(botGold >= 1, `[BASKIN] Botlar en az 1 altın teslim etmeli (teslim=${botGold})`);
  check(bs.round >= 2 && bs.scores.A + bs.scores.B >= 1, `[BASKIN] Bot maçı tur bitirip ilerlemeli (tur=${bs.round})`);
} catch (err) {
  failures.push(`[BASKIN] Test çöktü: ${err.stack || err.message}`);
}

console.log('=== 14: Takım Modlarında 3v3 (5. Oyuncu + Bot) ===');
try {
  // 4 kişi 2v2 lobide; 5. kişi gelince lobi kendiliğinden 3v3'e açılır
  const t = new GameSim();
  ['p1', 'p2', 'p3', 'p4'].forEach(id => t.addHuman(id, id));
  check(t.settings.teamSize === 2 && t.getActiveSlots().length === 4, '[3v3] 4 kişide 2v2 kalmalı');
  const idx5 = t.addHuman('p5', 'p5');
  check(idx5 >= 0 && t.settings.teamSize === 3 && t.getActiveSlots().length === 6, `[3v3] 5. kişi gelince 3v3 açılmalı (slot ${idx5})`);
  check(t.getLobbySnapshot().slots.length === 6 && t.getLobbySnapshot().settings.teamSize === 3, '[3v3] Lobi snapshotı 6 slot ve takım boyutunu taşımalı');
  check(t.addHuman('p6', 'p6') >= 0 && t.addHuman('p7', 'p7') === -1, '[3v3] 6. kişi girmeli, 7. reddedilmeli');
  t.removeHuman('p6');
  t.startMatch();
  const teamA = t.getActiveSlots(true).filter(sl => sl.team === 'A');
  const teamB = t.getActiveSlots(true).filter(sl => sl.team === 'B');
  check(teamA.length === 3 && teamB.length === 3, `[3v3] Takımlar 3/3 olmalı (${teamA.length}/${teamB.length})`);
  const bots = t.getActiveSlots(true).filter(sl => sl.isBot);
  check(bots.length === 1, `[3v3] 5 insanla tam 1 bot eklenmeli (bot=${bots.length})`);
  for (let i = 0; i < 300 && t.phase !== 'playing'; i++) {
    for (const sl of t.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) t.setPlayerItems(sl.id, t._botPickItems(t.getTeamRole(sl.team)), true);
    t.step(0.05);
  }
  check(t.phase === 'playing' && t.players.length === 6, `[3v3] 6 oyunculu tur başlamalı (faz ${t.phase})`);
  check(t.players.filter(pl => pl.role === 'hunter').length === 3 && t.players.filter(pl => pl.role === 'prey').length === 3, '[3v3] 3 avcı - 3 av olmalı');
  const posKeys = new Set(t.players.map(pl => `${Math.round(pl.x)},${Math.round(pl.y)}`));
  check(posKeys.size === 6, '[3v3] 6 oyuncu farklı noktalarda doğmalı');

  // Her haritada her tarafın 3 doğma noktası engelsiz ve sahada olmalı
  for (const m of SEA_MAPS) {
    for (const side of ['hunter', 'prey']) {
      const sps = t._sideSpawns(m, side);
      check(sps.length === 3, `[3v3] ${m.id}/${side}: 3 doğma noktası olmalı`);
      for (const sp of sps) {
        check(!t._hitsObstacle(sp.x, sp.y, 20, m) && sp.x > 40 && sp.x < WORLD_W - 40 && sp.y > 40 && sp.y < WORLD_H - 40, `[3v3] ${m.id}/${side}: doğma noktası engelde (${sp.x},${sp.y})`);
      }
      const third = sps[2];
      check(side === 'hunter' ? third.x < WORLD_W / 2 : third.x > WORLD_W / 2, `[3v3] ${m.id}/${side}: 3. nokta kendi yarısında olmalı`);
    }
  }

  // Host 3 kişiyle elle 3v3 açabilir; 2v2'ye dönünce 5./6. slottakiler ilk 4 slota taşınır
  const h = new GameSim();
  ['q1', 'q2', 'q3'].forEach(id => h.addHuman(id, id));
  check(h.updateSettings({ teamSize: 3 }) === true && h.getActiveSlots().length === 6, '[3v3] Host elle 3v3 açabilmeli');
  h.switchTeam('q1');
  h.switchTeam('q2');
  const movedTo = h.slots.filter(sl => sl.id && !sl.isBot).map(sl => sl.idx);
  h.updateSettings({ teamSize: 2 });
  const humansAfter = h.getActiveSlots().filter(sl => sl.id && !sl.isBot).length;
  check(humansAfter === 3 && !h.slots[4].id && !h.slots[5].id, `[3v3] 2v2'ye dönünce insanlar ilk 4 slota taşınmalı (önce ${movedTo})`);

  // 3v3 bot maçları (avcı/av ve Sandık Baskını) takılmadan ilerlemeli
  for (const mode of ['2v2', 'raid']) {
    const b = new GameSim();
    b.updateSettings({ mode, teamSize: 3, mapMode: mode === 'raid' ? '4' : '5', totalRounds: 2 });
    b.fillEmptyWithBots();
    b.startMatch();
    let ticks = 0;
    while (b.phase !== 'match_end' && ticks < 16000) { b.step(0.05); ticks++; }
    check(b.phase === 'match_end' && b.players.length === 6, `[3v3] ${mode} 3v3 bot maçı bitmeli (faz ${b.phase}, ${ticks} kare)`);
    JSON.stringify(b.getStateSnapshot());
  }
} catch (err) {
  failures.push(`[3v3] Test çöktü: ${err.stack || err.message}`);
}

console.log('=== 15: Harita–Mod Kilidi ===');
try {
  const idxOf = id => SEA_MAPS.findIndex(m => m.id === id);
  const raid3 = allowedMapIndices('raid', 3).map(i => SEA_MAPS[i].id);
  check(JSON.stringify(raid3) === JSON.stringify(['korsan_enkazi', 'akinti_koyu', 'hayalet_sis', 'buzul_bogazi', 'girdap_gozu']), `[KİLİT] 3v3 Baskın havuzu yanlış (${raid3})`);
  check(!allowedMapIndices('raid', 2).includes(idxOf('volkanik_resif')) && allowedMapIndices('raid', 2).length === SEA_MAPS.length - 1, '[KİLİT] 2v2 Baskında sadece Volkanik kapalı olmalı');
  for (const mode of ['2v2', '1v1', 'ffa', 'crown']) {
    for (const ts of [2, 3]) check(allowedMapIndices(mode, ts).length === SEA_MAPS.length, `[KİLİT] ${mode}/${ts} tüm haritalar açık olmalı`);
  }
  check(isMapAllowed({ id: 'x', onlyModes: ['raid@3'] }, 'raid', 3) && !isMapAllowed({ id: 'x', onlyModes: ['raid@3'] }, 'raid', 2)
    && !isMapAllowed({ id: 'x', onlyModes: ['raid@3'] }, 'ffa', 2), '[KİLİT] onlyModes (moda özel harita) çalışmalı');
  for (const m of SEA_MAPS) {
    if (m.excludeModes) check(typeof m.lockNote === 'string' && m.lockNote.length > 5, `[KİLİT] ${m.id} kilit sebebi (lockNote) yazmalı`);
  }

  // Kilitli harita seçilemez; mod değişince sabit harita kilitliyse Dönüşümlü'ye döner
  const k = new GameSim();
  k.updateSettings({ mode: 'raid' });
  k.updateSettings({ mapMode: String(idxOf('volkanik_resif')) });
  check(k.settings.mapMode === 'rotate', '[KİLİT] Baskında Volkanik seçilememeli');
  k.updateSettings({ mode: 'ffa' });
  k.updateSettings({ mapMode: String(idxOf('volkanik_resif')) });
  check(k.settings.mapMode === String(idxOf('volkanik_resif')), '[KİLİT] FFA’da Volkanik seçilebilmeli');
  k.updateSettings({ mode: 'raid' });
  check(k.settings.mapMode === 'rotate', '[KİLİT] Baskına geçince kilitli sabit harita Dönüşümlü’ye dönmeli');
  k.updateSettings({ mapMode: String(idxOf('korsan_limani')) });
  check(k.settings.mapMode === String(idxOf('korsan_limani')), '[KİLİT] 2v2 Baskında Korsan Limanı seçilebilmeli');
  k.updateSettings({ teamSize: 3 });
  check(k.settings.mapMode === 'rotate', '[KİLİT] 3v3’e geçince Korsan Limanı Dönüşümlü’ye dönmeli');

  // 5. kişi gelip lobi kendiliğinden 3v3 olursa da kilit uygulanmalı
  const a = new GameSim();
  a.updateSettings({ mode: 'raid', mapMode: String(idxOf('mercan_plaji')) });
  ['u1', 'u2', 'u3', 'u4', 'u5'].forEach(id => a.addHuman(id, id));
  check(a.settings.teamSize === 3 && a.settings.mapMode === 'rotate', '[KİLİT] Otomatik 3v3’te kilitli harita Dönüşümlü’ye dönmeli');

  // Dönüşüm sadece açık haritalardan çekilmeli (uzatma turları dahil)
  const r = new GameSim();
  r.updateSettings({ mode: 'raid', teamSize: 3, totalRounds: 8 });
  r.fillEmptyWithBots();
  r.startMatch();
  const allowed = new Set(allowedMapIndices('raid', 3));
  check(r.mapOrder.length === allowed.size && r.mapOrder.every(i => allowed.has(i)), '[KİLİT] Harita sırası sadece açık haritalardan oluşmalı');
  const seen = new Set();
  for (let round = 1; round <= 10; round++) { r.round = round; r.startDraft(); seen.add(r.mapIndex); }
  check([...seen].every(i => allowed.has(i)) && seen.size === allowed.size, `[KİLİT] 3v3 Baskın turları kilitli haritaya düşmemeli (${[...seen]})`);
  // Ayar bir şekilde kilitli haritada kalsa bile (eski kayıt vb.) maç kilitli haritada başlamamalı
  r.settings.mapMode = String(idxOf('volkanik_resif'));
  r.round = 1; r.startDraft();
  check(allowed.has(r.mapIndex), '[KİLİT] Kilitli sabit harita maçta dönüşüme düşmeli');
} catch (err) {
  failures.push(`[KİLİT] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 16. 🎓 İLK DALIŞ ÖĞRETİCİSİ & İLK KEZ İPUÇLARI
// ============================================================
console.log('=== 16: İlk Dalış Öğreticisi & İpuçları ===');
try {
  const cues = [];
  const ts = new GameSim();
  const hits = [];
  const tut = new TutorialRunner((c) => cues.push(c));
  ts.onEvent = (ev) => { if (ev.type === 'dummy_hit') { hits.push(ev); tut.onSimEvent(ev, 'me'); } };
  ts.addHuman('me', 'Çaylak');
  ts.step(0.05);
  tut.begin(ts, 'me');
  const me = () => ts.players.find(p => p.id === 'me');
  const tick = (sec, fn) => { for (let t = 0; t < sec; t += 0.05) { fn?.(); ts.step(0.05); tut.update(ts, 'me', 0.05); } };

  check(ts.players.length === 1 && !ts.slots.some(sl => sl.isBot), '[ÖĞRETİCİ] Koyda bot olmamalı (sadece oyuncu)');
  check(tut.step.id === 'move' && ts.getStateSnapshot().tutorialMarker?.x === TUTORIAL_RINGS[0].x, '[ÖĞRETİCİ] İlk adım halka ve işaretçi ile başlamalı');

  // Halka noktaları: suda, engelsiz, sığ suyun ve kumsalın dışında
  const cove = SEA_MAPS[3];
  for (const pt of [...TUTORIAL_RINGS, FIRE_SPOT]) {
    check(!ts._hitsObstacle(pt.x, pt.y, 22, cove) && pt.y > cove.beach.shallowY + 40 && !ts._isOnLand(pt.x, pt.y, cove), `[ÖĞRETİCİ] Halka engelde/sığ suda (${pt.x},${pt.y})`);
  }
  check(hasLineOfSight(cove, FIRE_SPOT.x, FIRE_SPOT.y, ts.lobbyDummy.x, ts.lobbyDummy.y), '[ÖĞRETİCİ] Atış noktasından kuklaya görüş hattı açık olmalı');

  // 1) Yüz: halkalara sırayla git (yanlış sırada sayılmaz)
  const last = TUTORIAL_RINGS[TUTORIAL_RINGS.length - 1];
  me().x = last.x; me().y = last.y; tick(0.1);
  check(tut.ringIdx === 0, '[ÖĞRETİCİ] Sıradaki olmayan halka sayılmamalı');
  for (let i = 0; i < TUTORIAL_RINGS.length; i++) {
    const r = TUTORIAL_RINGS[i];
    me().x = r.x + RING_RADIUS * 0.5; me().y = r.y; me().vx = 0; me().vy = 0;
    tick(0.1);
  }
  check(tut.step.id === 'dive' && cues.includes('ring') && cues.includes('step'), `[ÖĞRETİCİ] 3 halka sonrası dalış adımı (adım: ${tut.step.id})`);

  // 2) Dal: 2 sn su altında kal (yüzeye çıkınca sayaç sıfırlanır)
  ts.toggleDive('me');
  tick(0.8);
  ts.toggleDive('me');
  tick(0.2);
  check(tut.step.id === 'dive' && tut.diveHeld === 0, '[ÖĞRETİCİ] Erken yüzeye çıkınca dalış sayacı sıfırlanmalı');
  me().diveCd = 0;
  ts.toggleDive('me');
  check(me().submerged, '[ÖĞRETİCİ] Halka 3 noktasında dalınabilmeli');
  tick(2.2);
  check(tut.step.id === 'melee', `[ÖĞRETİCİ] 2 sn dalış sonrası yakın dövüş adımı (adım: ${tut.step.id})`);
  check(me().items[0].id === 'cutlass', '[ÖĞRETİCİ] 1. slota Korsan Palası verilmeli');

  // 3) Pala: kuklaya 2 vuruş
  const dm = ts.lobbyDummy;
  const aimDummy = () => Math.atan2(dm.y - me().y, dm.x - me().x);
  for (let i = 0; i < 2; i++) {
    if (me().submerged) ts.toggleDive('me');
    me().x = dm.x - 50; me().y = dm.y + 10; me().vx = 0; me().vy = 0;
    me().items[0].cd = 0;
    ts.triggerItem('me', 0, aimDummy());
    tick(0.05);
  }
  check(hits.filter(h => h.kind === 'melee').length >= 2, '[ÖĞRETİCİ] Pala vuruşu melee olarak bildirilmeli');
  check(tut.step.id === 'firearm' && me().items[1].id === 'flintlock', `[ÖĞRETİCİ] Pala sonrası tabanca adımı (adım: ${tut.step.id})`);

  // 4) Tabanca: atış noktasından kuklaya mermi isabeti
  let fired = false;
  tick(1.5, () => {
    if (!fired) {
      me().x = FIRE_SPOT.x; me().y = FIRE_SPOT.y; me().vx = 0; me().vy = 0;
      me().items[1].cd = 0;
      ts.triggerItem('me', 1, aimDummy());
      fired = true;
    }
  });
  check(hits.some(h => h.kind === 'shot' && h.by === 'me'), '[ÖĞRETİCİ] Tabanca isabeti "shot" olarak bildirilmeli');
  check(tut.step.id === 'space', `[ÖĞRETİCİ] Tabanca sonrası SPACE adımı (adım: ${tut.step.id})`);

  // 5) SPACE: kuklanın dibinde atıl
  me().x = dm.x - 40; me().y = dm.y; me().spaceCd = 0;
  ts.triggerSpace('me', aimDummy());
  tick(0.1);
  check(hits.some(h => h.kind === 'space'), '[ÖĞRETİCİ] SPACE çarpması "space" olarak bildirilmeli');
  check(tut.step.id === 'roles' && TUTORIAL_STEPS.find(st => st.id === 'roles').info, '[ÖĞRETİCİ] SPACE sonrası bilgi kartı (Av & Avcı)');
  tick(3);
  check(tut.step.id === 'roles', '[ÖĞRETİCİ] Bilgi kartı kendiliğinden geçmemeli');
  check(TUTORIAL_STEPS.every(st => st.title && st.text), '[ÖĞRETİCİ] Her adımın başlığı ve metni olmalı');

  // 6) Mezuniyet maçı: 1v1, kolay bot, olaysız, 2 tur
  tut.next(ts, 'me');
  check(tut.step.id === 'match' && ts.phase === 'draft', `[ÖĞRETİCİ] Devam ile maç (draft) başlamalı (faz: ${ts.phase})`);
  check(ts.settings.mode === '1v1' && ts.settings.botLevel === 'easy' && ts.settings.eventMode === 'off' && ts.totalRounds === 2, '[ÖĞRETİCİ] Maç ayarları 1v1 / kolay / olaysız / 2 tur olmalı');
  check(ts.mapIndex === Number(TUTORIAL_MATCH_SETTINGS.mapMode), '[ÖĞRETİCİ] Maç sabit haritada oynanmalı');
  check(ts.getActiveSlots(true).filter(sl => sl.isBot).length === 1, '[ÖĞRETİCİ] Tam 1 bot rakip olmalı');
  check(ts.getStateSnapshot().tutorialMarker === null, '[ÖĞRETİCİ] Maçta işaretçi olmamalı');
  check(/Avcı|Av/.test(matchHint(ts, 'me')), '[ÖĞRETİCİ] Draft ipucu role göre olmalı');
  tut.next(ts, 'me');
  check(tut.step.id === 'match', '[ÖĞRETİCİ] Maç adımı atlanamamalı');

  let hintsOk = true;
  let mt = 0;
  const rolesSeen = new Set();
  while (ts.phase !== 'match_end' && mt < 20000) {
    mt++;
    if (ts.phase === 'draft') {
      const mySlot = ts.slots.find(sl => sl.id === 'me');
      const want = ts.getTeamRole(mySlot.team) === 'hunter' ? 'Avcısın' : 'Avsın';
      if (!matchHint(ts, 'me').includes(want)) hintsOk = false;
      for (const sl of ts.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) ts.setPlayerItems(sl.id, ts._botPickItems(ts.getTeamRole(sl.team)), true);
    }
    if (ts.phase === 'playing') {
      if (me()) rolesSeen.add(me().role);
      if (mt % 40 === 0 && typeof matchHint(ts, 'me') !== 'string') hintsOk = false;
      if (mt % 40 === 0 && me()?.alive && !matchHint(ts, 'me')) hintsOk = false;
    }
    ts.step(0.05);
    tut.update(ts, 'me', 0.05);
  }
  check(ts.phase === 'match_end', `[ÖĞRETİCİ] Mezuniyet maçı bitmeli (faz: ${ts.phase}, ${mt} kare)`);
  check(hintsOk, '[ÖĞRETİCİ] Maç içinde her an bir yönlendirme olmalı');
  check(rolesSeen.has('hunter') && rolesSeen.has('prey'), '[ÖĞRETİCİ] Oyuncu hem Avcı hem Av olmalı');
  check(tut.finished && cues.filter(c => c === 'graduate').length === 1, '[ÖĞRETİCİ] Maç sonunda bir kez mezuniyet');
  tut.update(ts, 'me', 0.05);
  check(cues.filter(c => c === 'graduate').length === 1, '[ÖĞRETİCİ] Mezuniyet tekrar tetiklenmemeli');

  // Maçtan çıkıp yeniden başlatma
  const t2 = new TutorialRunner();
  const s2 = new GameSim();
  s2.addHuman('me', 'x');
  t2.begin(s2, 'me');
  while (t2.step.id !== 'match') t2.next(s2, 'me');
  s2.backToLobby();
  t2.restartMatch(s2);
  check(s2.phase === 'draft' && s2.settings.mode === '1v1', '[ÖĞRETİCİ] Mezuniyet maçı yeniden başlatılabilmeli');

  // Ödül: bir kez, kayıt normalize edilince korunur
  const prog = defaultProgress('2026-11-30');
  check(prog.tutorialDone === false, '[ÖĞRETİCİ] Yeni kayıtta öğretici bitmemiş olmalı');
  check(claimTutorialReward(prog) === TUTORIAL_XP && prog.xp === TUTORIAL_XP && prog.tutorialDone, '[ÖĞRETİCİ] İlk mezuniyet XP vermeli');
  check(claimTutorialReward(prog) === 0 && prog.xp === TUTORIAL_XP, '[ÖĞRETİCİ] Mezuniyet XP’si ikinci kez verilmemeli');
  check(normalizeProgress(JSON.parse(JSON.stringify(prog)), '2026-11-30').tutorialDone === true, '[ÖĞRETİCİ] tutorialDone kayıtta korunmalı');
  check(normalizeProgress({ xp: 10 }, '2026-11-30').tutorialDone === false, '[ÖĞRETİCİ] Eski kayıtta tutorialDone false olmalı');
  check(BOAT_SKINS.some(sk => sk.lockedBy === TUTORIAL_ACH), '[ÖĞRETİCİ] Mezuniyet kıyafeti başarıma bağlı olmalı');

  // İpuçları
  const seen = new Set();
  const st = { phase: 'playing', mode: 'raid', players: [{ id: 'me', team: 'A', alive: true, submerged: false, breath: 70, maxBreath: 70 }], storm: { active: true }, rescueBuoys: [] };
  check(pickTip({ ...st, phase: 'draft' }, 'me', seen) === null, '[İPUCU] Sadece oyun sırasında ipucu');
  check(pickTip(st, 'me', seen) === 'mode_raid', '[İPUCU] Önce mod ipucu gelmeli');
  seen.add('mode_raid');
  check(pickTip(st, 'me', seen) === 'storm', '[İPUCU] Görülen ipucu tekrar gelmemeli, sıradaki fırtına olmalı');
  seen.add('storm');
  check(pickTip(st, 'me', seen) === null, '[İPUCU] Uygun ipucu kalmayınca null');
  const st2 = { ...st, storm: { active: false }, players: [{ ...st.players[0], submerged: true, breath: 10 }], rescueBuoys: [{ team: 'A' }] };
  check(pickTip(st2, 'me', seen) === 'breath', '[İPUCU] Nefes azalınca nefes ipucu');
  check(['mode_2v2', 'mode_1v1', 'mode_ffa', 'mode_crown', 'mode_raid'].every(k => TIPS[k]?.text), '[İPUCU] Her modun ipucu olmalı');
  const mem = { d: {}, getItem(k) { return this.d[k] ?? null; }, setItem(k, v) { this.d[k] = String(v); } };
  saveSeenTips(mem, new Set(['storm', 'flight']));
  const back = loadSeenTips(mem);
  check(back.has('storm') && back.has('flight') && back.size === 2, '[İPUCU] Görülen ipuçları kaydedilip okunmalı');
  mem.d.derinav_tips_v1 = '{bozuk';
  check(loadSeenTips(mem).size === 0, '[İPUCU] Bozuk kayıt boş küme dönmeli');
} catch (err) {
  failures.push(`[ÖĞRETİCİ] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 17. 🎥 KILLCAM (son saniyelerin tekrarı)
// ============================================================
console.log('=== 17: Killcam ===');
try {
  const ks = new GameSim();
  ks.updateSettings({ mode: 'ffa', totalRounds: 2, eventMode: 'off', roundDuration: 120 });
  ks.addHuman('me', 'Kurban');
  ks.startMatch();
  for (let i = 0; i < 400 && ks.phase !== 'playing'; i++) {
    for (const sl of ks.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) ks.setPlayerItems(sl.id, ks._botPickItems('ffa'), true);
    ks.step(0.05);
  }
  check(ks.phase === 'playing', `[KILLCAM] FFA turu başlamalı (faz ${ks.phase})`);
  const rec = new KillcamRecorder();
  let clock = 10000;
  const tickRec = (sec) => {
    for (let t = 0; t < sec; t += 0.033) {
      // Botlar kendi aralarında / oyuncuyu batırmasın (test belirleyici olsun)
      for (const p of ks.players) { p.vx = 0; p.vy = 0; p.stunTimer = 1; }
      ks.projectiles = [];
      ks.step(0.033);
      clock += 33;
      const snap = ks.getStateSnapshot();
      snap.ts = clock;
      rec.record(snap);
    }
  };
  tickRec(7);
  check(rec.buf.length > 150 && rec.buf[rec.buf.length - 1].ts - rec.buf[0].ts <= KILLCAM.keepMs + 40, `[KILLCAM] Tampon ~${KILLCAM.keepMs} ms ile sınırlı olmalı (${rec.buf.length} kayıt)`);
  check(rec.findDeathTs('me') === null, '[KILLCAM] Batmadan ölüm zamanı olmamalı');

  // Bir bot oyuncuyu batırsın
  const meP = ks.players.find(p => p.id === 'me');
  const bot = ks.players.find(p => p.isBot && p.alive);
  meP.shield = 0;
  ks._applyDamage(meP, 9999, bot.id, 0, 0, 'Korsan Tabancası');
  const deathClock = clock + 33;
  tickRec(1.2);
  const deathTs = rec.findDeathTs('me');
  check(deathTs === deathClock, `[KILLCAM] Ölüm anı ilk batık pakette olmalı (${deathTs} / ${deathClock})`);
  const meNow = ks.getStateSnapshot().players.find(p => p.id === 'me');
  check(meNow.deathRecap?.killerId === bot.id && meNow.deathRecap?.src === 'Korsan Tabancası', '[KILLCAM] Ölüm kaydında katil kimliği ve silah olmalı');

  const newest = rec.buf[rec.buf.length - 1].ts;
  const plan = planKillcam(meNow, deathTs, newest);
  check(plan && plan.slow && plan.fromTs === deathTs - KILLCAM.preMs && plan.toTs === deathTs + KILLCAM.postMs, '[KILLCAM] 1 canlı modda tam tekrar (yavaş çekimli) planlanmalı');
  check(planKillcam({ ...meNow, alive: true }, deathTs, newest) === null, '[KILLCAM] Canlıyken tekrar olmamalı');

  const kp = new KillcamPlayer(rec.clip(plan.fromTs, plan.toTs), { myId: 'me', deathTs, slow: plan.slow });
  check(kp.viewerId === bot.id, '[KILLCAM] Kamera katili izlemeli');
  check(kp.clip.length > 100, `[KILLCAM] Tekrar en az ~4 sn kayıt içermeli (${kp.clip.length})`);
  const first = kp.view();
  check(first.__killcam && first.__interp && first.players.find(p => p.id === 'me')?.alive === true, '[KILLCAM] Tekrar canlıyken başlamalı');
  const real = kp.totalRealMs();
  const span = plan.toTs - plan.fromTs;
  check(real > span + 1000 && real < span + 2500, `[KILLCAM] Yavaş çekim süreyi uzatmalı (${Math.round(real)} ms / ${span} ms)`);
  let crossings = 0;
  let frames = 0;
  let posOk = true;
  let lastProg = 0;
  while (!kp.done && frames < 2000) {
    if (kp.step(16)) crossings++;
    const v = kp.view();
    if (v.players.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) posOk = false;
    if (kp.progress() < lastProg) posOk = false;
    lastProg = kp.progress();
    frames++;
  }
  check(kp.done && crossings === 1, `[KILLCAM] Tekrar bitmeli ve ölüm anı bir kez geçilmeli (${crossings})`);
  check(Math.abs(frames * 16 - real) < 120, `[KILLCAM] Gerçek süre tahmini tutmalı (${frames * 16} / ${Math.round(real)})`);
  check(posOk, '[KILLCAM] Ara değerlenmiş konumlar geçerli ve ilerleme tekdüze olmalı');
  check(kp.view().players.find(p => p.id === 'me')?.alive === false, '[KILLCAM] Tekrar batık hâlde bitmeli');

  // Katil yoksa (fırtına vb.) kamera kendi teknende
  const rec2 = new KillcamRecorder();
  rec2.buf = rec.buf.map(e => ({ ...e, players: new Map([...e.players].map(([id, p]) => [id, id === 'me' && p.deathRecap ? { ...p, deathRecap: { ...p.deathRecap, killerId: null } } : p])) }));
  const kp2 = new KillcamPlayer(rec2.clip(plan.fromTs, plan.toTs), { myId: 'me', deathTs, slow: true });
  check(kp2.viewerId === 'me', '[KILLCAM] Katil yoksa kamera kendi tekneni izlemeli');

  // Yeniden doğma: süre yetmezse kısa tekrar ya da hiç
  const quick = planKillcam({ ...meNow, lives: 1, respawnTimer: 2.2 }, deathTs, newest);
  check(quick && !quick.slow && quick.toTs - quick.fromTs <= 2200 - 150 && quick.toTs - quick.fromTs >= KILLCAM.minMs, `[KILLCAM] Doğmaya 2.2 sn varken kısa tekrar (${JSON.stringify(quick)})`);
  check(planKillcam({ ...meNow, lives: 1, respawnTimer: 1.2 }, deathTs, newest) === null, '[KILLCAM] Doğmaya çok az kalmışsa tekrar olmamalı');
  check(planKillcam({ ...meNow, lives: 1, respawnTimer: 12 }, deathTs, newest)?.slow === true, '[KILLCAM] Uzun bekleme varsa tam tekrar');

  // Tur bitince / yeni tur başlayınca tampon temizlenir
  rec.record({ phase: 'round_end', ts: clock + 100, round: ks.round, players: [] });
  check(rec.buf.length === 0, '[KILLCAM] Oyun dışı fazda tampon temizlenmeli');
  rec.record({ phase: 'playing', ts: clock + 200, round: 1, players: [] });
  rec.record({ phase: 'playing', ts: clock + 233, round: 2, players: [] });
  check(rec.buf.length === 1 && rec.buf[0].state.round === 2, '[KILLCAM] Yeni turda tampon sıfırlanmalı');
  rec.record({ phase: 'playing', ts: clock + 233, round: 2, players: [] });
  rec.record({ phase: 'playing', round: 2, players: [] });
  check(rec.buf.length === 1, '[KILLCAM] Tekrarlanan / zaman damgasız paket eklenmemeli');
} catch (err) {
  failures.push(`[KILLCAM] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 18. 🗓️ HAFTALIK ETKİNLİK
// ============================================================
console.log('=== 18: Haftalık Etkinlik ===');
try {
  // Hafta anahtarı: Pazartesi başlar, yerel saat
  check(weekStartKey(new Date(2026, 10, 30, 10)) === '2026-11-30', '[ETKİNLİK] 30 Kasım 2026 Pazartesi haftası başlatmalı');
  check(weekStartKey(new Date(2026, 11, 6, 23, 59)) === '2026-11-30', '[ETKİNLİK] Pazar gecesi hâlâ aynı hafta');
  check(weekStartKey(new Date(2026, 11, 7, 0, 0)) === '2026-12-07', '[ETKİNLİK] Pazartesi 00:00 yeni hafta');
  check(weekKeyFromDay('2026-12-03') === '2026-11-30' && weekKeyFromDay('2027-01-01') === '2026-12-28', '[ETKİNLİK] Gün → hafta dönüşümü (yıl geçişi dahil)');
  check(msUntilWeekReset(new Date(2026, 11, 6, 23, 0, 0)) === 3600000, '[ETKİNLİK] Hafta sonu geri sayımı');
  // Ardışık haftalar: indeks 1 artar, 8 haftada 8 etkinliğin hepsi bir kez
  const seenEv = [];
  let idxOk = true;
  let prevIdx = null;
  for (let i = 0; i < 8; i++) {
    const wk = weekStartKey(new Date(2026, 2, 2 + i * 7, 12)); // Mart (yaz saati geçişi dahil)
    const ix = weekIndex(wk);
    if (prevIdx !== null && ix !== prevIdx + 1) idxOk = false;
    prevIdx = ix;
    seenEv.push(weeklyEventFor(wk).id);
  }
  check(idxOk, '[ETKİNLİK] Hafta indeksi her hafta 1 artmalı');
  check(new Set(seenEv).size === WEEKLY_EVENTS.length, `[ETKİNLİK] 8 haftada her etkinlik bir kez (${seenEv})`);
  check(weeklyTag('2026-11-30') === `2026-11-30:${weeklyEventFor('2026-11-30').id}`, '[ETKİNLİK] Etiket hafta + etkinlik');

  // Etkinlik tanımları geçerli
  const statKeys = new Set(['matches', 'wins', 'sinks', 'damage', 'ambushes', 'rescues', 'barrels', 'powerups', 'survived', 'preySurvived', 'roundsWon', 'mvps', 'onlineMatches']);
  check(WEEKLY_EVENTS.length === 8 && new Set(WEEKLY_EVENTS.map(e => e.id)).size === 8, '[ETKİNLİK] 8 benzersiz etkinlik');
  for (const ev of WEEKLY_EVENTS) {
    const st = weeklyEventSettings(ev);
    const map = SEA_MAPS[Number(st.mapMode)];
    check(map && map.id === ev.map, `[ETKİNLİK] ${ev.id}: harita bulunamadı (${ev.map})`);
    check(map && isMapAllowed(map, st.mode, 2), `[ETKİNLİK] ${ev.id}: harita bu modda kilitli`);
    check(ROUND_EVENTS.some(r => r.id === st.eventMode), `[ETKİNLİK] ${ev.id}: tur olayı geçersiz`);
    check(ev.quests.length === 3 && ev.quests.every(q => statKeys.has(q.key) && q.target > 0 && q.xp > 0) && new Set(ev.quests.map(q => q.id)).size === 3, `[ETKİNLİK] ${ev.id}: görevler geçersiz`);
    const sk = BOAT_SKINS.find(b => b.id === ev.skin);
    check(sk && sk.lockedByEvent === ev.id && /^#[0-9a-f]{6}$/i.test(sk.hull), `[ETKİNLİK] ${ev.id}: ödül kıyafeti yok/hatalı`);
  }

  // Sim: etiket konur, ilgisiz ayarla kalır, etkinlik ayarı değişince düşer
  const evA = WEEKLY_EVENTS.find(e => e.id === 'kraken_avi');
  const tagA = '2026-11-30:kraken_avi';
  const ws = new GameSim();
  ws.addHuman('h', 'Kurucu');
  ws.updateSettings({ ...weeklyEventSettings(evA), eventTag: tagA });
  check(ws.settings.eventTag === tagA && weeklySettingsMatch(ws.settings, evA), '[ETKİNLİK] Etkinlik ayarları + etiket uygulanmalı');
  check(ws.getStateSnapshot().eventTag === tagA && ws.getLobbySnapshot().settings.eventTag === tagA, '[ETKİNLİK] Etiket anlık görüntülerde olmalı');
  ws.updateSettings({ totalRounds: 2, roundDuration: 60, botLevel: 'hard', mode: 'ffa' });
  check(ws.settings.eventTag === tagA, '[ETKİNLİK] Tur sayısı / süre / bot / aynı mod etiketi düşürmemeli');
  ws.updateSettings({ lives: 3 });
  check(ws.settings.eventTag === null && !weeklySettingsMatch(ws.settings, evA), '[ETKİNLİK] Can ayarı değişince etiket düşmeli');
  ws.updateSettings({ ...weeklyEventSettings(evA), eventTag: tagA });
  ws.updateSettings({ mapMode: 'rotate' });
  check(ws.settings.eventTag === null, '[ETKİNLİK] Harita değişince etiket düşmeli');
  ws.updateSettings({ eventTag: 'x'.repeat(200) });
  check(ws.settings.eventTag === null, '[ETKİNLİK] Aşırı uzun etiket reddedilmeli');
  // Mod reddedilirse eşleşme yok (1v1'e 3 kişiyle geçilemez)
  const w3 = new GameSim();
  ['a', 'b', 'c'].forEach(id => w3.addHuman(id, id));
  const ev1 = WEEKLY_EVENTS.find(e => e.settings.mode === '1v1');
  w3.updateSettings({ ...weeklyEventSettings(ev1), eventTag: 'w:1v1' });
  check(!weeklySettingsMatch(w3.settings, ev1), '[ETKİNLİK] Mod reddedilince ayarlar etkinlikle eşleşmemeli');

  // Her etkinlik gerçekten oynanabilir: doğru harita + olay, maç sonuna kadar çökme yok, etiket maç boyunca kalır
  for (const ev of WEEKLY_EVENTS) {
    const g = new GameSim();
    g.addHuman('me', 'Ben');
    g.updateSettings({ ...weeklyEventSettings(ev), eventTag: `t:${ev.id}`, totalRounds: 2, roundDuration: 45 });
    g.startMatch();
    let ticks = 0;
    let mapOk = true;
    let evOk = true;
    while (g.phase !== 'match_end' && ticks < 16000) {
      ticks++;
      if (g.phase === 'draft') {
        for (const sl of g.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) g.setPlayerItems(sl.id, g._botPickItems(g.getTeamRole(sl.team)), true);
      }
      if (g.phase === 'playing') {
        if (SEA_MAPS[g.mapIndex].id !== ev.map) mapOk = false;
        if (g.roundEvent !== ev.settings.eventMode) evOk = false;
      }
      g.step(0.05);
    }
    check(g.phase === 'match_end', `[ETKİNLİK] ${ev.id}: maç bitmeli (faz ${g.phase})`);
    check(mapOk && evOk, `[ETKİNLİK] ${ev.id}: her tur etkinlik haritası ve olayı olmalı (harita ${mapOk}, olay ${evOk})`);
    check(g.getStateSnapshot().eventTag === `t:${ev.id}`, `[ETKİNLİK] ${ev.id}: etiket maç sonunda da olmalı`);
  }

  // İlerleme: sadece bu haftanın etiketi sayılır; 3 görev → bonus + kıyafet (bir kez)
  const day = '2026-12-02';
  const wk = weekKeyFromDay(day);
  const evNow = weeklyEventFor(wk);
  const pr = defaultProgress(day);
  check(pr.weekly.week === wk && pr.weekly.eventId === evNow.id && pr.weekly.quests.length === 3 && pr.eventSkins.length === 0, '[ETKİNLİK] Yeni kayıtta bu haftanın görevleri');
  const big = { won: true, sinks: 50, damage: 99999, ambushes: 50, rescues: 50, barrels: 50, powerups: 50, survived: 50, preySurvived: 50, roundsWon: 50, mvp: true };
  const r0 = applyMatch(pr, { ...big }, 'k0');
  check(!r0.weeklyCounted && pr.weekly.quests.every(q => q.progress === 0), '[ETKİNLİK] Etiketsiz maç sayılmamalı');
  const r1 = applyMatch(pr, { ...big, eventTag: weeklyTag('2026-11-23') }, 'k1');
  check(!r1.weeklyCounted, '[ETKİNLİK] Geçen haftanın etiketi sayılmamalı');
  const xpBefore = pr.xp;
  const r2 = applyMatch(pr, { ...big, eventTag: weeklyTag(wk) }, 'k2');
  const playQ = evNow.quests.findIndex(q => q.key === 'matches');
  check(r2.weeklyCounted && pr.weekly.quests[playQ].progress === 1, '[ETKİNLİK] Etiketli maç sayılmalı (maç görevi 1)');
  const doneAfter = pr.weekly.quests.filter(q => q.done).length;
  check(doneAfter === 2 && r2.weeklyCompleted.length === 2 && !r2.weeklyBonusXp, `[ETKİNLİK] Büyük maçta 3 maç görevi hariç 2 görev bitmeli (${doneAfter})`);
  applyMatch(pr, { ...big, eventTag: weeklyTag(wk) }, 'k3');
  const r4 = applyMatch(pr, { ...big, eventTag: weeklyTag(wk) }, 'k4');
  check(r4.weeklyBonusXp === WEEKLY_BONUS_XP && r4.newEventSkin === evNow.skin && pr.eventSkins.includes(evNow.id) && pr.weekly.bonusClaimed, '[ETKİNLİK] 3 görev bitince bonus + kıyafet');
  check(r4.gained >= r4.matchXp.total + WEEKLY_BONUS_XP + evNow.quests[playQ].xp, '[ETKİNLİK] Etkinlik XP’si toplama eklenmeli');
  const r5 = applyMatch(pr, { ...big, eventTag: weeklyTag(wk) }, 'k5');
  check(!r5.weeklyBonusXp && !r5.newEventSkin && r5.weeklyCompleted.length === 0, '[ETKİNLİK] Bonus ikinci kez verilmemeli');
  check(pr.xp > xpBefore, '[ETKİNLİK] XP artmalı');
  // Kayıt: aynı hafta korunur, yeni hafta görevleri sıfırlar ama kıyafet kalıcı
  const same = normalizeProgress(JSON.parse(JSON.stringify(pr)), '2026-12-06');
  check(same.weekly.bonusClaimed && same.weekly.quests.every(q => q.done), '[ETKİNLİK] Aynı haftada ilerleme korunmalı');
  const next = normalizeProgress(JSON.parse(JSON.stringify(pr)), '2026-12-07');
  check(next.weekly.week === '2026-12-07' && next.weekly.quests.every(q => q.progress === 0) && !next.weekly.bonusClaimed, '[ETKİNLİK] Yeni haftada görevler sıfırlanmalı');
  check(next.eventSkins.includes(evNow.id), '[ETKİNLİK] Etkinlik kıyafeti kalıcı olmalı');
  check(normalizeProgress({ eventSkins: ['uydurma', evNow.id, evNow.id] }, day).eventSkins.length === 1, '[ETKİNLİK] Geçersiz/tekrarlı kıyafet kaydı temizlenmeli');
  check(normalizeProgress({ weekly: { week: wk, eventId: 'baska', quests: [] } }, day).weekly.eventId === evNow.id, '[ETKİNLİK] Bozuk haftalık kayıt yenilenmeli');
} catch (err) {
  failures.push(`[ETKİNLİK] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 19. 🏆 MAÇIN ANI
// ============================================================
console.log('=== 19: Maçın Anı ===');
try {
  const toPlaying = (g) => {
    for (let i = 0; i < 600 && g.phase !== 'playing'; i++) {
      for (const sl of g.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) g.setPlayerItems(sl.id, g._botPickItems(g.getTeamRole(sl.team)), true);
      g.step(0.05);
    }
  };
  const ps = new GameSim();
  ps.updateSettings({ mode: 'ffa', totalRounds: 2, eventMode: 'off', roundDuration: 120 });
  ps.addHuman('me', 'Kahraman');
  ps.startMatch();
  toPlaying(ps);
  check(ps.phase === 'playing' && ps.players.length >= 4, `[POTG] FFA turu en az 4 oyuncuyla başlamalı (${ps.players.length})`);
  const col = new MomentCollector();
  let clock = 50000;
  const kc = new KillcamRecorder();
  const tick = (sec, freeze = true) => {
    for (let t = 0; t < sec; t += 0.033) {
      if (freeze) for (const p of ps.players) { p.vx = 0; p.vy = 0; p.stunTimer = 1; } // botlar kendi aralarında batırmasın
      ps.step(0.033);
      clock += 33;
      const snap = ps.getStateSnapshot();
      snap.ts = clock;
      col.record(snap);
      kc.record(snap);
    }
  };
  tick(3.5);
  check(Number.isFinite(ps.getStateSnapshot().mt) && Array.isArray(ps.getStateSnapshot().moments), '[POTG] Pakette mt ve moments olmalı');
  const me = ps.players.find(p => p.id === 'me');
  const foes = ps.players.filter(p => p.id !== 'me');
  // Kahraman 1.5 sn arayla iki rakibi batırır → tek "ÇİFTE BATIRMA" anı
  foes[0].shield = 0;
  ps._applyDamage(foes[0], 9999, 'me', 0, 0, 'Korsan Tabancası');
  const kill1Clock = clock + 33;
  const kill1Mt = Math.round(ps.matchTime * 1000);
  tick(1.5);
  foes[1].shield = 0;
  ps._applyDamage(foes[1], 9999, 'me', 0, 0, 'Barut Fıçısı');
  tick(0.5);
  const snapM = ps.getStateSnapshot().moments;
  const chain = snapM.find(m => m.pid === 'me');
  check(snapM.length === 1 && chain && chain.kills === 2 && chain.ks.length === 2, `[POTG] İki batırma tek anda birleşmeli (${JSON.stringify(snapM.map(m => [m.title, m.kills]))})`);
  check(chain && /ÇİFTE/.test(chain.title) && chain.score >= 100 + 100 + 120 + 60 && chain.w === Math.round(chain.score * 1.15), `[POTG] Çifte batırma puanı + fıçı bonusu + oyuncu ağırlığı (${chain?.score}/${chain?.w})`);
  check(chain && chain.sub.includes(foes[0].name) && chain.sub.includes(foes[1].name), '[POTG] Açıklamada iki kurban olmalı');
  check(Math.abs(tsAtMatchTime(kc.buf, kill1Mt) - kill1Clock) <= 40, `[POTG] An süresi paket zamanına çevrilmeli (${tsAtMatchTime(kc.buf, kill1Mt)} / ${kill1Clock})`);
  check(!col.clips.has(chain.id), '[POTG] Seri bitmeden klip kesilmemeli');
  // Seri penceresi dışında bir bot başka bir botu batırır → ayrı (daha zayıf) an
  tick(5.5);
  check(col.clips.has(chain.id), '[POTG] Seri bitince klip kesilmeli');
  foes[2].shield = 0;
  ps._applyDamage(foes[2], 9999, foes[3] ? foes[3].id : 'me', 0, 0, 'Korsan Tabancası');
  tick(5.5);
  check(ps.moments.length === 2 && ps.bestMoment().id === chain.id, '[POTG] En iyi an çifte batırma olmalı');
  check(col.clips.size === 2, `[POTG] İki anın da klibi olmalı (${col.clips.size})`);
  const c = col.clips.get(chain.id);
  check(c.focusTs.length === 2 && Math.abs(c.focusTs[0] - kill1Clock) <= 40 && c.clip[0].ts <= kill1Clock - POTG.preMs + 40, '[POTG] Klip ilk batırmadan önce başlamalı, iki odak noktası olmalı');
  check(c.clip[c.clip.length - 1].ts >= c.focusTs[1] + POTG.postMs - 40, '[POTG] Klip son batırmadan sonra devam etmeli');
  // Oynatma: kahramanın gözünden, iki yavaş çekim
  const pick = col.pick({ id: chain.id, title: chain.title });
  check(pick && pick.m.id === chain.id, '[POTG] Kurucunun seçtiği an bulunmalı');
  const pl = col.makePlayer(pick, 'izleyici');
  check(pl && pl.viewerId === 'me', '[POTG] Kamera anın kahramanını izlemeli');
  check(pl.rateAt(c.focusTs[0]) === POTG.slowCfg.rate && pl.rateAt(c.focusTs[1]) === POTG.slowCfg.rate && pl.rateAt(c.clip[0].ts) === 1, '[POTG] Her batırmada yavaş çekim');
  let cross = 0;
  let fr = 0;
  let okPos = true;
  while (!pl.done && fr < 3000) {
    if (pl.step(16)) cross++;
    const v = pl.view();
    if (!v || v.players.some(p => !Number.isFinite(p.x))) okPos = false;
    fr++;
  }
  check(pl.done && cross === 2 && okPos, `[POTG] Tekrar bitmeli, iki an geçilmeli (${cross})`);
  check(fr * 16 > (c.clip[c.clip.length - 1].ts - c.clip[0].ts) + 500 && fr * 16 < 14000, `[POTG] Tekrar süresi makul (${fr * 16} ms)`);
  check(col.pick({ id: 99999 })?.m.id === chain.id && col.pick(null)?.m.id === chain.id, '[POTG] Seçilen an yoksa elimizdeki en iyi an');
  // Maç sonu paketi en iyi anı taşır; maç sonu klipleri silmez; lobi / yeni maç siler
  const realPhase = ps.phase;
  ps.phase = 'match_end';
  const endSnap = ps.getStateSnapshot();
  ps.phase = realPhase;
  check(endSnap.potg?.id === chain.id && endSnap.moments.length === 0, '[POTG] Maç sonu paketinde en iyi an olmalı');
  col.record({ ...endSnap, ts: clock + 100 });
  check(col.clips.size === 2, '[POTG] Maç sonu klipleri silmemeli');
  col.record({ phase: 'draft', round: 1, ts: clock + 200, players: [] });
  check(col.clips.size === 0 && col.pick(null) === null, '[POTG] Yeni maçta eski anlar silinmeli');
  check(new MomentCollector().makePlayer(null, 'x') === null, '[POTG] An yoksa oynatıcı yok');

  // Sade batırma turu bitirirse başlık değişir
  const tb = new GameSim();
  tb.phase = 'playing';
  tb._momentSink({ id: 'x', name: 'X', team: 'A', alive: true, hp: 100, maxHp: 100 }, { name: 'Y', x: 0, y: 0 }, '', false, false);
  tb._endRound('ffa', 'x', 'test', 'X');
  check(tb.moments[0]?.title === '🏁 TURU BİTİREN VURUŞ' && tb.moments[0].score === 170, `[POTG] Sade batırma turu bitirince başlık (${tb.moments[0]?.title})`);

  // Lobide (ısınma) batırma anı yok
  const ls2 = new GameSim();
  ls2.addHuman('a', 'A');
  ls2._momentSink(ls2.players[0] || { id: 'a', name: 'A' }, { name: 'B' }, '', false, false);
  check(ls2.moments.length === 0, '[POTG] Oyun dışında an kaydedilmemeli');

  // Turu bitiren an: ekstra puan + tur sonu ağır çekimi klipte
  const d = new GameSim();
  d.updateSettings({ mode: '1v1', totalRounds: 3, eventMode: 'off', roundDuration: 120 });
  d.addHuman('me', 'Kahraman');
  d.startMatch();
  toPlaying(d);
  const dc = new MomentCollector();
  let dclk = 90000;
  const dtick = (sec) => {
    for (let t = 0; t < sec; t += 0.033) {
      d.step(0.033);
      dclk += 33;
      const sn = d.getStateSnapshot();
      sn.ts = dclk;
      dc.record(sn);
    }
  };
  dtick(4);
  const opp = d.players.find(p => p.id !== 'me');
  opp.shield = 0;
  if (d.players.find(p => p.id === 'me').alive && opp.alive) d._applyDamage(opp, 9999, 'me', 0, 0, 'Sürpriz Çıkış');
  dtick(0.2);
  const lastM = d.moments[d.moments.length - 1];
  check(d.phase === 'round_end' && lastM && lastM.decider && /TURU BİTİRDİ/.test(lastM.title) && lastM.score >= 100 + 70 + 70, `[POTG] Turu bitiren an bonus almalı (${d.phase} ${lastM?.title} ${lastM?.score})`);
  dtick(2.5);
  const dClip = dc.clips.get(lastM?.id);
  check(dClip && dClip.clip.some(e => e.state.phase === 'round_end'), '[POTG] Tur bitiren anın klibi tur sonu karelerini içermeli');
  dtick(6);
  check(d.phase !== 'round_end' && dc.clips.has(lastM?.id), `[POTG] Sonraki tura geçince klip korunmalı (${d.phase})`);

  // Tam bot maçı: maç sonu an = en iyi an, istemcide klibi var
  const fm = new GameSim();
  fm.updateSettings({ mode: 'ffa', totalRounds: 2, eventMode: 'off', roundDuration: 50, botLevel: 'hard' });
  fm.addHuman('me', 'Ben');
  fm.startMatch();
  const fc = new MomentCollector();
  let fclk = 1000;
  let n = 0;
  while (fm.phase !== 'match_end' && n < 20000) {
    n++;
    if (fm.phase === 'draft') for (const sl of fm.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) fm.setPlayerItems(sl.id, fm._botPickItems('ffa'), true);
    fm.step(0.033);
    fclk += 33;
    if (n % 2 === 0) {
      const sn = fm.getStateSnapshot();
      sn.ts = fclk;
      fc.record(sn);
    }
  }
  const fs = fm.getStateSnapshot();
  fs.ts = fclk + 33;
  fc.record(fs);
  check(fm.phase === 'match_end' && fm.moments.length > 0, `[POTG] Bot maçında an olmalı (${fm.moments.length})`);
  check(fs.potg && fs.potg.id === fm.bestMoment().id && fm.moments.every(m => m.w <= fs.potg.w), '[POTG] Maç sonu anı en yüksek puanlı an olmalı');
  const fp = fc.pick(fs.potg);
  check(fp && fp.m.id === fs.potg.id && fc.clips.size <= POTG.maxClips, `[POTG] 15 Hz paketle bile seçilen anın klibi olmalı (${fc.clips.size} klip)`);
  check(fp && fc.makePlayer(fp, 'me') !== null, '[POTG] Seçilen an oynatılabilmeli');
} catch (err) {
  failures.push(`[POTG] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 20. 👁️ SEYİRCİ MODU
// ============================================================
console.log('=== 20: Seyirci Modu ===');
try {
  const P = (id, team, o = {}) => ({ id, team, slotIdx: o.slotIdx ?? 0, alive: true, hp: 100, maxHp: 100, sinks: 0, respawnTimer: 0, lives: 0, ...o });
  // Takım modu: sadece takım arkadaşları
  const st2 = {
    phase: 'playing',
    mode: '2v2',
    players: [
      P('me', 'A', { slotIdx: 0, alive: false, deathRecap: { killerId: 'e1' } }),
      P('t1', 'A', { slotIdx: 1 }),
      P('e1', 'B', { slotIdx: 2, sinks: 3 }),
      P('e2', 'B', { slotIdx: 3 })
    ]
  };
  check(shouldSpectate(st2, 'me'), '[SEYİRCİ] Elenince seyirciye geçilmeli');
  check(spectateCandidates(st2, 'me').map(p => p.id).join() === 't1', '[SEYİRCİ] Takım modunda sadece takım arkadaşı izlenmeli');
  check(pickSpectateTarget(st2, 'me') === 't1', '[SEYİRCİ] Katil rakipse takım arkadaşı seçilmeli');
  check(cycleSpectate(st2, 'me', 't1', 1) === 't1', '[SEYİRCİ] Tek aday varken değiştirme aynı kalır');
  check(!shouldSpectate({ ...st2, players: st2.players.map(p => p.id === 'me' ? { ...p, alive: true } : p) }, 'me'), '[SEYİRCİ] Canlıyken seyirci yok');
  check(!shouldSpectate({ ...st2, players: st2.players.map(p => p.id === 'me' ? { ...p, respawnTimer: 2.1, lives: 1 } : p) }, 'me'), '[SEYİRCİ] Yeniden doğacaksa seyirci yok');
  check(!shouldSpectate({ ...st2, players: st2.players.map(p => p.id === 't1' ? { ...p, alive: false } : p) }, 'me'), '[SEYİRCİ] Takım arkadaşı da battıysa rakip izlenmez');
  check(!shouldSpectate({ ...st2, phase: 'draft' }, 'me') && !shouldSpectate(st2, 'yok') && !shouldSpectate(null, 'me'), '[SEYİRCİ] Oyun dışı / bilinmeyen oyuncu');
  // 3v3: sıra slot sırasına göre, ileri-geri döner
  const st3 = {
    phase: 'playing',
    mode: '3v3',
    players: [P('me', 'A', { slotIdx: 0, alive: false }), P('t2', 'A', { slotIdx: 2, sinks: 1 }), P('t1', 'A', { slotIdx: 1, sinks: 4 }), P('e', 'B', { slotIdx: 3 })]
  };
  check(spectateCandidates(st3, 'me').map(p => p.id).join() === 't1,t2', '[SEYİRCİ] Adaylar slot sırasında');
  check(pickSpectateTarget(st3, 'me') === 't1', '[SEYİRCİ] En çok batıran takım arkadaşı seçilmeli');
  check(pickSpectateTarget(st3, 'me', 't2') === 't2', '[SEYİRCİ] Geçerli hedef korunmalı');
  check(cycleSpectate(st3, 'me', 't1', 1) === 't2' && cycleSpectate(st3, 'me', 't2', 1) === 't1' && cycleSpectate(st3, 'me', 't1', -1) === 't2', '[SEYİRCİ] ← → döngüsel');
  const st3b = { ...st3, players: st3.players.map(p => p.id === 't2' ? { ...p, alive: false } : p) };
  check(pickSpectateTarget(st3b, 'me', 't2') === 't1', '[SEYİRCİ] İzlenen batınca sıradakine geçilmeli');
  // FFA: herkes; seni batıran öncelikli
  const stF = {
    phase: 'playing',
    mode: 'ffa',
    players: [P('me', 'me', { alive: false, deathRecap: { killerId: 'k' } }), P('a', 'a', { slotIdx: 1, sinks: 5 }), P('k', 'k', { slotIdx: 2 }), P('d', 'd', { slotIdx: 3, alive: false })]
  };
  check(spectateCandidates(stF, 'me').map(p => p.id).join() === 'a,k', '[SEYİRCİ] FFA’da hayattaki herkes izlenebilir');
  check(pickSpectateTarget(stF, 'me') === 'k', '[SEYİRCİ] FFA’da seni batıran izlenmeli');
  const stF2 = { ...stF, players: stF.players.map(p => p.id === 'k' ? { ...p, alive: false } : p) };
  check(pickSpectateTarget(stF2, 'me') === 'a', '[SEYİRCİ] Katil batmışsa en çok batırana');
  // Gerçek sim: FFA'da elenen oyuncu (1 can)
  const sg = new GameSim();
  sg.updateSettings({ mode: 'ffa', totalRounds: 2, eventMode: 'off', roundDuration: 120 });
  sg.addHuman('me', 'Ben');
  sg.startMatch();
  for (let i = 0; i < 600 && sg.phase !== 'playing'; i++) {
    for (const sl of sg.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) sg.setPlayerItems(sl.id, sg._botPickItems('ffa'), true);
    sg.step(0.05);
  }
  const meS = sg.players.find(p => p.id === 'me');
  const killer = sg.players.find(p => p.isBot && p.alive);
  meS.shield = 0;
  sg._applyDamage(meS, 9999, killer.id, 0, 0, 'Korsan Tabancası');
  sg.step(0.033);
  const snapS = sg.getStateSnapshot();
  check(sg.phase === 'playing' && shouldSpectate(snapS, 'me') && pickSpectateTarget(snapS, 'me') === killer.id, `[SEYİRCİ] Sim: elenen oyuncu katili izlemeli (${sg.phase})`);
  // Taç modunda her zaman yeniden doğulur → seyirci yok
  const sc = new GameSim();
  sc.updateSettings({ mode: 'crown', totalRounds: 2, eventMode: 'off', roundDuration: 120 });
  sc.addHuman('me', 'Ben');
  sc.startMatch();
  for (let i = 0; i < 600 && sc.phase !== 'playing'; i++) {
    for (const sl of sc.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) sc.setPlayerItems(sl.id, sc._botPickItems('ffa'), true);
    sc.step(0.05);
  }
  const meC = sc.players.find(p => p.id === 'me');
  meC.shield = 0;
  sc._applyDamage(meC, 9999, sc.players.find(p => p.isBot && p.alive)?.id, 0, 0, 'Korsan Tabancası');
  sc.step(0.033);
  check(sc.phase === 'playing' && !meC.alive && !shouldSpectate(sc.getStateSnapshot(), 'me'), '[SEYİRCİ] Altın Taç’ta (yeniden doğma) seyirci yok');
} catch (err) {
  failures.push(`[SEYİRCİ] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 21. 🎬 KLİP KAYDI
// ============================================================
console.log('=== 21: Klip Kaydı ===');
try {
  const chrome = (t) => /^video\/webm(;codecs=(vp8|vp9)(,opus)?)?$/.test(t);
  const safari = (t) => /^video\/mp4/.test(t);
  check(pickClipMime(chrome, true) === 'video/webm;codecs=vp9,opus' && pickClipMime(chrome, false) === 'video/webm;codecs=vp9', '[KLİP] Chrome: WebM VP9 seçilmeli');
  check(pickClipMime(safari, true) === 'video/mp4;codecs=avc1,mp4a.40.2' && clipExt(pickClipMime(safari, true)) === 'mp4', '[KLİP] Safari: MP4 seçilmeli');
  check(pickClipMime(() => false) === null && pickClipMime(null) === null && pickClipMime(() => { throw new Error('x'); }) === null, '[KLİP] Destek yoksa null');
  check(clipExt('video/webm;codecs=vp8') === 'webm', '[KLİP] WebM uzantısı');
  const f1 = fitClipSize(2732, 1536);
  check(f1.w === 1280 && f1.h % 2 === 0 && Math.abs(f1.w / f1.h - 2732 / 1536) < 0.01, `[KLİP] Büyük ekran 1280'e küçülmeli, oran korunmalı (${f1.w}x${f1.h})`);
  const f2 = fitClipSize(781, 1689);
  check(f2.w === 782 && f2.h === 1690, `[KLİP] Küçük ekran büyütülmez, kenarlar çift (${f2.w}x${f2.h})`);
  check(fitClipSize(0, 0).w >= 2, '[KLİP] Sıfır boyut güvenli');
  check(clipSlug('🔥 ÇİFTE BATIRMA · TURU BİTİRDİ') === 'cifte-batirma-turu-bitirdi', `[KLİP] Türkçe karakterler sadeleşmeli (${clipSlug('🔥 ÇİFTE BATIRMA · TURU BİTİRDİ')})`);
  check(clipSlug('🐙🐙') === 'klip' && clipSlug('a'.repeat(80)).length <= 32, '[KLİP] Boş / uzun başlık');
  const fn = clipFileName('potg', '🔥 ÇİFTE BATIRMA', new Date(2026, 10, 30, 21, 5, 9), 'video/webm;codecs=vp9,opus');
  check(fn === 'derinav-macin-ani-cifte-batirma-20261130-210509.webm', `[KLİP] Dosya adı (${fn})`);
  check(clipFileName('kc', 'Yunus Bot → Ben', new Date(2026, 0, 2, 3, 4, 5), 'video/mp4').startsWith('derinav-killcam-yunus-bot-ben-20260102-030405') && clipFileName('kc', 'x', new Date(), 'video/mp4').endsWith('.mp4'), '[KLİP] Killcam dosya adı');
  check(clipSupported() === false, '[KLİP] Node’da (tarayıcı yok) desteklenmiyor demeli');
  // WebM süre düzeltmesi: EBML başlık + Segment(bilinmeyen boyut) + Info(TimecodeScale) + Cluster
  const el = (idBytes, data) => {
    const n = data.length;
    return [...idBytes, 0x80 | n, ...data]; // test verisi < 127 bayt
  };
  const ebmlHead = el([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]); // DocType "webm"
  const info = el([0x15, 0x49, 0xa9, 0x66], [0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40]); // TimecodeScale 1000000
  const cluster = [0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe7, 0x81, 0x00];
  const segUnknown = [0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, ...info, ...cluster];
  const webm = new Uint8Array([...ebmlHead, ...segUnknown]);
  const readDur = (b) => {
    for (let i = 0; i + 11 <= b.length; i++) if (b[i] === 0x44 && b[i + 1] === 0x89 && b[i + 2] === 0x88) return new DataView(b.buffer, b.byteOffset + i + 3, 8).getFloat64(0, false);
    return null;
  };
  const fixed = fixWebmDuration(webm, 6543);
  check(fixed.length === webm.length + 11 && readDur(fixed) === 6543, `[KLİP] WebM'e süre eklenmeli (${readDur(fixed)})`);
  const infoAt = ebmlHead.length + 12;
  check(fixed[infoAt + 4] === (0x80 | (info.length - 5 + 11)), '[KLİP] Info boyutu güncellenmeli');
  check(fixed.slice(fixed.length - cluster.length).every((v, i) => v === cluster[i]), '[KLİP] Küme verisi bozulmamalı');
  check(fixWebmDuration(fixed, 100) === fixed, '[KLİP] Süre zaten varsa dokunulmamalı');
  // Bilinen Segment boyutu da güncellenir; TimecodeScale 1000 ise süre ölçeklenir
  const info2 = el([0x15, 0x49, 0xa9, 0x66], [0x2a, 0xd7, 0xb1, 0x82, 0x03, 0xe8]);
  const segBody = [...info2, 0xe7, 0x81, 0x00];
  const known = new Uint8Array([...ebmlHead, 0x18, 0x53, 0x80, 0x67, 0x80 | segBody.length, ...segBody]);
  const fk = fixWebmDuration(known, 2000);
  check(readDur(fk) === 2000 * 1000 && fk[ebmlHead.length + 4] === (0x80 | (segBody.length + 11)), `[KLİP] Bilinen segment boyutu ve ölçek (${readDur(fk)})`);
  check(fixWebmDuration(new Uint8Array([1, 2, 3]), 100).length === 3 && fixWebmDuration(webm, 0) === webm && fixWebmDuration(webm.slice(0, 20), 100).length === 20, '[KLİP] Bozuk / kısa veri güvenli');

  // Tekrar baştan oynatılabilir
  const mk = (ts, alive) => ({ ts, state: { phase: 'playing', players: [] }, players: new Map([['me', { id: 'me', x: ts / 10, y: 0, alive }]]) });
  const clip = [mk(0, true), mk(100, true), mk(200, false), mk(300, false)];
  const kp = new KillcamPlayer(clip, { myId: 'me', deathTs: 200 });
  let n = 0;
  while (!kp.done && n < 500) { kp.step(16); n++; }
  kp.restart();
  check(!kp.done && kp.t === 0 && kp.i === 0 && kp.progress() === 0, '[KLİP] restart tekrarı başa almalı');
  let crossed = 0;
  let m2 = 0;
  while (!kp.done && m2 < 500) { if (kp.step(16)) crossed++; m2++; }
  check(kp.done && crossed === 1 && m2 === n, `[KLİP] Baştan oynatma aynı sürede bitmeli ve ölüm anı yeniden geçilmeli (${m2}/${n})`);
} catch (err) {
  failures.push(`[KLİP] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 22. 📊 GECE ÖZETİ & RAKİPLİK
// ============================================================
console.log('=== 22: Gece Özeti ===');
try {
  const T0 = Date.UTC(2026, 10, 30, 19, 0, 0);
  const n = emptyNight(T0);
  const pl = (name, o = {}) => ({ name, bot: false, won: false, sinks: 0, deaths: 0, damage: 0, rescues: 0, roundsWon: 0, bestStreak: 0, ...o });
  const A = nightKey('Ahmet', false);
  const M = nightKey('Mehmet', false);
  const B = nightKey('Reis Bot', true);
  commitMatch(n, {
    players: [pl('Ahmet', { won: true, sinks: 5, deaths: 2, damage: 900, roundsWon: 3, bestStreak: 3 }), pl('Mehmet', { sinks: 2, deaths: 4, damage: 500, rescues: 1 }), pl('Reis Bot', { bot: true, sinks: 1, deaths: 2 })],
    vs: { [`${A}>${M}`]: 3, [`${M}>${A}`]: 2, [`${A}>${B}`]: 2, [`${B}>${M}`]: 1 },
    moment: { title: '🔥 ÇİFTE BATIRMA', name: 'Ahmet' }
  }, T0 + 600000);
  commitMatch(n, {
    players: [pl('Ahmet', { sinks: 1, deaths: 3, bestStreak: 1 }), pl('Mehmet', { won: true, sinks: 5, deaths: 1, damage: 700, bestStreak: 4 }), pl('Reis Bot', { bot: true })],
    vs: { [`${M}>${A}`]: 3, [`${A}>${M}`]: 1, [`${M}>${M}`]: 5, 'h:Yok>h:Ahmet': 1 },
    moment: null
  }, T0 + 1200000);
  check(n.matches === 2 && n.updatedAt === T0 + 1200000 && n.moments.length === 1 && n.moments[0].match === 1, '[GECE] Maç sayısı ve anlar');
  const pa = n.players[A];
  check(pa.matches === 2 && pa.wins === 1 && pa.sinks === 6 && pa.deaths === 5 && pa.damage === 900 && pa.roundsWon === 3 && pa.bestStreak === 3, `[GECE] Toplamlar birikmeli (${JSON.stringify(pa)})`);
  check(n.players[M].bestStreak === 4 && n.players[B].bot === true, '[GECE] En uzun seri ve bot bayrağı');
  check(n.vs[`${A}>${M}`] === 4 && n.vs[`${M}>${A}`] === 5 && !n.vs[`${M}>${M}`] && !n.vs['h:Yok>h:Ahmet'], '[GECE] Rakiplik birikmeli; kendine / bilinmeyene sayılmaz');
  const tbl = nightTable(n);
  check(tbl.length === 3 && tbl[0].name === 'Mehmet' && tbl[1].name === 'Ahmet', `[GECE] Sıralama: galibiyet eşitse batırma (${tbl.map(r => r.name)})`);
  const riv = rivalries(n);
  check(riv.length === 1 && riv[0].aName === 'Mehmet' && riv[0].ab === 5 && riv[0].ba === 4, `[GECE] 2+ gerçek oyuncu varken sadece onların rakipliği, önde olan solda (${JSON.stringify(riv)})`);
  const rivAll = rivalries(n, false);
  check(rivAll.length === 3 && rivAll[0].total === 9, '[GECE] Botlar dahil rakiplik listesi');
  const nem = nemesisOf(n, A);
  check(nem.nemesis?.name === 'Mehmet' && nem.nemesis.n === 5 && nem.victim?.name === 'Mehmet' && nem.victim.n === 4, '[GECE] Baş belası ve kurban');
  check(nemesisOf(n, 'h:yok').nemesis === null, '[GECE] Bilinmeyen oyuncu için boş');
  // Discord metni
  const txt = nightDiscordText(n, T0 + 1200000);
  const lines = txt.split('\n');
  check(txt.length > 0 && txt.length <= NIGHT.discordMax && lines.filter(l => l === '```').length === 2, '[GECE] Discord metni kod bloğu içermeli, sınırın altında');
  const tableLines = lines.slice(lines.indexOf('```') + 1, lines.lastIndexOf('```'));
  check(tableLines.length === 4 && new Set(tableLines.map(l => l.length)).size === 1, `[GECE] Tablo satırları hizalı olmalı (${tableLines.map(l => l.length)})`);
  check(txt.includes('Mehmet **5** – **4** Ahmet') && txt.includes('Maç 1: 🔥 ÇİFTE BATIRMA — Ahmet'), '[GECE] Rakiplik ve anlar metinde');
  check(nightDiscordText(emptyNight()) === '' && nightDiscordText(null) === '', '[GECE] Boş gece → boş metin');
  // Kalabalık gecede sınır aşılmaz
  const big = emptyNight(T0);
  for (let i = 0; i < 30; i++) {
    const ps = Array.from({ length: 8 }, (_, j) => pl(`Oyuncu${j}UzunIsim`, { won: j === i % 8, sinks: j }));
    const vs = {};
    for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) if (a !== b) vs[`${nightKey(`Oyuncu${a}UzunIsim`, false)}>${nightKey(`Oyuncu${b}UzunIsim`, false)}`] = 1;
    commitMatch(big, { players: ps, vs, moment: { title: '💥 ÜÇLÜ BATIRMA · TURU BİTİRDİ', name: 'Oyuncu1UzunIsim' } }, T0 + i * 1000);
  }
  check(big.moments.length === NIGHT.maxMoments && nightDiscordText(big).length <= NIGHT.discordMax, `[GECE] Kalabalık gecede sınırlar (${nightDiscordText(big).length} karakter)`);
  // Kayıt doğrulama
  const re = normalizeNight(JSON.parse(JSON.stringify(n)), T0 + 1200000 + 3600000);
  check(re.matches === 2 && re.players[A].sinks === 6 && re.vs[`${M}>${A}`] === 5 && re.moments.length === 1, '[GECE] Kayıttan aynen yüklenmeli');
  check(normalizeNight(n, T0 + 1200000 + NIGHT.keepMs + 1).matches === 0, '[GECE] 10 saatten eski gece sıfırlanmalı');
  check(normalizeNight({ v: 2 }).matches === 0 && normalizeNight(null).matches === 0 && normalizeNight('x').matches === 0, '[GECE] Bozuk kayıt → boş gece');
  const evil = normalizeNight({ v: 1, startedAt: T0, updatedAt: T0, matches: -5, players: { 'x:hack': { sinks: 9 }, 'h:Ali': { sinks: 'çok', wins: 2.6, name: '<b>Ali</b>' } }, vs: { 'h:Ali>h:Yok': 3 } }, T0 + 1000);
  check(evil.matches === 0 && !evil.players['x:hack'] && evil.players['h:Ali'].sinks === 0 && evil.players['h:Ali'].wins === 3 && Object.keys(evil.vs).length === 0, '[GECE] Geçersiz alanlar temizlenmeli');

  // Sim entegrasyonu: maç sonu geceye işlenir, lobi / maç sonu paketinde görünür, bir maç bir kez sayılır
  const g = new GameSim();
  g.updateSettings({ mode: 'ffa', totalRounds: 2, eventMode: 'off', roundDuration: 45, botLevel: 'hard' });
  g.addHuman('me', 'Kaptan Ali');
  check(g.getLobbySnapshot().night === null, '[GECE] Maç yokken lobide gece yok');
  const playMatch = () => {
    g.startMatch();
    let k = 0;
    while (g.phase !== 'match_end' && k < 20000) {
      k++;
      if (g.phase === 'draft') for (const sl of g.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) g.setPlayerItems(sl.id, g._botPickItems('ffa'), true);
      g.step(0.05);
    }
    return g.phase === 'match_end';
  };
  check(playMatch(), '[GECE] Bot maçı bitmeli');
  const totalSinks = Object.values(g.matchStats).reduce((a, st) => a + st.sinks, 0);
  const vsSum = Object.values(g.night.vs).reduce((a, c) => a + c, 0);
  check(g.night.matches === 1 && Object.keys(g.night.players).length === g.players.length, `[GECE] Maç sonu: 1 maç, ${g.players.length} oyuncu (${g.night.matches}/${Object.keys(g.night.players).length})`);
  check(vsSum === totalSinks, `[GECE] Rakiplik toplamı = batırma toplamı (${vsSum}/${totalSinks})`);
  const winners = Object.values(g.night.players).filter(p => p.wins === 1);
  check(winners.length === 1 && winners[0].name === g.matchWinnerName, '[GECE] FFA kazananı tek galibiyet almalı');
  check(g.night.players[nightKey('Kaptan Ali', false)] && g.night.players[nightKey('Reis Bot', true)]?.bot !== false, '[GECE] İnsan / bot anahtarları');
  check(g.getStateSnapshot().night === g.night && g.getLobbySnapshot().night === g.night, '[GECE] Maç sonu ve lobi paketinde gece');
  check(Object.values(g.night.players).every(p => p.sinks === 0 ? p.bestStreak === 0 : p.bestStreak >= 1 && p.bestStreak <= p.sinks), `[GECE] Seri: batıran en az 1, batırmadan fazla değil (${Object.values(g.night.players).map(p => `${p.sinks}/${p.bestStreak}`)})`);
  g._commitNight();
  check(g.night.matches === 1, '[GECE] Aynı maç iki kez sayılmamalı');
  g.backToLobby();
  check(playMatch() && g.night.matches === 2, '[GECE] İkinci maç da eklenmeli');
  g.resetNight();
  check(g.night.matches === 0 && g.getLobbySnapshot().night === null, '[GECE] Sıfırlama');
  // Takım maçı: kazanan takımın herkesi galibiyet alır
  const tg = new GameSim();
  tg.updateSettings({ mode: '2v2', totalRounds: 2, eventMode: 'off', roundDuration: 45 });
  tg.addHuman('me', 'Ben');
  tg.startMatch();
  let k2 = 0;
  while (tg.phase !== 'match_end' && k2 < 30000) {
    k2++;
    if (tg.phase === 'draft') for (const sl of tg.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) tg.setPlayerItems(sl.id, tg._botPickItems(tg.getTeamRole(sl.team)), true);
    tg.step(0.05);
  }
  const winTeam = tg.matchWinnerTeam;
  const expectWins = Object.values(tg.matchStats).filter(st => st.team === winTeam).length;
  const gotWins = Object.values(tg.night.players).reduce((a, p) => a + p.wins, 0);
  check(tg.phase === 'match_end' && expectWins === 2 && gotWins === 2, `[GECE] 2v2: kazanan takımın 2 oyuncusu galibiyet almalı (${gotWins})`);
} catch (err) {
  failures.push(`[GECE] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 23: ÖZEL KURAL KODU
// ============================================================
console.log('=== 23: Özel Kural Kodu ===');
try {
  // Arayüzdeki her seçenek kodlanabilmeli
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const settingsHtml = html.slice(html.indexOf('id="overlay-settings"'), html.indexOf('id="overlay-guide"'));
  const fieldMap = Object.fromEntries(RULE_FIELDS.map(f => [f.key, f.vals.map(String)]));
  for (const grp of settingsHtml.matchAll(/data-setting="([a-zA-Z]+)"([\s\S]*?)<\/div>/g)) {
    const key = grp[1];
    check(Boolean(fieldMap[key]), `[KOD] '${key}' ayarı kural koduna dahil değil`);
    for (const v of grp[2].matchAll(/data-val="([^"]+)"/g)) {
      check(fieldMap[key]?.includes(v[1]), `[KOD] ${key}='${v[1]}' kodlanamıyor`);
    }
  }
  for (const t of settingsHtml.matchAll(/data-toggle="([a-zA-Z]+)"/g)) {
    check(fieldMap[t[1]]?.length === 2, `[KOD] Aç/kapa '${t[1]}' kural koduna dahil değil`);
  }
  // Biçim ve gidiş-dönüş
  const std = encodeRules(RULE_DEFAULTS);
  check(/^DA-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/.test(std), `[KOD] Biçim DA-XXXX-XXXX olmalı (${std})`);
  check(encodeRules(new GameSim().settings) === std, '[KOD] Yeni odanın kodu standart kod olmalı');
  let rtFail = 0;
  const seen = new Set();
  const seenS = new Set();
  let rng = 12345;
  const rnd = (n) => { rng = (rng * 1103515245 + 12345) % 2147483648; return rng % n; };
  for (let k = 0; k < 3000; k++) {
    const s = {};
    for (const f of RULE_FIELDS) s[f.key] = f.vals[rnd(f.vals.length)];
    const c = encodeRules(s);
    seen.add(c);
    seenS.add(JSON.stringify(s));
    const d = decodeRules(c);
    if (!d || RULE_FIELDS.some(f => String(d[f.key]) !== String(s[f.key])) || d.roundEvents !== (s.eventMode !== 'off')) rtFail++;
  }
  check(rtFail === 0, `[KOD] 3000 rastgele ayarın gidiş-dönüşü bozuk (${rtFail})`);
  check(seen.size === seenS.size && seen.size > 2500, `[KOD] Farklı ayarlar farklı kod vermeli (${seen.size}/${seenS.size})`);
  // Yazım hatası yakalama: tek harf değişimi ve yan yana iki harfin yer değiştirmesi
  const sample = encodeRules({ ...RULE_DEFAULTS, mode: 'ffa', lives: 3, mapMode: '4', roundDuration: 45 });
  const raw = sample.replace(/-/g, '').slice(2);
  const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let accepted = 0;
  for (let i = 0; i < 8; i++) for (const ch of ALPHA) {
    if (ch === raw[i]) continue;
    if (decodeRules('DA-' + raw.slice(0, i) + ch + raw.slice(i + 1))) accepted++;
  }
  for (let i = 0; i < 7; i++) {
    const t = raw.slice(0, i) + raw[i + 1] + raw[i] + raw.slice(i + 2);
    if (t !== raw && decodeRules('DA-' + t)) accepted++;
  }
  check(accepted <= 1, `[KOD] Yanlış yazılmış kodlar reddedilmeli (${accepted} kabul)`);
  // Esnek okuma
  const lower = sample.toLowerCase();
  check(Boolean(decodeRules(lower)) && Boolean(decodeRules(lower.replace(/-/g, ''))) && Boolean(decodeRules(lower.replace(/-/g, ' '))), '[KOD] Küçük harf / tiresiz / boşluklu kod okunmalı');
  check(Boolean(decodeRules(`Akşam bunu oynayalım: \`${sample}\` 🔥`)), '[KOD] Discord mesajının içinden kod bulunmalı');
  check(Boolean(decodeRules(ruleShareText(RULE_DEFAULTS))), '[KOD] Paylaşım metni geri okunabilmeli');
  check(Boolean(decodeRules(sample.slice(3))), '[KOD] DA- öneki olmadan 8 harf okunmalı');
  const withO = sample.replace(/0/g, 'O');
  check(!sample.includes('0') || Boolean(decodeRules(withO)), '[KOD] O harfi 0 olarak okunmalı');
  check(decodeRules('') === null && decodeRules('merhaba') === null && decodeRules('DA-XXXX') === null && decodeRules(null) === null, '[KOD] Kod olmayan metin null');
  check(formatRuleCode(lower) === sample && extractRuleCode('xx') === null, '[KOD] formatRuleCode');
  // Bilinmeyen değerler varsayılana düşer (çökmez)
  check(encodeRules({ mode: 'yok', totalRounds: 99 }) === std, '[KOD] Geçersiz ayar varsayılana düşmeli');
  check(encodeRules({ roundEvents: false }) === encodeRules({ ...RULE_DEFAULTS, eventMode: 'off' }), '[KOD] Eski roundEvents:false → olay kapalı');
  // Gerçek odaya uygulama
  const target = { ...RULE_DEFAULTS, mode: 'crown', totalRounds: 6, roundDuration: 120, hpMult: 1.4, lives: 2, mapMode: 'rotate', eventMode: 'gece_sisi', firearmMode: 'single', botLevel: 'hard', skillTree: false, randomItems: true, forceTps: true, powerups: false, barrels: false, storm: false, rescue: false };
  const code = encodeRules(target);
  const room = new GameSim();
  room.addHuman('h', 'Kurucu');
  check(room.updateSettings(decodeRules(code)) === true, '[KOD] Kod odaya uygulanabilmeli');
  check(encodeRules(room.settings) === code, '[KOD] Uygulanan odanın kodu aynı olmalı');
  check(room.settings.roundEvents === true && room.settings.eventMode === 'gece_sisi' && room.totalRounds === 6, '[KOD] Olay ve tur sayısı odaya işlenmeli');
  const offRoom = new GameSim();
  offRoom.updateSettings(decodeRules(encodeRules({ ...RULE_DEFAULTS, eventMode: 'off' })));
  check(offRoom.settings.roundEvents === false && offRoom.settings.eventMode === 'off', '[KOD] Olay kapalı kodu roundEvents=false yapmalı');
  // Sabit haritalı kod: her harita kendi modunda açıksa birebir uygulanmalı
  const mapRoom = new GameSim();
  for (let mi = 0; mi < 8; mi++) {
    for (const mode of ['2v2', 'ffa']) {
      if (!mapRoom.isMapAllowedNow(String(mi), mode, 2)) continue;
      const c = encodeRules({ ...RULE_DEFAULTS, mode, mapMode: String(mi) });
      mapRoom.updateSettings(decodeRules(c));
      check(encodeRules(mapRoom.settings) === c, `[KOD] Harita ${mi} (${mode}) kodu birebir uygulanmalı`);
    }
  }
  // 5 kişilik lobide 1v1 kodu: mod reddedilir, diğer ayarlar uygulanır
  const big = new GameSim();
  big.updateSettings({ mode: 'ffa' });
  for (let i = 0; i < 5; i++) big.addHuman('p' + i, 'Oyuncu' + i);
  const duel = encodeRules({ ...RULE_DEFAULTS, mode: '1v1', totalRounds: 8, lives: 3 });
  check(big.updateSettings(decodeRules(duel)) === false, '[KOD] Kalabalık lobide 1v1 kodu modu değiştirmemeli');
  check(big.settings.mode === 'ffa' && big.settings.totalRounds === 8 && big.settings.lives === 3 && encodeRules(big.settings) !== duel, '[KOD] Reddedilen modda diğer ayarlar yine uygulanmalı');
  // Maç sırasında kod uygulanmaz
  const live = new GameSim();
  live.addHuman('h', 'A');
  live.startMatch();
  const before = encodeRules(live.settings);
  live.updateSettings(decodeRules(duel));
  check(encodeRules(live.settings) === before, '[KOD] Maç sırasında ayar değişmemeli');
  // Özet
  check(rulesSummary(RULE_DEFAULTS) === '👥 2v2 · 4 Tur · 85 sn · ❤️', `[KOD] Standart özet (${rulesSummary(RULE_DEFAULTS)})`);
  const sum = rulesSummary(target);
  check(sum.includes('👑') && sum.includes('Tek Atım') && sum.includes('Zor Bot') && sum.includes('Sandık Yok') && !sum.includes('Kurtarma'), `[KOD] Özet farkları yazmalı (${sum})`);
  check(rulesSummary(target, 3).split(' · ').length === 3, '[KOD] Özet kısaltma');
  const share = ruleShareText(target);
  check(share.includes('`' + code + '`') && share.length < 400, '[KOD] Paylaşım metni kodu `...` içinde vermeli');
  // ⭐ Favoriler
  let favs = normalizeFavs(null);
  check(Array.isArray(favs) && favs.length === 0, '[KOD] Boş favori listesi');
  favs = addFav(favs, RULE_DEFAULTS);
  favs = addFav(favs, target, 'Cuma Gecesi');
  check(favs.length === 2 && favs[0].code === code && favs[0].name === 'Cuma Gecesi', '[KOD] Favori ekleme (en yeni başta)');
  favs = addFav(favs, RULE_DEFAULTS);
  check(favs.length === 2 && favs[0].code === std, '[KOD] Aynı kod tekrar eklenince başa alınmalı, çoğalmamalı');
  for (let i = 0; i < 12; i++) favs = addFav(favs, { ...RULE_DEFAULTS, roundDuration: [45, 60, 120, 180][i % 4], totalRounds: [2, 6, 8][i % 3] });
  check(favs.length === RULE_FAVS_MAX, `[KOD] En fazla ${RULE_FAVS_MAX} favori`);
  const firstCode = favs[0].code;
  favs = removeFav(favs, firstCode.toLowerCase());
  check(!favs.some(f => f.code === firstCode) && favs.length === RULE_FAVS_MAX - 1, '[KOD] Favori silme');
  const dirty = normalizeFavs([{ code: 'DA-XXXX-XXXX' }, null, 5, { code: std, name: '<b>x</b>'.repeat(20) }, { code: std }]);
  check(dirty.length === 1 && dirty[0].name.length <= 40, '[KOD] Bozuk / tekrar eden favoriler ayıklanmalı');
  // Arayüz bağlantıları
  const mainJs = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  for (const id of ['rule-code', 'btn-rule-copy', 'btn-rule-fav', 'input-rule-code', 'btn-rule-apply', 'rule-code-msg', 'rule-favs']) {
    check(html.includes(`id="${id}"`) && mainJs.includes(`'${id}'`), `[KOD] Arayüz öğesi eksik: ${id}`);
  }
  check(mainJs.includes('escapeHtmlLite(f.name)'), '[KOD] Favori adı HTML olarak kaçışlanmalı');
} catch (err) {
  failures.push(`[KOD] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 24: DENGELİ TAKIM
// ============================================================
console.log('=== 24: Dengeli Takım ===');
try {
  const mkNight = (rows) => {
    const n = { v: 1, matches: 4, players: {}, vs: {}, moments: [] };
    for (const [name, m, w, sk, d, dmg] of rows) n.players[`h:${name}`] = { name, bot: false, matches: m, wins: w, sinks: sk, deaths: d, damage: dmg, rescues: 0, roundsWon: 0, bestStreak: 0 };
    return n;
  };
  // Güç
  const lvl1 = playerPower({ id: 'x', name: 'Yeni', lvl: 1 }, null);
  const lvl50 = playerPower({ id: 'x', name: 'Usta', lvl: 50 }, null);
  check(lvl50 > lvl1 && lvl1 > 900 && lvl50 < 1200, `[DENGE] Seviye gücü (${lvl1} / ${lvl50})`);
  check(playerPower(null, null, 'hard') > playerPower(null, null, 'normal') && playerPower(null, null, 'normal') > playerPower(null, null, 'easy'), '[DENGE] Bot zorluğu gücü');
  check(playerPower({ id: 'b', isBot: true, name: 'Yunus Bot' }, null, 'easy') === BALANCE.bot.easy, '[DENGE] Bot slotu bot gücü almalı');
  const night = mkNight([['Ali', 4, 4, 18, 2, 4200], ['Bora', 4, 0, 2, 14, 900], ['Can', 1, 1, 3, 1, 700]]);
  const ali = playerPower({ id: 'a', name: 'Ali', lvl: 5 }, night);
  const bora = playerPower({ id: 'b', name: 'Bora', lvl: 5 }, night);
  const fresh = playerPower({ id: 'c', name: 'Deniz', lvl: 5 }, night);
  check(ali > fresh && fresh > bora, `[DENGE] Gece performansı güce yansımalı (${ali} > ${fresh} > ${bora})`);
  const can1 = playerPower({ id: 'c', name: 'Can', lvl: 5 }, night);
  check(Math.abs(can1 - fresh) < Math.abs(ali - fresh), '[DENGE] Tek maçlık veri az etkilemeli (güven katsayısı)');
  check(Number.isFinite(playerPower({ id: 'z', name: 'Sıfır', lvl: 5 }, mkNight([['Sıfır', 2, 0, 0, 0, 0]]))), '[DENGE] Sıfır batırma/batma çökmez');
  check(Math.abs(winChance(2000, 2000, 2) - 0.5) < 1e-9 && winChance(2200, 2000, 2) > 0.5, '[DENGE] Kazanma şansı');

  // Dağıtım: güçlü + zayıf aynı takıma, insanlar iki tarafa bölünür
  const slots4 = [
    { idx: 0, team: 'A', id: 'a', name: 'Ali', lvl: 5 },
    { idx: 1, team: 'A', id: 'c', name: 'Deniz', lvl: 5 },
    { idx: 2, team: 'B', id: 'b', name: 'Bora', lvl: 5 },
    { idx: 3, team: 'B', id: 'e', name: 'Ece', lvl: 5 }
  ];
  const r1 = pickSplit(slots4, night, { rng: () => 0 });
  const aliTeam = r1.A.includes(0) ? r1.A : r1.B;
  check(aliTeam.includes(2), `[DENGE] En güçlü ile en zayıf aynı takımda olmalı (${JSON.stringify(r1)})`);
  check(Math.abs(r1.pctA - 50) <= 10, `[DENGE] Dengeli dağılım %50 civarı (${r1.pctA})`);
  const before = teamOdds(slots4, night);
  check(Math.abs(before.pctA - 50) > Math.abs(r1.pctA - 50), `[DENGE] Dengeleme mevcut dağılımdan iyi olmalı (${before.pctA} → ${r1.pctA})`);
  // İnsanlar eşit bölünür (2 insan + 2 bot → birer insan)
  const slotsHB = [
    { idx: 0, team: 'A', id: 'a', name: 'Ali', lvl: 5 },
    { idx: 1, team: 'A', id: 'b', name: 'Bora', lvl: 5 },
    { idx: 2, team: 'B', id: null },
    { idx: 3, team: 'B', id: 'bot1', isBot: true, name: 'Yunus Bot' }
  ];
  for (let k = 0; k < 10; k++) {
    const r = pickSplit(slotsHB, night, { rng: Math.random, kind: k % 2 ? 'shuffle' : 'balance' });
    const hA = r.A.filter(i => i <= 1).length;
    check(hA === 1, `[DENGE] 2 gerçek oyuncu iki takıma bölünmeli (${JSON.stringify(r)})`);
  }
  // Tekrar basınca mümkünse farklı dağılım (eşit güçlerde)
  const eq = [0, 1, 2, 3].map(i => ({ idx: i, team: i < 2 ? 'A' : 'B', id: 'p' + i, name: 'P' + i, lvl: 10 }));
  const r2 = pickSplit(eq, null, { rng: () => 0.99 });
  check(r2.changed === true, '[DENGE] Eşit güçte tekrar basınca başka dağılım gelmeli');
  // 3v3 (6 slot) ve boş yerler
  const s6 = [0, 1, 4].map(i => ({ idx: i, team: 'A' })).concat([2, 3, 5].map(i => ({ idx: i, team: 'B' })));
  s6[0] = { ...s6[0], id: 'a', name: 'Ali', lvl: 5 };
  s6[1] = { ...s6[1], id: 'b', name: 'Bora', lvl: 5 };
  s6[2] = { ...s6[2], id: 'c', name: 'Can', lvl: 5 };
  s6[3] = { ...s6[3], id: 'd', name: 'Deniz', lvl: 5 };
  const r6 = pickSplit(s6, night, { rng: () => 0.3 });
  check(r6.A.length === 3 && r6.B.length === 3 && new Set([...r6.A, ...r6.B]).size === 6, '[DENGE] 3v3 dağılımı 3+3 slot');
  check(pickSplit([{ idx: 0, team: 'A' }], null) === null, '[DENGE] Eksik slot listesi null');

  // Sim entegrasyonu
  const g = new GameSim();
  g.addHuman('a', 'Ali');
  g.addHuman('b', 'Bora');
  g.addHuman('c', 'Can');
  g.setLevel('a', 12);
  g.pickCharacter('b', 'ahtapot');
  g.pickSkin('a', Object.keys(Object.fromEntries((g.slots[0].skinId ? [['auto', 1]] : [])))[0] || 'auto');
  g.night = mkNight([['Ali', 4, 4, 18, 2, 4200], ['Bora', 4, 0, 2, 14, 900]]);
  g.fillEmptyWithBots();
  const botId = g.slots.find(s => s.isBot && g.getActiveSlots().includes(s)).id;
  const res = g.balanceTeams('balance', () => 0);
  check(res.ok, `[DENGE] Sim dengeleme çalışmalı (${res.reason})`);
  const act = g.getActiveSlots();
  const byId = (id) => act.find(s => s.id === id);
  check(['a', 'b', 'c', botId].every(id => byId(id)), '[DENGE] Kimse kaybolmamalı (3 insan + 1 bot)');
  check(byId('a').team === byId('b').team, '[DENGE] Ali (güçlü) ile Bora (zayıf) aynı takıma');
  check(byId('a').lvl === 12 && byId('b').charId === 'ahtapot' && byId(botId).isBot === true, '[DENGE] Slot verisi (seviye, karakter, bot) taşınmalı');
  check(new Set(act.map(s => s.id)).size === 4, '[DENGE] Aynı oyuncu iki slotta olmamalı');
  check(g.players.every(p => act.find(s => s.id === p.id)?.team === p.team), '[DENGE] Lobi tekneleri yeni takım rengini almalı');
  const snap = g.getLobbySnapshot();
  check(snap.teamPick && snap.teamPick.seq === 1 && snap.teamPick.kind === 'balance' && snap.teamPick.pctA + snap.teamPick.pctB === 100, '[DENGE] Lobi paketinde teamPick');
  g.balanceTeams('shuffle');
  check(g.getLobbySnapshot().teamPick.seq === 2 && g.getLobbySnapshot().teamPick.kind === 'shuffle', '[DENGE] Karıştır seq artırmalı');
  // Dengelenmiş lobiden maç sorunsuz başlar
  g.startMatch();
  check(g.phase !== 'lobby' && g.getActiveSlots(true).filter(s => s.id).length === 4, '[DENGE] Dengelemeden sonra maç başlamalı');
  check(g.balanceTeams().ok === false && g.balanceTeams().reason === 'phase', '[DENGE] Maç sırasında dengeleme yok');
  // Reddedilen durumlar
  const solo = new GameSim();
  solo.addHuman('a', 'Ali');
  solo.fillEmptyWithBots();
  check(solo.balanceTeams().reason === 'humans', '[DENGE] Tek gerçek oyuncuyla dengeleme yok');
  const ffa = new GameSim();
  ffa.updateSettings({ mode: 'ffa' });
  ffa.addHuman('a', 'A'); ffa.addHuman('b', 'B');
  check(ffa.balanceTeams().reason === 'mode', '[DENGE] FFA\'da dengeleme yok');
  // 3v3 lobisi (5 insan)
  const big = new GameSim();
  for (let i = 0; i < 5; i++) big.addHuman('h' + i, 'Oyuncu' + i);
  check(big.settings.teamSize === 3, '[DENGE] 5 kişide 3v3');
  const rb = big.balanceTeams('balance');
  const bAct = big.getActiveSlots();
  const hA = bAct.filter(s => s.team === 'A' && s.id && !s.isBot).length;
  const hB = bAct.filter(s => s.team === 'B' && s.id && !s.isBot).length;
  check(rb.ok && Math.abs(hA - hB) === 1 && hA + hB === 5, `[DENGE] 3v3'te 5 insan 3–2 bölünmeli (${hA}-${hB})`);
  // Baskın modu
  const raid = new GameSim();
  raid.updateSettings({ mode: 'raid' });
  raid.addHuman('a', 'A'); raid.addHuman('b', 'B');
  check(raid.balanceTeams().ok, '[DENGE] Sandık Baskını takım modunda çalışmalı');
  // Rastgele çok sayıda dağıtım: slot bütünlüğü
  let broken = 0;
  for (let k = 0; k < 200; k++) {
    const t = new GameSim();
    const n = 2 + (k % 4);
    for (let i = 0; i < n; i++) t.addHuman('u' + i, 'U' + i);
    if (k % 3 === 0) t.fillEmptyWithBots();
    const ids = t.getActiveSlots().filter(s => s.id).map(s => s.id).sort().join();
    t.balanceTeams(k % 2 ? 'shuffle' : 'balance');
    const ids2 = t.getActiveSlots().filter(s => s.id).map(s => s.id).sort().join();
    if (ids !== ids2 || t.slots.some(s => !t.getActiveSlots().includes(s) && s.id)) broken++;
  }
  check(broken === 0, `[DENGE] 200 rastgele dağıtımda slot bütünlüğü (${broken} bozuk)`);
  // Arayüz
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  for (const id of ['btn-balance-teams', 'btn-shuffle-teams', 'btn-roam-balance', 'team-odds', 'odds-fill']) {
    check(html.includes(`id="${id}"`) && mainJs.includes(`'${id}'`), `[DENGE] Arayüz öğesi eksik: ${id}`);
  }
} catch (err) {
  failures.push(`[DENGE] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 25: KUPA GECESİ
// ============================================================
console.log('=== 25: Kupa Gecesi ===');
try {
  // Mod sırası
  check(JSON.stringify(cupModes(2, 3)) === JSON.stringify(['1v1', 'ffa', 'ffa']), `[KUPA] 2 kişi 3 maç (${cupModes(2, 3)})`);
  check(cupModes(3, 5).every(m => m !== '1v1') && cupModes(3, 5).length === 5, '[KUPA] 3 kişide 1v1 yok');
  check(cupModes(4, 5)[4] === '2v2' && cupModes(6, 3).every(m => m !== '1v1'), '[KUPA] Kalabalıkta final takım maçı');
  check(cupModes(4, 3, 'keep', 'crown').every(m => m === 'crown') && cupModes(4, 3, 'keep', '1v1').every(m => m === 'ffa'), '[KUPA] Mevcut ayar (1v1 sığmazsa FFA)');
  check(cupModes(2, 7).length === 3, '[KUPA] Geçersiz uzunluk → 3');
  // Puanlama
  const soloRes = {
    mode: 'ffa', solo: true, ranking: ['b', 'a', 'bot', 'c'],
    players: [
      { id: 'a', name: 'Ali', sinks: 6 }, { id: 'b', name: 'Bora', sinks: 2 },
      { id: 'c', name: 'Can', sinks: 0 }, { id: 'bot', name: 'Yunus Bot', bot: true, sinks: 9 }
    ]
  };
  const g1 = scoreCupMatch(soloRes);
  check(!g1['h:Yunus Bot'] && !g1['b:Yunus Bot'], '[KUPA] Botlar puan almaz');
  check(g1['h:Bora'].pts === 10 + 2 && g1['h:Bora'].place === 1 && g1['h:Bora'].won, `[KUPA] FFA 1.'si 10 + batırma (${g1['h:Bora'].pts})`);
  check(g1['h:Ali'].pts === 7 + CUP.sinkCap + CUP.mvp && g1['h:Ali'].mvp, `[KUPA] Batırma sınırı + MVP (${g1['h:Ali'].pts})`);
  check(g1['h:Can'].pts === 3 && g1['h:Can'].place === 4, `[KUPA] Bot arkada kalanın sırasını düşürür (${g1['h:Can'].pts})`);
  const gF = scoreCupMatch(soloRes, true);
  check(gF['h:Bora'].pts === g1['h:Bora'].pts * 2, '[KUPA] Final ×2');
  const teamRes = { mode: '2v2', solo: false, winner: 'B', players: [{ id: 'a', name: 'Ali', team: 'A', sinks: 1 }, { id: 'b', name: 'Bora', team: 'B', sinks: 1 }] };
  const g2 = scoreCupMatch(teamRes);
  check(g2['h:Bora'].pts === 8 + 1 + 2 && g2['h:Ali'].pts === 3 + 1 + 2, `[KUPA] Takım puanı + eşit MVP (${g2['h:Bora'].pts}/${g2['h:Ali'].pts})`);
  check(scoreCupMatch({ mode: 'ffa', solo: true, ranking: [], players: [{ id: 'a', name: 'A', sinks: 0 }] })['h:A'].mvp === false, '[KUPA] Batırma yoksa MVP yok');
  // Kupa akışı
  const cup = newCup({ length: 3, humans: 3 });
  check(cupNextMode(cup) === 'ffa' && !isFinalNext(cup), '[KUPA] İlk mod');
  commitCupMatch(cup, soloRes);
  commitCupMatch(cup, teamRes);
  check(isFinalNext(cup) && cup.played === 2 && !cup.finished, '[KUPA] Final sırası');
  commitCupMatch(cup, { ...soloRes, ranking: ['c', 'a', 'b', 'bot'] });
  check(cup.finished && cup.champion && cup.history.length === 3 && cup.history[2].final, '[KUPA] 3 maç sonra bitmeli');
  check(commitCupMatch(cup, soloRes) === null && cup.played === 3, '[KUPA] Biten kupaya maç eklenmez');
  const tbl = cupTable(cup);
  check(tbl[0].name === cup.champion.name && tbl[0].pts >= tbl[1].pts, '[KUPA] Şampiyon tablo lideri');
  check(tbl.reduce((a, r) => a + r.matches, 0) === 8, '[KUPA] Maç sayıları (Can takım maçında yoktu)');
  const txt = cupDiscordText(cup);
  check(txt.includes('ŞAMPİYON') && txt.includes('```') && txt.includes('🥇') && txt.length < CUP.discordMax, '[KUPA] Discord metni');
  // Kayıt / doğrulama
  const back = normalizeCup(JSON.parse(JSON.stringify(cup)));
  check(back && back.finished && back.champion.name === cup.champion.name && cupTable(back)[0].pts === tbl[0].pts, '[KUPA] Kayıttan geri yükleme');
  check(normalizeCup({ ...cup, updatedAt: Date.now() - CUP.keepMs - 1000 }) === null, '[KUPA] Bayat kupa yüklenmez');
  check(normalizeCup(null) === null && normalizeCup({ v: 1, length: 4 }) === null && normalizeCup({ ...cup, modes: ['ffa'] }) === null, '[KUPA] Bozuk kupa null');
  const dirty = normalizeCup({ ...cup, standings: { 'h:X': { name: '<b>', pts: -5 }, 'b:Bot': { pts: 99 } } });
  check(dirty && dirty.standings['h:X'].pts === 0 && !dirty.standings['b:Bot'], '[KUPA] Puan temizleme');

  // Sim: 3 kişilik tam kupa
  const g = new GameSim();
  g.updateSettings({ totalRounds: 2, roundDuration: 45, eventMode: 'off' });
  g.addHuman('a', 'Ali');
  check(g.startCup({ length: 3 }).reason === 'humans', '[KUPA] Tek kişiyle kupa yok');
  g.addHuman('b', 'Bora');
  g.addHuman('c', 'Can');
  check(g.startCup({ length: 3 }).ok && g.settings.mode === 'ffa', '[KUPA] Kupa başlar, ilk mod kurulur');
  check(g.getLobbySnapshot().cup && g.getLobbySnapshot().cup.length === 3, '[KUPA] Lobi paketinde kupa');
  const modesPlayed = [];
  for (let m = 0; m < 3; m++) {
    modesPlayed.push(g.settings.mode);
    if (g.isTeamMode()) {
      const act = g.getActiveSlots();
      const hA = act.filter(s => s.team === 'A' && s.id && !s.isBot).length;
      const hB = act.filter(s => s.team === 'B' && s.id && !s.isBot).length;
      check(Math.abs(hA - hB) === 1, `[KUPA] Takım maçında takımlar dengelenmeli (${hA}-${hB})`);
      check(g.teamPick && g.teamPick.kind === 'balance', '[KUPA] Takım maçı öncesi dengeleme yapılmalı');
    }
    g.startMatch();
    let k = 0;
    while (g.phase !== 'match_end' && k < 40000) {
      k++;
      if (g.phase === 'draft') for (const sl of g.getActiveSlots(true)) if (sl.id && !sl.isBot && !sl.readyItems) g.setPlayerItems(sl.id, g._botPickItems(g.getTeamRole(sl.team)), true);
      g.step(0.05);
    }
    check(g.phase === 'match_end' && g.cup.played === m + 1, `[KUPA] Maç ${m + 1} kupaya işlenmeli`);
    const snap = g.getStateSnapshot();
    check(snap.cup && snap.cupGains && Object.keys(snap.cupGains).length === 3, '[KUPA] Maç sonu paketinde puanlar (3 oyuncu)');
    g.backToLobby();
  }
  check(JSON.stringify(modesPlayed) === JSON.stringify(cupModes(3, 3)), `[KUPA] Mod sırası uygulanmalı (${modesPlayed})`);
  check(g.cup.finished && Boolean(g.cup.champion) && cupTable(g.cup).length === 3, '[KUPA] Sim kupası bitmeli');
  const modeAfter = g.settings.mode;
  g.backToLobby();
  check(g.settings.mode === modeAfter, '[KUPA] Biten kupa modu değiştirmez');
  // Kupa dışı maç kupaya sayılmaz
  g.endCup();
  check(g.cup === null && g.getLobbySnapshot().cup === null, '[KUPA] Kupa kapatma');
  // Yarıda bırakılan maç sayılmaz
  const h = new GameSim();
  h.addHuman('a', 'A'); h.addHuman('b', 'B');
  h.startCup({ length: 5, rotation: 'keep' });
  h.startMatch();
  for (let i = 0; i < 50; i++) h.step(0.05);
  h.backToLobby();
  check(h.cup.played === 0, '[KUPA] Yarıda bırakılan maç sayılmaz');
  // Yeniden yükleme: kaldığı yerden
  const h2 = new GameSim();
  h2.addHuman('a', 'A'); h2.addHuman('b', 'B');
  const saved = JSON.parse(JSON.stringify(newCup({ length: 3, humans: 2 })));
  saved.played = 1;
  h2.loadCup(saved);
  check(h2.cup && h2.cup.played === 1 && h2.settings.mode === cupNextMode(h2.cup), '[KUPA] Yüklenen kupa sıradaki modu kurar');
  // 1v1 sırası geldi ama 3 kişi var → FFA
  const h3 = new GameSim();
  h3.addHuman('a', 'A'); h3.addHuman('b', 'B'); h3.addHuman('c', 'C');
  h3.loadCup(JSON.parse(JSON.stringify(newCup({ length: 3, humans: 2 }))));
  check(h3.settings.mode === 'ffa', '[KUPA] Sığmayan 1v1 yerine FFA');
  // Arayüz
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  for (const id of ['lobby-cup', 'roam-cup-pill', 'btn-roam-cup', 'match-cup', 'overlay-cup', 'cup-setup', 'cup-body', 'btn-cup-start', 'btn-cup-copy', 'btn-cup-end', 'btn-close-cup']) {
    check(html.includes(`id="${id}"`) && mainJs.includes(`'${id}'`), `[KUPA] Arayüz öğesi eksik: ${id}`);
  }
  check(mainJs.includes("'overlay-cup']"), '[KUPA] Esc kupa penceresini kapatmalı');
} catch (err) {
  failures.push(`[KUPA] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 26. 🗳️ HARİTA OYLAMASI (v14.5)
// ============================================================
console.log('=== 26: Harita Oylaması ===');
try {
  const v = new GameSim();
  v.addHuman('a', 'Ali'); v.addHuman('b', 'Banu'); v.addHuman('c', 'Cem');
  v.updateSettings({ mode: 'ffa', mapMode: 'rotate' });
  check(v.castMapVote('a', '6') && v.settings.mapMode === '6', '[OY] Tek oy haritayı belirler');
  v.castMapVote('b', '3');
  check(v.settings.mapMode === '6', '[OY] Eşitlikte mevcut harita kalır');
  v.castMapVote('c', '3');
  check(v.settings.mapMode === '3', '[OY] Çoğunluk kazanır');
  v.castMapVote('c', '3');
  check(!v.mapVotes.c && v.settings.mapMode === '3', '[OY] Aynı haritaya tekrar basmak oyu geri alır (eşitlikte harita değişmez)');
  check(!v.castMapVote('zzz', '1'), '[OY] Odada olmayan oy veremez');
  check(!v.castMapVote('a', '9'), '[OY] Geçersiz seçenek reddedilir');
  v.castMapVote('a', 'rotate'); v.castMapVote('c', 'rotate');
  check(v.settings.mapMode === 'rotate', '[OY] Dönüşümlü de oylanabilir');
  check(JSON.stringify(v.getLobbySnapshot().mapVotes) === JSON.stringify({ a: 'rotate', b: '3', c: 'rotate' }), '[OY] Lobi anlık görüntüsü oyları taşır');
  v.removeHuman('a'); v.removeHuman('c');
  check(v.settings.mapMode === '3' && !v.mapVotes.a, '[OY] Çıkanın oyu düşer, sonuç yeniden hesaplanır');
  v.updateSettings({ mapMode: '1' });
  check(Object.keys(v.mapVotes).length === 0 && v.settings.mapMode === '1', '[OY] Hazır ayar / etkinlik haritası oyları sıfırlar');
  // 🔒 Kilitli harita: Baskında Volkanik Resif (4) oylanamaz; mod değişince geçersiz oy sayılmaz
  const k = new GameSim();
  k.addHuman('a', 'Ali'); k.addHuman('b', 'Banu');
  k.updateSettings({ mode: '2v2', mapMode: 'rotate' });
  k.castMapVote('a', '4'); k.castMapVote('b', '2');
  k.updateSettings({ mode: 'raid' });
  check(k.settings.mapMode === '2', '[OY] Mod değişince kilitli haritanın oyu sayılmaz');
  check(!k.castMapVote('a', '4'), '[OY] Bu modda kilitli harita oylanamaz');
  k.startMatch();
  check(Object.keys(k.mapVotes).length === 0, '[OY] Maç başlayınca oylar temizlenir');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  for (const id of ['overlay-map', 'map-vote-chart', 'btn-roam-map', 'btn-open-map', 'btn-close-map']) {
    check(html.includes(`id="${id}"`) && mainJs.includes(`'${id}'`), `[OY] Arayüz öğesi eksik: ${id}`);
  }
  check(mainJs.includes("case 'mapVote'"), '[OY] Host mapVote mesajını işlemeli');
} catch (err) {
  failures.push(`[OY] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 27. 🗺️ DÜNYA HARİTASI KROKİLERİ (v14.7)
// ============================================================
console.log('=== 27: Dünya Haritası ===');
try {
  const wm = await import('../js/worldmap.js');
  const seen = new Set();
  for (const map of SEA_MAPS) {
    const pos = wm.chartPos(map.id);
    const key = `${pos.x},${pos.y}`;
    check(pos !== wm.chartPos('port'), `[DÜNYA] ${map.id} dünya haritasında yer almıyor (PLACES'e ekle)`);
    check(!seen.has(key), `[DÜNYA] ${map.id} başka bir haritayla aynı noktada`);
    seen.add(key);
    check(pos.x >= 75 && pos.x <= 925 && pos.y >= 47 && pos.y <= 513, `[DÜNYA] ${map.id} karosu haritanın dışına taşıyor`);
    const svg = wm.krokiSvg(map);
    check(svg.startsWith('<svg') && svg.includes('</svg>') && !svg.includes('NaN') && !svg.includes('undefined'), `[DÜNYA] ${map.id} krokisi bozuk`);
    check(wm.mapFeatures(map).length >= 3, `[DÜNYA] ${map.id} için özellik listesi boş`);
  }
} catch (err) {
  failures.push(`[DÜNYA] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 28. 🔌 KALDIĞIN YERDEN DÖN (v14.8)
// ============================================================
console.log('=== 28: Kaldığın Yerden Dön ===');
try {
  const rj = await import('../js/rejoin.js');
  const toPlaying = (sim) => {
    for (const sl of sim.getActiveSlots(true)) if (sl.id && !sl.isBot) sim.setPlayerItems(sl.id, sim._botPickItems(sim.getTeamRole(sl.team)), true);
    for (let i = 0; i < 400 && sim.phase !== 'playing'; i++) sim.step(0.05);
  };

  // Maç ortası kopma → yerine bot, aynı kimlikle dönünce her şey aynen geri
  const a = new GameSim();
  ['h1', 'h2', 'h3', 'h4'].forEach((id, i) => a.addHuman(id, ['Kaptan', 'Ayşe Deniz', 'Can', 'Ece'][i]));
  a.setLevel('h2', 17);
  a.startMatch();
  toPlaying(a);
  check(a.phase === 'playing', `[DÖN] Tur başlamalı (${a.phase})`);
  const s2 = a.slots.find(sl => sl.id === 'h2');
  const before = { idx: s2.idx, team: s2.team, charId: s2.charId, items: s2.items.join(',') };
  a.removeHuman('h2');
  const p2 = a.players.find(p => p.id === 'h2');
  check(s2.isBot && s2.away && s2.name.endsWith('(Bot)'), '[DÖN] Kopan oyuncunun yeri bot + "koptu" olmalı');
  check(p2 && p2.isBot, '[DÖN] Canlı tekne hemen bota geçmeli (tur sonunu beklememeli)');
  for (let i = 0; i < 40; i++) a.step(0.05);
  check(Boolean(a.inputs.h2), '[DÖN] Bot kopan oyuncunun teknesini sürmeli');
  const snap = a.getLobbySnapshot().slots.find(sl => sl.id === 'h2');
  check(snap.away === true && snap.lvl === 17, '[DÖN] Lobi görüntüsü "koptu" bayrağını ve seviyeyi taşımalı');
  check(a.awayCount() === 1, '[DÖN] Bekleyen dönüş sayısı 1 olmalı');
  const idx = a.addHuman('h2', 'Başka Ad');
  check(idx === before.idx && s2.team === before.team && s2.charId === before.charId && s2.items.join(',') === before.items, '[DÖN] Dönen oyuncu aynı yer/takım/çar/itemlerle dönmeli');
  check(!s2.isBot && !s2.away && s2.name === 'Ayşe Deniz' && !p2.isBot && p2.name === 'Ayşe Deniz', `[DÖN] Bot dümeni bırakmalı, ad geri gelmeli (${s2.name})`);
  check(!a.inputs.h2, '[DÖN] Botun son dümeni dönen oyuncuya kalmamalı');
  check(a.reclaimHuman('h2') === -1, '[DÖN] Zaten dönmüş oyuncu ikinci kez geri alınamaz');
  a.setInput('h2', { mx: 1, my: -1, aim: 0, fh: true, seq: 1 });
  a.step(0.05);
  check(a.inputs.h2.mx === 1 && a.inputs.h2.fh, '[DÖN] Taze girdi geçerli olmalı');
  for (let i = 0; i < 11; i++) a.step(0.05);
  check(a.inputs.h2.mx === 0 && a.inputs.h2.my === 0 && !a.inputs.h2.fh && a.inputs.h2.seq === 1, '[DÖN] Eski girdi hareketi ve ateşi bırakmalı, sıra onayı korunmalı');
  a.setInput('h2', { mx: -1, my: 0, aim: 0, fh: true, seq: 2 });
  a.step(0.05);
  check(a.inputs.h2.mx === -1 && a.inputs.h2.fh, '[DÖN] Yeni girdi hareketi ve ateşi geri almalı');

  // Yeni gelen, kopanın yerini değil gerçek botun yerini alır; insanı az takıma geçer
  const b = new GameSim();
  b.addHuman('a', 'A1'); b.addHuman('b', 'A2'); b.addHuman('c', 'B1');
  b.startMatch(); // 4. yer bot (B takımı)
  toPlaying(b);
  b.removeHuman('b');
  const ni = b.addHuman('n', 'Yeni');
  check(ni === 3 && b.slots[1].away && b.slots[1].id === 'b', `[DÖN] Yeni gelen kopanın yerine oturmamalı (yer ${ni})`);
  check(b.addHuman('b', 'A2') === 1 && !b.slots[1].isBot, '[DÖN] Kopan oyuncu yine kendi yerine dönebilmeli');
  const t = new GameSim();
  t.addHuman('a', 'Tek');
  t.startMatch();
  toPlaying(t);
  const ti = t.addHuman('n', 'Yeni');
  check(t.slots[ti].team !== t.slots.find(sl => sl.id === 'a').team, '[DÖN] Maç ortası gelen, insanı az olan takıma geçmeli');
  check(!t.players.some(p => p.id === 'n'), '[DÖN] Maç ortası gelen bu turda tekne almaz (sonraki turda doğar)');

  // Draft'ta kopan: itemlerini bot seçer, kimse beklemez
  const d = new GameSim();
  d.addHuman('a', 'A'); d.addHuman('b', 'B');
  d.startMatch();
  check(d.phase === 'draft', `[DÖN] Draft bekleniyor (${d.phase})`);
  d.setPlayerItems('a', d._botPickItems(d.getTeamRole(d.slots.find(sl => sl.id === 'a').team)), true);
  d.removeHuman('b');
  const db = d.slots.find(sl => sl.id === 'b');
  check(db.items.length === 2 && db.readyItems && d.phase === 'intro', `[DÖN] Draft'ta kopanın itemleri seçilip tur başlamalı (${d.phase})`);

  // Maç bitip lobiye dönülse de yer bekler; lobide kopan ise yerini boşaltır
  d.backToLobby();
  check(d.addHuman('b', 'B') === db.idx && !db.isBot && !db.away, '[DÖN] Lobiye dönülünce de kendi yerine dönebilmeli');
  d.setInput('b', { mx: 1, my: 0, aim: 0, seq: 1 });
  for (let i = 0; i < 12; i++) d.step(0.05);
  check(d.inputs.b.mx === 0, '[DÖN] Lobide eski hareket girdisi sıfırlanmalı');
  d.removeHuman('b');
  check(!db.id && !db.away && !d.inputs.b, '[DÖN] Lobide ayrılan yerini ve girdisini boşaltmalı');
  const lb = new GameSim();
  lb.addHuman('a', 'A'); lb.addHuman('b', 'B');
  lb.startMatch(); toPlaying(lb);
  lb.removeHuman('b');
  lb.removeBot(lb.slots.find(sl => sl.id === 'b').idx);
  check(lb.awayCount() === 0, '[DÖN] Kurucu botu çıkarınca bekleyen yer silinmeli');

  // Kurucu: sessizlik takibi
  const pr = new rj.PeerPresence({ dropMs: 8000, stallMs: 3000 });
  check(pr.silent(['x'], 1000).length === 0, '[DÖN] İlk kez görülen sessiz sayılmaz');
  pr.seen('y', 1000);
  let tm = 2000;
  let got = [];
  for (; tm <= 12000; tm += 1000) { got = pr.silent(['x', 'y'], tm); if (got.length) break; }
  check(got.join() === 'x,y' && tm === 10000, `[DÖN] 8 sn sessizlik sonra düşürülmeli (${got} @${tm})`);
  pr.seen('x', 10000);
  check(pr.silent(['x'], 11000).length === 0, '[DÖN] Ses gelince sayaç sıfırlanmalı');
  check(pr.silent(['x', 'y'], 30000).length === 0, '[DÖN] Kurucunun kendi denetimi aksadıysa (sekme dondu) kimse düşmemeli');
  check(pr.silent(['x', 'y'], 31000).length === 0, '[DÖN] Aksamadan sonra herkes tazelenmiş olmalı');

  // Misafir: sekmeye özel geri dönüş kaydı
  const mem = new Map();
  const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  rj.saveRejoin(store, 'ab12', 'p_k3j9x', 1000);
  check(rj.loadRejoin(store, 'AB12', 2000)?.id === 'p_k3j9x', '[DÖN] Aynı odada eski kimlik bulunmalı');
  check(rj.loadRejoin(store, 'ZZ99', 2000) === null, '[DÖN] Başka odada eski kimlik kullanılmamalı');
  check(rj.loadRejoin(store, 'AB12', 1000 + rj.REJOIN.ttlMs + 1) === null, '[DÖN] Süresi geçmiş kayıt kullanılmamalı');
  mem.set(rj.REJOIN.key, JSON.stringify({ room: 'AB12', id: 'bot_1"<x>', at: 1000 }));
  check(rj.loadRejoin(store, 'AB12', 2000) === null, '[DÖN] Bozuk kimlik kabul edilmemeli');
  mem.set(rj.REJOIN.key, '{bozuk');
  check(rj.loadRejoin(store, 'AB12', 2000) === null, '[DÖN] Bozuk kayıt çökertmemeli');
  rj.clearRejoin(store);
  check(rj.loadRejoin(null, 'AB12') === null, '[DÖN] Depo yoksa kayıt yok');

  // Kopyalanmış sekme: kimlik başka sekmede kullanılıyorsa alınmaz
  const mkChan = (reply) => {
    const ls = new Set();
    return {
      addEventListener: (_e, f) => ls.add(f),
      removeEventListener: (_e, f) => ls.delete(f),
      postMessage: (m) => { if (reply && m.q) setTimeout(() => ls.forEach(f => f({ data: { busy: m.q } })), 5); }
    };
  };
  check(await rj.isIdBusyElsewhere(mkChan(true), 'p_a', 60) === true, '[DÖN] Başka sekme kimliği kullanıyorsa meşgul');
  check(await rj.isIdBusyElsewhere(mkChan(false), 'p_a', 30) === false, '[DÖN] Cevap yoksa kimlik serbest');
  check(await rj.isIdBusyElsewhere(null, 'p_a') === false, '[DÖN] Kanal desteklenmiyorsa serbest say');

  // Ağ: eski kimlikle yeni bağlantı; yeni paketler kopya filtresine takılmaz
  const reuse = new NetClient({ clientId: 'p_k3j9x' });
  check(reuse.clientId === 'p_k3j9x', '[DÖN] NetClient verilen kimliği kullanmalı');
  check(new NetClient({ clientId: 'x"; drop' }).clientId.startsWith('p_'), '[DÖN] Geçersiz kimlik yerine yenisi üretilmeli');
  const df = new DupFilter();
  for (let n = 1; n <= 900; n++) df.accept('p_k3j9x', n);
  const netSrc = fs.readFileSync(path.join(ROOT, 'js/net.js'), 'utf8');
  check(/if \(!isHost\) this\._txN = Math\.max\(this\._txN, Date\.now\(\)\)/.test(netSrc), '[DÖN] Misafir mesaj numarası saatten başlamalı');
  check(df.accept('p_k3j9x', Date.now()), '[DÖN] Geri dönen misafirin ilk paketi kopya sanılmamalı');

  // Arayüz bağlantıları
  const mainJs = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  for (const needle of ["case 'presence'", "type: 'hb'", 'checkGuestPresence(now)', 'startAutoRejoin()', "'🔌 Maça Geri Dön'", 'tag-away']) {
    check(mainJs.includes(needle), `[DÖN] main.js içinde eksik: ${needle}`);
  }
} catch (err) {
  failures.push(`[DÖN] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 29. 🌊 AÇILIŞ PERDESİ & ERKEN YÜKLEME (v14.9)
// ============================================================
console.log('=== 29: Açılış Perdesi ===');
try {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const r3 = fs.readFileSync(path.join(ROOT, 'js/render3d.js'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'js/main.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
  const modelPaths = (source) => [...source.matchAll(/'\.\/vendor\/models\/([^']+\.glb[^']*)'/g)].map(m => m[1]);
  const homeBatch = r3.match(/this\._homeModels = this\._loadModelBatch\(\[([\s\S]*?)\]\)/)?.[1] || '';
  const home = modelPaths(homeBatch);
  const manifest = modelPaths(r3);
  const chars = [...r3.matchAll(/model: '([a-z-]+)'/g)].map(m => `characters/${m[1]}.glb`);
  const want = [...manifest, ...chars];
  const preloaded = new Set([...html.matchAll(/<link rel="preload" href="\.\/vendor\/models\/([^"]+)" as="fetch" crossorigin="anonymous"/g)].map(m => m[1]));
  check(want.length >= 20, `[PERDE] Model listesi okunamadı (${want.length})`);
  check(home.length > 0 && home.length < want.length, '[PERDE] Menü modelleri ayrı yüklenmeli');
  for (const m of home) check(preloaded.has(m), `[PERDE] Menü modeli önden indirilmeli: ${m}`);
  for (const m of preloaded) check(home.includes(m), `[PERDE] Yalnızca menü modelleri önden indirilmeli: ${m}`);
  for (const m of want) {
    const file = path.join(ROOT, 'vendor/models', m.split('?')[0]);
    check(fs.existsSync(file), `[PERDE] Model dosyası yok: ${m}`);
  }
  // 3D motoru ve bağımlılıkları main.js ile aynı anda iner; adresler import edilenle bire bir aynı olmalı
  const mods = [`./js/render3d.js?v=${GAME_VERSION.slice(1)}`, './vendor/three.module.min.js', './vendor/GLTFLoader.js', './vendor/BufferGeometryUtils.js', './vendor/RoomEnvironment.js'];
  for (const m of mods) check(html.includes(`<link rel="modulepreload" href="${m}" />`), `[PERDE] modulepreload eksik: ${m}`);
  check(mainJs.includes(`import('./render3d.js?v=${GAME_VERSION.slice(1)}')`), '[PERDE] main.js 3D motorunu önden indirilen adresle yüklemeli');
  check(/<script defer src="\.\/vendor\/mqtt\.min\.js"><\/script>/.test(html), '[PERDE] mqtt.min.js ilk görüntüyü bekletmemeli (defer)');
  // Perde: başta açık, 2D ara görüntü çizilmez, 3D hazır olunca / 3D açılamazsa / menüden çıkınca kapanır
  check(html.includes('<body class="bg3d-warming">') && html.includes('id="boot-loader"'), '[PERDE] Sayfa perde açık başlamalı');
  check(mainJs.includes('} else if (app.renderer && !app.bootCurtain) {'), '[PERDE] Perde açıkken 2D arka plan çizilmemeli');
  check((mainJs.match(/finishBootCurtain\(\)/g) || []).length >= 4, '[PERDE] Perde 3D hatasında, 2D seçiminde ve menüden çıkınca kapanmalı');
  check(css.includes('body.bg3d-warming #screen-home .ocean-bg'), '[PERDE] Perde stili eksik');
} catch (err) {
  failures.push(`[PERDE] Test çöktü: ${err.stack || err.message}`);
}

// ============================================================
// 30. 🌀 GİRDAP GÖZÜ (v15.0)
// ============================================================
console.log('=== 30: Girdap Gözü ===');
try {
  const { WHIRL, whirlAccel, inWhirlEye, isMapModeValue } = await import('../js/data.js');
  const gIdx = SEA_MAPS.findIndex(m => m.id === 'girdap_gozu');
  const gMap = SEA_MAPS[gIdx];
  const wp = gMap?.whirlpool;
  check(gIdx === 8 && wp && wp.r > wp.eye && wp.eye > 40, '[GİRDAP] 9. harita girdap_gozu ve whirlpool tanımı olmalı');
  for (const mode of ['2v2', '1v1', 'ffa', 'crown', 'raid']) {
    for (const ts of [2, 3]) check(isMapAllowed(gMap, mode, ts), `[GİRDAP] ${mode}/${ts} modunda açık olmalı`);
  }
  check(isMapModeValue('8') && isMapModeValue('rotate') && !isMapModeValue('9') && !isMapModeValue('x'), '[GİRDAP] Harita ayarı doğrulaması 0..8 + rotate kabul etmeli');

  // Saf kuvvet: dışarıda sıfır; dir=1 ekranda saat yönü (sağdaki noktada +y), dir=-1 ters; içe çekim; dalış azaltır
  const full = { dir: 1, str: 1 };
  const z = whirlAccel(wp, full, wp.x + wp.r + 5, wp.y);
  check(z.ax === 0 && z.ay === 0, '[GİRDAP] Çekim alanı dışında kuvvet olmamalı');
  check(whirlAccel(wp, { dir: 1, str: 0 }, wp.x + 150, wp.y).ax === 0, '[GİRDAP] Güç 0 iken kuvvet olmamalı');
  const a1 = whirlAccel(wp, full, wp.x + 150, wp.y);
  const a2 = whirlAccel(wp, { dir: -1, str: 1 }, wp.x + 150, wp.y);
  check(a1.ay > 0 && a2.ay < 0 && Math.abs(a1.ay + a2.ay) < 1e-6, '[GİRDAP] Teğet yön dir ile dönmeli (dir=1 saat yönü)');
  check(a1.ax < 0 && Math.abs(a1.ax - a2.ax) < 1e-6, '[GİRDAP] İçe çekim yönden bağımsız merkeze doğru olmalı');
  const aSub = whirlAccel(wp, full, wp.x + 150, wp.y, true);
  check(Math.abs(Math.hypot(aSub.ax, aSub.ay) / Math.hypot(a1.ax, a1.ay) - WHIRL.subMult) < 1e-6, '[GİRDAP] Dalan tekne WHIRL.subMult kadar etkilenmeli');
  const aNear = whirlAccel(wp, full, wp.x + wp.eye + 10, wp.y);
  check(Math.hypot(aNear.ax, aNear.ay) > Math.hypot(a1.ax, a1.ay), '[GİRDAP] Göze yaklaştıkça kuvvet artmalı');
  check(inWhirlEye(wp, wp.x + wp.eye - 1, wp.y) && !inWhirlEye(wp, wp.x + wp.eye + 1, wp.y) && !inWhirlEye(null, 0, 0), '[GİRDAP] inWhirlEye sınırı');

  const mkWhirlSim = (extra = {}) => {
    const sim = new GameSim(() => {});
    sim.addHuman('w1', 'Girdapçı');
    sim.updateSettings({ mode: '1v1', mapMode: String(gIdx), randomItems: true, skillTree: false, eventMode: 'off', powerups: false, barrels: false, storm: false, ...extra });
    sim.fillEmptyWithBots();
    sim.startMatch();
    for (let i = 0; i < 400 && sim.phase !== 'playing'; i++) sim.step(0.05);
    const bot = sim.players.find(p => p.isBot);
    bot.isBot = false; // sabit dursun
    Object.assign(bot, { x: 1500, y: 940 });
    const me = sim.players.find(p => p.id === 'w1');
    return { sim, me, bot };
  };

  // Tur başı: sakin başlar, güçlenir; snapshot alanı; diğer haritada null
  {
    const { sim } = mkWhirlSim();
    check(sim.currentMap.id === 'girdap_gozu' && sim.whirl && sim.whirl.dir === 1 && sim.whirl.phase === 'spin', '[GİRDAP] Tur girdap durumuyla başlamalı');
    for (let i = 0; i < 50; i++) sim.step(0.05);
    check(sim.whirl.str > 0.99, `[GİRDAP] Girdap ~2 sn içinde tam güce çıkmalı (str ${sim.whirl.str.toFixed(2)})`);
    const ws = sim.getStateSnapshot().whirl;
    check(ws && ws.dir === 1 && ws.ph === 'spin' && isNum(ws.t) && isNum(ws.str), '[GİRDAP] Snapshot whirl {dir, ph, t, str} taşımalı');
    // Döngü: spin → calm → ters yönde spin
    sim.whirl.t = 0.01;
    sim.step(0.05);
    check(sim.whirl.phase === 'calm' && Math.abs(sim.whirl.t - WHIRL.calm) < 0.1, '[GİRDAP] Dönme bitince durgunluğa geçmeli');
    for (let i = 0; i < 60; i++) sim.step(0.05);
    check(sim.whirl.str < 0.1, '[GİRDAP] Durgunlukta güç düşmeli');
    for (let i = 0; i < Math.ceil(WHIRL.calm / 0.05); i++) sim.step(0.05);
    check(sim.whirl.phase === 'spin' && sim.whirl.dir === -1, '[GİRDAP] Durgunluktan sonra ters yönde uyanmalı');
    check(sim.feed.some(f => /ters yönde uyanıyor/.test(f.text)), '[GİRDAP] Uyanış uyarısı akışa düşmeli');
    const other = new GameSim(() => {});
    other.addHuman('o', 'O');
    other.updateSettings({ mode: '1v1', mapMode: '0', eventMode: 'off' });
    other.fillEmptyWithBots();
    other.startMatch();
    for (let i = 0; i < 400 && other.phase !== 'playing'; i++) other.step(0.05);
    check(other.whirl === null && other.getStateSnapshot().whirl === null, '[GİRDAP] Diğer haritalarda girdap durumu null olmalı');
  }

  // Çekim: girdisiz tekne içeri sürüklenir ve döner; dalış etkiyi azaltır
  {
    const drift = (dive) => {
      const { sim, me } = mkWhirlSim();
      sim.whirl.str = 1;
      Object.assign(me, { x: wp.x, y: wp.y + 230, vx: 0, vy: 0, aim: 0 });
      if (dive) { sim.toggleDive(me.id); me.vx = 0; me.vy = 0; }
      const a0 = Math.atan2(me.y - wp.y, me.x - wp.x);
      for (let i = 0; i < 40; i++) { sim.setInput(me.id, { mx: 0, my: 0, aim: 0 }); sim.step(0.05); }
      return { d: Math.hypot(me.x - wp.x, me.y - wp.y), turn: Math.atan2(me.y - wp.y, me.x - wp.x) - a0, sub: me.submerged };
    };
    const surf = drift(false);
    const sub = drift(true);
    check(surf.d < 215 && surf.turn > 0.15, `[GİRDAP] Girdisiz tekne içeri çekilip saat yönünde dönmeli (d ${surf.d.toFixed(0)}, açı ${surf.turn.toFixed(2)})`);
    check(sub.sub && sub.turn < surf.turn * 0.75, `[GİRDAP] Dalan tekne daha az döndürülmeli (yüzey ${surf.turn.toFixed(2)}, dalış ${sub.turn.toFixed(2)})`);
  }

  // Göz hasarı: girdisiz kalan hasar alır, tam gaz kaçan kurtulur; uçan etkilenmez
  {
    const { sim, me } = mkWhirlSim();
    sim.whirl.str = 1;
    Object.assign(me, { x: wp.x + 5, y: wp.y, vx: 0, vy: 0 });
    const pool0 = me.hp + me.breath;
    for (let i = 0; i < 40; i++) { sim.setInput(me.id, { mx: 0, my: 0, aim: 0 }); sim.step(0.05); }
    const lost = pool0 - me.hp - me.breath;
    check(lost > WHIRL.eyeDps * 1.5 && lost < WHIRL.eyeDps * 2.5, `[GİRDAP] Gözde 2 sn ~${WHIRL.eyeDps * 2} hasar beklenir (${lost.toFixed(0)})`);
    Object.assign(me, { x: wp.x + 5, y: wp.y, vx: 0, vy: 0 });
    let t = 0;
    while (inWhirlEye(wp, me.x, me.y) && t < 3) { sim.setInput(me.id, { mx: 1, my: 0, aim: 0 }); sim.step(0.05); t += 0.05; }
    check(t < 1.2, `[GİRDAP] Tam gaz gözden 1.2 sn içinde çıkılabilmeli (${t.toFixed(2)} sn)`);
    Object.assign(me, { x: wp.x, y: wp.y, vx: 0, vy: 0, flyTimer: 3 });
    const fp = me.hp + me.breath;
    for (let i = 0; i < 20; i++) sim.step(0.05);
    check(me.hp + me.breath >= fp, '[GİRDAP] Uçan tekne gözde hasar almamalı');
  }

  // Kredi: son vuran rakip gözde batan oyuncunun batırmasını alır
  {
    const { sim, me, bot } = mkWhirlSim();
    sim.whirl.str = 1;
    Object.assign(me, { x: wp.x, y: wp.y, vx: 0, vy: 0, breath: 0, hp: 4 });
    sim._applyDamage(me, 1, bot.id, 0, 0, 'Zıpkın Topu');
    for (let i = 0; i < 30 && me.alive; i++) { sim.setInput(me.id, { mx: 0, my: 0, aim: 0 }); sim.step(0.05); }
    check(!me.alive && me.deathRecap?.src === 'Girdap' && me.deathRecap?.killerId === bot.id, `[GİRDAP] Gözde batan, son vuran rakibe yazılmalı (${JSON.stringify(me.deathRecap)})`);
    check((sim.matchStats[bot.id]?.sinks || 0) === 1, '[GİRDAP] Batırma istatistiği rakibe yazılmalı');
    const m = sim.moments.find(mm => mm.pid === bot.id);
    check(m && /GİRDABA İTTİ/.test(m.title), `[GİRDAP] Maçın Anı başlığı GİRDABA İTTİ olmalı (${m?.title})`);
  }
  {
    // Kredi süresi geçtiyse kimseye yazılmaz
    const { sim, me, bot } = mkWhirlSim();
    sim.whirl.str = 1;
    sim._applyDamage(me, 1, bot.id, 0, 0, 'Zıpkın Topu');
    me.lastFoeHit.t -= WHIRL.creditSec + 1;
    Object.assign(me, { x: wp.x, y: wp.y, vx: 0, vy: 0, breath: 0, hp: 4 });
    for (let i = 0; i < 30 && me.alive; i++) { sim.setInput(me.id, { mx: 0, my: 0, aim: 0 }); sim.step(0.05); }
    check(!me.alive && me.deathRecap?.killerId === null, '[GİRDAP] Eski vuruş kredisi gözde batmaya yazılmamalı');
  }

  // Büyük Hazine gözdeyken girdap durgunlaşır ve döngü durur; fıçı gözde fitillenir
  {
    const { sim } = mkWhirlSim();
    sim.whirl.str = 1;
    sim.megaChest = { x: wp.x, y: wp.y, r: 74, progress: 0, duration: 2.5, team: null, contested: false };
    sim.megaChestSpawned = true;
    const t0 = sim.whirl.t;
    for (let i = 0; i < 40; i++) sim.step(0.05);
    check(sim.whirl.str < 0.01 && Math.abs(sim.whirl.t - t0) < 1e-9, `[GİRDAP] Hazine gözdeyken girdap durgun ve döngü durmalı (str ${sim.whirl.str.toFixed(2)})`);
    check(sim.feed.some(f => /Büyük Hazine gözde/.test(f.text)), '[GİRDAP] Durgunluk sebebi akışa yazılmalı');
    sim.megaChest = null;
    for (let i = 0; i < 40; i++) sim.step(0.05);
    check(sim.whirl.str > 0.99, '[GİRDAP] Hazine alınınca girdap yeniden güçlenmeli');
  }
  {
    const { sim } = mkWhirlSim({ barrels: true });
    sim.whirl.str = 1;
    sim.barrels = [{ id: 9001, x: wp.x + 20, y: wp.y, vx: 0, vy: 0, r: 22, fuse: 0, lastTouchId: null, lastTouchTeam: null }];
    sim.barrelSpawnTimer = 999;
    sim.step(0.05);
    check(sim.barrels.length === 1 && sim.barrels[0].fuse > 0, '[GİRDAP] Göze düşen fıçının fitili yanmalı');
    for (let i = 0; i < 20; i++) sim.step(0.05);
    check(!sim.barrels.some(b => b.id === 9001), '[GİRDAP] Fitillenen fıçı patlamalı');
  }

  // Altın Taç girdabın gözüne konmaz
  {
    const { sim } = mkWhirlSim({ mode: 'crown' });
    check(sim.crown && !inWhirlEye(wp, sim.crown.x, sim.crown.y, 30), `[GİRDAP] Taç gözün dışına konmalı (${sim.crown?.x},${sim.crown?.y})`);
  }
  // Düzeltme: kenar kayası yanında düşen taç kayaya sıkışmaz (Korsan Limanı (520,105) r38)
  {
    const lIdx = SEA_MAPS.findIndex(m => m.id === 'korsan_limani');
    const cs = new GameSim(() => {});
    cs.addHuman('c1', 'Taçlı');
    cs.updateSettings({ mode: 'crown', mapMode: String(lIdx), eventMode: 'off', randomItems: true, skillTree: false });
    cs.fillEmptyWithBots();
    cs.startMatch();
    for (let i = 0; i < 400 && cs.phase !== 'playing'; i++) cs.step(0.05);
    const holder = cs.players.find(p => p.id === 'c1');
    cs.crown.holderId = holder.id;
    Object.assign(holder, { x: 502, y: 55, breath: 0, hp: 1 });
    cs._applyDamage(holder, 50, null, 0, 0, 'Test');
    check(!cs.crown.holderId && !cs._hitsObstacle(cs.crown.x, cs.crown.y, 10, cs.currentMap), `[GİRDAP] Kenar kayası yanında düşen taç açık suda olmalı (${cs.crown.x.toFixed(0)},${cs.crown.y.toFixed(0)})`);
  }

  // Kural kodu: eski kodlar aynı (v14.9 ile üretilmiş), 9. harita gidip gelir
  check(encodeRules({}) === 'DA-V085-4FRY' && encodeRules({ mapMode: '7', mode: 'raid', teamSize: 3 }) === 'DA-DXMJ-NT3J' && encodeRules({ mapMode: '0', eventMode: 'tsunami', botLevel: 'hard' }) === 'DA-4BTE-GKT9', '[GİRDAP] Eski kural kodları değişmemeli');
  check(decodeRules('DA-DXMJ-NT3J')?.mapMode === '7', '[GİRDAP] Eski kod eskisi gibi çözülmeli');
  const c8 = encodeRules({ mapMode: '8', mode: 'crown', lives: 3 });
  const d8 = decodeRules(c8);
  check(d8 && d8.mapMode === '8' && d8.mode === 'crown' && d8.lives === 3, `[GİRDAP] 9. harita kural kodunda gidip gelmeli (${c8})`);
  check(/Girdap Gözü/.test(rulesSummary({ mapMode: '8' })), '[GİRDAP] Kural özeti haritanın adını yazmalı');

  // Dünya haritası, kroki, özellikler
  const wm = await import('../js/worldmap.js');
  const kro = wm.krokiSvg(gMap);
  check((kro.match(/<path d="M[^"]*Q/g) || []).length >= 3 && kro.includes('#2dd4bf'), '[GİRDAP] Krokide girdap (sarmal kollar + göz) çizilmeli');
  check(wm.mapFeatures(gMap).some(f => f.startsWith('🌀')), '[GİRDAP] Özellik listesinde girdap olmalı');

  // Sürüm notu
  const { CHANGELOG } = await import('../js/data.js');
  check(CHANGELOG[0].ver === GAME_VERSION && CHANGELOG[0].notes.some(n => /GİRDAP GÖZÜ/.test(n)), '[GİRDAP] Yama notu en üstte olmalı');

  // 3D/2D çizim kancaları (WebGL testte çalışmaz: kaynakta bağlantıyı denetle)
  const r3src = fs.readFileSync(path.join(ROOT, 'js/render3d.js'), 'utf8');
  check(r3src.includes('if (map.whirlpool) this._buildWhirl(map.whirlpool);') && r3src.includes('this._syncWhirl(state.whirl, dt)') && /girdap_gozu: \{/.test(r3src), '[GİRDAP] 3D sahne girdabı kurmalı, güncellemeli ve paleti olmalı');
  const r2src = fs.readFileSync(path.join(ROOT, 'js/render.js'), 'utf8');
  check(r2src.includes('this._drawWhirl(ctx, map, state.whirl, dt);'), '[GİRDAP] 2D çizim girdabı çizmeli');
} catch (err) {
  failures.push(`[GİRDAP] Test çöktü: ${err.stack || err.message}`);
}

console.log('\n========================================');
console.log(`Toplam Kontrol: ${checksPassed} geçti | ${failures.length} hata`);
console.log(`Kaos İstatistiği: ${totalMatchesDone}/80 maç, ${totalTicks} simülasyon karesi`);
console.log('========================================');
if (failures.length > 0) {
  console.log('\n❌ BULUNAN BUGLAR:');
  for (const f of failures) console.log(' - ' + f);
  process.exit(1);
}
console.log('\n✅ TÜM TESTLER TEMİZ GEÇTİ — SIFIR HATA!');
