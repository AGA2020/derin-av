// DERİN AV — Authoritative 60Hz Denizde Av-Avcı Simülasyon Motoru

import {
  GAME_VERSION,
  EMOTES,
  ROUND_EVENTS,
  ROUND_EVENT_MAP,
  BOAT_SKIN_MAP,
  SKILL_TREE,
  SKILL_NODE_MAP,
  WORLD_W,
  WORLD_H,
  ROUND_DURATION,
  DRAFT_DURATION,
  CHARACTERS,
  CHAR_MAP,
  HUNTER_ITEMS,
  PREY_ITEMS,
  FFA_ITEMS,
  ALL_ITEMS,
  getActiveCombo,
  POWERUP_TYPES,
  POWERUP_MAP,
  SEA_MAPS,
  FLIGHT,
  GALE_DIRS,
  WHIRL,
  whirlAccel,
  inWhirlEye,
  isMapAllowed,
  allowedMapIndices,
  isMapModeValue
} from './data.js?v=15.0';
import { emptyNight, normalizeNight, commitMatch, nightKey } from './night.js?v=15.0';
import { pickSplit } from './balance.js?v=15.0';
import { newCup, commitCupMatch, cupNextMode, normalizeCup } from './cup.js?v=15.0';

// 🎯 LAG TELAFİSİ: Misafir rakipleri ekranında biraz geçmişte (akıcılık gecikmesi kadar) görür.
// Kurucu, misafirin mermi/kılıç isabetini rakibin MİSAFİRİN GÖRDÜĞÜ konumuna göre kontrol eder.
// Tavanlar, vurulan oyuncunun "köşeyi döndüm ama yine vuruldum" hissini sınırlar.
export const LAG_COMP = {
  projMaxMs: 150, // mermi: yalnız görüntü gecikmesi (kendi mermisi zaten en yeni paketten çizilir)
  meleeMaxMs: 220, // kılıç/kürek: görüntü gecikmesi + ping (tuşa basış kurucuya ping/2 sonra ulaşır)
  minMs: 8,
  historySec: 0.3,
  teleportDist: 180
};

const BOT_NAMES = ['Korsan Bot', 'Reis Bot', 'Yunus Bot', 'Martı Bot', 'Tayfa Bot', 'Fırtına Bot'];
// 2v2 / 1v1 takım modları ilk 4 slotu kullanır; FFA & Altın Taç 6 slotun hepsini açar.
const TEAM_SLOT_COUNT = 4;
// Takım modları (2v2 avcı/av & Sandık Baskını) Takım Boyutu 3 ile 3v3'e çıkar: 6 slot (A: 0,1,4 · B: 2,3,5)
const MODE_CAPACITY = { '2v2': 6, '1v1': 2, ffa: 6, crown: 6, raid: 6 };
const TEAM_MODES = ['2v2', 'raid'];

// 💰 SANDIK BASKINI (2v2 takım modu): rakip sandıktan altın kap, kendi sandığına getir.
//  goal: turu kazanmak için gereken teslim · chestR: sandık temas yarıçapı · carrySlow: taşıyıcı hız çarpanı
//  looseLife: suya düşen altının kendiliğinden sandığına dönme süresi · minRoundSec: tur süresi tabanı
export const RAID = { goal: 3, chestR: 46, goldR: 22, carrySlow: 0.88, looseLife: 9, dropGrace: 0.45, minRoundSec: 150 };

// 🤖 Bot zorluk seviyeleri (sadece bot karar mantığını etkiler, oyun kuralları aynı kalır)
//  react: düşünme anında tehlikeye tepki verme şansı · dodge: avcı çarpmasından kaçma şansı
//  ram: avcı botun çarpma fırsatını değerlendirme şansı · aimErr: nişan sapması (radyan) · lead: hareket eden hedefin önüne nişan alma oranı
//  lag: avcının kovaladığı hedefin yön değişikliğine tepki gecikmesi (sn)
//  sonarWait: avcının sonarı atmadan önce temassız geçirdiği süre (0 = rastgele kullanır)
//  memory: görüşten çıkan düşmanın son konumunu hatırlama süresi (sn) · smart: akıllı kaçış/saklanma
export const BOT_LEVELS = {
  easy: { react: 0.2, dodge: 0.12, ram: 0.35, sonarWait: 0, lag: 0.7, aimErr: 0.22, lead: 0, memory: 0, smart: false, share: false, thinkMult: 1.6 },
  normal: { react: 0.6, dodge: 0.5, ram: 0.6, sonarWait: 9, lag: 0.4, aimErr: 0.08, lead: 0.5, memory: 3.5, smart: true, share: true, thinkMult: 1.0 },
  hard: { react: 0.9, dodge: 0.8, ram: 1.0, sonarWait: 6, lag: 0.2, aimErr: 0.03, lead: 1.0, memory: 6, smart: true, share: true, thinkMult: 0.75 }
};
const BOT_DIRS = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2);
const REMOTE_INPUT_TIMEOUT = 0.5; // saniye

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

function angleBetween(ax, ay, bx, by) {
  return Math.atan2(by - ay, bx - ax);
}

export function lineIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  // Liang-Barsky segment-rect intersection
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks = [
    [-dx, x1 - rx],
    [dx, rx + rw - x1],
    [-dy, y1 - ry],
    [dy, ry + rh - y1]
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-8) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

export function lineIntersectsCircle(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(x1, y1, cx, cy) <= r;
  let t = ((cx - x1) * dx + (cy - y1) * dy) / lenSq;
  t = clamp(t, 0, 1);
  const px = x1 + t * dx;
  const py = y1 + t * dy;
  return dist(px, py, cx, cy) <= r;
}

export function hasLineOfSight(map, x1, y1, x2, y2) {
  for (const obs of map.rocks) {
    if (obs.type === 'rock') {
      if (lineIntersectsCircle(x1, y1, x2, y2, obs.x, obs.y, obs.r - 4)) return false;
    } else {
      if (lineIntersectsRect(x1, y1, x2, y2, obs.x + 3, obs.y + 3, obs.w - 6, obs.h - 6)) return false;
    }
  }
  return true;
}

export class GameSim {
  constructor(onEvent) {
    this.onEvent = onEvent || (() => {});
    this.phase = 'lobby'; // lobby | draft | intro | playing | round_end | match_end
    this.settings = {
      mode: '2v2', // '2v2' | '1v1' | 'ffa' | 'crown' | 'raid'
      teamSize: 2, // 👥 Takım modlarında 2 (2v2) | 3 (3v3 — 5. oyuncu gelince kendiliğinden açılır, eksik tarafa bot)
      totalRounds: 4,
      roundDuration: ROUND_DURATION,
      hpMult: 1.0,
      lives: 1, // 1 | 2 | 3 (Mario Kalp Sistemi ❤️❤️❤️)
      skillTree: true, // 🌿 Maç içi 3 dallı yetenek ağacı
      roundEvents: true, // 🎲 Tur olayları açık/kapalı (geriye uyumlu)
      eventMode: 'random', // 'random' | 'off' | ROUND_EVENTS[].id
      mapMode: 'rotate', // 'rotate' | '0'..'6'
      firearmMode: 'long_cd', // 'long_cd' (20s varsayılan) | 'single' (Hardcore Tek Atım)
      randomItems: false, // 🎲 Sürpriz 2 İtem (her tur rastgele dağıtılır)
      forceTps: false, // 🎥 Sadece Gerçek 3D (Eşit Omuz Üstü TPS Modu)
      botLevel: 'normal', // 🤖 Bot zorluğu: 'easy' | 'normal' | 'hard'
      eventTag: null, // 🗓️ Haftalık etkinlik etiketi ('2026-11-30:kraken_avi'); etkinlik ayarı değişince düşer
      powerups: true,
      barrels: true,
      storm: true,
      rescue: true
    };
    this.totalRounds = 4; // Her takım 2 Avcı + 2 Av (beraberlikte Final Turu)
    this.round = 1;
    this.mapIndex = 3; // 🏝️ Lobide güneşli Mercan Plajı Isınma Koyu!
    this.lobbyBall = { x: 800, y: 465, vx: 0, vy: 0, r: 26, lastTouchTeam: null, lastTouchName: '' };
    this.lobbyGoals = { A: 0, B: 0 };
    this.lobbyDummy = { x: 800, y: 335, r: 22, hp: 200, maxHp: 200, lastHitAt: 0, lastDmg: 0, hitAnim: 0 };
    this.tutorialMarker = null; // 🎓 Öğretici hedef halkası { x, y, r, label, kind } (sadece çevrimdışı öğreticide)
    this.mapOrder = null; // 🗺️ 'Sırayla' modunda maç başına karıştırılan harita sırası (her harita eşit şans)
    this.overtimeHunterTeam = null; // 🪙 Uzatma turunda yazı-tura ile seçilen avcı takım
    this.roundEvent = null; // 🎲 Aktif rastgele tur olayı id
    this.banner = null; // 🔥 Seri / özel anons bannerı
    this.scores = { A: 0, B: 0 };
    this.ffaScores = {}; // playerId -> round wins in FFA / Crown
    this.sessionWins = {}; // 🏆 Bu akşamki oda içi maç galibiyetleri (playerId -> count)
    this.cup = null; // 🏆 Kupa Gecesi (puanlı maç serisi)
    this.lastCupGains = null; // son kupa maçında kim kaç puan aldı
    this._cupPending = false;
    this.teamPick = null; // ⚖️ Son takım dağıtımı { seq, kind, pctA, pctB } (misafirlere bildirim)
    this.mapVotes = {}; // 🗳️ Harita oylaması: playerId -> { val: 'rotate' | '0'..'7', seq }
    this._voteSeq = 0;
    this._applyingVotes = false;
    this.night = emptyNight(); // 📊 Gece Özeti (isimle eşlenir, maçlar boyunca birikir)
    this._nightMatch = null; // bu maçın rakiplik / seri verisi (maç bitince geceye işlenir)
    this.crown = null; // 👑 Altın Taç modu objesi { x, y, holderId, dropGrace }
    this.crownScores = {}; // playerId -> 0..100 puan
    this.raid = null; // 💰 Sandık Baskını { scores, chests, loose, carriers }
    this.breakables = []; // 🪵 Kırılabilir deniz barikatları
    this.lighthouseAngle = 0; // 🗼 Dönen deniz feneri açısı
    this.geyserTimer = 4.5; // 🌋 Lav gayzeri sayacı
    this.kraken = null; // 🐙 Kraken Boss (7. Tur Olayı)
    this.krakenSpawnTimer = 0;
    this.edgeTentacles = []; // 🐙 Harita kenarından çıkan dev tentaküller!
    this.edgeTentTimer = 0;
    this.tsunami = null; // 🌊 Tsunami (8. Tur Olayı — Dev Gelgit Su Duvarı)
    this.whirl = null; // 🌀 Girdap Gözü durumu { dir, phase, t, str }
    this.tsunamiTimer = 0;
    this.lastTsunamiDir = null;
    this.tideSign = 1; // 🌗 Gelgit (Akıntı Koyu): 1 = haritadaki yön, -1 = ters
    this.tideTimer = 0;
    this.tideWarned = false;
    this.tideFlipped = null;
    this.fogs = null; // 🌫️ Sürüklenen sislerin anlık konumu (yalnız fogDrift'li haritada; yoksa map.fogs)
    this.fogClock = 0;
    this.gale = null; // 🌬️ Bora (Fırtına Boğazı): { dir, dx, dy, state: 'warn'|'blow', timer, max, strikesLeft, strikeCd }
    this.galeTimer = 0;
    this.lastGaleDir = null;
    this.megaChest = null; // 💎 Tur Ortası Büyük Hazine Sandığı
    this.megaChestSpawned = false;
    this.pings = []; // 📍 2v2 Takım Sinyalleri
    this.matchStats = {}; // playerId -> cumulative match stats across all rounds!
    this.moments = []; // 🏆 Maçın Anı adayları (batırma serileri, kurtarmalar, Kraken)
    this._nextMomentId = 1;
    this.phaseTimer = 0;
    this.roundWinnerRole = null;
    this.roundWinnerTeam = null;
    this.roundWinnerName = '';
    this.roundReason = '';
    this.matchWinnerTeam = null;
    this.matchWinnerName = '';
    this.matchTime = 0;

    // Lobi slotları: 0,1 = Takım A | 2,3 = Takım B | 4,5 = sadece FFA / Altın Taç (5. ve 6. oyuncu)
    this.slots = [
      { idx: 0, team: 'A', id: null, name: '', isBot: false, charId: 'kaptan', skinId: 'auto', items: [], readyItems: false, skills: [], skillPoints: 0 },
      { idx: 1, team: 'A', id: null, name: '', isBot: false, charId: 'kopekbaligi', skinId: 'auto', items: [], readyItems: false, skills: [], skillPoints: 0 },
      { idx: 2, team: 'B', id: null, name: '', isBot: false, charId: 'hayalet', skinId: 'auto', items: [], readyItems: false, skills: [], skillPoints: 0 },
      { idx: 3, team: 'B', id: null, name: '', isBot: false, charId: 'fenerci', skinId: 'auto', items: [], readyItems: false, skills: [], skillPoints: 0 },
      { idx: 4, team: 'A', id: null, name: '', isBot: false, charId: 'ahtapot', skinId: 'auto', items: [], readyItems: false, skills: [], skillPoints: 0 },
      { idx: 5, team: 'B', id: null, name: '', isBot: false, charId: 'dalgabinici', skinId: 'auto', items: [], readyItems: false, skills: [], skillPoints: 0 }
    ];

    // Live match entities
    this.players = [];
    this.projectiles = [];
    this.traps = [];
    this.zones = []; // ink clouds, flares
    this.decoys = [];
    this.powerups = []; // denizde beliren power-up sandıkları!
    this.powerupSpawnTimer = 4.5;
    this.barrels = []; // itilebilir & patlatılabilir barut fıçıları!
    this.barrelSpawnTimer = 20;
    this.rescueBuoys = []; // suya gömülen takım arkadaşını kurtarma şamandıraları!
    this.storm = { active: false, cx: WORLD_W / 2, cy: WORLD_H / 2, r: 1000, announced: false };
    this.pulses = []; // sonar rings, sound pings, splash rings
    this.meleeSwings = []; // ⚔️ yakın dövüş savurma / saplama efektleri
    this.sinkEffects = []; // dramatic "SUYA GÖMÜLDÜ" vortexes
    this.floatTexts = []; // power-up / kalkan / batma metinleri
    this.feed = []; // kill/event feed
    this.inputs = {}; // playerId -> { mx, my, aim }
    this.lagHist = []; // 🎯 lag telafisi: son ~300 ms'nin tekne konumları [{ t, pos: { id: [x, y] } }]
    this._nextEntityId = 1;
  }

  _isOnLand(x, y, map) {
    if (map?.beach && y < map.beach.sandY + 8) return true;
    if (!map?.lands || !map.lands.length) return false;
    for (const ln of map.lands) {
      if (ln.type === 'circle') {
        if (dist(x, y, ln.x, ln.y) <= ln.r) return true;
      } else if (x >= ln.x && x <= ln.x + ln.w && y >= ln.y && y <= ln.y + ln.h) {
        return true;
      }
    }
    return false;
  }

  get currentMap() {
    return SEA_MAPS[this.mapIndex % SEA_MAPS.length];
  }

  isSoloMode() {
    return this.settings.mode === 'ffa' || this.settings.mode === 'crown';
  }

  // Bu turun avcı takımı ('A' | 'B'); FFA/Taç modunda null. İstemciler rolü buradan okur.
  getHunterTeam() {
    if (this.isSoloMode() || this.settings.mode === 'raid') return null;
    return this.getTeamRole('A') === 'hunter' ? 'A' : 'B';
  }

  getActiveSlots(forMatch = false) {
    return this._slotsForMode(this.settings.mode, forMatch);
  }

  _slotsForMode(mode, forMatch = false, teamSize = this.settings.teamSize) {
    if (mode === '1v1') {
      return [this.slots[0], this.slots[2]];
    }
    if (mode === 'ffa' || mode === 'crown') {
      return forMatch ? this.slots.filter(s => Boolean(s.id)) : this.slots;
    }
    // 👥 3v3: 6 slotun hepsi (A: 0,1,4 · B: 2,3,5)
    if (teamSize === 3) return this.slots;
    return this.slots.slice(0, TEAM_SLOT_COUNT);
  }

  isTeamMode(mode = this.settings.mode) {
    return TEAM_MODES.includes(mode);
  }

  _humanCount() {
    return this.slots.filter(s => s.id && !s.isBot).length;
  }

  // Aktif olmayan slotlardaki insanları aktif boş/bot slotlara taşı, kalan botları temizle
  _reseatToActive() {
    const active = this.getActiveSlots();
    for (const ex of this.slots) {
      if (active.includes(ex) || !ex.id) continue;
      if (!ex.isBot) {
        const free = active.find(s => !s.id) || active.find(s => s.isBot);
        if (free) {
          free.id = ex.id;
          free.name = ex.name;
          free.isBot = false;
          free.lvl = ex.lvl;
          free.charId = ex.charId;
          free.skinId = ex.skinId;
          free.items = [];
          free.readyItems = false;
        }
      }
      ex.id = null;
      ex.name = '';
      ex.isBot = false;
      this._clearAway(ex);
    }
  }

  // 👥 Takım Boyutu (sadece lobide): 4'ten fazla insan varken 2v2'ye inilemez
  setTeamSize(n) {
    if (this.phase !== 'lobby') return false;
    const size = Number(n) === 3 ? 3 : 2;
    if (size === 2 && this.isTeamMode() && this._humanCount() > TEAM_SLOT_COUNT) return false;
    if (this.settings.teamSize === size) return true;
    this.settings.teamSize = size;
    this._reseatToActive();
    this._enforceMapLock();
    return true;
  }

  // 🔒 Bu mod/takım boyutunda açık haritalar
  allowedMaps(mode = this.settings.mode, teamSize = this.settings.teamSize) {
    return allowedMapIndices(mode, teamSize);
  }

  isMapAllowedNow(idx, mode = this.settings.mode, teamSize = this.settings.teamSize) {
    return isMapAllowed(SEA_MAPS[Number(idx)], mode, teamSize);
  }

  // 🗳️ HARİTA OYLAMASI (v14.5): her insan oyuncu bir oy verir, en çok oy alan seçenek mapMode olur.
  // Aynı seçeneğe tekrar basmak oyu geri alır. Eşitlikte mevcut harita kalır, o da eşitlerden değilse ilk oy alan kazanır.
  castMapVote(id, val) {
    if (this.phase !== 'lobby' || !id) return false;
    const v = String(val);
    if (!isMapModeValue(v)) return false;
    if (!this.slots.some(s => s.id === id && !s.isBot)) return false;
    if (v !== 'rotate' && !this.isMapAllowedNow(v)) return false;
    if (this.mapVotes[id]?.val === v) delete this.mapVotes[id];
    else this.mapVotes[id] = { val: v, seq: ++this._voteSeq };
    this._applyMapVotes();
    return true;
  }

  // Geçerli oylar (odada olan insanlar, bu modda açık seçenekler) → { val: { count, first } }
  mapVoteTally() {
    const out = {};
    for (const [id, vote] of Object.entries(this.mapVotes)) {
      if (!this.slots.some(s => s.id === id && !s.isBot)) continue;
      if (vote.val !== 'rotate' && !this.isMapAllowedNow(vote.val)) continue;
      const t = out[vote.val] || (out[vote.val] = { count: 0, first: Infinity });
      t.count++;
      t.first = Math.min(t.first, vote.seq);
    }
    return out;
  }

  _applyMapVotes() {
    const tally = Object.entries(this.mapVoteTally());
    if (!tally.length) return;
    const max = Math.max(...tally.map(([, t]) => t.count));
    const tied = tally.filter(([, t]) => t.count === max);
    const winner = tied.some(([v]) => v === this.settings.mapMode)
      ? this.settings.mapMode
      : tied.sort((a, b) => a[1].first - b[1].first)[0][0];
    if (winner === this.settings.mapMode) return;
    this._applyingVotes = true;
    this.updateSettings({ mapMode: winner });
    this._applyingVotes = false;
  }

  // Seçili sabit harita bu modda kilitliyse Dönüşümlü'ye dön
  _enforceMapLock() {
    const mm = this.settings.mapMode;
    if (mm !== 'rotate' && !this.isMapAllowedNow(mm)) {
      this.settings.mapMode = 'rotate';
      return false;
    }
    return true;
  }

  // Takım modunda 3. kişiler için 3. doğma noktası (iki mevcut noktanın arasında/yakınında, engelsiz) — harita başına önbellekli
  _sideSpawns(map, side) {
    const base = side === 'hunter' ? map.hunterSpawns : map.preySpawns;
    if (!this._sideSpawnCache) this._sideSpawnCache = new Map();
    const key = `${map.id}_${side}`;
    const cached = this._sideSpawnCache.get(key);
    if (cached) return cached;
    const dir = side === 'hunter' ? 1 : -1;
    const minY = map.beach ? map.beach.sandY + 60 : 90;
    const [a, b] = base;
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const ok = (x, y) => x > 70 && x < WORLD_W - 70 && y > minY && y < WORLD_H - 70
      && !this._hitsObstacle(x, y, 34, map)
      && dist(x, y, a.x, a.y) >= 70 && dist(x, y, b.x, b.y) >= 70;
    const cands = [
      [mx - dir * 45, my], [mx + dir * 175, my], [a.x + dir * 70, a.y - 90], [b.x + dir * 70, b.y + 90],
      [mx + dir * 230, my - 80], [mx + dir * 230, my + 80]
    ];
    let third = null;
    for (const [x, y] of cands) {
      if (ok(x, y)) { third = { x: Math.round(x), y: Math.round(y) }; break; }
    }
    if (!third) {
      // Son çare: kendi yarısında iki noktaya en yakın engelsiz ızgara noktası
      let bestD = Infinity;
      for (let x = 90; x <= WORLD_W - 90; x += 20) {
        if ((x - WORLD_W / 2) * dir > 0) continue;
        for (let y = minY + 10; y <= WORLD_H - 80; y += 20) {
          if (!ok(x, y)) continue;
          const d = dist(x, y, mx, my);
          if (d < bestD) { bestD = d; third = { x, y }; }
        }
      }
    }
    const out = third ? [a, b, third] : [a, b];
    this._sideSpawnCache.set(key, out);
    return out;
  }

  getTeamRole(team) {
    if (this.isSoloMode()) return 'ffa';
    // 💰 Sandık Baskını: iki takım da simetrik (herkes FFA eşya havuzu + çarpma SPACE), takımlar A/B kalır
    if (this.settings.mode === 'raid') return 'ffa';
    // 🪙 Uzatma turu: avcı takım yazı-tura ile seçilir (eskiden 5. tur hep Takım A'ya avcılık veriyordu)
    if (this.overtimeHunterTeam && this.round > this.settings.totalRounds) {
      return team === this.overtimeHunterTeam ? 'hunter' : 'prey';
    }
    // HER TUR ROLLER DEĞİŞİR!
    // Tek turlar (1, 3): Takım A = Avcı, Takım B = Av
    // Çift turlar (2, 4): Takım B = Avcı, Takım A = Av
    const teamAIsHunter = this.round % 2 === 1;
    if (team === 'A') return teamAIsHunter ? 'hunter' : 'prey';
    return teamAIsHunter ? 'prey' : 'hunter';
  }

  addHuman(id, name) {
    name = typeof name === 'string' ? name.slice(0, 14) : '';
    const active = this.getActiveSlots();
    const existing = this.slots.find(s => s.id === id);
    if (existing) {
      // 🔌 Kopan oyuncu aynı kimlikle döndü → yeri, takımı, çarı, itemleri ve skoru aynen geri verilir
      if (existing.away) this.reclaimHuman(id, name);
      else existing.name = name || existing.name;
      return existing.idx;
    }
    // Prefer empty active slot; if full, replace a bot in active slots.
    // Kopan oyuncunun yerine geçici oynayan bot ("away") en son seçilir — sahibi dönebilir.
    // Maç sürerken yeni gelen, insanı az olan takımın botunun yerine geçer.
    let slot = active.find(s => !s.id);
    if (!slot) {
      const bots = active.filter(s => s.isBot);
      const humansIn = (team) => active.filter(s => s.team === team && s.id && !s.isBot).length;
      const rank = (s) => (s.away ? 100 : 0) + (this.phase !== 'lobby' && this.isTeamMode() ? humansIn(s.team) : 0);
      slot = bots.sort((a, b) => rank(a) - rank(b) || a.idx - b.idx)[0];
    }
    // 👥 Takım modunda 5. kişi gelirse lobi kendiliğinden 3v3'e açılır (eksik tarafa maç başında bot)
    if (!slot && this.phase === 'lobby' && this.isTeamMode() && this.settings.teamSize !== 3) {
      this.settings.teamSize = 3;
      const wide = this.getActiveSlots();
      slot = wide.find(s => !s.id) || wide.find(s => s.isBot);
      this._enforceMapLock();
    }
    if (!slot) return -1;

    slot.id = id;
    slot.name = name || 'Denizci';
    slot.isBot = false;
    this._clearAway(slot);
    slot.lvl = 0;
    slot.charId = this._pickUnusedChar(slot.idx);
    slot.items = [];
    slot.readyItems = false;
    return slot.idx;
  }

  removeHuman(id) {
    const slot = this.slots.find(s => s.id === id && !s.isBot);
    if (!slot) return;
    delete this.inputs[id];
    if (this.mapVotes[id]) {
      delete this.mapVotes[id];
      if (this.phase === 'lobby') this._applyMapVotes(); // çıkanın oyu sonuçtan düşer
    }
    if (this.phase === 'lobby') {
      slot.id = null;
      slot.name = '';
      slot.isBot = false;
      this._clearAway(slot);
    } else {
      // 🔌 Maç ortası kopma → yerine bot oynar; kimlik aynı kalır ki sahibi dönünce yerini geri alsın
      slot.away = true;
      slot.awayName = slot.name;
      slot.isBot = true;
      slot.name = `${slot.name.slice(0, 8)} (Bot)`;
      // Canlı tekne de hemen bota geçer (eskiden tur bitene kadar sahipsiz duruyordu)
      const p = this.players.find(pl => pl.id === id);
      if (p) {
        p.isBot = true;
        p.name = slot.name;
      }
      // Draft'ta koptuysa itemlerini bot seçer → diğerleri onu beklemez
      if (this.phase === 'draft' && !(slot.readyItems && slot.items.length === 2)) {
        slot.items = this.settings.randomItems && slot.items.length === 2 ? slot.items : this._botPickItems(this.getTeamRole(slot.team));
        slot.readyItems = true;
        if (this.getActiveSlots(true).every(s => s.readyItems && s.items.length === 2)) this.startRound();
      }
    }
  }

  // 🔌 Kopan oyuncu geri döndü: bot dümeni bırakır, her şey kaldığı yerden sürer. Döner: slot idx | -1
  reclaimHuman(id, name) {
    const slot = this.slots.find(s => s.id === id && s.away);
    if (!slot) return -1;
    slot.isBot = false;
    slot.name = (slot.awayName || name || 'Denizci').slice(0, 14);
    this._clearAway(slot);
    const p = this.players.find(pl => pl.id === id);
    if (p) {
      p.isBot = false;
      p.name = slot.name;
    }
    delete this.inputs[id]; // botun son dümeni kalmasın; oyuncunun ilk input'una kadar tekne durur
    return slot.idx;
  }

  // Geri dönüş için bekletilen (yerine bot oynayan) insan sayısı
  awayCount() {
    return this.slots.filter(s => s.id && s.away).length;
  }

  _clearAway(slot) {
    slot.away = false;
    slot.awayName = '';
  }

  addBot(slotIdx) {
    const slot = this.slots[slotIdx];
    if (!slot || slot.id) return false;
    slot.id = `bot_${slotIdx}_${Math.floor(Math.random() * 999)}`;
    slot.name = BOT_NAMES[slotIdx % BOT_NAMES.length];
    slot.isBot = true;
    slot.lvl = 0;
    slot.charId = this._pickUnusedChar(slotIdx);
    return true;
  }

  removeBot(slotIdx) {
    const slot = this.slots[slotIdx];
    if (!slot || !slot.isBot) return false;
    slot.id = null;
    slot.name = '';
    slot.isBot = false;
    this._clearAway(slot);
    return true;
  }

  fillEmptyWithBots() {
    // FFA/Taç'ta botlar yalnızca ilk 4 slotu doldurur; 5. ve 6. yer insan oyunculara (veya elle eklenen bota) kalır
    const slots = this.isSoloMode() ? this.slots.slice(0, TEAM_SLOT_COUNT) : this.getActiveSlots();
    for (const s of slots) {
      if (!s.id) this.addBot(s.idx);
    }
  }

  switchTeam(playerId) {
    if (this.phase !== 'lobby') return false;
    const cur = this.slots.find(s => s.id === playerId);
    if (!cur) return false;
    const targetTeam = cur.team === 'A' ? 'B' : 'A';
    const dest = this.getActiveSlots().find(s => s.team === targetTeam && !s.id);
    if (!dest) return false;

    dest.id = cur.id;
    dest.name = cur.name;
    dest.isBot = cur.isBot;
    dest.charId = cur.charId;

    cur.id = null;
    cur.name = '';
    cur.isBot = false;
    return true;
  }

  // ⚖️ Dengeli Takım Kur / 🎲 Karıştır (sadece lobide, takım modlarında, en az 2 gerçek oyuncu)
  // Döner: { ok, reason?, A, B, pctA, pctB, changed }
  balanceTeams(kind = 'balance', rng = Math.random) {
    if (this.phase !== 'lobby') return { ok: false, reason: 'phase' };
    if (!this.isTeamMode()) return { ok: false, reason: 'mode' };
    const active = this.getActiveSlots();
    if (active.filter(s => s.id && !s.isBot).length < 2) return { ok: false, reason: 'humans' };
    const res = pickSplit(active, this.night, { kind: kind === 'shuffle' ? 'shuffle' : 'balance', botLevel: this.settings.botLevel, rng });
    if (!res) return { ok: false, reason: 'slots' };
    const FIELDS = ['id', 'name', 'isBot', 'away', 'awayName', 'lvl', 'charId', 'skinId', 'items', 'readyItems', 'skills', 'skillPoints'];
    const data = {};
    for (const s of active) data[s.idx] = Object.fromEntries(FIELDS.map(f => [f, s[f]]));
    const place = (team, srcIdx) => {
      const targets = active.filter(s => s.team === team).sort((a, b) => a.idx - b.idx);
      // Önce gerçek oyuncular, sonra botlar, en son boş yerler; mümkünse herkes kendi yerinde kalır
      const order = (i) => (data[i].id ? (data[i].isBot ? 1 : 0) : 2);
      const srcs = [...srcIdx].sort((a, b) => order(a) - order(b) || a - b);
      const stay = srcs.filter(i => targets.some(t => t.idx === i));
      const move = srcs.filter(i => !stay.includes(i));
      const freeT = targets.filter(t => !stay.includes(t.idx));
      const plan = new Map(stay.map(i => [i, i]));
      move.forEach((i, k) => plan.set(freeT[k].idx, i));
      for (const t of targets) Object.assign(this.slots[t.idx], { ...data[plan.get(t.idx)] });
    };
    place('A', res.A);
    place('B', res.B);
    for (const s of active) {
      s.items = Array.isArray(s.items) ? [...s.items] : [];
      s.skills = Array.isArray(s.skills) ? [...s.skills] : [];
    }
    this.teamPick = { seq: (this.teamPick?.seq || 0) + 1, kind: kind === 'shuffle' ? 'shuffle' : 'balance', pctA: res.pctA, pctB: res.pctB };
    this._syncLobbyPlayers();
    for (const p of this.players) this._addPulse(p.x, p.y, 74, 'splash', p.team);
    return { ok: true, ...res };
  }

  pickCharacter(playerId, charId) {
    if (!CHAR_MAP[charId]) return false;
    const slot = this.slots.find(s => s.id === playerId);
    if (!slot) return false;
    slot.charId = charId;
    return true;
  }

  // 📈 Oyuncunun kalıcı Kaptan Seviyesi (lobide rozet olarak gösterilir)
  setLevel(playerId, lvl) {
    const slot = this.slots.find(s => s.id === playerId);
    if (!slot) return false;
    slot.lvl = Math.max(1, Math.min(50, Math.floor(Number(lvl) || 1)));
    return true;
  }

  pickSkin(playerId, skinId) {
    if (!BOAT_SKIN_MAP[skinId]) return false;
    const slot = this.slots.find(s => s.id === playerId);
    if (!slot) return false;
    slot.skinId = skinId;
    return true;
  }

  _pickUnusedChar(slotIdx) {
    const used = new Set(this.slots.filter(s => s.id && s.idx !== slotIdx).map(s => s.charId));
    const free = CHARACTERS.find(c => !used.has(c.id));
    return free ? free.id : CHARACTERS[slotIdx % CHARACTERS.length].id;
  }

  setTotalRounds(n) {
    if (this.phase !== 'lobby') return;
    const valid = [2, 4, 6, 8];
    this.settings.totalRounds = valid.includes(n) ? n : 4;
    this.totalRounds = this.settings.totalRounds;
  }

  // Bu moda geçilirse tüm insan oyuncular sığar mı? (5-6 kişilik FFA lobisinden 2v2'ye geçişi engeller)
  canSwitchMode(mode) {
    const cap = MODE_CAPACITY[mode];
    if (!cap) return false;
    // (Takım modları 3v3 ile 6 kişiye kadar sığar)
    return this.slots.filter(s => s.id && !s.isBot).length <= cap;
  }

  // Mod değişikliği reddedilirse false döner (yamadaki diğer ayarlar yine uygulanır)
  updateSettings(patch) {
    if (this.phase !== 'lobby' || !patch) return true;
    let ok = true;
    const evKeys = ['mode', 'mapMode', 'eventMode', 'lives', 'randomItems'];
    const evBefore = evKeys.map(k => this.settings[k]).join('|');
    if (['2v2', '1v1', 'ffa', 'crown', 'raid'].includes(String(patch.mode))) {
      const nextMode = String(patch.mode);
      if (nextMode !== this.settings.mode && !this.canSwitchMode(nextMode)) {
        ok = false;
      } else {
        this.settings.mode = nextMode;
        // 4'ten fazla insanla takım moduna geçilirse 3v3 açılır
        if (this.isTeamMode(nextMode) && this._humanCount() > TEAM_SLOT_COUNT) this.settings.teamSize = 3;
        // Yeni modda kullanılmayan slotlardaki insanları boş/bot slotlara taşı, kalan botları temizle
        this._reseatToActive();
      }
    }
    if (patch.teamSize !== undefined && !this.setTeamSize(patch.teamSize)) ok = false;
    if ([2, 4, 6, 8].includes(Number(patch.totalRounds))) {
      this.settings.totalRounds = Number(patch.totalRounds);
      this.totalRounds = this.settings.totalRounds;
    }
    if ([45, 60, 85, 120, 180].includes(Number(patch.roundDuration))) {
      this.settings.roundDuration = Number(patch.roundDuration);
    }
    if ([0.75, 1, 1.4].includes(Number(patch.hpMult))) {
      this.settings.hpMult = Number(patch.hpMult);
    }
    if ([1, 2, 3].includes(Number(patch.lives))) {
      this.settings.lives = Number(patch.lives);
    }
    if (isMapModeValue(patch.mapMode)) {
      // 🔒 Bu modda kilitli harita seçilemez
      const mm = String(patch.mapMode);
      if (mm === 'rotate' || this.isMapAllowedNow(mm)) {
        this.settings.mapMode = mm;
        // 🗳️ Hazır ayar / etkinlik / kural kodu haritayı doğrudan koyarsa eski oylar silinir
        if (!this._applyingVotes) this.mapVotes = {};
      }
    }
    if (['single', 'long_cd'].includes(String(patch.firearmMode))) {
      this.settings.firearmMode = String(patch.firearmMode);
    }
    if (['easy', 'normal', 'hard'].includes(String(patch.botLevel))) {
      this.settings.botLevel = String(patch.botLevel);
    }
    for (const k of ['powerups', 'barrels', 'storm', 'rescue', 'skillTree', 'roundEvents', 'randomItems', 'forceTps']) {
      if (typeof patch[k] === 'boolean') this.settings[k] = patch[k];
    }
    if (typeof patch.roundEvents === 'boolean' && patch.eventMode === undefined) {
      this.settings.eventMode = patch.roundEvents
        ? (this.settings.eventMode === 'off' ? 'random' : this.settings.eventMode)
        : 'off';
    }
    if (patch.eventMode !== undefined) {
      const evVal = String(patch.eventMode);
      if (evVal === 'random' || evVal === 'off' || ROUND_EVENT_MAP[evVal]) {
        this.settings.eventMode = evVal;
        this.settings.roundEvents = evVal !== 'off';
      }
    }
    // 🔒 Mod/takım boyutu değiştiyse ve seçili harita artık kilitliyse Dönüşümlü'ye dön
    this._enforceMapLock();
    // 🗳️ Mod değişince bazı oylar geçersiz kalabilir → sonucu yeniden hesapla
    if (!this._applyingVotes && Object.keys(this.mapVotes).length) this._applyMapVotes();
    // 🗓️ Etkinlik etiketi: yamayla birlikte verilirse konur; etkinliği belirleyen bir ayar değişirse düşer
    if (patch.eventTag !== undefined) {
      this.settings.eventTag = typeof patch.eventTag === 'string' && patch.eventTag.length <= 64 ? patch.eventTag : null;
    } else if (evKeys.map(k => this.settings[k]).join('|') !== evBefore) {
      this.settings.eventTag = null;
    }
    return ok;
  }

  startMatch() {
    if (this.isSoloMode()) {
      // FFA / Altın Taç'ta 2-6 arkadaş botsuz direkt oynayabilir; sadece tek kişi varsa botlarla 4'e tamamla!
      const occupied = this.slots.filter(s => Boolean(s.id)).length;
      if (occupied < 2) this.fillEmptyWithBots();
    } else {
      this.fillEmptyWithBots();
    }
    this.totalRounds = this.settings.totalRounds;
    this.round = 1;
    this.overtimeHunterTeam = null;
    // 🗳️ Oylama bu maçın haritasını belirledi; sonraki lobide yeni oylama başlar (seçilen harita kalır)
    this.mapVotes = {};
    // 🗺️ Harita sırasını her maçta karıştır: 4 turluk maçta da 6 haritanın hepsi eşit sıklıkta gelir
    // 🔒 Sadece bu modda/takım boyutunda açık haritalar dönüşüme girer
    this.mapOrder = [...this.allowedMaps()];
    for (let i = this.mapOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.mapOrder[i], this.mapOrder[j]] = [this.mapOrder[j], this.mapOrder[i]];
    }
    this.scores = { A: 0, B: 0 };
    this.ffaScores = {};
    this.matchStats = {};
    this.moments = [];
    this._nightMatch = { vs: {}, streak: {}, bots: {} };
    this._cupPending = Boolean(this.cup && !this.cup.finished); // 🏆 bu maç kupaya sayılır
    for (const s of this.getActiveSlots(true)) {
      s.skills = [];
      s.skillPoints = 0;
      if (s.id) {
        this.ffaScores[s.id] = 0;
        this.matchStats[s.id] = this._blankStat(s);
      }
    }
    this.matchWinnerTeam = null;
    this.matchWinnerName = '';
    this.feed = [];
    this.startDraft();
  }

  _blankStat(s) {
    return {
      id: s.id,
      name: s.name,
      team: s.team,
      charId: s.charId,
      sinks: 0,
      damage: 0,
      ambushes: 0,
      rescues: 0,
      barrels: 0,
      powerups: 0,
      survived: 0,
      preySurvived: 0,
      roundsWon: 0,
      deaths: 0
    };
  }

  _stat(id) {
    if (!id) return null;
    if (!this.matchStats[id]) {
      const p = this.players.find(pl => pl.id === id) || this.slots.find(sl => sl.id === id);
      if (!p) return null;
      this.matchStats[id] = this._blankStat(p);
    }
    return this.matchStats[id];
  }

  backToLobby() {
    this.phase = 'lobby';
    this.raid = null;
    this.mapIndex = 3;
    this.players = [];
    this.projectiles = [];
    this.lagHist = [];
    this.traps = [];
    this.zones = [];
    this.decoys = [];
    this.barrels = [];
    this.powerups = [];
    this.rescueBuoys = [];
    this.breakables = [];
    this.crown = null;
    this.kraken = null;
    this.edgeTentacles = [];
    this.edgeTentTimer = 0;
    this.tsunami = null;
    this.tsunamiTimer = 0;
    this.gale = null;
    this.galeTimer = 0;
    this.fogs = null;
    this.tideSign = 1;
    this.tideFlipped = null;
    this.whirl = null;
    this.banner = null;
    this.pulses = [];
    this.meleeSwings = [];
    this.sinkEffects = [];
    this.lobbyBall = { x: 800, y: 465, vx: 0, vy: 0, r: 26, lastTouchTeam: null, lastTouchName: '' };
    this.lobbyGoals = { A: 0, B: 0 };
    this.lobbyDummy = { x: 800, y: 335, r: 22, hp: 200, maxHp: 200, lastHitAt: 0, lastDmg: 0, hitAnim: 0 };
    this._syncLobbyPlayers();
    this._applyCupMode(); // 🏆 kupa sürüyorsa sıradaki maçın modu + dengeli takımlar
  }

  setLobbyItem(playerId, slotIdx, itemId) {
    if (this.phase !== 'lobby') return false;
    if (slotIdx !== 0 && slotIdx !== 1) return false;
    const def = ALL_ITEMS[itemId];
    if (!def) return false;
    const p = this.players.find(pl => pl.id === playerId);
    if (!p) return false;
    p.items[slotIdx] = {
      id: def.id,
      usesLeft: 99,
      maxUses: 99,
      firearm: Boolean(def.firearm),
      melee: Boolean(def.melee),
      longCd: Boolean(def.firearm),
      cd: 0
    };
    this._addPulse(p.x, p.y, 64, 'heal', p.team);
    this._addFloatText(p.x, p.y - 30, `${def.icon} ${def.name}`, '#7dd3fc');
    return true;
  }

  _hitLobbyDummy(dmg, sourceLabel, attacker, kind = 'melee') {
    if (this.phase !== 'lobby' || !this.lobbyDummy) return;
    const d = this.lobbyDummy;
    const val = Math.max(1, Math.round(dmg));
    d.hp = Math.max(0, d.hp - val);
    d.lastHitAt = this.matchTime;
    d.lastDmg = val;
    d.hitAnim = 1.0;
    this._addPulse(d.x, d.y, 68, 'boom', attacker?.team || 'N');
    this._addFloatText(d.x + (Math.random() - 0.5) * 26, d.y - 28, `🎯 -${val} (${sourceLabel || 'Vuruş'})`, '#ffd166');
    this.onEvent({ type: 'sfx', name: val >= 60 ? 'shot_heavy' : 'hit' });
    // 🎓 Öğretici görevleri için: kim, neyle vurdu ('melee' | 'shot' | 'space')
    this.onEvent({ type: 'dummy_hit', by: attacker?.id || null, kind, dmg: val });
    if (d.hp <= 0) {
      d.hp = d.maxHp;
      this._addPulse(d.x, d.y, 130, 'heal', 'N');
      this._addFloatText(d.x, d.y - 46, '💥 KUKLA PARÇALANDI! (Yenilendi)', '#34d399');
      this.onEvent({ type: 'sfx', name: 'win' });
    }
  }

  _syncLobbyPlayers() {
    if (this.phase !== 'lobby') return;
    this.mapIndex = 3; // Mercan Plajı Isınma Koyu
    const activeSlots = this.getActiveSlots().filter(s => Boolean(s.id));
    const activeIds = new Set(activeSlots.map(s => s.id));
    const spawnPts = [
      { x: 540, y: 410 },
      { x: 595, y: 505 },
      { x: 1060, y: 410 },
      { x: 1005, y: 505 },
      { x: 690, y: 300 },
      { x: 910, y: 300 }
    ];

    // Remove players who left lobby
    this.players = this.players.filter(p => activeIds.has(p.id));

    for (const s of activeSlots) {
      const ch = CHAR_MAP[s.charId] || CHARACTERS[0];
      let p = this.players.find(pl => pl.id === s.id);
      if (p) {
        if (p.charId !== s.charId || p.skinId !== (s.skinId || 'auto')) {
          p.charId = s.charId;
          p.skinId = s.skinId || 'auto';
          this._addPulse(p.x, p.y, 74, 'splash', s.team);
        }
        p.name = s.name;
        p.team = s.team;
        p.slotIdx = s.idx;
        p.isBot = s.isBot;
        p.role = s.team === 'A' ? 'hunter' : 'prey';
      } else {
        const sp = spawnPts[s.idx % spawnPts.length];
        this.players.push({
          id: s.id,
          slotIdx: s.idx,
          name: s.name,
          team: s.team,
          role: s.team === 'A' ? 'hunter' : 'prey',
          isBot: s.isBot,
          charId: s.charId,
          skinId: s.skinId || 'auto',
          x: sp.x,
          y: sp.y,
          vx: 0,
          vy: 0,
          aim: s.team === 'A' ? 0 : Math.PI,
          r: 20,
          hp: ch.hp,
          maxHp: ch.hp,
          breath: ch.breath || 75,
          maxBreath: ch.breath || 75,
          breathRegenDelay: 0,
          shield: 0,
          shieldTimer: 0,
          lives: 1,
          maxLives: 1,
          respawnTimer: 0,
          alive: true,
          sinkingAnim: 0,
          items: [
            { id: 'heavy_oar', usesLeft: 99, maxUses: 99, firearm: false, melee: true, longCd: false, cd: 0 },
            { id: 'cutlass', usesLeft: 99, maxUses: 99, firearm: false, melee: true, longCd: false, cd: 0 }
          ],
          spaceCd: 0,
          ramActive: 0,
          ramHitIds: new Set(),
          dashTimer: 0,
          submerged: false,
          diveTime: 0,
          diveCd: 0,
          speedBoost: 0,
          speedMult: 1,
          slowTimer: 0,
          slowFactor: 1,
          rootTimer: 0,
          stunTimer: 0,
          blindTimer: 0,
          revealTimer: 0,
          stealthBoost: 0,
          mirrorTimer: 0,
          kelpTimer: 0,
          kelpDropCd: 0,
          emote: null,
          emoteTimer: 0,
          emoteCd: 0,
          pingCd: 0,
          inFog: false,
          inInk: false,
          inCurrent: false,
          inShallow: false,
          inStorm: false,
          firstHitUsed: false,
          sniperRefundUsed: false,
          sk: this._computeSkillBonuses([]),
          combo: null,
          sinks: 0,
          streak: 0,
          bounty: false,
          rescuedOnce: false,
          botState: { thinkCd: 0.4, repath: 0, patrolX: 800, patrolY: 465 }
        });
      }
    }

    // Keep 4 playful harmless barrels in the cove
    if (this.barrels.length < 4 && activeSlots.length > 0) {
      const bSpots = [
        { x: 650, y: 355 },
        { x: 950, y: 355 },
        { x: 640, y: 760 },
        { x: 960, y: 760 }
      ];
      for (const bs of bSpots) {
        if (this.barrels.length >= 4) break;
        if (this.barrels.some(b => dist(b.x, b.y, bs.x, bs.y) < 110)) continue;
        this.barrels.push({
          id: this._nextEntityId++,
          x: bs.x,
          y: bs.y,
          vx: 0,
          vy: 0,
          r: 19,
          hp: 999,
          maxHp: 999,
          fuse: 0,
          pushedBy: null
        });
      }
    }
  }

  _stepLobby(dt) {
    this._syncLobbyPlayers();
    const map = this.currentMap;
    const minWaterY = map.beach ? map.beach.sandY + 28 : 28;

    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const pu = this.pulses[i];
      pu.life -= dt;
      const prog = 1 - Math.max(0, pu.life / pu.maxLife);
      pu.r = 12 + (pu.maxR - 12) * prog;
      if (pu.life <= 0) this.pulses.splice(i, 1);
    }
    for (let i = this.meleeSwings.length - 1; i >= 0; i--) {
      this.meleeSwings[i].life -= dt;
      if (this.meleeSwings[i].life <= 0) this.meleeSwings.splice(i, 1);
    }
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      this.floatTexts[i].life -= dt;
      this.floatTexts[i].y -= dt * 26;
      if (this.floatTexts[i].life <= 0) this.floatTexts.splice(i, 1);
    }

    const ball = this.lobbyBall;

    // Step all lobby swimmers (humans + playful bots!)
    for (const p of this.players) {
      if (!p.alive) p.alive = true;
      p.hp = p.maxHp;
      p.spaceCd = Math.max(0, p.spaceCd - dt);
      p.ramActive = Math.max(0, p.ramActive - dt);
      p.dashTimer = Math.max(0, p.dashTimer - dt);
      p.diveCd = Math.max(0, p.diveCd - dt);
      p.speedBoost = Math.max(0, p.speedBoost - dt);
      p.slowTimer = Math.max(0, p.slowTimer - dt);
      p.emoteCd = Math.max(0, (p.emoteCd || 0) - dt);
      if (p.emoteTimer > 0) {
        p.emoteTimer = Math.max(0, p.emoteTimer - dt);
        if (p.emoteTimer === 0) p.emote = null;
      }
      for (const it of p.items) {
        if (it.cd > 0) it.cd = Math.max(0, it.cd - dt);
      }

      const ch = CHAR_MAP[p.charId] || CHARACTERS[0];
      let mx = 0;
      let my = 0;

      if (p.isBot && ball) {
        // Playful lobby bot: swims toward the beach ball and kicks it toward the opponent's goal!
        const targetGoalX = p.team === 'A' ? 1455 : 145;
        const gAngle = angleBetween(ball.x, ball.y, targetGoalX, 465);
        const approachX = clamp(ball.x - Math.cos(gAngle) * 38, 120, WORLD_W - 120);
        const approachY = clamp(ball.y - Math.sin(gAngle) * 38, minWaterY + 30, WORLD_H - 60);
        const dToBall = dist(p.x, p.y, ball.x, ball.y);
        const moveA = dToBall < 75 ? gAngle : angleBetween(p.x, p.y, approachX, approachY);
        mx = Math.cos(moveA) * 0.78;
        my = Math.sin(moveA) * 0.78;
        p.aim = angleBetween(p.x, p.y, ball.x, ball.y);
        if (dToBall < 72 && p.spaceCd <= 0) {
          this.triggerSpace(p.id, gAngle);
        }
      } else {
        const inp = this._tickInput(p.id, dt);
        if (inp) {
          mx = inp.mx || 0;
          my = inp.my || 0;
          if (Number.isFinite(inp.aim)) p.aim = inp.aim;
        }
      }

      const mLen = Math.hypot(mx, my);
      if (mLen > 1) { mx /= mLen; my /= mLen; }

      p.onLand = this._isOnLand(p.x, p.y, map);
      let maxSpd = ch.speed * (p.speedBoost > 0 ? Math.max(1.25, p.speedMult) : 1.08);
      if (p.onLand && !p.submerged) maxSpd *= 1.12;
      if (p.submerged) maxSpd *= 0.72;
      p.moveSpd = maxSpd;
      const accel = (p.onLand && !p.submerged) ? 13.5 : (ch.turnBonus ? 11.5 : 8.8);
      if (p.ramActive <= 0 && p.dashTimer <= 0) {
        p.vx += (mx * maxSpd - p.vx) * Math.min(1, accel * dt);
        p.vy += (my * maxSpd - p.vy) * Math.min(1, accel * dt);
      } else {
        const drag = Math.pow(0.95, dt * 60);
        p.vx *= drag;
        p.vy *= drag;
      }

      // Currents
      p.inCurrent = false;
      for (const cur of map.currents || []) {
        if (p.x >= cur.x && p.x <= cur.x + cur.w && p.y >= cur.y && p.y <= cur.y + cur.h) {
          p.inCurrent = true;
          p.vx += cur.dirX * 140 * dt;
          p.vy += cur.dirY * 140 * dt;
        }
      }

      // 🏖️ Oyuncular Isınma Koyunda plaj kumsalına kadar koşabilir! (minY = 34)
      p.x = clamp(p.x + p.vx * dt, 34, WORLD_W - 34);
      p.y = clamp(p.y + p.vy * dt, 34, WORLD_H - 34);
      this._resolveObstacleCollision(p, p.r, map, true);
      p.x = clamp(p.x, 34, WORLD_W - 34);
      p.y = clamp(p.y, 34, WORLD_H - 34);

      p.inShallow = Boolean(map.beach && p.y < map.beach.shallowY);
      p.onLand = this._isOnLand(p.x, p.y, map);
      if (p.submerged) {
        p.diveTime += dt;
        p.breath = Math.max(0, p.breath - 12 * dt);
        if (p.breath <= 0 || p.inShallow || p.onLand) {
          this._surfacePlayer(p, false);
        }
      } else {
        p.breath = Math.min(p.maxBreath, p.breath + 45 * dt);
      }
    }

    // Playful player-vs-player bump & harmless ram shove
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i];
        const b = this.players[j];
        if (a.submerged !== b.submerged) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        const minD = a.r + b.r;
        if (d < minD && d > 0.01) {
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          const overlap = (minD - d) * 0.5;
          a.x -= nx * overlap; a.y -= ny * overlap;
          b.x += nx * overlap; b.y += ny * overlap;
          if (a.ramActive > 0 && !a.ramHitIds?.has(b.id)) {
            a.ramHitIds?.add(b.id);
            b.vx += nx * 460; b.vy += ny * 460;
            this._addPulse(b.x, b.y, 70, 'splash', a.team);
            this.onEvent({ type: 'sfx', name: 'splash' });
          } else if (b.ramActive > 0 && !b.ramHitIds?.has(a.id)) {
            b.ramHitIds?.add(a.id);
            a.vx -= nx * 460; a.vy -= ny * 460;
            this._addPulse(a.x, a.y, 70, 'splash', b.team);
            this.onEvent({ type: 'sfx', name: 'splash' });
          }
        }
      }
    }

    // Step harmless lobby barrels
    for (const b of this.barrels) {
      b.x += (b.vx || 0) * dt;
      b.y += (b.vy || 0) * dt;
      const bDrag = Math.pow(0.96, dt * 60);
      b.vx = (b.vx || 0) * bDrag;
      b.vy = (b.vy || 0) * bDrag;
      if (b.x < 40 || b.x > WORLD_W - 40) { b.vx *= -0.7; b.x = clamp(b.x, 40, WORLD_W - 40); }
      if (b.y < minWaterY + 8 || b.y > WORLD_H - 40) { b.vy *= -0.7; b.y = clamp(b.y, minWaterY + 8, WORLD_H - 40); }
      this._resolveObstacleCollision(b, b.r || 19, map, false);
      for (const p of this.players) {
        if (p.submerged) continue;
        const d = dist(p.x, p.y, b.x, b.y);
        const minD = p.r + (b.r || 19);
        if (d < minD && d > 0.01) {
          const nx = (b.x - p.x) / d;
          const ny = (b.y - p.y) / d;
          b.x += nx * (minD - d);
          b.y += ny * (minD - d);
          const push = p.ramActive > 0 ? 480 : 190;
          b.vx = nx * push + p.vx * 0.4;
          b.vy = ny * push + p.vy * 0.4;
        }
      }
    }

    // 🏐 Step Beach Ball Water-Polo Physics!
    if (ball) {
      const ballPrevX = ball.x;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      const drag = Math.pow(0.984, dt * 60);
      ball.vx *= drag;
      ball.vy *= drag;
      if (Math.hypot(ball.vx, ball.vy) < 4) { ball.vx = 0; ball.vy = 0; }

      // Bounce off arena boundaries
      if (ball.x < 36) { ball.x = 36; ball.vx = Math.abs(ball.vx) * 0.78; }
      if (ball.x > WORLD_W - 36) { ball.x = WORLD_W - 36; ball.vx = -Math.abs(ball.vx) * 0.78; }
      if (ball.y < minWaterY + 8) { ball.y = minWaterY + 8; ball.vy = Math.abs(ball.vy) * 0.78; }
      if (ball.y > WORLD_H - 36) { ball.y = WORLD_H - 36; ball.vy = -Math.abs(ball.vy) * 0.78; }

      // Bounce off rocks / piers / yat
      const prevBx = ball.x;
      const prevBy = ball.y;
      this._resolveObstacleCollision(ball, ball.r, map, false);
      if (ball.x !== prevBx || ball.y !== prevBy) {
        const nx = ball.x - prevBx;
        const ny = ball.y - prevBy;
        const nLen = Math.hypot(nx, ny) || 1;
        const ux = nx / nLen; const uy = ny / nLen;
        const dot = ball.vx * ux + ball.vy * uy;
        if (dot < 0) {
          ball.vx = (ball.vx - 1.8 * dot * ux);
          ball.vy = (ball.vy - 1.8 * dot * uy);
        }
      }

      // Player kicks / dribbles beach ball!
      for (const p of this.players) {
        if (p.submerged) continue;
        const d = dist(p.x, p.y, ball.x, ball.y);
        const minD = p.r + ball.r;
        if (d < minD && d > 0.01) {
          const nx = (ball.x - p.x) / d;
          const ny = (ball.y - p.y) / d;
          ball.x += nx * (minD - d + 2);
          ball.y += ny * (minD - d + 2);
          const kick = p.ramActive > 0 ? 560 : 240;
          ball.vx = nx * kick + p.vx * 0.55;
          ball.vy = ny * kick + p.vy * 0.55;
          ball.lastTouchTeam = p.team;
          ball.lastTouchName = p.name;
          if (p.ramActive > 0) {
            this._addPulse(ball.x, ball.y, 76, 'splash', p.team);
            this.onEvent({ type: 'sfx', name: 'splash' });
          }
        }
      }

      // 🥅 Goal frame is solid: back net + side nets (posts = segment ends). Ball can't slip in from behind/sides.
      // West box x∈[87,145], East box x∈[1455,1513], y∈[377,553] (matches render.js / render3d.js).
      const GOAL_WALLS = [
        [87, 377, 87, 553], [87, 377, 145, 377], [87, 553, 145, 553],
        [1513, 377, 1513, 553], [1455, 377, 1513, 377], [1455, 553, 1513, 553]
      ];
      for (const [x1, y1, x2, y2] of GOAL_WALLS) {
        const sx = x2 - x1; const sy = y2 - y1;
        const t = clamp(((ball.x - x1) * sx + (ball.y - y1) * sy) / (sx * sx + sy * sy), 0, 1);
        const cx = x1 + sx * t; const cy = y1 + sy * t;
        const dx = ball.x - cx; const dy = ball.y - cy;
        const d = Math.hypot(dx, dy);
        if (d < ball.r && d > 0.01) {
          const ux = dx / d; const uy = dy / d;
          ball.x = cx + ux * ball.r;
          ball.y = cy + uy * ball.r;
          const dot = ball.vx * ux + ball.vy * uy;
          if (dot < 0) {
            ball.vx -= 1.75 * dot * ux;
            ball.vy -= 1.75 * dot * uy;
          }
        }
      }

      // ⚽ Goal Check! Only counts when the ball crosses the goal line from the pitch side (not from behind).
      // West Goal (x <= 155) = Team B scores! East Goal (x >= 1445) = Team A scores!
      const inGoalY = Math.abs(ball.y - 465) <= 88;
      const westGoal = ballPrevX > 155 && ball.x <= 155;
      const eastGoal = ballPrevX < 1445 && ball.x >= 1445;
      if (inGoalY && (westGoal || eastGoal)) {
        const scoringTeam = eastGoal ? 'A' : 'B';
        this.lobbyGoals[scoringTeam] = (this.lobbyGoals[scoringTeam] || 0) + 1;
        const teamName = scoringTeam === 'A' ? 'TAKIM A (ALTIN)' : 'TAKIM B (TURKUAZ)';
        const col = scoringTeam === 'A' ? '#ffd166' : '#38bdf8';
        this._addPulse(ball.x, ball.y, 170, 'heal', scoringTeam);
        this._addFloatText(ball.x, ball.y - 36, '⚽ GOOOL!', col);
        this._triggerBanner(`⚽ GOOOL! ${teamName}`, `${ball.lastTouchName ? `${ball.lastTouchName} gol attı! · ` : ''}Skor: ${this.lobbyGoals.A} - ${this.lobbyGoals.B}`, col);
        this.onEvent({ type: 'sfx', name: 'win' });
        ball.x = 800;
        ball.y = 465;
        ball.vx = 0;
        ball.vy = 0;
      }
    }

    // 🎯 Step Target Dummy & Practice Projectiles/Zones in Free-Roam Lobby!
    if (this.lobbyDummy) {
      const dm = this.lobbyDummy;
      dm.hitAnim = Math.max(0, (dm.hitAnim || 0) - dt * 3.8);
      if (dm.hp < dm.maxHp && this.matchTime - (dm.lastHitAt || 0) > 2.6) {
        dm.hp = dm.maxHp;
      }
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      const stepX = pr.vx * dt;
      const stepY = pr.vy * dt;
      pr.x += stepX;
      pr.y += stepY;
      pr.dist = (pr.dist || 0) + Math.hypot(stepX, stepY);
      if (pr.x < 10 || pr.x > WORLD_W - 10 || pr.y < minWaterY - 20 || pr.y > WORLD_H - 10 || pr.dist > (pr.maxDist || 700) || this._hitsObstacle(pr.x, pr.y, pr.r || 6, map)) {
        this._addPulse(pr.x, pr.y, 32, 'splash', pr.team);
        this.projectiles.splice(i, 1);
        continue;
      }
      if (this.lobbyDummy && dist(pr.x, pr.y, this.lobbyDummy.x, this.lobbyDummy.y) <= (pr.r || 7) + this.lobbyDummy.r) {
        const owner = this.players.find(pl => pl.id === pr.ownerId);
        const label = ALL_ITEMS[pr.itemId]?.name || 'Atış';
        this._hitLobbyDummy(pr.damage || 30, label, owner, 'shot');
        this.projectiles.splice(i, 1);
        continue;
      }
      if (ball && dist(pr.x, pr.y, ball.x, ball.y) <= (pr.r || 7) + ball.r) {
        const spd = Math.hypot(pr.vx, pr.vy) || 1;
        ball.vx += (pr.vx / spd) * 420;
        ball.vy += (pr.vy / spd) * 420;
        this._addPulse(ball.x, ball.y, 44, 'splash', pr.team);
        this.projectiles.splice(i, 1);
        continue;
      }
    }
    for (let i = this.zones.length - 1; i >= 0; i--) {
      this.zones[i].life -= dt;
      if (this.zones[i].life <= 0) this.zones.splice(i, 1);
    }
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const dec = this.decoys[i];
      dec.x = clamp(dec.x + dec.vx * dt, 30, WORLD_W - 30);
      dec.y = clamp(dec.y + dec.vy * dt, minWaterY, WORLD_H - 30);
      dec.life -= dt;
      if (dec.life <= 0) this.decoys.splice(i, 1);
    }
  }

  _pickRandomTwo(role) {
    const pool = role === 'ffa' ? FFA_ITEMS : (role === 'hunter' ? HUNTER_ITEMS : PREY_ITEMS);
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 2).map(i => i.id);
  }

  startDraft() {
    this.phase = 'draft';
    this.mapIndex = this.settings.mapMode === 'rotate'
      ? (this.mapOrder ? this.mapOrder[(this.round - 1) % this.mapOrder.length] : (this.round - 1) % SEA_MAPS.length)
      : (this.isMapAllowedNow(this.settings.mapMode)
        ? Number(this.settings.mapMode) % SEA_MAPS.length
        : (this.mapOrder || this.allowedMaps())[(this.round - 1) % (this.mapOrder || this.allowedMaps()).length]);
    this.phaseTimer = DRAFT_DURATION;
    this.roundWinnerRole = null;
    this.roundWinnerTeam = null;
    this.banner = null;

    // 🎲 Tur Olayı seç (Host sabitlediyse onu uygula, kapalıysa yok, rastgeleyse üst üste aynı gelmesin!)
    const evMode = this.settings.eventMode || (this.settings.roundEvents ? 'random' : 'off');
    if (evMode === 'off' || !this.settings.roundEvents) {
      this.roundEvent = null;
    } else if (ROUND_EVENT_MAP[evMode]) {
      this.roundEvent = evMode;
    } else {
      const prev = this.roundEvent;
      const pool = ROUND_EVENTS.filter(e => e.id !== prev);
      this.roundEvent = pool[Math.floor(Math.random() * pool.length)].id;
    }

    const active = this.getActiveSlots(true);
    for (const s of active) {
      const role = this.getTeamRole(s.team);
      // 🌿 Her tur başında herkese eşit +1 Yetenek Puanı!
      if (this.settings.skillTree) {
        s.skillPoints = (s.skillPoints || 0) + 1;
      }
      if (s.isBot) {
        if (this.settings.skillTree) this._botSpendSkills(s);
        s.items = this.settings.randomItems ? this._pickRandomTwo(role) : this._botPickItems(role);
        s.readyItems = true;
      } else if (this.settings.randomItems) {
        // 🎲 Sürpriz 2 İtem Modu: herkese rastgele 2 item dağıtılır!
        s.items = this._pickRandomTwo(role);
        s.readyItems = !this.settings.skillTree;
      } else {
        s.items = [];
        s.readyItems = false;
      }
    }
    this.onEvent({ type: 'phase', phase: 'draft', round: this.round });
    if (this.settings.randomItems && !this.settings.skillTree && active.every(s => s.readyItems && s.items.length === 2)) {
      this.startRound();
    }
  }

  _botSpendSkills(slot) {
    while ((slot.skillPoints || 0) > 0) {
      const avail = Object.values(SKILL_NODE_MAP).filter(n =>
        !slot.skills.includes(n.id) && (!n.prereq || slot.skills.includes(n.prereq))
      );
      if (avail.length === 0) break;
      const pick = avail[Math.floor(Math.random() * avail.length)];
      slot.skills.push(pick.id);
      slot.skillPoints -= 1;
    }
  }

  unlockSkill(playerId, skillId) {
    if (!this.settings.skillTree) return false;
    const slot = this.slots.find(s => s.id === playerId);
    const node = SKILL_NODE_MAP[skillId];
    if (!slot || !node) return false;
    if ((slot.skillPoints || 0) <= 0) return false;
    if (slot.skills.includes(skillId)) return false;
    if (node.prereq && !slot.skills.includes(node.prereq)) return false;
    slot.skills.push(skillId);
    slot.skillPoints -= 1;
    this.onEvent({ type: 'sfx', name: 'boost', targetId: playerId });
    return true;
  }

  _computeSkillBonuses(skills = []) {
    const has = (id) => skills.includes(id);
    return {
      dmgMult: has('atk1') ? 1.12 : 1.0,
      spaceCdMult: has('atk2') ? 0.78 : 1.0,
      projSpeedMult: has('atk3') ? 1.15 : 1.0,
      kbMult: has('atk3') ? 1.15 : 1.0,
      sniperRefund: has('atk3'),
      bonusBreath: has('deep1') ? 22 : 0,
      subSpeedBonus: has('deep2') ? 1.14 : 1.0,
      breathDrainMult: has('deep2') ? 0.85 : 1.0,
      ambushExtraSlow: has('deep3') ? 0.7 : 0,
      ambushExtraDmg: has('deep3') ? 15 : 0,
      bonusHp: has('def1') ? 28 : 0,
      regenSpeedMult: has('def2') ? 1.3 : 1.0,
      regenDelayReduce: has('def2') ? 0.7 : 0,
      utilCdMult: has('def3') ? 0.8 : 1.0,
      speedMult: has('def3') ? 1.06 : 1.0
    };
  }

  _botPickItems(role) {
    const pool = role === 'ffa' ? FFA_ITEMS : (role === 'hunter' ? HUNTER_ITEMS : PREY_ITEMS);
    const firearms = pool.filter(i => i.firearm);
    const melees = pool.filter(i => i.melee);
    const utils = pool.filter(i => !i.firearm && !i.melee);
    // Bots mix firearms, melee weapons (~32% chance), and utilities/traps!
    if (melees.length > 0 && Math.random() < 0.32) {
      const m = melees[Math.floor(Math.random() * melees.length)];
      const partnerPool = Math.random() < 0.55 ? firearms : utils;
      const other = partnerPool[Math.floor(Math.random() * partnerPool.length)];
      return [m.id, other.id];
    }
    const f = firearms[Math.floor(Math.random() * firearms.length)];
    const u = utils[Math.floor(Math.random() * utils.length)];
    return [f.id, u.id];
  }

  setPlayerItems(playerId, items, ready = true) {
    if (this.phase !== 'draft') return false;
    const slot = this.slots.find(s => s.id === playerId);
    if (!slot) return false;
    if (this.settings.randomItems && slot.items.length === 2) {
      // 🎲 Sürpriz 2 İtem Modu: itemler kilitlidir, oyuncu sadece Onayla yapar!
      slot.readyItems = Boolean(ready);
    } else {
      const role = this.getTeamRole(slot.team);
      const pool = role === 'ffa' ? FFA_ITEMS : (role === 'hunter' ? HUNTER_ITEMS : PREY_ITEMS);
      const validIds = new Set(pool.map(i => i.id));
      const cleaned = (items || []).filter(id => validIds.has(id)).slice(0, 2);
      slot.items = cleaned;
      slot.readyItems = ready && cleaned.length === 2;
    }

    // Eğer tüm aktif oyuncular 2 itemini seçtiyse VS Karşılaşma ekranına geç!
    if (this.getActiveSlots(true).every(s => s.readyItems && s.items.length === 2)) {
      this.startRound();
    }
    return true;
  }

  startRound() {
    const activeSlots = this.getActiveSlots(true);
    // Eksik seçimi olanlara otomatik 2 item tamamla
    for (const s of activeSlots) {
      const role = this.getTeamRole(s.team);
      const pool = role === 'ffa' ? FFA_ITEMS : (role === 'hunter' ? HUNTER_ITEMS : PREY_ITEMS);
      while (s.items.length < 2) {
        const pick = pool.find(i => !s.items.includes(i.id)) || pool[0];
        s.items.push(pick.id);
      }
      s.readyItems = true;
    }

    // ⚔️ 3.8 sn sade VS Ekranı + (olay varsa) 2.2 sn tam ekran Sinematik Olay Sahnesi!
    this.phase = 'intro';
    this.phaseTimer = this.roundEvent ? 6.0 : 4.0;
    this.projectiles = [];
    this.lagHist = [];
    this.traps = [];
    this.zones = [];
    this.decoys = [];
    this.powerups = [];
    this.powerupSpawnTimer = 5.0;
    this.barrels = [];
    this.barrelSpawnTimer = 22.0;
    this.rescueBuoys = [];
    this.storm = {
      active: false,
      cx: WORLD_W / 2 + Math.round((Math.random() - 0.5) * 220),
      cy: WORLD_H / 2 + Math.round((Math.random() - 0.5) * 160),
      r: 980,
      announced: false
    };
    this.pulses = [];
    this.meleeSwings = [];
    this.sinkEffects = [];
    this.floatTexts = [];
    this.feed = [];

    const map = this.currentMap;
    // 🪵 Harita kırılabilir barikatlarını başlat
    this.breakables = (map.breakables || []).map(br => ({
      id: this._nextEntityId++,
      x: br.x,
      y: br.y,
      r: br.r || 34,
      hp: br.ice ? 50 : br.wreck ? 70 : 55,
      maxHp: br.ice ? 50 : br.wreck ? 70 : 55,
      ice: Boolean(br.ice),
      wreck: Boolean(br.wreck),
      loot: Boolean(br.loot)
    }));
    this.lighthouseAngle = 0;
    this.geyserTimer = 4.2;
    this.kraken = null;
    this.krakenSpawnTimer = this.roundEvent === 'kraken_uyanisi' ? 12.0 : 0;
    this.edgeTentacles = [];
    this.edgeTentTimer = 2.6;
    this.tsunami = null;
    this.tsunamiTimer = this.roundEvent === 'tsunami' ? 6.5 : 0;
    this.lastTsunamiDir = null;
    this.gale = null;
    this.galeTimer = map.gale ? map.gale.first : 0;
    this.tideSign = 1;
    this.tideTimer = map.tide ? map.tide.first : 0;
    this.tideWarned = false;
    this.tideFlipped = map.tide ? (map.currents || []).map(c => ({ ...c, dirX: -c.dirX, dirY: -c.dirY })) : null;
    this.fogClock = 0;
    this.fogs = map.fogDrift ? map.fogs.map(f => ({ x: f.x, y: f.y, r: f.r })) : null;
    this.lastGaleDir = null;
    // 🌀 Girdap tur başında sakin başlar, birkaç saniyede güçlenir (doğan tekneler hazırlansın)
    this.whirl = map.whirlpool ? { dir: 1, phase: 'spin', t: WHIRL.spin, str: 0 } : null;
    this.megaChest = null;
    this.megaChestSpawned = false;
    this.pings = [];

    // 👑 Altın Taç Modu: Tacı merkezdeki en yakın açık suya yerleştir!
    this.crownScores = {};
    if (this.settings.mode === 'crown') {
      let cx = WORLD_W / 2;
      let cy = WORLD_H / 2;
      const offsets = [[0, 0], [0, -110], [0, 110], [-110, 0], [110, 0], [0, -180]];
      for (const [ox, oy] of offsets) {
        if (!this._hitsObstacle(cx + ox, cy + oy, 26, map) && !inWhirlEye(map.whirlpool, cx + ox, cy + oy, 30)) {
          cx += ox;
          cy += oy;
          break;
        }
      }
      this.crown = { x: cx, y: cy, holderId: null, dropGrace: 0 };
      for (const s of activeSlots) this.crownScores[s.id] = 0;
    } else {
      this.crown = null;
    }
    this.raid = this.settings.mode === 'raid' ? this._setupRaid(map) : null;

    const ffaSpawns = [
      map.hunterSpawns[0],
      map.preySpawns[0],
      map.hunterSpawns[1],
      map.preySpawns[1],
      ...this._soloExtraSpawns(map)
    ];
    let hIdx = 0;
    let pIdx = 0;
    let fIdx = 0;
    let aIdx = 0;
    let bIdx = 0;

    this.players = activeSlots.map(s => {
      const isFfa = this.isSoloMode();
      const role = isFfa ? 'ffa' : this.getTeamRole(s.team);
      const teamId = isFfa ? `F${s.idx}` : s.team;
      const ch = CHAR_MAP[s.charId] || CHARACTERS[0];
      const hSp = this._sideSpawns(map, 'hunter');
      const pSp = this._sideSpawns(map, 'prey');
      const sp = isFfa
        ? ffaSpawns[fIdx++ % ffaSpawns.length]
        : this.raid
          ? (s.team === 'A' ? hSp[aIdx++ % hSp.length] : pSp[bIdx++ % pSp.length]) // 💰 A solda, B sağda
          : (role === 'hunter' ? hSp[hIdx++ % hSp.length] : pSp[pIdx++ % pSp.length]);
      const itemStates = s.items.map(itemId => {
        const def = ALL_ITEMS[itemId];
        const longCdMode = def.firearm && this.settings.firearmMode === 'long_cd';
        const maxU = (longCdMode || def.melee) ? 99 : def.uses;
        return {
          id: def.id,
          usesLeft: maxU,
          maxUses: maxU,
          firearm: def.firearm,
          melee: Boolean(def.melee),
          longCd: longCdMode,
          cd: 0
        };
      });

      const sk = this._computeSkillBonuses(this.settings.skillTree ? (s.skills || []) : []);
      const maxBreath = Math.round(((ch.breath || 70) + sk.bonusBreath) * (this.settings.hpMult || 1));
      const maxHp = Math.round((ch.hp + sk.bonusHp) * (this.settings.hpMult || 1));
      const startLives = this.settings.lives || 1;

      return {
        id: s.id,
        slotIdx: s.idx,
        name: s.name,
        team: teamId,
        role,
        isBot: s.isBot,
        charId: ch.id,
        skinId: s.skinId || 'auto',
        skills: [...(s.skills || [])],
        sk,
        combo: getActiveCombo(s.items),
        grappleVuln: 0,
        pingCd: 0,
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        aim: (role === 'hunter' || (this.raid && s.team === 'A')) ? 0 : Math.PI,
        r: 20,
        breath: maxBreath,
        maxBreath,
        breathRegenDelay: 0,
        hp: maxHp,
        maxHp,
        lives: startLives,
        maxLives: startLives,
        respawnTimer: 0,
        shield: 0,
        shieldTimer: 0,
        alive: true,
        rescuedOnce: false,
        sinkingAnim: 0,
        firstHitAvail: Boolean(ch.firstHitReduction),
        sniperRefundUsed: false,
        items: itemStates,
        spaceCd: 0,
        dashTimer: 0,
        ramActive: 0,
        ramHitIds: new Set(),
        // 🤿 Su altına dalma & Sürpriz çıkış durumu
        submerged: false,
        diveTime: 0,
        diveCd: 0,
        emote: null,
        emoteTimer: 0,
        emoteCd: 0,
        // 🚀 Büyük Hazine uçuşu
        flyTimer: 0,
        flyFireCd: 0,
        flyBloom: 0,
        // Status effects
        mirrorTimer: 0,
        kelpTimer: 0,
        kelpDropCd: 0,
        speedBoost: 0,
        speedMult: 1,
        stealthBoost: 0,
        slowTimer: 0,
        slowFactor: 1,
        rootTimer: 0,
        stunTimer: 0,
        blindTimer: 0,
        revealTimer: 0,
        inFog: false,
        inInk: false,
        inCurrent: false,
        inShallow: false,
        inStorm: false,
        wakeTimer: 0,
        sinks: 0,
        streak: 0,
        bounty: false,
        botState: {
          tx: WORLD_W / 2,
          ty: WORLD_H / 2,
          repath: 0,
          strafeDir: Math.random() < 0.5 ? 1 : -1,
          thinkCd: 0.2,
          mem: {}, // düşman id -> { x, y, t } son görülen konum
          lastDir: null,
          hideT: 0,
          dodgeKey: null
        }
      };
    });

    if (this.settings.powerups) {
      const puCount = this.roundEvent === 'hazine_firtinasi' ? 4 : 2;
      for (let i = 0; i < puCount; i++) this._spawnPowerup();
    }
    if (this.settings.barrels) {
      this._spawnInitialBarrels();
    }
    this.onEvent({ type: 'sfx', name: 'ui' });
    this.onEvent({ type: 'phase', phase: 'intro', round: this.round });
  }

  _triggerBanner(text, sub = '', color = '#ffd166') {
    this.banner = { id: this._nextEntityId++, text, sub, color, life: 2.6 };
  }

  _beginPlay() {
    const map = this.currentMap;
    this.phase = 'playing';
    this.phaseTimer = this.settings.roundDuration || ROUND_DURATION;
    if (this.raid) this.phaseTimer = Math.max(this.phaseTimer, RAID.minRoundSec);
    this._pushFeed(`TUR ${this.round} BAŞLADI — ${map.name}!`, 'info');
    if (this.raid) this._pushFeed(`💰 Rakip sandıktan altın kap, kendi sandığına getir — ${RAID.goal} teslim eden kazanır!`, 'info');
    this.onEvent({ type: 'sfx', name: 'round_start' });
    this.onEvent({ type: 'phase', phase: 'playing', round: this.round });
  }

  _spawnInitialBarrels() {
    const map = this.currentMap;
    const isRain = this.roundEvent === 'barut_yagmuru';
    const spots = isRain ? (map.barrelSpots || []) : (map.barrelSpots || []).slice(0, 5);
    const makeBarrel = (x, y) => ({
      id: this._nextEntityId++,
      x, y, vx: 0, vy: 0, r: 17, fuse: 0,
      lastTouchId: null, lastTouchTeam: null
    });
    for (const sp of spots) {
      if (!this._hitsObstacle(sp.x, sp.y, 20, map)) {
        this.barrels.push(makeBarrel(sp.x, sp.y));
        if (isRain) {
          const ox = clamp(sp.x + 56, 80, WORLD_W - 80);
          const oy = clamp(sp.y + 34, map.beach ? map.beach.sandY + 45 : 80, WORLD_H - 80);
          if (!this._hitsObstacle(ox, oy, 20, map)) this.barrels.push(makeBarrel(ox, oy));
        }
      }
    }
  }

  _spawnOneBarrel() {
    const map = this.currentMap;
    if (this.barrels.length >= 4) return;
    const spots = (map.barrelSpots || []).filter(sp =>
      !this.barrels.some(b => dist(b.x, b.y, sp.x, sp.y) < 100) &&
      !this._hitsObstacle(sp.x, sp.y, 20, map)
    );
    if (spots.length === 0) return;
    const sp = spots[Math.floor(Math.random() * spots.length)];
    this.barrels.push({
      id: this._nextEntityId++,
      x: sp.x,
      y: sp.y,
      vx: 0,
      vy: 0,
      r: 17,
      fuse: 0,
      lastTouchId: null,
      lastTouchTeam: null
    });
    this._addPulse(sp.x, sp.y, 70, 'splash', 'N');
  }

  _detonateBarrel(barrel, attackerId, attackerTeam) {
    const idx = this.barrels.indexOf(barrel);
    if (idx < 0) return;
    this.barrels.splice(idx, 1);

    const blastR = 160;
    const bStat = this._stat(attackerId);
    if (bStat) bStat.barrels += 1;
    this._addPulse(barrel.x, barrel.y, blastR, 'boom', attackerTeam || 'N');
    this._addFloatText(barrel.x, barrel.y - 18, '💥 BUM!', '#ff6b35');
    this.onEvent({ type: 'sfx', name: 'shot_heavy' });

    // Damage & knockback nearby players
    if (this.kraken && dist(barrel.x, barrel.y, this.kraken.x, this.kraken.y) <= blastR + this.kraken.r) {
      this._damageKraken(75, attackerId);
    }
    for (const p of this.players) {
      if (!p.alive) continue;
      const d = dist(barrel.x, barrel.y, p.x, p.y);
      if (d <= blastR + p.r) {
        const falloff = clamp(1 - d / (blastR + p.r + 30), 0.45, 1);
        const isFriendly = attackerTeam && p.team === attackerTeam;
        const dmg = Math.round(78 * falloff * (isFriendly ? 0.35 : 1.0));
        const a = d > 1 ? angleBetween(barrel.x, barrel.y, p.x, p.y) : Math.random() * Math.PI * 2;
        const kb = (isFriendly ? 260 : 470) * falloff;
        if (!isFriendly) {
          p.slowTimer = Math.max(p.slowTimer, 0.9);
          p.slowFactor = Math.min(p.slowFactor, 0.55);
        }
        this._applyDamage(p, dmg, attackerId, Math.cos(a) * kb, Math.sin(a) * kb, 'Barut Fıçısı');
      }
    }

    // Chain-detonate nearby barrels with a juicy 0.18s domino fuse!
    for (const other of this.barrels) {
      if (other.fuse <= 0 && dist(barrel.x, barrel.y, other.x, other.y) <= blastR + 24) {
        other.fuse = 0.18;
        other.lastTouchId = attackerId || other.lastTouchId;
        other.lastTouchTeam = attackerTeam || other.lastTouchTeam;
      }
    }
  }

  _spawnPowerup() {
    const map = this.currentMap;
    if (this.powerups.length >= 4) return;
    const spots = map.powerupSpots || [{ x: 800, y: 500 }];
    // Pick a spot that doesn't already have a powerup nearby & doesn't overlap a rock
    const freeSpots = spots.filter(sp =>
      !this.powerups.some(pu => dist(pu.x, pu.y, sp.x, sp.y) < 90) &&
      !this._hitsObstacle(sp.x, sp.y, 24, map)
    );
    if (freeSpots.length === 0) return;
    const spot = freeSpots[Math.floor(Math.random() * freeSpots.length)];
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
    this.powerups.push({
      id: this._nextEntityId++,
      kind: type.id,
      x: spot.x,
      y: spot.y,
      r: 20,
      life: 24
    });
    this._addPulse(spot.x, spot.y, 85, 'heal', 'N');
  }

  // ⚓ Korsan Enkazı: ganimetli enkaz parçası kırılınca yerine güç kutusu düşer
  _dropWreckLoot(br) {
    if (this.phase !== 'playing') return;
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
    this.powerups.push({ id: this._nextEntityId++, kind: type.id, x: br.x, y: br.y, r: 20, life: 24 });
    this._addPulse(br.x, br.y, 85, 'heal', 'N');
    this._addFloatText(br.x, br.y - 40, `💰 ENKAZ GANİMETİ: ${type.name || type.id}`, '#ffd166');
    this.onEvent({ type: 'sfx', name: 'boost' });
  }

  _addFloatText(x, y, text, color = '#7dd3fc') {
    this.floatTexts.push({
      id: this._nextEntityId++,
      x: Math.round(x),
      y: Math.round(y),
      text,
      color,
      life: 1.8,
      maxLife: 1.8
    });
  }

  setInput(playerId, input) {
    const prev = this.inputs[playerId];
    const seq = Number.isFinite(input.seq) ? input.seq : null;
    // Sıra dışı (eski) paketi yok say; istemci yeniden başlarsa (seq küçülür) büyük farkta kabul et
    if (seq !== null && prev && prev.seq !== null && seq < prev.seq && prev.seq - seq < 1000) return;
    this.inputs[playerId] = {
      mx: clamp(Number(input.mx) || 0, -1, 1),
      my: clamp(Number(input.my) || 0, -1, 1),
      aim: Number.isFinite(input.aim) ? input.aim : 0,
      fh: Boolean(input.fh), // 🚀 uçuşta sol tık basılı (seri atış)
      // İstemci tahmini uzlaştırması: hangi input'un ne kadar simüle edildiği snapshot'ta geri yollanır
      seq,
      age: 0,
      // 🎯 Lag telafisi: misafirin rakipleri ne kadar geriden gördüğü (ms) ve ping'i
      vd: Number.isFinite(input.vd) ? clamp(input.vd, 0, 400) : 0,
      rtt: Number.isFinite(input.rtt) ? clamp(input.rtt, 0, 600) : 0
    };
  }

  _tickInput(playerId, dt) {
    const input = this.inputs[playerId];
    if (Number.isFinite(input?.age)) {
      input.age += dt;
      if (input.seq != null && input.age >= REMOTE_INPUT_TIMEOUT) {
        input.mx = 0;
        input.my = 0;
        input.fh = false;
      }
    }
    return input;
  }

  // ---- 🎯 LAG TELAFİSİ ----
  // Her oynanan tick'in başında (önceki tick sonundaki) tekne konumları saklanır.
  _recordLagHistory() {
    const pos = {};
    for (const p of this.players) pos[p.id] = [p.x, p.y];
    this.lagHist.push({ t: this.matchTime, pos });
    const cut = this.matchTime - LAG_COMP.historySec;
    while (this.lagHist.length > 2 && this.lagHist[1].t <= cut) this.lagHist.shift();
  }

  // Sahibin isabetleri ne kadar geriye sarılarak kontrol edilmeli (ms). Botlar ve kurucu: 0.
  _lagRewindMs(ownerId, kind) {
    const inp = ownerId ? this.inputs[ownerId] : null;
    if (!inp || !inp.vd) return 0;
    const ms = kind === 'melee'
      ? Math.min(LAG_COMP.meleeMaxMs, inp.vd + (inp.rtt || 0))
      : Math.min(LAG_COMP.projMaxMs, inp.vd);
    return ms >= LAG_COMP.minMs ? ms : 0;
  }

  // Oyuncunun `ms` önceki konumu (geçmiş kayıtlar arasında ara değer). Kayıt yoksa / ışınlandıysa şimdiki ya da en yakın kayıt.
  _rewoundPos(p, ms) {
    const cur = { x: p.x, y: p.y };
    if (!ms || !this.lagHist.length) return cur;
    const T = this.matchTime - ms / 1000;
    const H = this.lagHist;
    let bi = H.length; // T'den sonraki ilk kayıt (yoksa şimdiki konum)
    for (let i = 0; i < H.length; i++) {
      if (H[i].t > T) { bi = i; break; }
    }
    if (bi === 0) {
      const o = H[0].pos[p.id];
      return o ? { x: o[0], y: o[1] } : cur;
    }
    const a = H[bi - 1];
    const ap = a.pos[p.id];
    if (!ap) return cur;
    const bt = bi < H.length ? H[bi].t : this.matchTime;
    const bp = bi < H.length ? H[bi].pos[p.id] : [p.x, p.y];
    if (!bp) return { x: ap[0], y: ap[1] };
    const u = bt > a.t ? Math.max(0, Math.min(1, (T - a.t) / (bt - a.t))) : 1;
    if (Math.hypot(bp[0] - ap[0], bp[1] - ap[1]) > LAG_COMP.teleportDist) {
      const pick = u < 0.5 ? ap : bp;
      return { x: pick[0], y: pick[1] };
    }
    return { x: ap[0] + (bp[0] - ap[0]) * u, y: ap[1] + (bp[1] - ap[1]) * u };
  }

  // Item kullanımından doğan sesler kimin kullandığını (by) taşır: misafir kendi atış sesini
  // anında yerelde çaldığı için host'tan dönen kopyasını atlayabilir.
  triggerItem(playerId, slotIndex, aimAngle) {
    const baseOnEvent = this.onEvent;
    this.onEvent = (ev) => baseOnEvent(ev && ev.type === 'sfx' && !ev.by ? { ...ev, by: playerId } : ev);
    try {
      this._triggerItem(playerId, slotIndex, aimAngle);
    } finally {
      this.onEvent = baseOnEvent;
    }
  }

  _triggerItem(playerId, slotIndex, aimAngle) {
    if (this.phase !== 'playing' && this.phase !== 'lobby') return;
    const p = this.players.find(pl => pl.id === playerId);
    if (!p || !p.alive || p.stunTimer > 0) return;
    if (slotIndex !== 0 && slotIndex !== 1) return;
    if (p.flyTimer > 0) return; // 🚀 Uçarken itemler kilitli (tek silah: seri atış)

    // Su altındayken item kullanmaya çalışırsa anında yüzeye çıkar!
    if (p.submerged) {
      this._surfacePlayer(p, false);
    }

    const itemState = p.items[slotIndex];
    if (!itemState) return;
    if (itemState.usesLeft <= 0) {
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    if (itemState.cd > 0) return;

    const def = ALL_ITEMS[itemState.id];
    const ch = CHAR_MAP[p.charId] || CHARACTERS[0];
    const angle = Number.isFinite(aimAngle) ? aimAngle : p.aim;
    p.aim = angle;

    // Tüketim: Lobide hızlı pratik CD (2.5s); Maçta Varsayılan 20 sn UZUN DOLUM; Melee sınırsız + kısa CD
    const sk = p.sk || this._computeSkillBonuses([]);
    if (this.phase === 'lobby') {
      itemState.cd = def.melee ? Math.min(2.2, def.cooldown) : 2.5;
    } else if (def.firearm && itemState.longCd) {
      itemState.cd = 20.0 * (ch.cdMult || 1);
    } else if (def.melee) {
      itemState.cd = def.cooldown * (ch.cdMult || 1) * sk.utilCdMult;
    } else {
      itemState.usesLeft -= 1;
      const utilMult = def.firearm ? 1.0 : sk.utilCdMult;
      const comboCdMult = (def.id === 'anchor_trap' && p.combo?.id === 'firtina_kapani') ? 0.85 : 1.0;
      itemState.cd = def.cooldown * (ch.cdMult || 1) * utilMult * comboCdMult;
    }

    if (def.firearm) {
      this._addPulse(p.x + Math.cos(angle) * 26, p.y + Math.sin(angle) * 26, 68, 'muzzle', p.team);
    }

    const trapBonus = ch.trapBonus || 1;
    const comboSpdBonus = (def.id === 'harpoon_cannon' && p.combo?.id === 'avci_kilidi') ? 1.15 : 1.0;
    const pSpeedMult = (ch.projSpeedMult || 1) * (def.firearm ? sk.projSpeedMult : 1.0) * comboSpdBonus;
    const dmgMult = sk.dmgMult;
    const kbMult = def.firearm ? sk.kbMult : 1.0;

    switch (def.id) {
      case 'harpoon_cannon': {
        this._spawnProjectile(p, {
          kind: 'harpoon',
          firearm: true,
          itemId: def.id,
          x: p.x + Math.cos(angle) * 24,
          y: p.y + Math.sin(angle) * 24,
          vx: Math.cos(angle) * def.speed * pSpeedMult,
          vy: Math.sin(angle) * def.speed * pSpeedMult,
          r: 8,
          maxDist: def.range,
          damage: def.damage,
          knockback: def.knockback,
          slowDur: def.slowDur,
          slowFactor: 0.42,
          revealHitDur: def.revealHitDur || 0,
          color: '#ffb703'
        });
        this._addPulse(p.x, p.y, 480, 'sound', p.team);
        this.onEvent({ type: 'sfx', name: 'shot_heavy' });
        this._pushFeed(`${p.name} Zıpkın Topu ateşledi!${itemState.longCd ? ' (20s Dolum)' : ' (Tek Atım Tükendi)'}`, 'firearm');
        break;
      }
      case 'blunderbuss': {
        for (let i = 0; i < def.pellets; i++) {
          const t = (i / (def.pellets - 1)) - 0.5;
          const a = angle + t * def.spread + (Math.random() - 0.5) * 0.05;
          this._spawnProjectile(p, {
            kind: 'pellet',
            firearm: true,
            itemId: def.id,
            x: p.x + Math.cos(a) * 22,
            y: p.y + Math.sin(a) * 22,
            vx: Math.cos(a) * def.speed * pSpeedMult,
            vy: Math.sin(a) * def.speed * pSpeedMult,
            r: 6,
            maxDist: def.range,
            damage: def.damage,
            knockback: def.knockback,
            slowDur: def.slowDur || 0,
            slowFactor: 0.55,
            color: '#fb8500'
          });
        }
        this._addPulse(p.x, p.y, 500, 'sound', p.team);
        this.onEvent({ type: 'sfx', name: 'shot_heavy' });
        this._pushFeed(`${p.name} Gemi Pompalısını ateşledi!${itemState.longCd ? ' (20s Dolum)' : ' (Tek Atım Tükendi)'}`, 'firearm');
        break;
      }
      case 'flare_gun': {
        this._spawnProjectile(p, {
          kind: 'flare',
          firearm: true,
          itemId: def.id,
          x: p.x + Math.cos(angle) * 22,
          y: p.y + Math.sin(angle) * 22,
          vx: Math.cos(angle) * def.speed * pSpeedMult,
          vy: Math.sin(angle) * def.speed * pSpeedMult,
          r: 8,
          maxDist: def.range,
          damage: def.damage,
          knockback: def.knockback,
          revealHitDur: def.revealHitDur || 0,
          flareRadius: def.flareRadius * trapBonus,
          flareDur: def.flareDur,
          color: '#ff4d6d'
        });
        this._addPulse(p.x, p.y, 460, 'sound', p.team);
        this.onEvent({ type: 'sfx', name: 'shot_pistol' });
        this._pushFeed(`${p.name} İşaret Tabancası ateşledi!${itemState.longCd ? ' (20s Dolum)' : ' (Tek Atım Tükendi)'}`, 'firearm');
        break;
      }
      case 'flintlock': {
        this._spawnProjectile(p, {
          kind: 'bullet',
          firearm: true,
          itemId: def.id,
          x: p.x + Math.cos(angle) * 22,
          y: p.y + Math.sin(angle) * 22,
          vx: Math.cos(angle) * def.speed * pSpeedMult,
          vy: Math.sin(angle) * def.speed * pSpeedMult,
          r: 7,
          maxDist: def.range,
          damage: def.damage,
          knockback: def.knockback,
          stunDur: def.stunDur,
          color: '#4cc9f0'
        });
        this._addPulse(p.x, p.y, 450, 'sound', p.team);
        this.onEvent({ type: 'sfx', name: 'shot_pistol' });
        this._pushFeed(`${p.name} Korsan Tabancasını ateşledi!${itemState.longCd ? ' (20s Dolum)' : ' (Tek Atım Tükendi)'}`, 'firearm');
        break;
      }
      case 'hand_mortar': {
        for (let i = 0; i < def.pellets; i++) {
          const t = (i / (def.pellets - 1)) - 0.5;
          const a = angle + t * def.spread;
          this._spawnProjectile(p, {
            kind: 'pellet',
            firearm: true,
            itemId: def.id,
            x: p.x + Math.cos(a) * 22,
            y: p.y + Math.sin(a) * 22,
            vx: Math.cos(a) * def.speed * pSpeedMult,
            vy: Math.sin(a) * def.speed * pSpeedMult,
            r: 7,
            maxDist: def.range,
            damage: def.damage,
            knockback: def.knockback,
            slowDur: def.slowDur || 0,
            slowFactor: 0.55,
            color: '#06d6a0'
          });
        }
        p.vx -= Math.cos(angle) * 165;
        p.vy -= Math.sin(angle) * 165;
        this._addPulse(p.x, p.y, 480, 'sound', p.team);
        this.onEvent({ type: 'sfx', name: 'shot_heavy' });
        this._pushFeed(`${p.name} Kısa Namlu Top ateşledi!${itemState.longCd ? ' (20s Dolum)' : ' (Tek Atım Tükendi)'}`, 'firearm');
        break;
      }
      case 'sonar': {
        this._addPulse(p.x, p.y, 1250, 'sonar', p.team);
        for (const other of this.players) {
          if (other.alive && other.team !== p.team && !other.inInk) {
            other.revealTimer = Math.max(other.revealTimer, def.revealDur * trapBonus);
          }
          // 📡 Sonar dalgası herkesçe görülür: botlar sonarı atanın yerini hafızaya alır
          if (other.alive && other.team !== p.team && other.botState?.mem && (BOT_LEVELS[this.settings.botLevel] || BOT_LEVELS.normal).memory > 0) {
            other.botState.mem[p.id] = { x: p.x, y: p.y, vx: 0, vy: 0, t: this.matchTime };
          }
        }
        this.onEvent({ type: 'sfx', name: 'sonar' });
        break;
      }
      case 'anchor_trap': {
        this.traps.push({
          id: this._nextEntityId++,
          kind: 'anchor',
          ownerId: p.id,
          team: p.team,
          x: p.x + Math.cos(angle) * 28,
          y: p.y + Math.sin(angle) * 28,
          r: def.trapRadius * trapBonus,
          damage: def.damage,
          rootDur: def.rootDur,
          armTimer: 0.45,
          life: 32
        });
        this.onEvent({ type: 'sfx', name: 'trap' });
        break;
      }
      case 'capture_net': {
        this._spawnProjectile(p, {
          kind: 'net',
          x: p.x + Math.cos(angle) * 24,
          y: p.y + Math.sin(angle) * 24,
          vx: Math.cos(angle) * def.speed,
          vy: Math.sin(angle) * def.speed,
          r: 16 * trapBonus,
          maxDist: def.range * trapBonus,
          damage: def.damage,
          knockback: 80,
          slowDur: def.slowDur,
          slowFactor: def.slowFactor,
          color: '#e9c46a'
        });
        this.onEvent({ type: 'sfx', name: 'splash' });
        break;
      }
      case 'storm_surge': {
        p.speedBoost = Math.max(p.speedBoost, def.dur);
        p.speedMult = def.speedMult;
        this._addPulse(p.x, p.y, 120, 'splash', p.team);
        this.onEvent({ type: 'sfx', name: 'boost' });
        break;
      }
      case 'grapple_hook': {
        this._spawnProjectile(p, {
          kind: 'hook',
          x: p.x + Math.cos(angle) * 24,
          y: p.y + Math.sin(angle) * 24,
          vx: Math.cos(angle) * def.speed,
          vy: Math.sin(angle) * def.speed,
          r: 10,
          maxDist: def.range * trapBonus,
          damage: def.damage,
          pullToOwner: true,
          color: '#cbd5e1'
        });
        this.onEvent({ type: 'sfx', name: 'trap' });
        break;
      }
      case 'electric_net': {
        this._spawnProjectile(p, {
          kind: 'shock',
          x: p.x + Math.cos(angle) * 24,
          y: p.y + Math.sin(angle) * 24,
          vx: Math.cos(angle) * def.speed,
          vy: Math.sin(angle) * def.speed,
          r: 12 * trapBonus,
          maxDist: def.range * trapBonus,
          damage: def.damage,
          chainDamage: def.chainDamage,
          chainRange: def.chainRange * trapBonus,
          slowDur: def.slowDur,
          slowFactor: 0.45,
          color: '#38bdf8'
        });
        this.onEvent({ type: 'sfx', name: 'flash' });
        break;
      }
      case 'gravity_bomb': {
        const tx = clamp(p.x + Math.cos(angle) * Math.min(280, def.range), 50, WORLD_W - 50);
        const ty = clamp(p.y + Math.sin(angle) * Math.min(280, def.range), this.currentMap.beach ? this.currentMap.beach.sandY + 45 : 50, WORLD_H - 50);
        this.zones.push({
          id: this._nextEntityId++,
          kind: 'gravity',
          team: p.team,
          ownerId: p.id,
          x: tx,
          y: ty,
          r: def.radius * trapBonus,
          life: def.dur,
          maxLife: def.dur
        });
        this._addPulse(tx, ty, def.radius * trapBonus, 'sonar', p.team);
        this.onEvent({ type: 'sfx', name: 'sonar' });
        break;
      }
      case 'ink_cloud': {
        this.zones.push({
          id: this._nextEntityId++,
          kind: 'ink',
          team: p.team,
          x: p.x,
          y: p.y,
          r: def.radius * trapBonus,
          life: def.dur,
          maxLife: def.dur
        });
        p.revealTimer = 0;
        this.onEvent({ type: 'sfx', name: 'splash' });
        break;
      }
      case 'flash_flare': {
        const tx = clamp(p.x + Math.cos(angle) * Math.min(260, def.range), 40, WORLD_W - 40);
        const ty = clamp(p.y + Math.sin(angle) * Math.min(260, def.range), 40, WORLD_H - 40);
        const blastR = def.blastRadius * trapBonus;
        this._addPulse(tx, ty, blastR, 'flash', p.team);
        for (const other of this.players) {
          if (other.alive && other.team !== p.team && dist(tx, ty, other.x, other.y) <= blastR) {
            other.blindTimer = Math.max(other.blindTimer, def.blindDur);
            other.slowTimer = Math.max(other.slowTimer, 1.5);
            other.slowFactor = Math.min(other.slowFactor, 0.55);
          }
        }
        this.onEvent({ type: 'sfx', name: 'flash' });
        break;
      }
      case 'decoy_buoy': {
        this.decoys.push({
          id: this._nextEntityId++,
          ownerId: p.id,
          team: p.team,
          role: p.role,
          charId: p.charId,
          name: p.name,
          x: p.x + Math.cos(angle) * 20,
          y: p.y + Math.sin(angle) * 20,
          vx: Math.cos(angle) * def.speed,
          vy: Math.sin(angle) * def.speed,
          aim: angle,
          life: def.dur,
          wakeTimer: 0
        });
        if (p.combo?.id === 'hayalet_kacisi') {
          p.speedBoost = Math.max(p.speedBoost, 1.5);
          p.speedMult = Math.max(p.speedMult, 1.28);
          this._addFloatText(p.x, p.y - 28, '👻 KOMBO HIZI!', '#80ffdb');
        }
        this.onEvent({ type: 'sfx', name: 'splash' });
        break;
      }
      case 'jet_stream': {
        p.speedBoost = Math.max(p.speedBoost, def.dur);
        p.speedMult = def.speedMult;
        p.stealthBoost = Math.max(p.stealthBoost, def.dur);
        p.slowTimer = 0;
        p.rootTimer = 0;
        this._addPulse(p.x, p.y, 110, 'splash', p.team);
        this.onEvent({ type: 'sfx', name: 'boost' });
        break;
      }
      case 'sea_mine': {
        const isDarkCombo = p.combo?.id === 'karanlik_pusu';
        this.traps.push({
          id: this._nextEntityId++,
          kind: 'mine',
          ownerId: p.id,
          team: p.team,
          x: p.x - Math.cos(angle) * 24,
          y: p.y - Math.sin(angle) * 24,
          r: def.trapRadius * trapBonus,
          damage: def.damage + (isDarkCombo ? 10 : 0),
          stunDur: def.stunDur,
          armTimer: isDarkCombo ? 0.15 : 0.5,
          life: 32
        });
        this.onEvent({ type: 'sfx', name: 'trap' });
        break;
      }
      case 'buoyancy_kit': {
        p.hp = Math.min(p.maxHp, p.hp + def.healSelf);
        this._addPulse(p.x, p.y, 95, 'heal', p.team);
        for (const ally of this.players) {
          if (ally.alive && ally.id !== p.id && ally.team === p.team) {
            if (dist(p.x, p.y, ally.x, ally.y) <= def.allyRadius) {
              ally.hp = Math.min(ally.maxHp, ally.hp + def.healAlly);
              this._addPulse(ally.x, ally.y, 80, 'heal', ally.team);
            }
          }
        }
        this.onEvent({ type: 'sfx', name: 'boost' });
        break;
      }
      case 'mirror_shield': {
        p.mirrorTimer = Math.max(p.mirrorTimer, def.dur);
        this._addPulse(p.x, p.y, 75, 'heal', p.team);
        this._addFloatText(p.x, p.y - 28, '🪞 AYNA KALKANI!', '#e0f2fe');
        this.onEvent({ type: 'sfx', name: 'boost' });
        break;
      }
      case 'kelp_trail': {
        p.kelpTimer = Math.max(p.kelpTimer, def.dur);
        p.kelpDropCd = 0;
        p.speedBoost = Math.max(p.speedBoost, def.dur);
        p.speedMult = Math.max(p.speedMult, def.speedMult);
        if (p.combo?.id === 'zirhli_yosun') {
          p.shield = Math.min(65, (p.shield || 0) + 18);
          p.shieldTimer = Math.max(p.shieldTimer, 5.0);
          this._addFloatText(p.x, p.y - 28, '🪞 +18 KOMBO KALKAN!', '#bae6fd');
        }
        this._addPulse(p.x, p.y, 90, 'splash', p.team);
        this.onEvent({ type: 'sfx', name: 'splash' });
        break;
      }
      case 'cutlass':
      case 'trident':
      case 'heavy_oar':
      case 'coral_dagger': {
        this._performMelee(p, def, angle, dmgMult);
        break;
      }
    }
  }

  _performMelee(p, def, angle, dmgMult = 1) {
    const map = this.currentMap;
    // Mini forward lunge so melee feels snappy on moving water!
    if (def.lunge) {
      p.vx += Math.cos(angle) * def.lunge;
      p.vy += Math.sin(angle) * def.lunge;
    }
    this.meleeSwings.push({
      id: this._nextEntityId++,
      ownerId: p.id,
      team: p.team,
      kind: def.id,
      x: p.x,
      y: p.y,
      angle,
      range: def.range,
      arc: def.arc,
      life: 0.28,
      maxLife: 0.28
    });
    this.onEvent({ type: 'sfx', name: def.id === 'heavy_oar' ? 'oar_whack' : 'slash' });

    const halfArc = def.arc * 0.5 + 0.18;
    const normDiff = (a) => {
      let d = a;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };

    // 1. ⚔️ Cutlass Parry: slice enemy projectiles out of mid-air!
    if (def.canParry) {
      let parried = 0;
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const pr = this.projectiles[i];
        if (pr.team === p.team) continue;
        const d = dist(p.x, p.y, pr.x, pr.y);
        if (d > def.range + (pr.r || 8) + 16) continue;
        const aToPr = angleBetween(p.x, p.y, pr.x, pr.y);
        if (d > 26 && normDiff(aToPr - angle) > halfArc + 0.2) continue;
        this._addPulse(pr.x, pr.y, 44, 'flash', p.team);
        this.projectiles.splice(i, 1);
        parried++;
      }
      if (parried > 0) {
        this._addFloatText(p.x, p.y - 34, '⚔️ MERMİ KESİLDİ!', '#fef08a');
        this.onEvent({ type: 'sfx', name: 'parry' });
        if (this.phase === 'playing') this.onEvent({ type: 'ach', id: 'parry_1', playerId: p.id });
      }
    }

    // 2. Hit enemy players within arc & range
    const isAmbush = def.ambushCrit && (p.inFog || p.inInk || (p.diveCd || 0) > 0.45);
    let hitAnyPlayer = false;
    // 🎯 Lag telafisi: misafir rakibi ekranında nerede gördüyse ona göre (vuran kendi konumunda)
    const rewindMs = this._lagRewindMs(p.id, 'melee');
    for (const other of this.players) {
      if (!other.alive || other.team === p.team) continue;
      if (other.submerged && !def.hitsSubmerged) continue;
      const op = this._rewoundPos(other, rewindMs);
      const d = dist(p.x, p.y, op.x, op.y);
      if (d > def.range + other.r) continue;
      const aToOther = angleBetween(p.x, p.y, op.x, op.y);
      if (d > 24 && normDiff(aToOther - angle) > halfArc) continue;
      if (!hasLineOfSight(map, p.x, p.y, op.x, op.y)) continue;

      hitAnyPlayer = true;
      let dmg = Math.round(def.damage * dmgMult);
      if (other.submerged && def.hitsSubmerged) {
        this._surfacePlayer(other, true);
        this._addFloatText(other.x, other.y - 36, '🔱 DERİNDEN YAKALADI!', '#38bdf8');
      }
      if (def.id === 'cutlass' && p.combo?.id === 'kanca_pala' && (other.grappleVuln || 0) > 0) {
        dmg += 14;
        this._addFloatText(other.x, other.y - 38, '⚔️ +14 DÜELLO!', '#ffd166');
      }
      if (isAmbush) {
        dmg = Math.round(dmg * 1.5);
        this._addFloatText(other.x, other.y - 36, `🗡️ PUSU KRİTİĞİ! -${dmg}`, '#f43f5e');
      }
      if (def.slowDur) {
        other.slowTimer = Math.max(other.slowTimer || 0, def.slowDur);
        other.slowFactor = Math.min(other.slowFactor || 1, 0.52);
      }
      const kbA = d > 6 ? aToOther : angle;
      this._applyDamage(other, dmg, p.id, Math.cos(kbA) * def.knockback, Math.sin(kbA) * def.knockback, def.name);
      this._addPulse(other.x, other.y, 58, 'splash', p.team);
    }
    if (hitAnyPlayer && def.id === 'coral_dagger' && p.combo?.id === 'sis_hanceri') {
      p.speedBoost = Math.max(p.speedBoost || 0, 1.5);
      p.speedMult = Math.max(p.speedMult || 1, 1.26);
      this._addFloatText(p.x, p.y - 30, '🗡️ SUİKAST HIZI!', '#80ffdb');
    }

    // 3. Hit Kraken Boss
    if (this.kraken && this.kraken.hp > 0) {
      const kd = dist(p.x, p.y, this.kraken.x, this.kraken.y);
      const aToK = angleBetween(p.x, p.y, this.kraken.x, this.kraken.y);
      if (kd <= def.range + this.kraken.r && normDiff(aToK - angle) <= halfArc + 0.15) {
        this._damageKraken(Math.round(def.damage * dmgMult * 1.15), p.id);
      }
    }

    // 4. Smash breakable wooden barricades!
    for (let i = this.breakables.length - 1; i >= 0; i--) {
      const br = this.breakables[i];
      const bd = dist(p.x, p.y, br.x, br.y);
      const aToB = angleBetween(p.x, p.y, br.x, br.y);
      if (bd <= def.range + br.r && (bd < 28 || normDiff(aToB - angle) <= halfArc + 0.15)) {
        this._damageBreakable(br, 60);
      }
    }

    // 5. Launch / shove powder barrels (Dev Kürek shoots barrels like missiles!)
    for (const b of this.barrels) {
      const bd = dist(p.x, p.y, b.x, b.y);
      if (bd > def.range + (b.r || 19) + 14) continue;
      const aToB = angleBetween(p.x, p.y, b.x, b.y);
      if (bd > 26 && normDiff(aToB - angle) > halfArc + 0.15) continue;
      const launchSpd = def.barrelLaunch || 340;
      b.vx = Math.cos(angle) * launchSpd;
      b.vy = Math.sin(angle) * launchSpd;
      b.pushedBy = p.id;
      if (def.barrelLaunch) {
        this._addPulse(b.x, b.y, 64, 'splash', p.team);
        this._addFloatText(b.x, b.y - 28, '🪵 FIÇI ŞUTU!', '#fbbf24');
      }
    }

    // 6. 🏐 Free-Roam Lobby Beach Ball Mega-Shot + 🎯 Target Dummy Hit!
    if (this.phase === 'lobby' && this.lobbyDummy) {
      const dm = this.lobbyDummy;
      const dd = dist(p.x, p.y, dm.x, dm.y);
      const aToD = angleBetween(p.x, p.y, dm.x, dm.y);
      if (dd <= def.range + dm.r + 12 && (dd < 30 || normDiff(aToD - angle) <= halfArc + 0.2)) {
        this._hitLobbyDummy(def.damage, def.name, p);
      }
    }
    if (this.phase === 'lobby' && this.lobbyBall) {
      const ball = this.lobbyBall;
      const bd = dist(p.x, p.y, ball.x, ball.y);
      const aToB = angleBetween(p.x, p.y, ball.x, ball.y);
      if (bd <= def.range + ball.r + 16 && (bd < 30 || normDiff(aToB - angle) <= halfArc + 0.25)) {
        const shotSpd = def.id === 'heavy_oar' ? 720 : 590;
        ball.vx = Math.cos(angle) * shotSpd;
        ball.vy = Math.sin(angle) * shotSpd;
        ball.lastTouchTeam = p.team;
        ball.lastTouchName = p.name;
        this._addPulse(ball.x, ball.y, 82, 'splash', p.team);
        this._addFloatText(ball.x, ball.y - 30, '🏐 SÜPER ŞUT!', '#ffd166');
      }
    }
  }

  // 📍 2v2 Takım Sinyali (Ping — sadece takım arkadaşları ve kendin görür!)
  triggerPing(playerId, wx, wy) {
    if (this.phase !== 'playing') return;
    const p = this.players.find(pl => pl.id === playerId);
    if (!p || (p.pingCd || 0) > 0) return;
    p.pingCd = 1.4;
    const x = clamp(Number.isFinite(wx) ? wx : p.x, 30, WORLD_W - 30);
    const y = clamp(Number.isFinite(wy) ? wy : p.y, 30, WORLD_H - 30);
    this.pings.push({
      id: this._nextEntityId++,
      x,
      y,
      team: p.team,
      by: p.name,
      life: 4.5,
      maxLife: 4.5
    });
    if (this.pings.length > 6) this.pings.shift();
    this.onEvent({ type: 'sfx', name: 'ping' });
  }

  triggerSpace(playerId, aimAngle) {
    if (this.phase !== 'playing' && this.phase !== 'lobby') return;
    const p = this.players.find(pl => pl.id === playerId);
    if (!p || !p.alive || p.stunTimer > 0 || p.rootTimer > 0 || p.spaceCd > 0) return;
    if (p.flyTimer > 0) return; // 🚀 Uçarken SPACE kilitli

    if (p.submerged) {
      this._surfacePlayer(p, false);
    }

    const ch = CHAR_MAP[p.charId] || CHARACTERS[0];
    const sk = p.sk || this._computeSkillBonuses([]);
    const angle = Number.isFinite(aimAngle) ? aimAngle : p.aim;
    p.aim = angle;
    const boost = ch.dashBoost || 1.0;

    if (this.phase === 'lobby' || p.role === 'hunter' || p.role === 'ffa') {
      // AVCI / DEATHMATCH / LOBİ: DALGA HAMLESİ / SUYA BASTIRMA (Ram & Submerge)
      p.spaceCd = (this.phase === 'lobby' ? 1.8 : 2.3) * (ch.turnBonus ? 0.8 : 1) * sk.spaceCdMult;
      p.ramActive = 0.28;
      p.ramHitIds = new Set();
      const power = (530 + (p.speedBoost > 0 ? 105 : 0)) * boost;
      p.vx = Math.cos(angle) * power;
      p.vy = Math.sin(angle) * power;
      if (this.phase === 'lobby' && this.lobbyDummy && dist(p.x, p.y, this.lobbyDummy.x, this.lobbyDummy.y) <= 84) {
        this._hitLobbyDummy(42, 'Suya Bastır', p, 'space');
      }
      if (this.phase === 'lobby' && this.lobbyBall && dist(p.x, p.y, this.lobbyBall.x, this.lobbyBall.y) <= 84) {
        this.lobbyBall.vx = Math.cos(angle) * 590;
        this.lobbyBall.vy = Math.sin(angle) * 590;
        this.lobbyBall.lastTouchTeam = p.team;
        this.lobbyBall.lastTouchName = p.name;
        this._addFloatText(this.lobbyBall.x, this.lobbyBall.y - 28, '🏐 ŞUT!', '#38bdf8');
      }
      this._addPulse(p.x, p.y, 130, 'splash', p.team);
      this.onEvent({ type: 'sfx', name: 'splash' });
    } else {
      // AV: DALGA SIÇRAMASI / KAÇIŞ (Wave Dash)
      p.spaceCd = 4.4 * (ch.turnBonus ? 0.78 : 1) * sk.spaceCdMult;
      p.dashTimer = 0.24;
      const power = 620 * boost;
      p.vx = Math.cos(angle) * power;
      p.vy = Math.sin(angle) * power;
      this._addPulse(p.x, p.y, 110, 'splash', p.team);
      this.onEvent({ type: 'sfx', name: 'boost' });
    }
  }

  toggleDive(playerId) {
    if (this.phase !== 'playing' && this.phase !== 'lobby') return;
    const p = this.players.find(pl => pl.id === playerId);
    if (!p || !p.alive) return;

    if (p.submerged) {
      this._surfacePlayer(p, false);
      return;
    }
    if (p.flyTimer > 0) {
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }

    // Dalma şartları: taç taşımıyor, sersem/çapalı değil, sığ suda değil, bekleme yok, en az 15 nefes var!
    if (this.crown && this.crown.holderId === p.id) {
      this._addFloatText(p.x, p.y - 28, '👑 TAÇLA DALINMAZ!', '#ffd166');
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    if (this.raid && this.raid.carriers[p.id]) {
      this._addFloatText(p.x, p.y - 28, '💰 ALTINLA DALINMAZ!', '#ffd166');
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    if (p.inShallow) {
      this._addFloatText(p.x, p.y - 28, '🏖️ SIĞ SUDA DALINMAZ!', '#ffd166');
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    if (p.onIce) {
      this._addFloatText(p.x, p.y - 28, '🧊 BUZ ÜSTÜNDE DALINMAZ!', '#7dd3fc');
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    if (p.onLand) {
      this._addFloatText(p.x, p.y - 28, '🏝️ KARADA DALINMAZ! SUYA ATLA!', '#fde68a');
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    if (p.stunTimer > 0 || p.rootTimer > 0 || p.diveCd > 0 || p.breath < 15) {
      this.onEvent({ type: 'sfx', name: 'empty', targetId: p.id });
      return;
    }
    p.submerged = true;
    p.diveTime = 0;
    p.ramActive = 0;
    this._addPulse(p.x, p.y, 82, 'splash', p.team);
    this.onEvent({ type: 'sfx', name: 'splash' });
  }

  triggerEmote(playerId, emoteIdx) {
    if (this.phase !== 'playing' && this.phase !== 'lobby') return;
    const p = this.players.find(pl => pl.id === playerId);
    if (!p || !p.alive || p.emoteCd > 0) return;
    const icon = EMOTES[Number(emoteIdx)];
    if (!icon) return;
    p.emote = icon;
    p.emoteTimer = 2.2;
    p.emoteCd = 2.0;
    this.onEvent({ type: 'sfx', name: 'ui', targetId: p.id });
  }

  // ───────────────────────── 🚀 BÜYÜK HAZİNE UÇUŞU ─────────────────────────
  _startFlight(p) {
    if (p.submerged) this._surfacePlayer(p, true);
    p.flyTimer = FLIGHT.duration;
    p.flyFireCd = 0.25;
    p.flyBloom = 0;
    p.ramActive = 0;
    p.dashTimer = 0;
    p.rootTimer = 0;
    p.revealTimer = Math.max(p.revealTimer, 0.5);
    this._addPulse(p.x, p.y, 150, 'boom', p.team);
    this._addFloatText(p.x, p.y - 40, `🚀 ${FLIGHT.duration} SN UÇUŞ!`, '#ffd166');
  }

  // Uçuş karesi: engelsiz serbest hareket + basılı tutunca seri atış. Normal yüzme fiziği atlanır.
  _stepFlyer(p, inp, dt, map, ch) {
    p.flyTimer -= dt;
    p.revealTimer = Math.max(p.revealTimer, 0.3); // havadaki herkese görünür
    p.inFog = false;
    p.inInk = false;
    p.onLand = false;
    p.onIce = false;
    p.inShallow = false;
    p.inCurrent = false;

    let mx = inp.mx;
    let my = inp.my;
    const mlen = Math.hypot(mx, my);
    if (mlen > 1) { mx /= mlen; my /= mlen; }
    let maxSpd = ch.speed * FLIGHT.speedMult * p.slowFactor;
    if (p.stunTimer > 0) maxSpd = 0;
    p.moveSpd = maxSpd;
    const a = Math.min(1, 7 * dt);
    p.vx += (mx * maxSpd - p.vx) * a;
    p.vy += (my * maxSpd - p.vy) * a;
    // Kayaların / adaların üstünden geçer; sadece harita sınırı
    p.x = clamp(p.x + p.vx * dt, p.r + 12, WORLD_W - p.r - 12);
    p.y = clamp(p.y + p.vy * dt, p.r + 12, WORLD_H - p.r - 12);

    // Seri atış + saçılma
    p.flyFireCd = Math.max(0, p.flyFireCd - dt);
    const firing = Boolean(inp.fh) && p.stunTimer <= 0;
    if (firing && p.flyFireCd <= 0) {
      this._fireFlightGun(p);
      p.flyFireCd = FLIGHT.fireCd;
      p.flyBloom = Math.min(1, p.flyBloom + FLIGHT.bloomPerShot);
    } else if (!firing) {
      p.flyBloom = Math.max(0, p.flyBloom - FLIGHT.bloomDecay * dt);
    }

    // Fırtına hasarı havada da işler
    p.inStorm = false;
    if (this.storm.active && dist(p.x, p.y, this.storm.cx, this.storm.cy) > this.storm.r) {
      p.inStorm = true;
      this._applyDamage(p, 18 * dt, null, 0, 0, 'Dev Fırtına');
    }

    if (p.alive && p.flyTimer <= 0) this._landFlyer(p, map);
  }

  _fireFlightGun(p) {
    const spread = FLIGHT.spreadMin + (FLIGHT.spreadMax - FLIGHT.spreadMin) * p.flyBloom;
    const a = p.aim + (Math.random() * 2 - 1) * spread;
    this._spawnProjectile(p, {
      kind: 'flybullet',
      firearm: false,
      x: p.x + Math.cos(a) * 22,
      y: p.y + Math.sin(a) * 22,
      vx: Math.cos(a) * FLIGHT.bulletSpeed,
      vy: Math.sin(a) * FLIGHT.bulletSpeed,
      r: 5,
      maxDist: FLIGHT.range,
      damage: FLIGHT.damage,
      knockback: 40,
      falloff: true,
      ignoreObstacles: true, // yukarıdan atılır: kaya/barikat üstünden geçer
      bouncesLeft: 0,
      color: '#fde047'
    });
    this.onEvent({ type: 'sfx', name: 'shot_pistol' });
  }

  // Süre bitti: kaya / barikat üstündeyse en yakın boş noktaya in
  _landFlyer(p, map) {
    p.flyTimer = 0;
    p.flyBloom = 0;
    if (this._hitsObstacle(p.x, p.y, p.r + 2, map)) {
      let best = null;
      for (let rad = 30; rad <= 480 && !best; rad += 30) {
        for (let k = 0; k < 16; k++) {
          const ang = (k / 16) * Math.PI * 2;
          const nx = p.x + Math.cos(ang) * rad;
          const ny = p.y + Math.sin(ang) * rad;
          if (nx < p.r + 12 || nx > WORLD_W - p.r - 12 || ny < p.r + 12 || ny > WORLD_H - p.r - 12) continue;
          if (!this._hitsObstacle(nx, ny, p.r + 4, map)) { best = { x: nx, y: ny }; break; }
        }
      }
      if (best) { p.x = best.x; p.y = best.y; }
    }
    p.vx *= 0.3;
    p.vy *= 0.3;
    p.onLand = this._isOnLand(p.x, p.y, map);
    this._addPulse(p.x, p.y, 90, 'splash', p.team);
    this._addFloatText(p.x, p.y - 32, '🪂 İNİŞ!', '#7dd3fc');
    this.onEvent({ type: 'sfx', name: 'splash' });
  }

  _surfacePlayer(p, forced = false) {
    if (!p.submerged) return;
    const wasDeepEnough = p.diveTime >= 1.0;
    p.submerged = false;
    p.diveTime = 0;
    p.diveCd = 3.5;
    if (forced) {
      p.breathRegenDelay = 3.6;
    }

    this._addPulse(p.x, p.y, wasDeepEnough ? 115 : 80, 'splash', p.team);
    this.onEvent({ type: 'sfx', name: 'splash' });

    // 🦈 SÜRPRİZ ÇIKIŞ (en az 1 sn su altında kalıp düşmanın dibinde 70px'te çıkınca!)
    if (wasDeepEnough && !forced) {
      const sk = p.sk || this._computeSkillBonuses([]);
      let ambushHits = 0;
      for (const other of this.players) {
        if (!other.alive || other.team === p.team || other.submerged) continue;
        const d = dist(p.x, p.y, other.x, other.y);
        if (d <= 70) {
          ambushHits++;
          const a = d > 1 ? angleBetween(p.x, p.y, other.x, other.y) : Math.random() * Math.PI * 2;
          other.slowTimer = Math.max(other.slowTimer, 2.0 + sk.ambushExtraSlow);
          other.slowFactor = Math.min(other.slowFactor, 0.35); // %65 slow!
          this._applyDamage(other, 15 + sk.ambushExtraDmg, p.id, Math.cos(a) * 185, Math.sin(a) * 185, 'Sürpriz Çıkış');
        }
      }
      if (ambushHits > 0) {
        const aStat = this._stat(p.id);
        if (aStat) aStat.ambushes += ambushHits;
        this._addPulse(p.x, p.y, 125, 'heal', p.team);
        this._addFloatText(p.x, p.y - 34, '🦈 SÜRPRİZ ÇIKIŞ!', '#ffd166');
        this._pushFeed(`🦈 ${p.name} su altından SÜRPRİZ ÇIKIŞ yaptı! (2sn %65 Yavaşlatma)`, 'firearm');
        this.onEvent({ type: 'sfx', name: 'boost' });
      }
    }
  }

  _spawnProjectile(owner, cfg) {
    this.projectiles.push({
      id: this._nextEntityId++,
      ownerId: owner.id,
      team: owner.team,
      traveled: 0,
      bouncesLeft: this.roundEvent === 'seken_mermiler' ? 2 : 0,
      ...cfg
    });
  }

  _addPulse(x, y, maxR, kind, team) {
    this.pulses.push({
      id: this._nextEntityId++,
      x,
      y,
      r: 12,
      maxR,
      kind,
      team,
      life: kind === 'sonar' ? 1.15 : kind === 'flash' ? 0.55 : 0.48,
      maxLife: kind === 'sonar' ? 1.15 : kind === 'flash' ? 0.55 : 0.48
    });
  }

  // ============================================================
  // 🏆 MAÇIN ANI — maçın en etkili anlarını puanla (tekrar istemcide oynatılır)
  // ============================================================
  _momentWeight(m) {
    return Math.round(m.score * (m.bot ? 1 : 1.15)); // eşitlikte gerçek oyuncunun anı öne çıksın
  }

  _noteMoment(p, kind, score, title, sub) {
    if (this.phase !== 'playing' || !p) return null;
    const t = this.matchTime;
    const m = {
      id: this._nextMomentId++,
      round: this.round,
      pid: p.id,
      name: p.name,
      team: p.team,
      bot: Boolean(p.isBot),
      kind,
      title,
      sub,
      score,
      kills: 0,
      victims: [],
      ks: [t],
      t0: t,
      t1: t,
      decider: false
    };
    m.w = this._momentWeight(m);
    this.moments.push(m);
    if (this.moments.length > 60) {
      // En zayıf eski anı at (liste sınırsız büyümesin)
      let wi = 0;
      for (let i = 1; i < this.moments.length - 5; i++) if (this.moments[i].w < this.moments[wi].w) wi = i;
      this.moments.splice(wi, 1);
    }
    return m;
  }

  _momentSink(attacker, target, sourceLabel, hadBounty, isHeavy) {
    if (this.phase !== 'playing') return;
    const t = this.matchTime;
    let bonus = 0;
    let tag = '';
    let tagScore = 0;
    const addTag = (sc, label) => {
      bonus += sc;
      if (sc > tagScore) { tagScore = sc; tag = label; }
    };
    if (sourceLabel === 'Barut Fıçısı') addTag(60, '🧨 BARUT USTASI');
    if (sourceLabel === 'Sürpriz Çıkış') addTag(70, '🦈 KÖPEKBALIĞI PUSUSU');
    if (sourceLabel === 'Girdap') addTag(75, '🌀 GİRDABA İTTİ');
    if (hadBounty) addTag(80, '💰 KELLE AVI');
    if (attacker.flyTimer > 0) addTag(60, '🚀 HAVADAN İNDİRME');
    if (attacker.alive && attacker.maxHp > 0 && attacker.hp / attacker.maxHp < 0.25) addTag(60, '😮‍💨 KIL PAYI');
    if (isHeavy && dist(attacker.x, attacker.y, target.x, target.y) > 520) addTag(50, '🎯 UZAK MESAFE');
    // Seri: aynı oyuncunun 4.5 sn içindeki batırmaları tek anda birleşir
    const last = [...this.moments].reverse().find(m => m.round === this.round && m.pid === attacker.id && m.kind === 'sink');
    if (last && t - last.t1 <= 4.5 && t - last.t0 <= 12) {
      last.kills += 1;
      last.ks.push(t);
      last.t1 = t;
      last.victims.push(target.name);
      const chain = last.kills === 2 ? 120 : last.kills === 3 ? 200 : 250;
      last.score += 100 + bonus + chain;
      last.title = last.kills === 2 ? '🔥 ÇİFTE BATIRMA' : last.kills === 3 ? '💥 ÜÇLÜ BATIRMA' : `👑 DURDURULAMAZ ×${last.kills}`;
      last.sub = `${attacker.name}: ${last.victims.join(', ')}`;
      last.w = this._momentWeight(last);
      if (last !== this.moments[this.moments.length - 1]) {
        // En yeni an sona gelsin (tur sonu bonusu ve istemci yakalama sırası için)
        this.moments.splice(this.moments.indexOf(last), 1);
        this.moments.push(last);
      }
      return;
    }
    const m = this._noteMoment(attacker, 'sink', 100 + bonus, tag || '⚓ BATIRMA', `${attacker.name}, ${target.name}'i batırdı`);
    if (m) {
      m.kills = 1;
      m.victims.push(target.name);
    }
  }

  // ============================================================
  // 📊 GECE ÖZETİ — rakiplik (kim kimi batırdı) ve maç sonu toplamları
  // ============================================================
  _nightKill(attacker, target) {
    if (this.phase !== 'playing' || !this._nightMatch) return;
    const a = nightKey(attacker.name, attacker.isBot);
    const t = nightKey(target.name, target.isBot);
    if (a === t) return;
    const nm = this._nightMatch;
    nm.vs[`${a}>${t}`] = (nm.vs[`${a}>${t}`] || 0) + 1;
    // Bu çağrı seri sayacı artmadan hemen önce yapılır → +1 (bu batırma dahil)
    nm.streak[a] = Math.max(nm.streak[a] || 0, (attacker.streak || 0) + 1);
  }

  _commitNight() {
    const nm = this._nightMatch;
    if (!nm) return; // aynı maç iki kez işlenmesin
    this._nightMatch = null;
    const solo = this.isSoloMode();
    const players = Object.values(this.matchStats).map(st => {
      const p = this.players.find(pl => pl.id === st.id) || this.slots.find(sl => sl.id === st.id);
      const bot = Boolean(p?.isBot);
      const won = solo ? st.id === this.matchWinnerTeam : (Boolean(this.matchWinnerTeam) && st.team === this.matchWinnerTeam);
      return {
        name: st.name,
        bot,
        won,
        sinks: st.sinks,
        deaths: st.deaths,
        damage: st.damage,
        rescues: st.rescues,
        roundsWon: st.roundsWon,
        bestStreak: nm.streak[nightKey(st.name, bot)] || 0
      };
    });
    const best = this.bestMoment();
    commitMatch(this.night, { players, vs: nm.vs, moment: best ? { title: best.title, name: best.name } : null });
  }

  // ───────────── 🏆 KUPA GECESİ ─────────────
  startCup({ length = 3, rotation = 'mix' } = {}) {
    if (this.phase !== 'lobby') return { ok: false, reason: 'phase' };
    const humans = this._humanCount();
    if (humans < 2) return { ok: false, reason: 'humans' };
    this.cup = newCup({ length, rotation, humans, currentMode: this.settings.mode });
    this.lastCupGains = null;
    this._applyCupMode();
    return { ok: true };
  }

  endCup() {
    this.cup = null;
    this.lastCupGains = null;
  }

  loadCup(raw) {
    this.cup = normalizeCup(raw);
    this.lastCupGains = null;
    if (this.cup && !this.cup.finished && this.phase === 'lobby') this._applyCupMode();
  }

  // Sıradaki kupa maçının modunu kur; takım modunda takımları yeniden dengele
  _applyCupMode() {
    if (!this.cup || this.cup.finished || this.phase !== 'lobby') return;
    let mode = cupNextMode(this.cup);
    if (!this.canSwitchMode(mode)) mode = 'ffa'; // (örn. 1v1 sırası geldi ama 3 kişi oldunuz)
    this.updateSettings({ mode });
    if (this.isTeamMode() && this._humanCount() >= 2) this.balanceTeams('balance');
  }

  _commitCup() {
    if (!this.cup || this.cup.finished || !this._cupPending) return;
    this._cupPending = false;
    const solo = this.isSoloMode();
    const stats = Object.values(this.matchStats);
    const players = stats.map(st => {
      const p = this.players.find(pl => pl.id === st.id) || this.slots.find(sl => sl.id === st.id);
      return { id: st.id, name: st.name, bot: Boolean(p?.isBot), team: st.team, sinks: st.sinks };
    });
    let ranking = [];
    if (solo) {
      ranking = stats
        .map(st => ({ id: st.id, pts: this.ffaScores[st.id] || 0, sinks: st.sinks, deaths: st.deaths }))
        .sort((a, b) => b.pts - a.pts || b.sinks - a.sinks || a.deaths - b.deaths)
        .map(r => r.id);
      // Maç kazananı her durumda 1. sırada
      if (this.matchWinnerTeam && ranking.includes(this.matchWinnerTeam)) {
        ranking = [this.matchWinnerTeam, ...ranking.filter(id => id !== this.matchWinnerTeam)];
      }
    }
    this.lastCupGains = commitCupMatch(this.cup, { mode: this.settings.mode, solo, winner: this.matchWinnerTeam, players, ranking });
  }

  loadNight(raw) {
    this.night = normalizeNight(raw);
  }

  resetNight() {
    this.night = emptyNight();
  }

  // Maçın en iyi anı (ağırlıklı puan; eşitlikte sonraki an)
  bestMoment() {
    let best = null;
    for (const m of this.moments) if (!best || m.w >= best.w) best = m;
    return best;
  }

  _momentPacket(m) {
    return {
      id: m.id,
      round: m.round,
      pid: m.pid,
      name: m.name,
      team: m.team,
      bot: m.bot,
      kind: m.kind,
      title: m.title,
      sub: m.sub,
      score: m.score,
      w: m.w,
      kills: m.kills,
      ks: m.ks.map(x => Math.round(x * 1000)),
      t0: Math.round(m.t0 * 1000),
      t1: Math.round(m.t1 * 1000)
    };
  }

  _pushFeed(text, kind = 'info') {
    this.feed.unshift({ id: this._nextEntityId++, text, kind, ttl: 6.5 });
    if (this.feed.length > 5) this.feed.pop();
  }

  _applyDamage(target, amount, attackerId, knockVx = 0, knockVy = 0, sourceLabel = '', isHeavy = false) {
    if (!target.alive) return;
    if (this.phase === 'lobby') {
      // 🏝️ Isınma Koyu: hasarsız ama komik savurma!
      target.vx += knockVx;
      target.vy += knockVy;
      this._addPulse(target.x, target.y, 68, 'splash', target.team);
      this.onEvent({ type: 'sfx', name: 'splash' });
      return;
    }
    const attackerObj = attackerId ? this.players.find(pl => pl.id === attackerId) : null;
    const atkDmgMult = (attackerObj && attackerObj.id !== target.id && attackerObj.sk) ? attackerObj.sk.dmgMult : 1.0;
    const atkKbMult = (attackerObj && attackerObj.id !== target.id && attackerObj.sk && isHeavy) ? attackerObj.sk.kbMult : 1.0;
    let dmg = amount * atkDmgMult;
    // 🚀 Havadaki oyuncu savunmasız: rakip saldırılarından %15 fazla hasar
    if (target.flyTimer > 0 && attackerObj && attackerObj.team !== target.team) dmg *= FLIGHT.dmgTakenMult;
    knockVx *= atkKbMult;
    knockVy *= atkKbMult;
    if (dmg > 0) {
      // Hasar alınca nefes yenilenmesi 3.6 sn durur (Derin Soluk ile 2.9 sn!)
      const tSk = target.sk || this._computeSkillBonuses([]);
      target.breathRegenDelay = Math.max(1.5, 3.6 - tSk.regenDelayReduce);
    }
    if (target.firstHitAvail && dmg >= 5) {
      const ch = CHAR_MAP[target.charId];
      dmg = Math.round(dmg * (1 - (ch?.firstHitReduction || 0)));
      target.firstHitAvail = false;
    }
    const rawShown = Math.round(dmg);
    // 🌀 Girdap kredisi: gözde batan, son vuran rakibe yazılır
    if (attackerObj && attackerObj.team !== target.team && sourceLabel !== 'Girdap') {
      target.lastFoeHit = { id: attackerObj.id, t: this.matchTime };
    }
    if (attackerId && attackerId !== target.id && rawShown > 0) {
      const aStat = this._stat(attackerId);
      if (aStat) aStat.damage += rawShown;
    }

    // 1. Geçici kalkan (Çelik Gövde / Kurtarma kalkanı) önce emer
    if (target.shield > 0 && dmg > 0) {
      const absorbed = Math.min(target.shield, dmg);
      target.shield -= absorbed;
      dmg -= absorbed;
    }

    // 2. 🫁 NEFES BARI: Batma hasarından önce nefes barından gider!
    let breathBroken = false;
    if (target.breath > 0 && dmg > 0) {
      const absorbedBreath = Math.min(target.breath, dmg);
      target.breath -= absorbedBreath;
      dmg -= absorbedBreath;
      if (target.breath <= 0) {
        target.breath = 0;
        breathBroken = true;
      }
    }

    // 3. 🌊 Nefes bittiğinde kalan tüm hasar Batma Direncine (hp) vurur!
    if (dmg > 0) {
      target.hp = Math.max(0, target.hp - dmg);
    }

    // 💀 Death Recap (Nasıl Battım?) hasar kaydı
    if (rawShown >= 1) {
      const attP = attackerId ? this.players.find(pl => pl.id === attackerId) : null;
      if (!target.damageLog) target.damageLog = [];
      target.damageLog = target.damageLog.filter(h => this.matchTime - h.t <= 10);
      target.damageLog.push({
        by: attP?.name || sourceLabel || 'Deniz',
        src: sourceLabel || (isHeavy ? 'Ateşli Silah' : 'Saldırı'),
        dmg: Math.round(rawShown),
        t: this.matchTime
      });
      if (target.damageLog.length > 4) target.damageLog.shift();
    }

    target.vx += knockVx;
    target.vy += knockVy;
    this._addPulse(target.x, target.y, isHeavy ? 105 : 65, isHeavy ? 'boom' : 'splash', target.team);
    if (breathBroken && target.hp > 0) {
      this._addFloatText(target.x, target.y - 38, '🫁 NEFESİ KESİLDİ!', '#38bdf8');
    }
    if (rawShown >= 15) {
      this._addFloatText(
        target.x + (Math.random() - 0.5) * 22,
        target.y - 22,
        isHeavy ? `-${rawShown} 💥` : `-${rawShown}`,
        isHeavy ? '#ffd166' : (dmg > 0 ? '#f87171' : '#7dd3fc')
      );
    }
    this.onEvent({ type: 'sfx', name: isHeavy ? 'shot_heavy' : 'hit' });

    if (target.hp <= 0) {
      target.alive = false;
      target.submerged = false;
      target.flyTimer = 0;
      target.diveTime = 0;
      target.sinkingAnim = 1.0;
      const attKill = attackerId ? this.players.find(pl => pl.id === attackerId) : null;
      target.deathRecap = {
        killer: attKill?.name || sourceLabel || 'Deniz',
        killerId: attKill && attKill.id !== target.id ? attKill.id : null, // 🎥 Killcam kamerası için
        src: sourceLabel || '',
        hits: (target.damageLog || []).slice(-3).map(h => ({ by: h.by, src: h.src, dmg: h.dmg }))
      };
      if (attKill && attKill.id !== target.id && sourceLabel === 'Barut Fıçısı') {
        this.onEvent({ type: 'ach', id: 'barrel_boom', playerId: attKill.id });
      }
      const hadBounty = Boolean(target.bounty);
      target.streak = 0;
      target.bounty = false;
      target.lives = Math.max(0, (target.lives || 1) - 1);
      // 👑 Taç taşıyıcısı battıysa taç suya düşer! (Kaya/enkaz içinde kalmasın!)
      if (this.crown && this.crown.holderId === target.id) {
        this.crown.holderId = null;
        this.crown.x = clamp(target.x, 70, WORLD_W - 70);
        this.crown.y = clamp(target.y, this.currentMap.beach ? this.currentMap.beach.sandY + 45 : 70, WORLD_H - 70);
        this._resolveObstacleCollision(this.crown, 24, this.currentMap, false);
        this.crown.x = clamp(this.crown.x, 70, WORLD_W - 70);
        this.crown.y = clamp(this.crown.y, this.currentMap.beach ? this.currentMap.beach.sandY + 45 : 70, WORLD_H - 70);
        // Kenara yakın kayada sınır kıstırması tacı kayaya geri itebilir: en yakın açık suya taşı
        if (this._hitsObstacle(this.crown.x, this.crown.y, 24, this.currentMap)) {
          const minCy = this.currentMap.beach ? this.currentMap.beach.sandY + 45 : 70;
          const cx0 = this.crown.x;
          const cy0 = this.crown.y;
          search: for (let rr = 20; rr <= 300; rr += 20) {
            for (let k = 0; k < 16; k++) {
              const a = (k / 16) * Math.PI * 2;
              const nx = clamp(cx0 + Math.cos(a) * rr, 70, WORLD_W - 70);
              const ny = clamp(cy0 + Math.sin(a) * rr, minCy, WORLD_H - 70);
              if (!this._hitsObstacle(nx, ny, 24, this.currentMap)) {
                this.crown.x = nx;
                this.crown.y = ny;
                break search;
              }
            }
          }
        }
        this.crown.dropGrace = 0.5;
        this._addPulse(this.crown.x, this.crown.y, 130, 'flash', 'N');
        this._pushFeed(`👑 ${target.name} battı — ALTIN TAÇ SUYA DÜŞTÜ!`, 'firearm');
      }
      // 💰 Altın taşıyıcısı battıysa altın suya düşer
      if (this.raid && this.raid.carriers[target.id]) {
        this._raidDropGold(target, `💰 ${target.name} battı — ALTIN SUYA DÜŞTÜ!`);
      }
      if (this.raid) {
        const killer = this.players.find(pl => pl.id === attackerId);
        if (killer && killer.team !== target.team) this.raid.sinks[killer.team] = (this.raid.sinks[killer.team] || 0) + 1;
      }
      const tStat = this._stat(target.id);
      if (tStat) tStat.deaths += 1;
      const attacker = this.players.find(p => p.id === attackerId);
      if (attacker) {
        attacker.sinks += 1;
        const aStat = this._stat(attacker.id);
        if (aStat && attacker.id !== target.id) aStat.sinks += 1;
        if (attacker.id !== target.id) this._momentSink(attacker, target, sourceLabel, hadBounty, isHeavy);
        if (attacker.id !== target.id) this._nightKill(attacker, target);

        if (attacker.id !== target.id) {
          attacker.streak = (attacker.streak || 0) + 1;
          // 💰 KELLE ÖDÜLÜ AVLANDI!
          if (hadBounty && attacker.alive) {
            attacker.hp = Math.min(attacker.maxHp, attacker.hp + 40);
            attacker.shield = Math.min(65, (attacker.shield || 0) + 35);
            attacker.shieldTimer = Math.max(attacker.shieldTimer, 8.0);
            if (this.settings.skillTree) {
              const aSlot = this.slots.find(s => s.id === attacker.id);
              if (aSlot) aSlot.skillPoints = (aSlot.skillPoints || 0) + 1;
            }
            this._addPulse(attacker.x, attacker.y, 130, 'heal', attacker.team);
            this._addFloatText(attacker.x, attacker.y - 36, '💰 ÖDÜL KAPILDI! +40 CAN +35 KALKAN', '#ffd166');
            this._triggerBanner('💰 ÖDÜL AVLANDI!', `${attacker.name}, ${target.name}'in kellesini aldı! (+1 Yetenek Puanı)`, '#ffd166');
            this._pushFeed(`💰 ${attacker.name}, ${target.name} üzerindeki Kelle Ödülünü kaptı!`, 'firearm');
          } else if (attacker.streak >= 2 && !attacker.bounty) {
            // 💰 Yeni Kelle Ödülü Açıldı!
            attacker.bounty = true;
            this._triggerBanner('💰 KELLE ÖDÜLÜ!', `${attacker.name} seri yaptı — onu batıran büyük ödül alır!`, '#ffd166');
            this._pushFeed(`💰 ${attacker.name} üzerinde Kelle Ödülü açıldı!`, 'firearm');
          } else if (attacker.sinks >= 3) {
            this._triggerBanner('👑 DURDURULAMAZ!', `${attacker.name} (${attacker.sinks} Batırma!)`, '#ff4d6d');
          } else if (attacker.sinks === 2) {
            this._triggerBanner('🔥 ÇİFTE BATIRMA!', `${attacker.name} ortalığı süpürüyor!`, '#ffb703');
          } else if (sourceLabel === 'Barut Fıçısı') {
            this._triggerBanner('🧨 BARUT USTASI!', `${attacker.name}, ${target.name}'i fıçıyla uçurdu!`, '#ff6b35');
          } else if (sourceLabel === 'Sürpriz Çıkış') {
            this._triggerBanner('🦈 KÖPEKBALIĞI PUSUSU!', `${attacker.name} su altından bitirdi!`, '#38bdf8');
          }
        }
        // 💀 Deathmatch / Altın Taç Kill Ödülü: third-party dengesini korur!
        if (this.isSoloMode() && attacker.alive && attacker.id !== target.id && !hadBounty) {
          attacker.hp = Math.min(attacker.maxHp, attacker.hp + 40);
          attacker.breath = attacker.maxBreath;
          attacker.breathRegenDelay = 0;
          this._addPulse(attacker.x, attacker.y, 95, 'heal', attacker.team);
          this._addFloatText(attacker.x, attacker.y - 30, '💀 ÖDÜL: +40 CAN & NEFES!', '#06d6a0');
        }
      }
      this.sinkEffects.push({
        id: this._nextEntityId++,
        x: target.x,
        y: target.y,
        name: target.name,
        role: target.role,
        life: 3.2,
        maxLife: 3.2
      });
      this.onEvent({ type: 'sfx', name: 'sink' });
      const byText = attacker ? `${attacker.name} tarafından` : (sourceLabel || 'Derin girdap');

      // ❤️ MARIO KALP SİSTEMİ & 👑 ALTIN TAÇ YENİDEN DOĞMA!
      if (target.lives > 0 || this.settings.mode === 'crown' || this.raid) {
        target.respawnTimer = 2.6;
        if ((this.settings.mode === 'crown' || this.raid) && target.lives <= 0) {
          target.lives = target.maxLives;
        }
        const heartsTxt = target.maxLives > 1
          ? ` (${'❤️'.repeat(target.lives)}${'🖤'.repeat(Math.max(0, target.maxLives - target.lives))} — 2.6s)`
          : ' (2.6s sonra yeniden doğacak)';
        this._pushFeed(`💔 ${target.name} suya gömüldü!${heartsTxt}`, 'sink');
      } else {
        this._pushFeed(`🌊 ${target.name} SUYA GÖMÜLDÜ! (${byText})`, 'sink');

        // 🛟 Takım arkadaşı hâlâ hayattaysa ve oyuncu bu tur henüz kurtarılmadıysa Kurtarma Şamandırası bırak!
        const aliveAlly = this.players.find(o => (o.alive || o.lives > 0) && o.team === target.team && o.id !== target.id);
        if (this.settings.rescue && aliveAlly && !target.rescuedOnce) {
          const bx = clamp(target.x, 70, WORLD_W - 70);
          const by = clamp(target.y, 70, WORLD_H - 70);
          this.rescueBuoys.push({
            id: this._nextEntityId++,
            playerId: target.id,
            name: target.name,
            team: target.team,
            role: target.role,
            x: bx,
            y: by,
            r: 76,
            progress: 0,
            duration: 3.0,
            life: 15.0,
            maxLife: 15.0
          });
          this._pushFeed(`🛟 ${target.name} için Kurtarma Şamandırası açıldı (15 sn)!`, 'info');
        }
      }
    }
  }

  step(dt) {
    if (this.phase === 'playing') this._recordLagHistory();
    this.matchTime += dt;

    if (this.phase === 'lobby') {
      this._stepLobby(dt);
      return;
    }

    if (this.phase === 'draft') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this.startRound();
      }
      return;
    }

    if (this.phase === 'intro') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        this._beginPlay();
      }
      return;
    }

    if (this.phase === 'round_end') {
      this.phaseTimer -= dt;
      // 🎬 İlk 0.95 sn: sinematik ağır çekim (0.22x) — patlamalar & batma animasyonu akmaya devam eder!
      const slowDt = dt * (this.phaseTimer > 4.25 ? 0.22 : 0.65);
      for (let i = this.pulses.length - 1; i >= 0; i--) {
        const pu = this.pulses[i];
        pu.life -= slowDt;
        const prog = 1 - Math.max(0, pu.life / pu.maxLife);
        pu.r = 12 + (pu.maxR - 12) * prog;
        if (pu.life <= 0) this.pulses.splice(i, 1);
      }
      for (let i = this.sinkEffects.length - 1; i >= 0; i--) {
        this.sinkEffects[i].life -= slowDt;
        if (this.sinkEffects[i].life <= 0) this.sinkEffects.splice(i, 1);
      }
      for (let i = this.floatTexts.length - 1; i >= 0; i--) {
        this.floatTexts[i].life -= slowDt;
        this.floatTexts[i].y -= slowDt * 26;
        if (this.floatTexts[i].life <= 0) this.floatTexts.splice(i, 1);
      }
      if (this.phaseTimer <= 0) {
        this._advanceAfterRound();
      }
      return;
    }

    if (this.phase !== 'playing') return;

    this.phaseTimer -= dt;

    // 🌪️ Son bölümde Dev Fırtına Çemberi daralır! (süreye göre dengeli: 14sn–40sn arası)
    const stormWindow = Math.min(40, Math.round((this.settings.roundDuration || ROUND_DURATION) * 0.30));
    if (this.settings.storm && !this.raid && this.phaseTimer <= stormWindow) {
      if (!this.storm.announced) {
        this.storm.announced = true;
        this.storm.active = true;
        this._pushFeed('🌪️ DEV FIRTINA BAŞLADI! Güvenli çember daralıyor!', 'firearm');
        this.onEvent({ type: 'sfx', name: 'round_start' });
      }
      const prog = clamp((stormWindow - this.phaseTimer) / stormWindow, 0, 1);
      this.storm.r = 980 - (980 - 255) * prog;
    }

    // Update feed TTL & announcement banner
    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }
    for (let i = this.pings.length - 1; i >= 0; i--) {
      this.pings[i].life -= dt;
      if (this.pings[i].life <= 0) this.pings.splice(i, 1);
    }
    for (const pl of this.players) {
      if (pl.pingCd > 0) pl.pingCd = Math.max(0, pl.pingCd - dt);
      if (pl.grappleVuln > 0) pl.grappleVuln = Math.max(0, pl.grappleVuln - dt);
    }

    // 💎 TUR ORTASI BÜYÜK HAZİNE SANDIĞI (Zorunlu Teamfight — Taç modu hariç!)
    const totalDur = this.settings.roundDuration || ROUND_DURATION;
    if (this.settings.mode !== 'crown' && this.settings.powerups !== false && !this.megaChestSpawned && this.phaseTimer <= totalDur * 0.56) {
      this.megaChestSpawned = true;
      let mx = WORLD_W / 2;
      let my = WORLD_H / 2;
      const mOffsets = [[0, 0], [0, -125], [0, 125], [-130, 0], [130, 0], [0, 185], [0, -185]];
      for (const [ox, oy] of mOffsets) {
        if (!this._hitsObstacle(mx + ox, my + oy, 38, this.currentMap)) {
          mx += ox; my += oy; break;
        }
      }
      this.megaChest = { x: mx, y: my, r: 74, progress: 0, duration: 2.5, team: null, contested: false };
      this._addPulse(mx, my, 170, 'flash', 'N');
      this.onEvent({ type: 'sfx', name: 'round_start' });
      this._triggerBanner('💎 BÜYÜK HAZİNE SANDIĞI!', `Merkezde açıldı! 2.5 sn tut: 🚀 ${FLIGHT.duration} SN UÇUŞ!`, '#ffd166');
      this._pushFeed(`💎 BÜYÜK HAZİNE SANDIĞI ORTADA! 2.5 sn tutan ${FLIGHT.duration} sn roketle uçar!`, 'firearm');
    }

    if (this.megaChest) {
      const mc = this.megaChest;
      const inside = this.players.filter(p => p.alive && !p.submerged && dist(p.x, p.y, mc.x, mc.y) <= mc.r);
      const uniqueTeams = new Set(inside.map(p => this.isSoloMode() ? p.id : p.team));
      if (uniqueTeams.size === 1) {
        const capper = inside[0];
        const capKey = this.isSoloMode() ? capper.id : capper.team;
        mc.contested = false;
        if (mc.team && mc.team !== capKey) {
          mc.progress = Math.max(0, mc.progress - dt * 1.4);
          if (mc.progress <= 0) mc.team = capKey;
        } else {
          mc.team = capKey;
          mc.progress = Math.min(mc.duration, mc.progress + dt);
          if (mc.progress >= mc.duration) {
            const winners = this.isSoloMode()
              ? [capper]
              : this.players.filter(p => p.alive && p.team === capper.team);
            // 🚀 Sandığı açan uçar; takım arkadaşları (ve uçan da) tam cephane alır
            for (const w of winners) {
              for (const it of w.items) {
                if (it.usesLeft < it.maxUses || it.cd > 0) {
                  it.usesLeft = it.maxUses;
                  it.cd = 0;
                }
              }
              if (w.id !== capper.id) {
                this._addPulse(w.x, w.y, 110, 'heal', w.team);
                this._addFloatText(w.x, w.y - 36, '💎 TAM CEPHANE!', '#ffd166');
              }
            }
            this._startFlight(capper);
            this._addPulse(mc.x, mc.y, 185, 'boom', capper.team);
            this.onEvent({ type: 'sfx', name: 'boost' });
            this._triggerBanner('🚀 HAZİNE KAPILDI!', `${capper.name} ${FLIGHT.duration} sn uçuyor — dal ve kaç!`, '#ffd166');
            this._pushFeed(`🚀 ${capper.name} Büyük Hazine Sandığını açtı ve havalandı! (${FLIGHT.duration} sn uçuş)`, 'firearm');
            this.megaChest = null;
          }
        }
      } else if (uniqueTeams.size > 1) {
        mc.contested = true;
      } else {
        mc.contested = false;
        mc.progress = Math.max(0, mc.progress - dt * 0.35);
      }
    }
    for (let i = this.feed.length - 1; i >= 0; i--) {
      this.feed[i].ttl -= dt;
      if (this.feed[i].ttl <= 0) this.feed.splice(i, 1);
    }

    // Update zones (ink clouds, flares, gravity, kelp & lava geyser warnings!)
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i];
      z.life -= dt;
      if (z.life <= 0) {
        this.zones.splice(i, 1);
        if (z.kind === 'geyser_warn') {
          this._eruptGeyser(z);
        } else if (z.kind === 'lightning_warn') {
          this._strikeLightning(z);
        }
      }
    }

    // 🗺️ HARİTA ÖZEL CANLI MEKANİKLERİ!
    const curMap = this.currentMap;
    // 1) 🗼 Dönen Deniz Feneri (Korsan Enkazı & Hayalet Sis)
    if (curMap.lighthouse) {
      const lh = curMap.lighthouse;
      this.lighthouseAngle = (this.lighthouseAngle + lh.speed * dt) % (Math.PI * 2);
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = dist(lh.x, lh.y, p.x, p.y);
        if (d <= lh.range) {
          let diff = Math.abs(angleBetween(lh.x, lh.y, p.x, p.y) - this.lighthouseAngle) % (Math.PI * 2);
          if (diff > Math.PI) diff = Math.PI * 2 - diff;
          if (diff <= lh.halfAngle) {
            p.revealTimer = Math.max(p.revealTimer, 1.0);
            p.inFog = false;
          }
        }
      }
    }
    // 2) 🌋 Su Altı Lav Gayzerleri (Volkanik Resif)
    if (curMap.geysers) {
      this.geyserTimer -= dt;
      if (this.geyserTimer <= 0) {
        this.geyserTimer = 6.4;
        const count = 2 + (Math.random() < 0.45 ? 1 : 0);
        for (let g = 0; g < count; g++) {
          for (let tries = 0; tries < 10; tries++) {
            const gx = 200 + Math.random() * (WORLD_W - 400);
            const gy = 170 + Math.random() * (WORLD_H - 340);
            if (!this._hitsObstacle(gx, gy, 55, curMap)) {
              this.zones.push({
                id: this._nextEntityId++,
                kind: 'geyser_warn',
                team: 'N',
                x: gx,
                y: gy,
                r: 68,
                life: 1.6,
                maxLife: 1.6
              });
              break;
            }
          }
        }
      }
    }

    // 3) 🌀 Girdap Gözü (döngü, gözdeki hasar)
    if (curMap.whirlpool && this.whirl) this._stepWhirl(dt, curMap);

    // 3) 🌬️ Bora rüzgârı & ⚡ şimşek (Fırtına Boğazı)
    if (curMap.gale) this._updateGale(dt, curMap);
    // 4) 🌗 Gelgit (Akıntı Koyu)
    if (curMap.tide) this._updateTide(dt, curMap);
    // 5) 🌫️ Sürüklenen hayalet sis (Hayalet Sis Denizi)
    if (curMap.fogDrift && this.fogs && this.fogs.length === curMap.fogs.length) {
      this.fogClock += dt;
      this._placeDriftFogs(curMap);
    }

    // 🐙 7. TUR OLAYI — KRAKEN UYANIŞI!
    if (this.roundEvent === 'kraken_uyanisi' && !this.kraken && this.krakenSpawnTimer > 0) {
      this.krakenSpawnTimer -= dt;
      if (this.krakenSpawnTimer <= 0) {
        let kx = WORLD_W / 2;
        let ky = WORLD_H / 2;
        const kOffsets = [[0, 0], [0, -125], [0, 125], [-125, 0], [125, 0], [0, 185]];
        for (const [ox, oy] of kOffsets) {
          if (!this._hitsObstacle(kx + ox, ky + oy, 46, curMap)) {
            kx += ox; ky += oy; break;
          }
        }
        this.kraken = {
          id: this._nextEntityId++,
          x: kx,
          y: ky,
          r: 44,
          hp: 260,
          maxHp: 260,
          slamCd: 2.0,
          inkCd: 3.2,
          warnTimer: 0,
          warnMax: 0.85,
          slamR: 150,
          enraged: false,
          aim: 0
        };
        this._addPulse(kx, ky, 185, 'boom', 'N');
        this.onEvent({ type: 'sfx', name: 'shot_heavy' });
        this._triggerBanner('🐙 KRAKEN UYANDI!', 'Son vuruş: TÜM Silahlar Dolar + 55 Kalkan + Hız!', '#d946ef');
        this._pushFeed('🐙 DEV KRAKEN UYANDI! Onu batıran takım TÜM silahlarını doldurur + 55 Kalkan + Hız alır!', 'firearm');
      }
    }
    if (this.kraken) {
      const k = this.kraken;
      // En yakın canlı oyuncuya dön ve hedef al
      let nearest = null;
      let nearestD = Infinity;
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = dist(k.x, k.y, p.x, p.y);
        if (d < nearestD) { nearestD = d; nearest = p; }
      }
      if (nearest) {
        const targetA = angleBetween(k.x, k.y, nearest.x, nearest.y);
        const diff = Math.atan2(Math.sin(targetA - (k.aim || 0)), Math.cos(targetA - (k.aim || 0)));
        k.aim = (k.aim || 0) + diff * Math.min(1, dt * 4.5);
      }

      // 🌀 %50 HP Altı Öfke Girdabı: Yakındaki gemileri merkeze doğru hafifçe çeker!
      if (k.enraged) {
        for (const p of this.players) {
          if (!p.alive) continue;
          const d = dist(k.x, k.y, p.x, p.y);
          if (d > k.r + p.r + 10 && d <= 245) {
            const a = angleBetween(p.x, p.y, k.x, k.y);
            const pull = (1 - d / 245) * 185 + 65;
            p.vx += Math.cos(a) * pull * dt * 3.1;
            p.vy += Math.sin(a) * pull * dt * 3.1;
          }
        }
      }

      if (k.warnTimer > 0) {
        k.warnTimer -= dt;
        if (k.warnTimer <= 0) {
          // 🐙 Dokunaç Şamarı!
          this._addPulse(k.x, k.y, k.slamR + 18, 'boom', 'N');
          this._addFloatText(k.x, k.y - 46, k.enraged ? '🔥 ÖFKE ŞAMARI!' : '🐙 ŞAMAR!', k.enraged ? '#fb7185' : '#e879f9');
          this.onEvent({ type: 'sfx', name: 'shot_heavy' });
          for (const p of this.players) {
            if (!p.alive) continue;
            const d = dist(k.x, k.y, p.x, p.y);
            if (d <= k.slamR + p.r) {
              if (p.submerged) this._surfacePlayer(p, true);
              const a = d > 1 ? angleBetween(k.x, k.y, p.x, p.y) : Math.random() * Math.PI * 2;
              this._applyDamage(p, k.enraged ? 30 : 24, null, Math.cos(a) * 460, Math.sin(a) * 460, 'Kraken');
            }
          }
          k.slamCd = k.enraged ? 2.0 : 2.6;
        }
      } else {
        k.slamCd -= dt;
        k.inkCd = (k.inkCd ?? 3.0) - dt;
        if (k.slamCd <= 0 && nearest && nearestD <= k.slamR + 28) {
          k.warnMax = k.enraged ? 0.68 : 0.85;
          k.warnTimer = k.warnMax;
        } else if (k.inkCd <= 0 && nearest && !nearest.submerged && nearestD > 115 && nearestD <= 390) {
          // 🟣 Menzilli Kraken Mürekkep Topu (uzaktan bedava kesilemesin!)
          k.inkCd = k.enraged ? 2.5 : 3.7;
          const a = angleBetween(k.x, k.y, nearest.x, nearest.y);
          const spd = k.enraged ? 430 : 370;
          this.projectiles.push({
            id: this._nextEntityId++,
            ownerId: null,
            team: 'K',
            kind: 'cannon',
            x: k.x + Math.cos(a) * (k.r + 6),
            y: k.y + Math.sin(a) * (k.r + 6),
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            r: 10,
            damage: k.enraged ? 22 : 18,
            knockback: 180,
            slowDur: 1.5,
            slowFactor: 0.55,
            maxDist: 420,
            traveled: 0,
            bouncesLeft: 0,
            color: '#e879f9',
            firearm: false
          });
          this._addPulse(k.x + Math.cos(a) * k.r, k.y + Math.sin(a) * k.r, 56, 'splash', 'N');
          this.onEvent({ type: 'sfx', name: 'splash' });
        }
      }
      // Oyuncular Kraken gövdesinin içine girmesin
      for (const p of this.players) {
        if (!p.alive) continue;
        const d = dist(k.x, k.y, p.x, p.y);
        const minD = k.r + p.r;
        if (d > 0.01 && d < minD) {
          p.x = k.x + ((p.x - k.x) / d) * minD;
          p.y = k.y + ((p.y - k.y) / d) * minD;
        }
      }

      // 🐙 HARİTA KENARINDAN ÇIKAN DEV TENTAKÜLLER (Kenara sinmeyi kırar & merkeze savurur!)
      this.edgeTentTimer -= dt;
      if (this.edgeTentTimer <= 0) {
        this.edgeTentTimer = k.enraged ? 3.8 : 5.2;
        const want = k.enraged ? 3 : 2;
        const minTopY = curMap.beach ? curMap.beach.sandY + 26 : 16;
        const edgePlayers = this.players.filter(pl =>
          pl.alive && (pl.x < 250 || pl.x > WORLD_W - 250 || pl.y < minTopY + 230 || pl.y > WORLD_H - 250)
        );
        for (let s = 0; s < want; s++) {
          if (this.edgeTentacles.length >= 4) break;
          let tx, ty, nx, ny;
          const targetP = edgePlayers[s];
          if (targetP && Math.random() < 0.72) {
            const dLeft = targetP.x;
            const dRight = WORLD_W - targetP.x;
            const dTop = curMap.beach ? 9999 : targetP.y;
            const dBot = WORLD_H - targetP.y;
            const m = Math.min(dLeft, dRight, dTop, dBot);
            if (m === dLeft) { tx = 14; ty = clamp(targetP.y, minTopY + 90, WORLD_H - 90); nx = 1; ny = 0; }
            else if (m === dRight) { tx = WORLD_W - 14; ty = clamp(targetP.y, minTopY + 90, WORLD_H - 90); nx = -1; ny = 0; }
            else if (m === dTop) { tx = clamp(targetP.x, 120, WORLD_W - 120); ty = 14; nx = 0; ny = 1; }
            else { tx = clamp(targetP.x, 120, WORLD_W - 120); ty = WORLD_H - 14; nx = 0; ny = -1; }
          } else {
            const sides = curMap.beach ? [0, 1, 3] : [0, 1, 2, 3];
            const side = sides[Math.floor(Math.random() * sides.length)];
            if (side === 0) { tx = 14; ty = minTopY + 90 + Math.random() * (WORLD_H - minTopY - 180); nx = 1; ny = 0; }
            else if (side === 1) { tx = WORLD_W - 14; ty = minTopY + 90 + Math.random() * (WORLD_H - minTopY - 180); nx = -1; ny = 0; }
            else if (side === 2) { tx = 140 + Math.random() * (WORLD_W - 280); ty = 14; nx = 0; ny = 1; }
            else { tx = 140 + Math.random() * (WORLD_W - 280); ty = WORLD_H - 14; nx = 0; ny = -1; }
          }
          if (this.edgeTentacles.some(et => dist(et.x, et.y, tx, ty) < 250)) continue;
          this.edgeTentacles.push({
            id: this._nextEntityId++,
            x: tx,
            y: ty,
            nx,
            ny,
            angle: Math.atan2(ny, nx),
            r: 92,
            phase: 'warn',
            timer: 1.1,
            maxTimer: 1.1
          });
        }
      }
    }
    for (let i = this.edgeTentacles.length - 1; i >= 0; i--) {
      const et = this.edgeTentacles[i];
      et.timer -= dt;
      if (et.phase === 'warn' && et.timer <= 0) {
        et.phase = 'slam';
        et.timer = 0.85;
        et.maxTimer = 0.85;
        const ix = et.x + et.nx * 74;
        const iy = et.y + et.ny * 74;
        this._addPulse(ix, iy, et.r + 16, 'boom', 'N');
        this.onEvent({ type: 'sfx', name: 'splash' });
        const dmg = this.kraken?.enraged ? 22 : 18;
        for (const p of this.players) {
          if (!p.alive) continue;
          if (dist(ix, iy, p.x, p.y) <= et.r + p.r) {
            if (p.submerged) this._surfacePlayer(p, true);
            this._applyDamage(p, dmg, null, et.nx * 490, et.ny * 490, 'Kraken Tentakülü');
            this._addFloatText(p.x, p.y - 34, '🐙 KENARDAN ŞAMAR!', '#e879f9');
          }
        }
      } else if (et.phase === 'slam' && et.timer <= 0) {
        this.edgeTentacles.splice(i, 1);
      }
    }

    // 🌊 TSUNAMİ (8. TUR OLAYI — DEV GELGİT SU DUVARI!)
    if (this.roundEvent === 'tsunami') {
      this._updateTsunami(dt, this.currentMap);
    }

    // 💰 SANDIK BASKINI SİMÜLASYONU
    if (this.raid && this._stepRaid(dt)) return;

    // 👑 ALTIN TAÇ MODU SİMÜLASYONU
    if (this.crown) {
      if (this.crown.dropGrace > 0) this.crown.dropGrace = Math.max(0, this.crown.dropGrace - dt);
      if (this.crown.holderId) {
        const holder = this.players.find(pl => pl.id === this.crown.holderId);
        if (!holder || !holder.alive) {
          this.crown.holderId = null;
        } else {
          this.crown.x = holder.x;
          this.crown.y = holder.y;
          holder.revealTimer = Math.max(holder.revealTimer, 0.4);
          if (holder.submerged) this._surfacePlayer(holder, true);
          this.crownScores[holder.id] = Math.min(100, (this.crownScores[holder.id] || 0) + 5.5 * dt);
          if (this.crownScores[holder.id] >= 100) {
            this.ffaScores[holder.id] = (this.ffaScores[holder.id] || 0) + 1;
            this._endRound('crown', holder.id, `👑 ${holder.name} 100 Altın Taç puanına ulaştı!`, holder.name);
            return;
          }
        }
      } else if (this.crown.dropGrace <= 0) {
        for (const p of this.players) {
          if (!p.alive || p.submerged) continue;
          if (dist(p.x, p.y, this.crown.x, this.crown.y) <= p.r + 24) {
            this.crown.holderId = p.id;
            this._addPulse(p.x, p.y, 130, 'heal', p.team);
            this._addFloatText(p.x, p.y - 34, '👑 ALTIN TACI KAPTI!', '#ffd166');
            this._triggerBanner('👑 TAÇ KAPILDI!', `${p.name} Altın Tacı aldı — 100 puana koşuyor!`, '#ffd166');
            this._pushFeed(`👑 ${p.name} Altın Tacı kaptı!`, 'firearm');
            this.onEvent({ type: 'sfx', name: 'boost' });
            break;
          }
        }
      }
    }

    // Update pulses & melee swings
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const pu = this.pulses[i];
      pu.life -= dt;
      const prog = 1 - Math.max(0, pu.life / pu.maxLife);
      pu.r = 12 + (pu.maxR - 12) * prog;
      if (pu.life <= 0) this.pulses.splice(i, 1);
    }
    for (let i = this.meleeSwings.length - 1; i >= 0; i--) {
      this.meleeSwings[i].life -= dt;
      if (this.meleeSwings[i].life <= 0) this.meleeSwings.splice(i, 1);
    }

    // Update sink effects & float texts
    for (let i = this.sinkEffects.length - 1; i >= 0; i--) {
      this.sinkEffects[i].life -= dt;
      if (this.sinkEffects[i].life <= 0) this.sinkEffects.splice(i, 1);
    }
    for (let i = this.floatTexts.length - 1; i >= 0; i--) {
      this.floatTexts[i].life -= dt;
      this.floatTexts[i].y -= dt * 26;
      if (this.floatTexts[i].life <= 0) this.floatTexts.splice(i, 1);
    }

    // Spawn & collect Sea Power-Ups!
    if (this.settings.powerups) {
      this.powerupSpawnTimer -= dt;
      if (this.powerupSpawnTimer <= 0) {
        this.powerupSpawnTimer = this.roundEvent === 'hazine_firtinasi' ? 4.8 : 9.0;
        this._spawnPowerup();
      }
    }
    for (let i = this.powerups.length - 1; i >= 0; i--) {
      const pu = this.powerups[i];
      pu.life -= dt;
      let pickedBy = null;
      for (const p of this.players) {
        if (!p.alive) continue;
        if (dist(p.x, p.y, pu.x, pu.y) <= p.r + pu.r + 4) {
          pickedBy = p;
          break;
        }
      }
      if (pickedBy) {
        this._grantPowerup(pickedBy, pu);
        this.powerups.splice(i, 1);
      } else if (pu.life <= 0) {
        this.powerups.splice(i, 1);
      }
    }

    // Update Rescue Buoys (Takım Arkadaşını Sudan Kurtarma!)
    for (let i = this.rescueBuoys.length - 1; i >= 0; i--) {
      const rb = this.rescueBuoys[i];
      rb.life -= dt;
      const fallen = this.players.find(p => p.id === rb.playerId);
      const rescuer = this.players.find(p => p.alive && p.team === rb.team && p.id !== rb.playerId);

      if (!fallen || fallen.alive || !rescuer || rb.life <= 0) {
        this.rescueBuoys.splice(i, 1);
        continue;
      }

      const d = dist(rescuer.x, rescuer.y, rb.x, rb.y);
      if (d <= rb.r && rescuer.stunTimer <= 0) {
        rb.progress = Math.min(rb.duration, rb.progress + dt);
        // Kurtarma sürerken süre donar ki son saniye heyecanı bozulmasın!
        rb.life = Math.min(rb.maxLife, rb.life + dt * 0.65);
        if (rb.progress >= rb.duration) {
          // KURTARMA TAMAMLANDI!
          const rStat = this._stat(rescuer.id);
          if (rStat) rStat.rescues += 1;
          fallen.alive = true;
          fallen.lives = Math.max(1, fallen.lives);
          fallen.submerged = false;
          fallen.diveTime = 0;
          fallen.diveCd = 0;
          fallen.rescuedOnce = true;
          fallen.breath = fallen.maxBreath;
          fallen.breathRegenDelay = 0;
          fallen.hp = Math.round(fallen.maxHp * 0.55);
          fallen.shield = 30;
          fallen.shieldTimer = 3.0;
          fallen.x = rb.x;
          fallen.y = rb.y;
          fallen.vx = 0;
          fallen.vy = 0;
          fallen.stunTimer = 0;
          fallen.rootTimer = 0;
          fallen.slowTimer = 0;
          fallen.blindTimer = 0;
          this._addPulse(rb.x, rb.y, 145, 'heal', rb.team);
          this._addFloatText(rb.x, rb.y - 28, `🛟 ${fallen.name} KURTARILDI!`, '#06d6a0');
          this._pushFeed(`🛟 ${rescuer.name}, ${fallen.name}'i sudan kurtardı!`, 'sink');
          {
            const foeNear = this.players.some(o => o.alive && o.team !== rb.team && dist(o.x, o.y, rb.x, rb.y) < 300);
            this._noteMoment(rescuer, 'rescue', foeNear ? 190 : 130, foeNear ? '🛟 ATEŞ ALTINDA KURTARMA' : '🛟 KURTARMA', `${rescuer.name}, ${fallen.name}'i sudan çekti`);
          }
          this.onEvent({ type: 'sfx', name: 'boost' });
          this.rescueBuoys.splice(i, 1);
        }
      } else {
        rb.progress = Math.max(0, rb.progress - dt * 0.75);
      }
    }

    // Update decoys
    const map = this.currentMap;
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      d.life -= dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.x < 30 || d.x > WORLD_W - 30) d.vx *= -1;
      if (d.y < 30 || d.y > WORLD_H - 30) d.vy *= -1;
      d.aim = Math.atan2(d.vy, d.vx);
      this._resolveObstacleCollision(d, 18, map, true);
      if (d.life <= 0) this.decoys.splice(i, 1);
    }

    // Update players
    for (const p of this.players) {
      if (!p.alive) {
        if (p.sinkingAnim > 0) p.sinkingAnim = Math.max(0, p.sinkingAnim - dt * 0.65);
        // ❤️ Mario Kalp Yeniden Doğma Sayacı!
        if (p.lives > 0 && p.respawnTimer > 0) {
          p.respawnTimer -= dt;
          if (p.respawnTimer <= 0) {
            this._respawnPlayer(p, map);
          }
        }
        continue;
      }

      // Tick cooldowns & statuses
      p.spaceCd = Math.max(0, p.spaceCd - dt);
      p.diveCd = Math.max(0, p.diveCd - dt);
      p.emoteCd = Math.max(0, p.emoteCd - dt);
      if (p.emoteTimer > 0) {
        p.emoteTimer = Math.max(0, p.emoteTimer - dt);
        if (p.emoteTimer <= 0) p.emote = null;
      }
      p.dashTimer = Math.max(0, p.dashTimer - dt);
      p.ramActive = Math.max(0, p.ramActive - dt);
      p.shieldTimer = Math.max(0, p.shieldTimer - dt);
      if (p.shieldTimer <= 0) p.shield = 0;
      p.mirrorTimer = Math.max(0, p.mirrorTimer - dt);
      if (p.kelpTimer > 0) {
        p.kelpTimer = Math.max(0, p.kelpTimer - dt);
        p.kelpDropCd -= dt;
        if (p.kelpDropCd <= 0) {
          p.kelpDropCd = 0.28;
          this.zones.push({
            id: this._nextEntityId++,
            kind: 'kelp',
            team: p.team,
            x: p.x,
            y: p.y,
            r: 42,
            life: 4.5,
            maxLife: 4.5
          });
        }
      }

      // 🤿 Su altı nefes tüketimi vs 🫁 Yüzeyde nefes yenilenmesi!
      const pSk = p.sk || this._computeSkillBonuses([]);
      if (p.submerged) {
        p.diveTime += dt;
        const evDrain = this.roundEvent === 'derin_deniz' ? 0.5 : 1.0;
        const arcticDrain = map.arctic ? 1.3 : 1.0; // ❄️ Buzul Boğazı: buz gibi suda %30 hızlı nefes tüketimi!
        p.breath = Math.max(0, p.breath - (22 * pSk.breathDrainMult * evDrain * arcticDrain) * dt);
        if (map.arctic) {
          p.coldSteamCd = (p.coldSteamCd || 0) - dt;
          if (p.coldSteamCd <= 0) {
            p.coldSteamCd = 0.85;
            this._addPulse(p.x, p.y, 44, 'splash', 'N');
          }
        }
        p.breathRegenDelay = Math.max(1.2, 2.2 - pSk.regenDelayReduce * 0.5);
        if (p.breath <= 0) {
          this._addFloatText(p.x, p.y - 30, '🫁 NEFES BİTTİ!', '#38bdf8');
          this._surfacePlayer(p, true);
        }
      } else if (p.breathRegenDelay > 0) {
        p.breathRegenDelay = Math.max(0, p.breathRegenDelay - dt);
      } else if (p.breath < p.maxBreath) {
        p.breath = Math.min(p.maxBreath, p.breath + (20 * pSk.regenSpeedMult) * dt);
      }
      p.speedBoost = Math.max(0, p.speedBoost - dt);
      if (p.speedBoost <= 0) p.speedMult = 1;
      p.stealthBoost = Math.max(0, p.stealthBoost - dt);
      p.slowTimer = Math.max(0, p.slowTimer - dt);
      if (p.slowTimer <= 0) p.slowFactor = 1;
      p.rootTimer = Math.max(0, p.rootTimer - dt);
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.blindTimer = Math.max(0, p.blindTimer - dt);
      p.revealTimer = Math.max(0, p.revealTimer - dt);
      for (const it of p.items) {
        it.cd = Math.max(0, it.cd - dt);
      }

      // Check fog & ink
      p.inFog = this._fogsOf(map).some(f => dist(p.x, p.y, f.x, f.y) <= f.r - 6);
      p.inInk = this.zones.some(z => z.kind === 'ink' && dist(p.x, p.y, z.x, z.y) <= z.r - 6);
      // Flare dispels fog hiding!
      const inFlare = this.zones.some(z => z.kind === 'flare' && dist(p.x, p.y, z.x, z.y) <= z.r);
      if (inFlare) {
        p.inFog = false;
        p.revealTimer = Math.max(p.revealTimer, 0.35);
      }

      // Bot AI
      if (p.isBot) {
        this._stepBot(p, dt, map);
        if (this.whirl && map.whirlpool) this._botWhirlEscape(p, map);
      }

      const inp = this._tickInput(p.id, dt) || { mx: 0, my: 0, aim: p.aim };
      const ch = CHAR_MAP[p.charId] || CHARACTERS[0];

      if (p.stunTimer <= 0 && !p.isBot) {
        p.aim = inp.aim;
      }

      // 🚀 Uçan oyuncu: yüzme fiziği, akıntı, kara/buz, ram yok
      if (p.flyTimer > 0) {
        this._stepFlyer(p, inp, dt, map, ch);
        continue;
      }

      // Desired velocity
      let mx = inp.mx;
      let my = inp.my;
      const mlen = Math.hypot(mx, my);
      if (mlen > 1) {
        mx /= mlen;
        my /= mlen;
      }

      // 🧊 Buzul Boğazı buz tabakası & 🏝️ Amfibi kara/iskele kontrolü!
      const wasOnLand = Boolean(p.onLand);
      p.onIce = Boolean(map.iceSheets && map.iceSheets.some(sh => dist(p.x, p.y, sh.x, sh.y) <= sh.r));
      p.onLand = this._isOnLand(p.x, p.y, map);
      if (wasOnLand && !p.onLand) {
        this._addPulse(p.x, p.y, 44, 'splash', p.team);
      }

      const evSpd = this.roundEvent === 'kasirga_hizi' ? 1.2 : 1.0;
      let maxSpd = ch.speed * p.speedMult * p.slowFactor * pSk.speedMult * evSpd;
      if (p.onIce && !p.submerged) maxSpd *= 1.28; // ⛸️ Kaygan buz tabakasında ekstra kayış hızı!
      if (p.onLand && !p.submerged) maxSpd *= 1.12; // 🏃 Karada/iskelede daha çevik koşu!
      if (p.role === 'hunter') maxSpd *= 1.03; // Hafif avcı takip hızı avantajı
      if (this.crown && this.crown.holderId === p.id) maxSpd *= 0.87; // 👑 Taç taşıyıcısı %13 yavaşlar
      if (this.raid && this.raid.carriers[p.id]) maxSpd *= RAID.carrySlow; // 💰 Altın taşıyıcısı %12 yavaşlar
      if (p.submerged) maxSpd *= 0.66 * pSk.subSpeedBonus; // Su altında yavaş gizlenme ve pusu hızı
      // Üst üste binen hız bonusları tekneyi kontrolsüz roket yapmasın (maks baz hızın %162'si)
      maxSpd = Math.min(maxSpd, ch.speed * 1.62);
      if (p.rootTimer > 0 || p.stunTimer > 0) maxSpd = 0;
      p.moveSpd = maxSpd;

      // Smooth sea-gliding physics (su üstünde kayma + buzda drift + karada keskin koşu tutuşu!)
      if (p.ramActive <= 0 && p.dashTimer <= 0) {
        const accel = (p.onIce && !p.submerged)
          ? 2.35
          : (p.onLand && !p.submerged)
            ? 13.5
            : (ch.turnBonus ? 11.5 : 8.5);
        const targetVx = mx * maxSpd;
        const targetVy = my * maxSpd;
        p.vx += (targetVx - p.vx) * Math.min(1, accel * dt);
        p.vy += (targetVy - p.vy) * Math.min(1, accel * dt);
      } else {
        // Friction during dash/ram
        p.vx *= Math.pow(0.18, dt);
        p.vy *= Math.pow(0.18, dt);
      }

      // 🌪️ Çekim Bombası & 🌿 Yosun İzi bölge etkileri!
      for (const z of this.zones) {
        if (z.kind === 'gravity' && z.team !== p.team) {
          const dz = dist(p.x, p.y, z.x, z.y);
          if (dz < z.r && dz > 8) {
            const a = angleBetween(p.x, p.y, z.x, z.y);
            const pull = (1 - dz / z.r) * 360 + 110;
            p.vx += Math.cos(a) * pull * dt * 4.2;
            p.vy += Math.sin(a) * pull * dt * 4.2;
          }
        } else if (z.kind === 'kelp' && z.team !== p.team) {
          if (dist(p.x, p.y, z.x, z.y) <= z.r + p.r * 0.4) {
            p.slowTimer = Math.max(p.slowTimer, 0.45);
            p.slowFactor = Math.min(p.slowFactor, 0.4);
          }
        }
      }

      // 🌊 Turbo Deniz Akıntıları (Yönlü Hız Koridorları — hasarsız saf hız taktiği!)
      p.inCurrent = false;
      for (const cur of this._currentsOf(map)) {
        if (p.x >= cur.x && p.x <= cur.x + cur.w && p.y >= cur.y && p.y <= cur.y + cur.h) {
          const dot = mx * cur.dirX + my * cur.dirY;
          if (dot >= -0.15) {
            // Akıntıyla aynı yönde veya nötr: turbo hızlanma!
            p.inCurrent = true;
            const bonus = ch.currentBonus ? 1.25 : 1.0;
            const push = maxSpd * (cur.boost - 1.0) * bonus;
            p.vx += (cur.dirX * push) * Math.min(1, 10 * dt);
            p.vy += (cur.dirY * push) * Math.min(1, 10 * dt);
          } else if (!ch.currentBonus) {
            // Ters yönde hafif direnç (Dalga Binicisi etkilenmez, hasar yok!)
            p.vx += cur.dirX * 55 * dt * 6;
            p.vy += cur.dirY * 55 * dt * 6;
          }
        }
      }

      // 🌬️ Bora: su üstündeki tekneyi rüzgâr yönüne sürükler (dalan ve karadaki etkilenmez)
      if (this.gale && this.gale.state === 'blow' && !p.submerged && !p.onLand) {
        p.vx += this.gale.dx * map.gale.push * dt;
        p.vy += this.gale.dy * map.gale.push * dt;
      }

      // 🌀 Girdap: içe çekim + teğet sürüklenme (dalan tekne daha az etkilenir)
      p.inWhirl = false;
      if (this.whirl && map.whirlpool && !p.onLand) {
        const wa = whirlAccel(map.whirlpool, this.whirl, p.x, p.y, p.submerged);
        if (wa.g > 0) {
          p.inWhirl = true;
          p.vx += wa.ax * dt;
          p.vy += wa.ay * dt;
        }
      }

      // Integrate position (Mercan Plajı kumsalı artık tamamen yürünebilir!)
      const minY = p.r + 12;
      p.x = clamp(p.x + p.vx * dt, p.r + 12, WORLD_W - p.r - 12);
      p.y = clamp(p.y + p.vy * dt, minY, WORLD_H - p.r - 12);
      this._resolveObstacleCollision(p, p.r, map, false);
      // Engel çözümü sonrası kumsala / sınır dışına taşmayı engelle!
      p.x = clamp(p.x, p.r + 12, WORLD_W - p.r - 12);
      p.y = clamp(p.y, minY, WORLD_H - p.r - 12);

      // 🏖️ Mercan Plajı: Sığ su şeridinde dalış yapılamaz (dalıştaysa yüzeye çıkar!)
      p.inShallow = Boolean(map.beach && p.y < map.beach.shallowY);
      p.onIce = Boolean(map.iceSheets && map.iceSheets.some(sh => dist(p.x, p.y, sh.x, sh.y) <= sh.r));
      p.onLand = this._isOnLand(p.x, p.y, map);
      if (p.inShallow && p.submerged) {
        this._addFloatText(p.x, p.y - 28, '🏖️ SIĞ SU!', '#ffd166');
        this._surfacePlayer(p, true);
      } else if (p.onIce && p.submerged) {
        this._addFloatText(p.x, p.y - 28, '🧊 BUZ TABAKASI!', '#7dd3fc');
        this._surfacePlayer(p, true);
      } else if (p.onLand && p.submerged) {
        this._addFloatText(p.x, p.y - 28, '🏝️ KARAYA ÇIKTI!', '#fde68a');
        this._surfacePlayer(p, true);
      }

      // Fırtına çemberi dışı hasarı!
      p.inStorm = false;
      if (this.storm.active) {
        const dStorm = dist(p.x, p.y, this.storm.cx, this.storm.cy);
        if (dStorm > this.storm.r) {
          p.inStorm = true;
          this._applyDamage(p, 18 * dt, null, 0, 0, 'Dev Fırtına');
          if (!p.alive) continue;
        }
      }

      // Wake / sound ripple when moving fast (su altındayken köpük izi bırakmaz!)
      const spd = Math.hypot(p.vx, p.vy);
      if (spd > 130 && p.stealthBoost <= 0 && !p.submerged && !p.onLand) {
        p.wakeTimer -= dt;
        if (p.wakeTimer <= 0) {
          p.wakeTimer = 0.65;
          const wakeR = 145 * (ch.wakeMult || 1);
          if (wakeR > 75) {
            this._addPulse(p.x, p.y, wakeR, 'wake', p.team);
          }
        }
      }

      // Hunter & FFA Ram (Suya Bastırma) collision check
      if ((p.role === 'hunter' || p.role === 'ffa') && p.ramActive > 0) {
        if (this.kraken && !p.ramHitIds.has('kraken') && dist(p.x, p.y, this.kraken.x, this.kraken.y) <= p.r + this.kraken.r + 16) {
          p.ramHitIds.add('kraken');
          this._damageKraken(46, p.id);
        }
        // 🪵 SPACE darbesiyle kırılabilir barikatları parçala!
        for (let bi = this.breakables.length - 1; bi >= 0; bi--) {
          const br = this.breakables[bi];
          const bKey = `br_${br.id}`;
          if (!p.ramHitIds.has(bKey) && dist(p.x, p.y, br.x, br.y) <= p.r + br.r + 14) {
            p.ramHitIds.add(bKey);
            this._damageBreakable(br, 42);
          }
        }
        for (const other of this.players) {
          if (!other.alive || other.submerged || other.flyTimer > 0 || other.team === p.team || p.ramHitIds.has(other.id)) continue;
          if (dist(p.x, p.y, other.x, other.y) <= p.r + other.r + 14) {
            p.ramHitIds.add(other.id);
            const pushA = angleBetween(p.x, p.y, other.x, other.y);
            const comboRamBonus = (p.combo?.id === 'firtina_kapani' && p.speedBoost > 0) ? 12 : 0;
            const dmg = (p.speedBoost > 0 ? 52 : 42) + comboRamBonus;
            const kb = p.speedBoost > 0 ? 450 : 360;
            if (comboRamBonus > 0) {
              this._addFloatText(other.x, other.y - 34, '⚡ +12 KOMBO DARBE!', '#ffd166');
            }
            this._applyDamage(other, dmg, p.id, Math.cos(pushA) * kb, Math.sin(pushA) * kb, 'Suya Bastırma');
            other.slowTimer = Math.max(other.slowTimer, 0.8);
            other.slowFactor = Math.min(other.slowFactor, 0.65);
          }
        }
      }
    }

    // Player-to-player soft bump separation
    for (let i = 0; i < this.players.length; i++) {
      const a = this.players[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.players.length; j++) {
        const b = this.players[j];
        if (!b.alive) continue;
        if (a.flyTimer > 0 || b.flyTimer > 0) continue; // havadaki ile çarpışma yok
        const d = dist(a.x, a.y, b.x, b.y);
        const minD = a.r + b.r;
        if (d > 0.01 && d < minD) {
          const ov = (minD - d) * 0.5;
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          a.x -= nx * ov;
          a.y -= ny * ov;
          b.x += nx * ov;
          b.y += ny * ov;
          const sepMinY = map.beach ? map.beach.sandY + a.r + 2 : a.r + 12;
          a.x = clamp(a.x, a.r + 12, WORLD_W - a.r - 12);
          a.y = clamp(a.y, sepMinY, WORLD_H - a.r - 12);
          b.x = clamp(b.x, b.r + 12, WORLD_W - b.r - 12);
          b.y = clamp(b.y, sepMinY, WORLD_H - b.r - 12);
        }
      }
    }

    // 🧨 Update Pushable & Chain-Exploding Sea Powder Barrels!
    if (this.settings.barrels) {
      this.barrelSpawnTimer -= dt;
      if (this.barrelSpawnTimer <= 0) {
        this.barrelSpawnTimer = this.roundEvent === 'barut_yagmuru' ? 10.0 : 22.0;
        this._spawnOneBarrel();
      }
    }
    for (let i = this.barrels.length - 1; i >= 0; i--) {
      const b = this.barrels[i];
      if (b.fuse > 0) {
        b.fuse -= dt;
        if (b.fuse <= 0) {
          this._detonateBarrel(b, b.lastTouchId, b.lastTouchTeam);
          continue;
        }
      }
      // Drift with Turbo Sea Currents!
      for (const cur of this._currentsOf(map)) {
        if (b.x >= cur.x && b.x <= cur.x + cur.w && b.y >= cur.y && b.y <= cur.y + cur.h) {
          b.vx += cur.dirX * 360 * dt;
          b.vy += cur.dirY * 360 * dt;
        }
      }
      // 🌀 Fıçılar girdapta döner; gözüne düşen fıçının fitili yanar (son dokunana yazılır)
      if (this.whirl && map.whirlpool) {
        const wa = whirlAccel(map.whirlpool, this.whirl, b.x, b.y);
        b.vx += wa.ax * dt * 1.6;
        b.vy += wa.ay * dt * 1.6;
        if (!(b.fuse > 0) && this.whirl.str > 0.5 && inWhirlEye(map.whirlpool, b.x, b.y)) {
          b.fuse = WHIRL.barrelFuse;
          this._addFloatText(b.x, b.y - 26, '🌀 GİRDAP YUTTU!', '#2dd4bf');
        }
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vx *= Math.pow(0.22, dt);
      b.vy *= Math.pow(0.22, dt);
      const minBY = map.beach ? map.beach.sandY + b.r + 4 : 30;
      if (b.x < 30 || b.x > WORLD_W - 30) { b.x = clamp(b.x, 30, WORLD_W - 30); b.vx *= -0.7; }
      if (b.y < minBY || b.y > WORLD_H - 30) { b.y = clamp(b.y, minBY, WORLD_H - 30); b.vy *= -0.7; }
      this._resolveObstacleCollision(b, b.r, map, true);

      // Player pushes / launches barrel with boat or SPACE ram!
      for (const p of this.players) {
        if (!p.alive || p.flyTimer > 0) continue;
        const d = dist(p.x, p.y, b.x, b.y);
        const minD = p.r + b.r;
        if (d > 0.01 && d < minD) {
          const nx = (b.x - p.x) / d;
          const ny = (b.y - p.y) / d;
          b.x = p.x + nx * (minD + 1);
          b.y = p.y + ny * (minD + 1);
          const launch = (p.ramActive > 0 || p.dashTimer > 0) ? 560 : Math.max(210, Math.hypot(p.vx, p.vy) * 1.35);
          b.vx = nx * launch;
          b.vy = ny * launch;
          b.lastTouchId = p.id;
          b.lastTouchTeam = p.team;
          if (p.ramActive > 0) {
            this.onEvent({ type: 'sfx', name: 'splash' });
          }
        }
      }
    }

    // Update traps (Anchor Trap & Sea Mine)
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const tr = this.traps[i];
      tr.life -= dt;
      if (tr.armTimer > 0) {
        tr.armTimer -= dt;
        continue;
      }
      let triggered = false;
      for (const p of this.players) {
        if (!p.alive || p.team === tr.team || p.flyTimer > 0) continue; // yerdeki tuzak havadakini tutmaz
        if (dist(tr.x, tr.y, p.x, p.y) <= tr.r + p.r * 0.55) {
          triggered = true;
          // Ağır Çapa ve Su Altı Mayını su altındakileri de yakalayıp yüzeye çıkarır!
          if (p.submerged) this._surfacePlayer(p, true);
          if (tr.kind === 'anchor') {
            p.rootTimer = Math.max(p.rootTimer, tr.rootDur);
            p.revealTimer = Math.max(p.revealTimer, 3.0);
            this._applyDamage(p, tr.damage, tr.ownerId, 0, 0, 'Ağır Çapa');
            this._addPulse(tr.x, tr.y, 120, 'splash', tr.team);
            this.onEvent({ type: 'sfx', name: 'trap' });
          } else if (tr.kind === 'mine') {
            const pushA = angleBetween(tr.x, tr.y, p.x, p.y);
            p.stunTimer = Math.max(p.stunTimer, tr.stunDur);
            this._applyDamage(p, tr.damage, tr.ownerId, Math.cos(pushA) * 380, Math.sin(pushA) * 380, 'Su Altı Mayını');
            this._addPulse(tr.x, tr.y, 145, 'flash', tr.team);
            this.onEvent({ type: 'sfx', name: 'shot_heavy' });
            // Mayın yakındaki barut fıçısını da tetikler!
            for (const b of this.barrels) {
              if (b.fuse <= 0 && dist(tr.x, tr.y, b.x, b.y) <= 135) {
                b.fuse = 0.14;
                b.lastTouchId = tr.ownerId;
                b.lastTouchTeam = tr.team;
              }
            }
          }
          break;
        }
      }
      if (triggered || tr.life <= 0) {
        this.traps.splice(i, 1);
      }
    }

    // Update projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      const stepX = pr.vx * dt;
      const stepY = pr.vy * dt;
      pr.x += stepX;
      pr.y += stepY;
      pr.traveled += Math.hypot(stepX, stepY);

      const minPY = map.beach ? map.beach.sandY : 10;
      let dead = pr.traveled >= pr.maxDist;

      // 🎱 SEKEN MERMİLER: Deniz sınırından veya kayadan/enkazdan 2 kez seker!
      if (!dead && (pr.x < 12 || pr.x > WORLD_W - 12 || pr.y < minPY || pr.y > WORLD_H - 12)) {
        if (pr.bouncesLeft > 0) {
          pr.bouncesLeft -= 1;
          if (pr.x < 12 || pr.x > WORLD_W - 12) { pr.vx = -pr.vx; pr.x = clamp(pr.x, 14, WORLD_W - 14); }
          if (pr.y < minPY || pr.y > WORLD_H - 12) { pr.vy = -pr.vy; pr.y = clamp(pr.y, minPY + 2, WORLD_H - 14); }
          pr.maxDist += 160;
          this._addPulse(pr.x, pr.y, 44, 'flash', pr.team);
          this.onEvent({ type: 'sfx', name: 'hit' });
        } else {
          dead = true;
        }
      }

      // 🐙 Kraken hit! (Kraken kendi mürekkep topunu vurmasın!)
      if (!dead && this.kraken && pr.team !== 'K' && dist(pr.x, pr.y, this.kraken.x, this.kraken.y) <= pr.r + this.kraken.r) {
        dead = true;
        this._damageKraken(Math.max(20, pr.damage || 28), pr.ownerId);
      }

      // 🪵 Breakable barricade hit -> damage & shatter! (uçuş mermileri üstünden geçer)
      if (!dead && !pr.ignoreObstacles) {
        for (let bi = this.breakables.length - 1; bi >= 0; bi--) {
          const br = this.breakables[bi];
          if (dist(pr.x, pr.y, br.x, br.y) <= pr.r + br.r) {
            dead = true;
            this._damageBreakable(br, Math.max(22, pr.damage || 28));
            break;
          }
        }
      }

      // Obstacle hit (🎱 Seken Mermiler olayı aktifse kayadan & enkazdan bilardo gibi sek!)
      if (!dead && !pr.ignoreObstacles) {
        const hitNorm = this._getObstacleBounceNormal(pr.x, pr.y, pr.r, map);
        if (hitNorm) {
          if (pr.bouncesLeft > 0) {
            pr.bouncesLeft -= 1;
            const dot = pr.vx * hitNorm.nx + pr.vy * hitNorm.ny;
            if (dot < 0) {
              pr.vx -= 2 * dot * hitNorm.nx;
              pr.vy -= 2 * dot * hitNorm.ny;
            }
            pr.x += hitNorm.nx * 8;
            pr.y += hitNorm.ny * 8;
            pr.maxDist += 180;
            this._addPulse(pr.x, pr.y, 48, 'flash', pr.team);
            this.onEvent({ type: 'sfx', name: 'hit' });
          } else {
            dead = true;
          }
        }
      }

      // 🧨 Powder barrel hit -> instant explosion!
      if (!dead) {
        for (const b of this.barrels) {
          if (dist(pr.x, pr.y, b.x, b.y) <= pr.r + b.r + 3) {
            dead = true;
            this._detonateBarrel(b, pr.ownerId, pr.team);
            break;
          }
        }
      }

      // Player hit (yüzey mermileri su altındakilerin üstünden geçer!)
      if (!dead) {
        // 🎯 Lag telafisi: misafirin mermisi rakibin misafir ekranındaki konumuna göre isabet eder
        const rewindMs = this._lagRewindMs(pr.ownerId, 'proj');
        for (const p of this.players) {
          if (!p.alive || p.submerged || p.team === pr.team) continue;
          const tp = rewindMs ? this._rewoundPos(p, rewindMs) : p;
          if (dist(pr.x, pr.y, tp.x, tp.y) <= pr.r + p.r) {
            // 🪞 AYNA KALKANI: Gelen mermiyi %100 engelleyip aynen GERİ SEKTİRİR!
            if (p.mirrorTimer > 0) {
              p.mirrorTimer = 0;
              pr.ownerId = p.id;
              pr.team = p.team;
              pr.vx = -pr.vx * 1.15;
              pr.vy = -pr.vy * 1.15;
              pr.traveled = 0;
              pr.color = '#e0f2fe';
              this._addPulse(p.x, p.y, 90, 'flash', p.team);
              this._addFloatText(p.x, p.y - 30, '🪞 YANSITILDI!', '#e0f2fe');
              this._pushFeed(`🪞 ${p.name} Ayna Kalkanı ile mermiyi geri sektirdi!`, 'firearm');
              this.onEvent({ type: 'sfx', name: 'flash' });
              break;
            }
            dead = true;
            const a = Math.atan2(pr.vy, pr.vx);
            let kx = Math.cos(a) * (pr.knockback || 0);
            let ky = Math.sin(a) * (pr.knockback || 0);
            if (pr.pullToOwner) {
              const owner = this.players.find(o => o.id === pr.ownerId);
              if (owner && owner.alive) {
                const pa = angleBetween(p.x, p.y, owner.x, owner.y);
                kx = Math.cos(pa) * 520;
                ky = Math.sin(pa) * 520;
              }
            }
            if (pr.slowDur) {
              p.slowTimer = Math.max(p.slowTimer, pr.slowDur);
              p.slowFactor = Math.min(p.slowFactor, pr.slowFactor || 0.45);
            }
            if (pr.stunDur) {
              p.stunTimer = Math.max(p.stunTimer, pr.stunDur);
            }
            if (pr.revealHitDur) {
              p.revealTimer = Math.max(p.revealTimer, pr.revealHitDur);
            }
            // 🔗 İKİLİ KOMBO HASAR & İŞARET BONUSLARI!
            const shooter = this.players.find(pl => pl.id === pr.ownerId);
            let finalDmg = pr.damage || 0;
            // 🚀 Uçuş mermisi: uzaklaştıkça hasar düşer
            if (pr.falloff && pr.traveled > FLIGHT.falloffStart) {
              const t = Math.min(1, (pr.traveled - FLIGHT.falloffStart) / Math.max(1, FLIGHT.range - FLIGHT.falloffStart));
              finalDmg *= 1 - (1 - FLIGHT.falloffMin) * t;
            }
            if (pr.kind === 'hook' && (shooter?.combo?.id === 'kanca_pompa' || shooter?.combo?.id === 'kanca_pala')) {
              p.grappleVuln = 2.5;
              this._addFloatText(p.x, p.y - 30, '🪝 KOMBO AÇILDI!', '#ffd166');
            }
            if (pr.itemId === 'blunderbuss' && shooter?.combo?.id === 'kanca_pompa' && (p.grappleVuln || 0) > 0) {
              finalDmg = Math.round(finalDmg * 1.15);
            }
            if (pr.itemId === 'harpoon_cannon' && shooter?.combo?.id === 'avci_kilidi' && p.revealTimer > 0) {
              finalDmg += 12;
              this._addFloatText(p.x, p.y - 34, '📡 +12 KOMBO!', '#38bdf8');
            }
            if (pr.itemId === 'flintlock' && shooter?.combo?.id === 'kor_atis' && (p.blindTimer > 0 || p.stunTimer > 0)) {
              finalDmg += 18;
              this._addFloatText(p.x, p.y - 34, '✨ +18 KOMBO!', '#fde047');
            }
            if (pr.kind === 'shock' && shooter?.combo?.id === 'sok_girdabi') {
              const inGrav = this.zones.some(z => z.kind === 'gravity' && dist(p.x, p.y, z.x, z.y) <= z.r + p.r);
              if (inGrav) {
                finalDmg = Math.round(finalDmg * 1.25);
                this._addFloatText(p.x, p.y - 34, '🌀 +25% ŞOK!', '#c084fc');
              }
            }
            this._applyDamage(p, finalDmg, pr.ownerId, kx, ky, '', Boolean(pr.firearm));
            // 🎯 KESKİN NİŞANCI (Saldırı Tier 3): Ateşli silahla ilk isabette anında dolum / +1 mermi iadesi!
            if (pr.firearm) {
              if (shooter && shooter.alive && shooter.sk?.sniperRefund && !shooter.sniperRefundUsed) {
                const gun = shooter.items.find(it => it.id === pr.itemId && (it.longCd ? it.cd > 0 : it.usesLeft < it.maxUses))
                  || shooter.items.find(it => it.firearm && (it.longCd ? it.cd > 0 : it.usesLeft < it.maxUses));
                if (gun) {
                  shooter.sniperRefundUsed = true;
                  if (!gun.longCd) gun.usesLeft = Math.min(gun.maxUses, gun.usesLeft + 1);
                  gun.cd = 0;
                  this._addPulse(shooter.x, shooter.y, 90, 'heal', shooter.team);
                  this._addFloatText(shooter.x, shooter.y - 34, gun.longCd ? '🎯 ANINDA DOLUM!' : '🎯 +1 MERMİ İADESİ!', '#ffd166');
                  this._pushFeed(`🎯 ${shooter.name} Keskin Nişancı ile silahını anında doldurdu!`, 'firearm');
                  this.onEvent({ type: 'sfx', name: 'boost', targetId: shooter.id });
                }
              }
            }
            // ⚡ Elektrik Ağı: Yakındaki başka bir düşmana zincirleme elektrik sıçrat!
            if (pr.kind === 'shock' && pr.chainRange) {
              for (const other of this.players) {
                if (!other.alive || other.id === p.id || other.team === pr.team) continue;
                if (dist(p.x, p.y, other.x, other.y) <= pr.chainRange) {
                  other.slowTimer = Math.max(other.slowTimer, pr.slowDur || 1.3);
                  other.slowFactor = Math.min(other.slowFactor, 0.45);
                  this._applyDamage(other, pr.chainDamage || 26, pr.ownerId, 0, 0, 'Elektrik Ağı');
                  this._addPulse(other.x, other.y, 75, 'flash', pr.team);
                  this._addFloatText(other.x, other.y - 26, '⚡ ZİNCİR ŞOK!', '#38bdf8');
                  break;
                }
              }
            }
            break;
          }
        }
      }

      if (dead) {
        if (pr.kind === 'flare') {
          this.zones.push({
            id: this._nextEntityId++,
            kind: 'flare',
            team: pr.team,
            x: clamp(pr.x, 30, WORLD_W - 30),
            y: clamp(pr.y, 30, WORLD_H - 30),
            r: pr.flareRadius || 240,
            life: pr.flareDur || 9,
            maxLife: pr.flareDur || 9
          });
        }
        this.projectiles.splice(i, 1);
      }
    }

    // Check Round Win Conditions (kalan kalbi > 0 olanlar hâlâ oyundadır!)
    const inRound = (p) => p.alive || (p.lives > 0);
    if (this.raid) {
      if (this.phaseTimer <= 0) {
        const a = this.raid.scores.A;
        const b = this.raid.scores.B;
        const ka = this.raid.sinks.A || 0;
        const kb = this.raid.sinks.B || 0;
        if (a === b && ka !== kb) {
          // ⚖️ Altın eşit: bu turda daha çok rakip batıran takım kazanır (sonsuz uzatmayı önler)
          const w = ka > kb ? 'A' : 'B';
          this._endRound('raid', w, `Süre doldu — altın ${a}-${b} eşit, Takım ${w} daha çok batırdı (${Math.max(ka, kb)}-${Math.min(ka, kb)})!`);
        } else if (a === b && this.round > this.settings.totalRounds) {
          // 🪙 Uzatma turunda her şey eşitse yazı-tura: maç sonsuza dek uzamasın
          const w = Math.random() < 0.5 ? 'A' : 'B';
          this._endRound('raid', w, `Uzatmada her şey eşit — yazı-tura Takım ${w}'yi seçti!`);
        } else if (a === b) {
          this._endRound('raid', null, `Süre doldu — ${a}-${b} berabere!`, 'Berabere');
        } else {
          const w = a > b ? 'A' : 'B';
          this._endRound('raid', w, `Süre doldu — Takım ${w} ${Math.max(a, b)}-${Math.min(a, b)} önde bitirdi!`);
        }
      }
      return;
    }
    if (this.settings.mode === 'crown') {
      if (this.phaseTimer <= 0) {
        const ranked = [...this.players].sort((a, b) => (this.crownScores[b.id] || 0) - (this.crownScores[a.id] || 0));
        const win = ranked[0];
        if (win) {
          this.ffaScores[win.id] = (this.ffaScores[win.id] || 0) + 1;
          this._endRound('crown', win.id, `Süre doldu — 👑 ${Math.round(this.crownScores[win.id] || 0)} puanla ${win.name} kazandı!`, win.name);
        }
      }
      return;
    }
    if (this.settings.mode === 'ffa') {
      const aliveAll = this.players.filter(inRound);
      if (aliveAll.length <= 1) {
        const win = aliveAll[0] || null;
        if (win) {
          this.ffaScores[win.id] = (this.ffaScores[win.id] || 0) + 1;
          this._endRound('ffa', win.id, `${win.name} son ayakta kalan oldu!`, win.name);
        } else {
          this._endRound('ffa', null, 'Herkes aynı anda suya gömüldü — Berabere!', 'Berabere');
        }
      } else if (this.phaseTimer <= 0) {
        aliveAll.sort((a, b) => (b.lives * 500 + b.hp + b.breath) - (a.lives * 500 + a.hp + a.breath));
        const win = aliveAll[0];
        this.ffaScores[win.id] = (this.ffaScores[win.id] || 0) + 1;
        this._endRound('ffa', win.id, `Süre doldu — en sağlam kalan ${win.name} kazandı!`, win.name);
      }
      return;
    }

    const aliveHunters = this.players.filter(p => p.role === 'hunter' && inRound(p));
    const alivePrey = this.players.filter(p => p.role === 'prey' && inRound(p));

    if (alivePrey.length === 0) {
      const hunterTeam = this.players.find(p => p.role === 'hunter').team;
      this._endRound('hunter', hunterTeam, 'Tüm Avlar suya gömüldü!');
    } else if (aliveHunters.length === 0) {
      const preyTeam = this.players.find(p => p.role === 'prey').team;
      this._endRound('prey', preyTeam, 'Avlar tüm Avcıları suya gömdü!');
    } else if (this.phaseTimer <= 0) {
      const preyTeam = this.players.find(p => p.role === 'prey').team;
      this._endRound('prey', preyTeam, 'Süre doldu — Avlar su üstünde kaldı!');
    }
  }

  // 5. ve 6. FFA oyuncusu için ek doğma noktaları: kayadan/kumdan/akıntıdan uzak, mevcut 4 noktaya en uzak 2 nokta (harita başına önbellekli)
  _soloExtraSpawns(map) {
    if (!this._extraSpawnCache) this._extraSpawnCache = new Map();
    const cached = this._extraSpawnCache.get(map.id);
    if (cached) return cached;
    const minY = map.beach ? map.beach.sandY + 90 : 110;
    const clear = (x, y) => {
      for (const o of map.rocks || []) {
        if (o.type === 'rock') {
          if (dist(x, y, o.x, o.y) < o.r + 55) return false;
        } else if (x > o.x - 55 && x < o.x + o.w + 55 && y > o.y - 55 && y < o.y + o.h + 55) {
          return false;
        }
      }
      for (const b of map.breakables || []) {
        if (dist(x, y, b.x, b.y) < (b.r || 32) + 45) return false;
      }
      for (const c of map.currents || []) {
        if (x > c.x - 20 && x < c.x + c.w + 20 && y > c.y - 20 && y < c.y + c.h + 20) return false;
      }
      return true;
    };
    const picked = [...map.hunterSpawns, ...map.preySpawns];
    const out = [];
    // 5. oyuncu üst yarıda, 6. oyuncu alt yarıda doğar (merkeze/tek tarafa yığılmasın)
    const bands = [[minY, WORLD_H / 2 - 60], [WORLD_H / 2 + 60, WORLD_H - 110]];
    for (const [y0, y1] of bands) {
      let best = null;
      let bestD = -1;
      for (let x = 300; x <= WORLD_W - 300; x += 25) {
        for (let y = y0; y <= y1; y += 25) {
          if (!clear(x, y)) continue;
          let d = 9999;
          for (const sp of picked) d = Math.min(d, dist(x, y, sp.x, sp.y));
          if (d > bestD) { bestD = d; best = { x, y }; }
        }
      }
      if (!best) break;
      picked.push(best);
      out.push(best);
    }
    this._extraSpawnCache.set(map.id, out);
    return out;
  }

  _respawnPlayer(p, map) {
    // Düşmanlardan en uzak güvenli başlangıç noktasını seç!
    const candidates = this.raid
      ? [...this._sideSpawns(map, p.team === 'A' ? 'hunter' : 'prey')] // 💰 kendi sandığının yanında doğ
      : this.isSoloMode()
        ? [...map.hunterSpawns, ...map.preySpawns, ...this._soloExtraSpawns(map)]
        : [...this._sideSpawns(map, 'hunter'), ...this._sideSpawns(map, 'prey')];
    const enemies = this.players.filter(o => o.alive && o.team !== p.team);
    let bestSp = candidates[0];
    let bestScore = -1;
    for (const sp of candidates) {
      let minD = 9999;
      for (const e of enemies) minD = Math.min(minD, dist(sp.x, sp.y, e.x, e.y));
      // Fırtına aktifse merkeze yakın spawn da dene
      if (this.storm.active && dist(sp.x, sp.y, this.storm.cx, this.storm.cy) > this.storm.r - 40) {
        minD *= 0.2;
      }
      if (minD > bestScore) { bestScore = minD; bestSp = sp; }
    }
    p.x = bestSp.x;
    p.y = bestSp.y;
    if (this.storm.active && dist(p.x, p.y, this.storm.cx, this.storm.cy) > this.storm.r - 50) {
      p.x = this.storm.cx + (Math.random() - 0.5) * 140;
      p.y = Math.max(map.beach ? map.beach.sandY + 40 : 80, this.storm.cy + (Math.random() - 0.5) * 140);
    }
    p.vx = 0;
    p.vy = 0;
    p.alive = true;
    p.hp = p.maxHp;
    p.breath = p.maxBreath;
    p.breathRegenDelay = 0;
    p.shield = 40;
    p.shieldTimer = 3.0;
    p.stunTimer = 0;
    p.rootTimer = 0;
    p.slowTimer = 0;
    p.blindTimer = 0;
    p.submerged = false;
    p.diveCd = 0;
    p.flyTimer = 0;
    p.flyBloom = 0;
    p.sniperRefundUsed = false;
    // Yeni kalp = taze 2 item şarjı!
    for (const it of p.items) {
      it.usesLeft = it.maxUses;
      it.cd = 0;
    }
    this._addPulse(p.x, p.y, 120, 'heal', p.team);
    this._addFloatText(p.x, p.y - 30, `❤️ YENİDEN DOĞDU!`, '#ff8fa3');
    this.onEvent({ type: 'sfx', name: 'boost' });
  }

  _grantPowerup(p, pu) {
    const def = POWERUP_MAP[pu.kind];
    if (!def) return;
    const pStat = this._stat(p.id);
    if (pStat) pStat.powerups += 1;
    this._addPulse(pu.x, pu.y, 95, 'heal', p.team);
    this.onEvent({ type: 'sfx', name: 'boost' });
    this._addFloatText(p.x, p.y - 26, `${def.icon} ${def.label}`, def.color);

    switch (pu.kind) {
      case 'heal':
        p.hp = Math.min(p.maxHp, p.hp + 50);
        break;
      case 'shield':
        p.shield = Math.min(60, (p.shield || 0) + 45);
        p.shieldTimer = Math.max(p.shieldTimer, 8.5);
        break;
      case 'speed':
        p.speedBoost = Math.max(p.speedBoost, 5.0);
        p.speedMult = Math.max(p.speedMult, 1.35);
        break;
      case 'reload': {
        // Öncelik: beklemedeki ateşli silahı anında doldur, yoksa tükenmiş/eksik iteme +1 şarj!
        const coolingGun = p.items.find(it => it.longCd && it.cd > 0);
        const spent = p.items.find(it => it.usesLeft === 0) || p.items.find(it => it.usesLeft < it.maxUses);
        if (coolingGun) {
          coolingGun.cd = 0;
          this._pushFeed(`📦 ${p.name} Cephane Sandığı kaptı (Silah Anında Hazır)!`, 'firearm');
        } else if (spent) {
          spent.usesLeft += 1;
          spent.cd = 0;
          this._pushFeed(`📦 ${p.name} Cephane Sandığı kaptı (+1 Şarj)!`, 'firearm');
        } else {
          // Tüm itemler doluysa +35 direnç + hız bonusu ver
          p.hp = Math.min(p.maxHp, p.hp + 35);
          p.speedBoost = Math.max(p.speedBoost, 3.0);
          p.speedMult = Math.max(p.speedMult, 1.28);
        }
        break;
      }
      case 'reveal':
        this._addPulse(p.x, p.y, 950, 'sonar', p.team);
        for (const other of this.players) {
          if (other.alive && other.team !== p.team && !other.inInk) {
            other.revealTimer = Math.max(other.revealTimer, 3.5);
          }
        }
        this.onEvent({ type: 'sfx', name: 'sonar' });
        break;
    }
  }

  _endRound(winnerRole, winnerTeam, reason, winnerName = '') {
    // 🏆 Turu bitiren an daha değerli
    const lastM = this.moments[this.moments.length - 1];
    if (lastM && lastM.round === this.round && !lastM.decider && this.matchTime - lastM.t1 <= 1.6) {
      lastM.decider = true;
      lastM.score += 70;
      lastM.w = this._momentWeight(lastM);
      lastM.title = lastM.title === '⚓ BATIRMA' ? '🏁 TURU BİTİREN VURUŞ' : `${lastM.title} · TURU BİTİRDİ`;
    }
    this.phase = 'round_end';
    this.phaseTimer = 5.2;
    this.roundWinnerRole = winnerRole;
    this.roundWinnerTeam = winnerTeam;
    this.roundWinnerName = winnerName;
    this.roundReason = reason;
    // Hayatta kalarak turu tamamlayanlara +1 survived istatistiği
    const soloWin = winnerRole === 'ffa' || winnerRole === 'crown';
    for (const p of this.players) {
      const st = this._stat(p.id);
      if (!st) continue;
      if (p.alive) {
        st.survived += 1;
        if (p.role === 'prey') st.preySurvived += 1;
      }
      if (soloWin ? p.id === winnerTeam : (winnerTeam && p.team === winnerTeam)) st.roundsWon += 1;
    }
    if (winnerRole !== 'ffa' && winnerRole !== 'crown' && (winnerTeam === 'A' || winnerTeam === 'B')) {
      this.scores[winnerTeam] += 1;
    }
    this.onEvent({ type: 'sfx', name: 'round_end' });
    this.onEvent({
      type: 'round_telemetry',
      mode: this.settings.mode,
      mapId: this.currentMap.id,
      winnerRole,
      winnerTeam,
      humans: this.players.filter(p => !p.isBot).map(p => ({
        charId: p.charId,
        role: p.role,
        won: (winnerRole === 'ffa' || winnerRole === 'crown') ? p.id === winnerTeam : p.team === winnerTeam,
        items: p.items.map(i => i.id),
        skills: [...(p.skills || [])]
      }))
    });
    this.onEvent({ type: 'phase', phase: 'round_end', round: this.round });
  }

  // ============================================================
  // 💰 SANDIK BASKINI
  // ============================================================
  _setupRaid(map) {
    const minY = map.beach ? map.beach.sandY + 60 : 80;
    const place = (spawns, dir) => {
      const bx = spawns.reduce((a, sp) => a + sp.x, 0) / spawns.length + dir * 95;
      const by = spawns.reduce((a, sp) => a + sp.y, 0) / spawns.length;
      const offsets = [[0, 0], [dir * 40, 0], [0, -70], [0, 70], [dir * 80, -60], [dir * 80, 60], [dir * 130, 0], [-dir * 40, 0]];
      // Önce açık su, olmazsa yürünebilir kara/iskele (ör. Korsan Limanı rıhtımları) — engel içine asla
      for (const allowLand of [false, true]) {
        for (const [ox, oy] of offsets) {
          const x = clamp(bx + ox, 90, WORLD_W - 90);
          const y = clamp(by + oy, minY, WORLD_H - 90);
          if (this._hitsObstacle(x, y, RAID.chestR + 6, map)) continue;
          if (!allowLand && this._isOnLand(x, y, map)) continue;
          return { x: Math.round(x), y: Math.round(y) };
        }
      }
      return { x: Math.round(clamp(bx, 90, WORLD_W - 90)), y: Math.round(clamp(by, minY, WORLD_H - 90)) };
    };
    return {
      scores: { A: 0, B: 0 },
      sinks: { A: 0, B: 0 }, // bu turda batırılan rakip sayısı (süre bitince altın eşitse eşitliği bozar)
      chests: { A: place(map.hunterSpawns, 1), B: place(map.preySpawns, -1) },
      loose: [], // suya düşen altınlar { id, owner, x, y, life, grace }
      carriers: {} // playerId -> sahibi olan takım ('A'|'B') — yani kimin sandığından çalındı
    };
  }

  _raidDropGold(p, feedText) {
    const owner = this.raid.carriers[p.id];
    if (!owner) return;
    delete this.raid.carriers[p.id];
    const map = this.currentMap;
    const g = {
      id: this._nextEntityId++,
      owner,
      x: clamp(p.x, 70, WORLD_W - 70),
      y: clamp(p.y, map.beach ? map.beach.sandY + 45 : 70, WORLD_H - 70),
      life: RAID.looseLife,
      grace: RAID.dropGrace
    };
    this._resolveObstacleCollision(g, RAID.goldR, map, false);
    g.x = clamp(g.x, 70, WORLD_W - 70);
    g.y = clamp(g.y, map.beach ? map.beach.sandY + 45 : 70, WORLD_H - 70);
    this.raid.loose.push(g);
    this._addPulse(g.x, g.y, 110, 'flash', 'N');
    if (feedText) this._pushFeed(feedText, 'firearm');
    this.onEvent({ type: 'sfx', name: 'splash' });
  }

  // true dönerse tur bitti
  _stepRaid(dt) {
    const raid = this.raid;
    const touch = (p, x, y, r) => dist(p.x, p.y, x, y) <= p.r + r;
    const canHandle = (p) => p.alive && !p.submerged && !(p.flyTimer > 0) && p.respawnTimer <= 0;

    // Taşıyıcılar: görünür, dalamaz; uçmaya başlarsa altını düşürür
    for (const id of Object.keys(raid.carriers)) {
      const p = this.players.find(pl => pl.id === id);
      if (!p || !p.alive) { delete raid.carriers[id]; continue; }
      if (p.flyTimer > 0) {
        this._raidDropGold(p, `💰 ${p.name} havalanınca altını düşürdü!`);
        continue;
      }
      p.revealTimer = Math.max(p.revealTimer || 0, 0.4);
      if (p.submerged) this._surfacePlayer(p, true);
      // 🏁 Teslim: kendi sandığına değdi
      const home = raid.chests[p.team];
      if (home && touch(p, home.x, home.y, RAID.chestR)) {
        delete raid.carriers[id];
        raid.scores[p.team] = (raid.scores[p.team] || 0) + 1;
        const st = this._stat(p.id);
        if (st) st.golds = (st.golds || 0) + 1;
        this._addPulse(home.x, home.y, 150, 'heal', p.team);
        this._addFloatText(home.x, home.y - 40, `💰 TESLİM! ${raid.scores[p.team]}/${RAID.goal}`, '#ffd166');
        this._pushFeed(`💰 ${p.name} altını teslim etti! Takım ${p.team}: ${raid.scores[p.team]}/${RAID.goal}`, 'firearm');
        this.onEvent({ type: 'sfx', name: 'boost' });
        if (raid.scores[p.team] >= RAID.goal) {
          this._endRound('raid', p.team, `Takım ${p.team} ${RAID.goal} altını sandığına taşıdı!`);
          return true;
        }
        this._triggerBanner('💰 ALTIN TESLİM!', `${p.name} — Takım ${p.team}: ${raid.scores[p.team]}/${RAID.goal}`, '#ffd166');
      }
    }

    // Suya düşen altınlar: sahibi takım dokunursa sandığına döner, rakip dokunursa yeniden kapar
    for (let i = raid.loose.length - 1; i >= 0; i--) {
      const g = raid.loose[i];
      g.grace = Math.max(0, g.grace - dt);
      g.life -= dt;
      if (g.life <= 0) {
        raid.loose.splice(i, 1);
        this._pushFeed(`💰 Suda kalan altın Takım ${g.owner} sandığına geri döndü.`, 'info');
        continue;
      }
      if (g.grace > 0) continue;
      for (const p of this.players) {
        if (!canHandle(p) || !touch(p, g.x, g.y, RAID.goldR)) continue;
        if (p.team === g.owner) {
          raid.loose.splice(i, 1);
          this._addFloatText(g.x, g.y - 28, '💰 GERİ ALINDI!', '#7dd3fc');
          this._pushFeed(`🛡️ ${p.name} altını Takım ${g.owner} sandığına geri götürdü!`, 'info');
          this.onEvent({ type: 'sfx', name: 'ui' });
          break;
        }
        if (!raid.carriers[p.id]) {
          raid.loose.splice(i, 1);
          raid.carriers[p.id] = g.owner;
          p.revealTimer = Math.max(p.revealTimer || 0, 0.4);
          this._addFloatText(p.x, p.y - 34, '💰 ALTINI KAPTI!', '#ffd166');
          this._pushFeed(`💰 ${p.name} suya düşen altını yeniden kaptı!`, 'firearm');
          this.onEvent({ type: 'sfx', name: 'boost' });
          break;
        }
      }
    }

    // Rakip sandıktan altın kapma
    for (const p of this.players) {
      if (!canHandle(p) || raid.carriers[p.id]) continue;
      const enemyTeam = p.team === 'A' ? 'B' : 'A';
      const ch = raid.chests[enemyTeam];
      if (!ch || !touch(p, ch.x, ch.y, RAID.chestR)) continue;
      raid.carriers[p.id] = enemyTeam;
      p.revealTimer = Math.max(p.revealTimer || 0, 0.4); // kaptığı an herkese görünür
      this._addPulse(ch.x, ch.y, 120, 'flash', p.team);
      this._addFloatText(p.x, p.y - 34, '💰 ALTIN KAPILDI!', '#ffd166');
      this._triggerBanner('💰 ALTIN KAPILDI!', `${p.name}, Takım ${enemyTeam} sandığından altın aldı!`, '#ffd166');
      this._pushFeed(`💰 ${p.name}, Takım ${enemyTeam} sandığından altın kaptı!`, 'firearm');
      this.onEvent({ type: 'sfx', name: 'boost' });
    }
    return false;
  }

  _eruptGeyser(z) {
    this._addPulse(z.x, z.y, z.r + 22, 'boom', 'N');
    this._addFloatText(z.x, z.y - 16, '🌋 LAV!', '#ff6b35');
    this.onEvent({ type: 'sfx', name: 'shot_heavy' });
    for (const p of this.players) {
      if (!p.alive || p.flyTimer > 0) continue;
      const d = dist(z.x, z.y, p.x, p.y);
      if (d <= z.r + p.r) {
        if (p.submerged) this._surfacePlayer(p, true);
        const a = d > 1 ? angleBetween(z.x, z.y, p.x, p.y) : Math.random() * Math.PI * 2;
        this._applyDamage(p, 36, null, Math.cos(a) * 360, Math.sin(a) * 360, 'Lav Gayzeri');
      }
    }
  }

  // Akıntı listesi: gelgit dönmüşse ters yönlü kopya, değilse harita akıntıları
  _currentsOf(map) {
    if (this.tideSign < 0 && this.tideFlipped && map.tide && map === this.currentMap) return this.tideFlipped;
    return map.currents || [];
  }

  _updateTide(dt, map) {
    const cfg = map.tide;
    this.tideTimer -= dt;
    if (!this.tideWarned && this.tideTimer <= cfg.warn) {
      this.tideWarned = true;
      this._triggerBanner('🌗 GELGİT DÖNÜYOR!', `${Math.round(cfg.warn)} sn sonra tüm akıntılar ters yöne akacak!`, '#22d3ee');
      this._pushFeed('🌗 GELGİT UYARISI: Akıntılar ters dönmek üzere!', 'event');
      this.onEvent({ type: 'sfx', name: 'tsunamiWarn' });
    }
    if (this.tideTimer <= 0) {
      this.tideSign = -this.tideSign;
      this.tideTimer = cfg.every;
      this.tideWarned = false;
      for (const c of map.currents || []) this._addPulse(c.x + c.w / 2, c.y + c.h / 2, Math.max(c.w, c.h) * 0.5, 'splash', 'N');
      this._pushFeed('🌗 GELGİT DÖNDÜ! Akıntılar artık ters yönde.', 'event');
      this.onEvent({ type: 'sfx', name: 'splash' });
    }
  }

  // Sis listesi: sürüklenen haritada anlık konumlar, diğerlerinde sabit harita sisleri
  _fogsOf(map) {
    return (this.fogs && map.fogDrift && map === this.currentMap && this.fogs.length === map.fogs.length) ? this.fogs : (map.fogs || []);
  }

  // 🌫️ Her sis kendi tabanı etrafında farklı fazla elips çizer (deterministik: fogClock'a bağlı)
  _placeDriftFogs(map) {
    const { amp, speed } = map.fogDrift;
    const t = this.fogClock * speed;
    for (let i = 0; i < map.fogs.length; i++) {
      const base = map.fogs[i];
      const f = this.fogs[i];
      f.x = clamp(base.x + Math.sin(t + i * 1.9) * amp, f.r * 0.5, WORLD_W - f.r * 0.5);
      f.y = clamp(base.y + Math.cos(t * 0.73 + i * 2.6) * amp * 0.7, f.r * 0.5, WORLD_H - f.r * 0.5);
    }
  }

  // 🌬️ Bora döngüsü: bekle → uyar → es (esiş boyunca su üstündekilere şimşek düşer)
  _updateGale(dt, map) {
    const cfg = map.gale;
    if (!this.gale) {
      this.galeTimer -= dt;
      if (this.galeTimer > 0) return;
      const pool = GALE_DIRS.filter(d => d.dir !== this.lastGaleDir);
      const pick = pool[Math.floor(Math.random() * pool.length)];
      this.lastGaleDir = pick.dir;
      this.gale = { id: this._nextEntityId++, dir: pick.dir, dx: pick.dx, dy: pick.dy, state: 'warn', timer: cfg.warn, max: cfg.warn, strikesLeft: cfg.strikes, strikeCd: 0.5 };
      this._triggerBanner('🌬️ BORA GELİYOR!', `${pick.label} · Şimşek su üstünü vurur — 🤿 dal ve korun!`, '#38bdf8');
      this._pushFeed(`🌬️ BORA UYARISI (${pick.label})!`, 'event');
      this.onEvent({ type: 'sfx', name: 'event_storm' });
      return;
    }
    const g = this.gale;
    g.timer -= dt;
    if (g.state === 'warn') {
      if (g.timer <= 0) {
        g.state = 'blow';
        g.timer = cfg.blow;
        g.max = cfg.blow;
        this.onEvent({ type: 'sfx', name: 'tsunamiRoar' });
      }
      return;
    }
    if (g.strikesLeft > 0) {
      g.strikeCd -= dt;
      if (g.strikeCd <= 0) {
        g.strikeCd = (cfg.blow - 0.9) / cfg.strikes;
        g.strikesLeft -= 1;
        this._queueLightning(map);
      }
    }
    if (g.timer <= 0) {
      this.gale = null;
      this.galeTimer = cfg.every;
    }
  }

  // ⚡ Su üstündeki rastgele bir teknenin gideceği yere uyarı halkası bırak (dalan / uçan / karadaki hedef olmaz)
  _queueLightning(map) {
    const cfg = map.gale;
    const targets = this.players.filter(p => p.alive && !p.submerged && !(p.flyTimer > 0) && !p.onLand);
    if (!targets.length) return;
    const t = targets[Math.floor(Math.random() * targets.length)];
    let x = t.x + (t.vx || 0) * 0.45 + (Math.random() - 0.5) * 70;
    let y = t.y + (t.vy || 0) * 0.45 + (Math.random() - 0.5) * 70;
    x = clamp(x, 60, WORLD_W - 60);
    y = clamp(y, 60, WORLD_H - 60);
    this.zones.push({ id: this._nextEntityId++, kind: 'lightning_warn', team: 'N', x, y, r: cfg.strikeR, life: cfg.strikeWarn, maxLife: cfg.strikeWarn });
  }

  _strikeLightning(z) {
    const cfg = this.currentMap.gale || { dmg: 30 };
    this._addPulse(z.x, z.y, z.r + 30, 'lightning', 'N');
    this._addFloatText(z.x, z.y - 18, '⚡ ŞİMŞEK!', '#fde047');
    this.onEvent({ type: 'sfx', name: 'shot_heavy' });
    for (const p of this.players) {
      if (!p.alive || p.flyTimer > 0) continue;
      if (dist(z.x, z.y, p.x, p.y) > z.r + p.r) continue;
      if (p.submerged) {
        this._addFloatText(p.x, p.y - 32, '🤿 ŞİMŞEKTEN KORUNDU!', '#38bdf8');
        continue;
      }
      this._applyDamage(p, cfg.dmg, null, 0, 0, 'Şimşek');
      if (!p.alive) continue;
      p.stunTimer = Math.max(p.stunTimer, 0.45);
      p.revealTimer = Math.max(p.revealTimer, 2.0);
    }
  }

  _damageKraken(dmg, attackerId) {
    if (!this.kraken) return;
    const k = this.kraken;
    k.hp -= dmg;
    this._addPulse(k.x, k.y, k.r + 22, 'flash', 'N');
    this._addFloatText(k.x + (Math.random() - 0.5) * 30, k.y - 34, `-${Math.round(dmg)}`, '#f0abfc');
    this.onEvent({ type: 'sfx', name: 'hit' });

    // 🔥 %50 Can Altı: ÖFKE FAZI!
    if (!k.enraged && k.hp > 0 && k.hp <= k.maxHp * 0.5) {
      k.enraged = true;
      k.slamCd = Math.min(k.slamCd, 0.8);
      k.inkCd = Math.min(k.inkCd ?? 2, 1.0);
      this._addPulse(k.x, k.y, 195, 'boom', 'N');
      this._addFloatText(k.x, k.y - 52, '🔥 KRAKEN ÖFKELENDİ!', '#fb7185');
      this._triggerBanner('🔥 KRAKEN ÖFKELENDİ!', 'Çekim girdabı açıldı & saldırıları hızlandı!', '#f43f5e');
      this._pushFeed('🔥 DEV KRAKEN ÖFKELENDİ! Girdap çekimi aktif!', 'firearm');
      this.onEvent({ type: 'sfx', name: 'shot_heavy' });
    }

    if (k.hp <= 0) {
      const kx = k.x; const ky = k.y;
      this.kraken = null;
      this.edgeTentacles = [];
      this._addPulse(kx, ky, 210, 'boom', 'N');
      this.onEvent({ type: 'sfx', name: 'sink' });
      const killer = this.players.find(pl => pl.id === attackerId);
      if (killer && killer.alive) {
        // 🐙 KRAKEN GÜCÜ: Katil ve 2v2'deki canlı arkadaşı TÜM itemlerini yeniler + 55 Kalkan + 6s Hız!
        const winners = this.isSoloMode()
          ? [killer]
          : this.players.filter(pl => pl.alive && pl.team === killer.team);
        for (const w of winners) {
          let refilled = false;
          for (const it of w.items) {
            if (it.usesLeft < it.maxUses || it.cd > 0) {
              it.usesLeft = it.maxUses;
              it.cd = 0;
              refilled = true;
            }
          }
          if (!refilled) w.hp = Math.min(w.maxHp, w.hp + 45);
          w.shield = Math.min(80, (w.shield || 0) + 55);
          w.shieldTimer = Math.max(w.shieldTimer, 10.0);
          w.speedBoost = Math.max(w.speedBoost, 6.0);
          w.speedMult = Math.max(w.speedMult, 1.22);
          this._addPulse(w.x, w.y, 135, 'heal', w.team);
          this._addFloatText(w.x, w.y - 38, '🐙 KRAKEN GÜCÜ! FULL ŞARJ +55🛡️', '#e879f9');
        }
        this._triggerBanner('🐙 KRAKEN AVLANDI!', `${killer.name} son vuruşu çaldı! (TÜM İtemler Dolu + 55 Kalkan + Hız!)`, '#d946ef');
        this.onEvent({ type: 'ach', id: 'kraken_slayer', playerId: killer.id });
        this._noteMoment(killer, 'kraken', 180, '🐙 KRAKEN AVCISI', `${killer.name} dev Kraken'e son vuruşu indirdi`);
        this._pushFeed(`🐙 ${killer.name} DEV KRAKEN'İ BATIRDI! (Kraken Gücü: Full Şarj + 55 Kalkan + Hız!)`, 'firearm');
      } else {
        this._pushFeed('🐙 Dev Kraken derinlere gömüldü!', 'info');
      }
    }
  }

  _damageBreakable(br, dmg) {
    br.hp -= dmg;
    this._addPulse(br.x, br.y, br.r + 18, 'splash', 'N');
    this.onEvent({ type: 'sfx', name: 'hit' });
    if (br.hp <= 0) {
      const idx = this.breakables.indexOf(br);
      if (idx >= 0) this.breakables.splice(idx, 1);
      if (br.ice) {
        // 💥 Buzul Boğazı: Patlayan kristal buzdağı etrafa şarapnel + 1.6s donma yavaşlatması saçar!
        this._addPulse(br.x, br.y, 175, 'sonar', 'N');
        this._addPulse(br.x, br.y, br.r + 58, 'boom', 'N');
        this._addFloatText(br.x, br.y - 20, '❄️ BUZ PATLADI!', '#7dd3fc');
        this.onEvent({ type: 'sfx', name: 'shot_heavy' });
        for (const other of this.players) {
          if (!other.alive || other.submerged) continue;
          const d = dist(br.x, br.y, other.x, other.y);
          if (d <= 175) {
            const a = d > 1 ? angleBetween(br.x, br.y, other.x, other.y) : 0;
            other.slowTimer = Math.max(other.slowTimer || 0, 1.6);
            other.slowFactor = Math.min(other.slowFactor || 1, 0.45);
            this._applyDamage(other, 14, null, Math.cos(a) * 210, Math.sin(a) * 210, '❄️ Buz Patlaması');
            if (other.alive) this._addFloatText(other.x, other.y - 34, '❄️ DONDUN!', '#bae6fd');
          }
        }
        // Yakındaki diğer buz kütlelerini de çatlat (zincirleme reaksiyon!)
        const nearIce = this.breakables.filter(b2 => b2.ice && dist(br.x, br.y, b2.x, b2.y) <= 170);
        for (const b2 of nearIce) {
          if (this.breakables.includes(b2)) this._damageBreakable(b2, 32);
        }
      } else {
        this._addPulse(br.x, br.y, br.r + 45, 'boom', 'N');
        this._addFloatText(br.x, br.y - 18, br.wreck ? '⚓ ENKAZ ÇÖKTÜ!' : '🪵 KIRILDI!', '#fde68a');
        this.onEvent({ type: 'sfx', name: 'shot_heavy' });
        if (br.loot) this._dropWreckLoot(br);
      }
    }
  }

  _advanceAfterRound() {
    if (this.isSoloMode()) {
      if (this.round >= this.totalRounds) {
        const ranked = this.getActiveSlots(true)
          .map(s => ({ id: s.id, name: s.name, pts: this.ffaScores[s.id] || 0 }))
          .sort((a, b) => b.pts - a.pts);
        if (ranked.length >= 2 && ranked[0].pts === ranked[1].pts) {
          this.totalRounds = this.round + 1;
        } else {
          this.phase = 'match_end';
          this.matchWinnerTeam = ranked[0]?.id || null;
          this.matchWinnerName = ranked[0]?.name || 'Şampiyon';
          if (this.matchWinnerTeam) {
            this.sessionWins[this.matchWinnerTeam] = (this.sessionWins[this.matchWinnerTeam] || 0) + 1;
          }
          this._commitNight();
          this._commitCup();
          this.onEvent({ type: 'phase', phase: 'match_end', round: this.round });
          return;
        }
      }
      this.round += 1;
      this.startDraft();
      return;
    }

    // Check if match is over
    if (this.round >= this.totalRounds) {
      if (this.scores.A !== this.scores.B) {
        this.phase = 'match_end';
        this.matchWinnerTeam = this.scores.A > this.scores.B ? 'A' : 'B';
        for (const s of this.getActiveSlots(true)) {
          if (s.id && s.team === this.matchWinnerTeam) {
            this.sessionWins[s.id] = (this.sessionWins[s.id] || 0) + 1;
          }
        }
        this._commitNight();
        this._commitCup();
        this.onEvent({ type: 'phase', phase: 'match_end', round: this.round });
        return;
      }
      // Beraberlik! Uzatma Final Turu — avcı takımı yazı-tura belirler
      this.totalRounds = this.round + 1;
      if (this.settings.mode === 'raid') {
        this._pushFeed('💰 Beraberlik! Uzatma turu — altın baskını devam ediyor!', 'info');
      } else {
        this.overtimeHunterTeam = Math.random() < 0.5 ? 'A' : 'B';
        this._pushFeed(`🪙 Uzatma turu! Yazı-tura: Avcı Takım ${this.overtimeHunterTeam}`, 'info');
      }
    }
    this.round += 1;
    this.startDraft();
  }

  _getObstacleBounceNormal(x, y, r, map) {
    for (const obs of map.rocks) {
      if (obs.type === 'rock') {
        const d = dist(x, y, obs.x, obs.y);
        if (d < obs.r + r && d > 0.001) {
          return { nx: (x - obs.x) / d, ny: (y - obs.y) / d };
        }
      } else {
        const cx = clamp(x, obs.x, obs.x + obs.w);
        const cy = clamp(y, obs.y, obs.y + obs.h);
        const d = dist(x, y, cx, cy);
        if (d < r) {
          if (d > 0.001) {
            return { nx: (x - cx) / d, ny: (y - cy) / d };
          }
          const dl = Math.abs(x - obs.x);
          const dr = Math.abs(obs.x + obs.w - x);
          const dt = Math.abs(y - obs.y);
          const db = Math.abs(obs.y + obs.h - y);
          const m = Math.min(dl, dr, dt, db);
          if (m === dl) return { nx: -1, ny: 0 };
          if (m === dr) return { nx: 1, ny: 0 };
          if (m === dt) return { nx: 0, ny: -1 };
          return { nx: 0, ny: 1 };
        }
      }
    }
    return null;
  }

  _hitsObstacle(x, y, r, map) {
    for (const obs of map.rocks) {
      if (obs.type === 'rock') {
        if (dist(x, y, obs.x, obs.y) < obs.r + r) return true;
      } else {
        const cx = clamp(x, obs.x, obs.x + obs.w);
        const cy = clamp(y, obs.y, obs.y + obs.h);
        if (dist(x, y, cx, cy) < r) return true;
      }
    }
    for (const br of this.breakables) {
      if (dist(x, y, br.x, br.y) < br.r + r) return true;
    }
    return false;
  }

  _resolveObstacleCollision(ent, r, map, bounce = false) {
    for (const br of this.breakables) {
      const d = dist(ent.x, ent.y, br.x, br.y);
      const minD = br.r + r;
      if (d < minD && d > 0.001) {
        const nx = (ent.x - br.x) / d;
        const ny = (ent.y - br.y) / d;
        ent.x = br.x + nx * minD;
        ent.y = br.y + ny * minD;
        if (bounce) {
          const dot = ent.vx * nx + ent.vy * ny;
          ent.vx -= 2 * dot * nx;
          ent.vy -= 2 * dot * ny;
        }
      }
    }
    for (const obs of map.rocks) {
      if (obs.type === 'rock') {
        const d = dist(ent.x, ent.y, obs.x, obs.y);
        const minD = obs.r + r;
        if (d < minD && d > 0.001) {
          const nx = (ent.x - obs.x) / d;
          const ny = (ent.y - obs.y) / d;
          ent.x = obs.x + nx * minD;
          ent.y = obs.y + ny * minD;
          if (bounce) {
            const dot = ent.vx * nx + ent.vy * ny;
            ent.vx -= 2 * dot * nx;
            ent.vy -= 2 * dot * ny;
          }
        }
      } else {
        const cx = clamp(ent.x, obs.x, obs.x + obs.w);
        const cy = clamp(ent.y, obs.y, obs.y + obs.h);
        const d = dist(ent.x, ent.y, cx, cy);
        if (d < r) {
          if (d > 0.001) {
            const nx = (ent.x - cx) / d;
            const ny = (ent.y - cy) / d;
            ent.x = cx + nx * r;
            ent.y = cy + ny * r;
            if (bounce) {
              const dot = ent.vx * nx + ent.vy * ny;
              ent.vx -= 2 * dot * nx;
              ent.vy -= 2 * dot * ny;
            }
          } else {
            if (obs.type === 'pier') {
              ent.x = (ent.x < obs.x + obs.w * 0.5) ? obs.x - r : obs.x + obs.w + r;
            } else {
              ent.y = obs.y - r;
            }
          }
        }
      }
    }
  }

  _updateTsunami(dt, map) {
    if (!this.tsunami) {
      this.tsunamiTimer -= dt;
      if (this.tsunamiTimer <= 0) {
        const dirs = [
          { dir: 'E', dx: 1, dy: 0, start: 0, speed: 435, label: 'BATIDAN DOĞUYA ➡️' },
          { dir: 'W', dx: -1, dy: 0, start: WORLD_W, speed: 435, label: 'DOĞUDAN BATIYA ⬅️' },
          { dir: 'S', dx: 0, dy: 1, start: 0, speed: 345, label: 'KUZEYDEN GÜNEYE ⬇️' },
          { dir: 'N', dx: 0, dy: -1, start: WORLD_H, speed: 345, label: 'GÜNEYDEN KUZEYE ⬆️' }
        ];
        const pool = dirs.filter(d => d.dir !== this.lastTsunamiDir);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        this.lastTsunamiDir = pick.dir;
        this.tsunami = {
          id: this._nextEntityId++,
          dir: pick.dir,
          dx: pick.dx,
          dy: pick.dy,
          state: 'telegraph',
          timer: 2.3,
          maxTelegraph: 2.3,
          pos: pick.start,
          speed: pick.speed,
          thickness: 78,
          hitIds: []
        };
        this._triggerBanner(`🌊 TSUNAMİ GELİYOR!`, `${pick.label} · Kaya arkasına saklan veya SHIFT ile dal!`, '#0ea5e9');
        this._pushFeed(`🌊 TSUNAMİ UYARISI (${pick.label})!`, 'event');
        this.onEvent({ type: 'sfx', name: 'tsunamiWarn' });
      }
      return;
    }

    const ts = this.tsunami;
    if (ts.state === 'telegraph') {
      ts.timer -= dt;
      if (ts.timer <= 0) {
        ts.state = 'sweeping';
        ts.timer = 0;
        this.onEvent({ type: 'sfx', name: 'tsunamiRoar' });
      }
      return;
    }

    // Sweeping giant wave across the arena!
    const isHoriz = ts.dir === 'E' || ts.dir === 'W';
    const stepAxis = (ts.dx + ts.dy) * ts.speed * dt;
    ts.pos += stepAxis;

    // 1. Players vs Tsunami (3 counterplay paths + exposed slam!)
    for (const p of this.players) {
      if (!p.alive || p.flyTimer > 0 || ts.hitIds.includes(p.id)) continue; // dalga havadakinin altından geçer
      const pAxis = isHoriz ? p.x : p.y;
      if (Math.abs(pAxis - ts.pos) > 44) continue;
      ts.hitIds.push(p.id);

      // Shelter check: rock or shipwreck directly upstream within 220px creates a wave shadow!
      const sheltered = !hasLineOfSight(map, p.x, p.y, p.x - ts.dx * 220, p.y - ts.dy * 220);
      if (sheltered) {
        this._addFloatText(p.x, p.y - 32, '🪨 DALGA SİPERİ!', '#34d399');
        this._addPulse(p.x, p.y, 48, 'splash', p.team);
        this.onEvent({ type: 'ach', id: 'tsunami_surfer', playerId: p.id });
        continue;
      }

      // Diving underwater avoids all damage, only gentle underwater surge!
      if (p.submerged) {
        p.vx += ts.dx * 145;
        p.vy += ts.dy * 145;
        this._addFloatText(p.x, p.y - 32, '🤿 ALTINDAN GEÇTİ!', '#38bdf8');
        this.onEvent({ type: 'ach', id: 'tsunami_surfer', playerId: p.id });
        continue;
      }

      // Dalga Binicisi signature perk: swimming WITH the wave surfs it for a speed boost!
      const inp = this.inputs[p.id];
      const align = inp ? (inp.mx * ts.dx + inp.my * ts.dy) : 0;
      if (p.charId === 'dalgabinici' && align > 0.35) {
        p.speedBoost = Math.max(p.speedBoost || 0, 1.8);
        p.speedMult = Math.max(p.speedMult || 1, 1.32);
        p.vx += ts.dx * 250;
        p.vy += ts.dy * 250;
        this._addPulse(p.x, p.y, 72, 'splash', p.team);
        this._addFloatText(p.x, p.y - 34, '🏄 DALGA SÖRFÜ!', '#38bdf8');
        this.onEvent({ type: 'sfx', name: 'splash' });
        this.onEvent({ type: 'ach', id: 'tsunami_surfer', playerId: p.id });
        continue;
      }

      // Exposed on surface -> heavy slam + massive wave push!
      p.slowTimer = Math.max(p.slowTimer || 0, 0.45);
      this._applyDamage(p, 32, null, ts.dx * 610, ts.dy * 610, '🌊 Tsunami');
      this._addPulse(p.x, p.y, 92, 'boom', 'N');
      this._addFloatText(p.x, p.y - 36, '🌊 TSUNAMİ! -32', '#38bdf8');
      this.onEvent({ type: 'sfx', name: 'tsunamiHit' });
    }

    // 2. Sweep unsheltered powder barrels along the wave!
    for (const b of this.barrels) {
      const bAxis = isHoriz ? b.x : b.y;
      if (Math.abs(bAxis - ts.pos) > 58) continue;
      if (!hasLineOfSight(map, b.x, b.y, b.x - ts.dx * 200, b.y - ts.dy * 200)) continue;
      b.vx = clamp((b.vx || 0) + ts.dx * 1650 * dt, -460, 460);
      b.vy = clamp((b.vy || 0) + ts.dy * 1650 * dt, -460, 460);
    }

    // 3. Gently drift unsheltered power-up chests along the wave!
    for (const pu of this.powerups) {
      const puAxis = isHoriz ? pu.x : pu.y;
      if (Math.abs(puAxis - ts.pos) > 56) continue;
      if (!hasLineOfSight(map, pu.x, pu.y, pu.x - ts.dx * 180, pu.y - ts.dy * 180)) continue;
      const nx = clamp(pu.x + ts.dx * 175 * dt, 58, WORLD_W - 58);
      const ny = clamp(pu.y + ts.dy * 175 * dt, 58, WORLD_H - 58);
      if (!this._hitsObstacle(nx, ny, 22, map)) {
        pu.x = nx;
        pu.y = ny;
      }
    }

    // Finish wave once completely past the opposite border
    const done = ts.dir === 'E' ? ts.pos > WORLD_W + 130
      : ts.dir === 'W' ? ts.pos < -130
      : ts.dir === 'S' ? ts.pos > WORLD_H + 130
      : ts.pos < -130;
    if (done) {
      this.tsunami = null;
      this.tsunamiTimer = 10.5;
    }
  }

  _canSee(viewer, target, map) {
    if (!target.alive) return false;
    if (viewer.team === target.team) return true;
    if (viewer.blindTimer > 0) return false;
    if (target.revealTimer > 0) return true;

    const ch = CHAR_MAP[viewer.charId] || CHARACTERS[0];
    const tch = CHAR_MAP[target.charId] || CHARACTERS[0];
    const d = dist(viewer.x, viewer.y, target.x, target.y);

    if (target.submerged) return false;
    if (target.inInk && d > 70) return false;
    if (target.inFog) {
      const fogDetect = tch.stealthBonus ? 85 : 135;
      if (d > fogDetect) return false;
    }
    const visMult = this.roundEvent === 'gece_sisi' ? 0.7 : 1.0;
    if (d > ch.vision * visMult) return false;
    if (viewer.flyTimer > 0) return true; // 🚀 havadan kayaların arkası görünür
    return hasLineOfSight(map, viewer.x, viewer.y, target.x, target.y);
  }

  // ───────────────────────── 🌀 GİRDAP GÖZÜ ─────────────────────────
  // Döngü: spin (dönüyor) → calm (durgun) → ters yönde spin. Büyük Hazine gözdeyken ya da Kraken
  // girdaptayken döngü durur ve girdap durgunlaşır (sandık/boss savaşı göz hasarıyla cezalandırılmasın).
  _stepWhirl(dt, map) {
    const w = this.whirl;
    const wp = map.whirlpool;
    const forced = Boolean(
      (this.megaChest && inWhirlEye(wp, this.megaChest.x, this.megaChest.y, 90))
      || (this.kraken && dist(this.kraken.x, this.kraken.y, wp.x, wp.y) < wp.r)
    );
    if (forced && !w.forced) {
      // Bir kez haber ver: girdap neden durdu?
      this._pushFeed(this.megaChest ? '🌀 Büyük Hazine gözde — girdap sandık alınana kadar durgun!' : '🌀 Kraken girdabı durdurdu!');
    }
    w.forced = forced;
    if (!forced) {
      w.t -= dt;
      if (w.phase === 'spin' && w.t <= 0) {
        w.phase = 'calm';
        w.t = WHIRL.calm;
        w.warned = false;
        this._addFloatText(wp.x, wp.y - 40, '🌀 GİRDAP DURULDU', '#99f6e4');
        this._pushFeed(`🌀 Girdap duruldu! Göz ${WHIRL.calm} sn güvenli — sonra ters yönde uyanacak.`);
      } else if (w.phase === 'calm') {
        if (!w.warned && w.t <= WHIRL.warn) {
          w.warned = true;
          this._addPulse(wp.x, wp.y, wp.r, 'flash', 'N');
          this._addFloatText(wp.x, wp.y - 40, w.dir > 0 ? '↺ GİRDAP UYANIYOR!' : '↻ GİRDAP UYANIYOR!', '#2dd4bf');
          this._pushFeed('🌀 Girdap ters yönde uyanıyor — gözden uzaklaş!', 'firearm');
          this.onEvent({ type: 'sfx', name: 'tsunamiWarn' });
        }
        if (w.t <= 0) {
          w.phase = 'spin';
          w.t = WHIRL.spin;
          w.dir = w.dir > 0 ? -1 : 1;
          this._addPulse(wp.x, wp.y, wp.eye * 2.2, 'splash', 'N');
        }
      }
    }
    const target = !forced && w.phase === 'spin' ? 1 : 0;
    const step = WHIRL.ramp * dt;
    w.str = w.str < target ? Math.min(target, w.str + step) : Math.max(target, w.str - step);

    // Gözdeki tekne her eyeTick saniyede hasar alır (uçan tekne etkilenmez)
    for (const p of this.players) {
      if (!p.alive) continue;
      if (p.flyTimer > 0 || w.str < 0.3 || !inWhirlEye(wp, p.x, p.y)) {
        p.whirlTick = 0;
        continue;
      }
      p.whirlTick = (p.whirlTick || 0) + dt;
      p.whirlFx = Math.max(0, (p.whirlFx || 0) - dt);
      if (p.whirlTick < WHIRL.eyeTick) continue;
      p.whirlTick -= WHIRL.eyeTick;
      if (p.whirlFx <= 0) {
        p.whirlFx = 1.2;
        this._addFloatText(p.x, p.y - 34, '🌀 GİRDAP!', '#2dd4bf');
      }
      const lf = p.lastFoeHit;
      const credit = lf && this.matchTime - lf.t <= WHIRL.creditSec && this.players.some(o => o.id === lf.id) ? lf.id : null;
      this._applyDamage(p, WHIRL.eyeDps * WHIRL.eyeTick * w.str, credit, 0, 0, 'Girdap');
    }
  }

  // Bot girdabın gözüne yaklaşınca dışarı kaçar (girdap güçlüyse)
  _botWhirlEscape(bot, map) {
    const w = this.whirl;
    const wp = map.whirlpool;
    const inp = this.inputs[bot.id];
    if (!inp || w.str < 0.25 || bot.flyTimer > 0) return;
    const d = dist(bot.x, bot.y, wp.x, wp.y);
    const danger = wp.eye + 95;
    if (d >= danger) return;
    const out = angleBetween(wp.x, wp.y, bot.x, bot.y);
    const k = (1 - d / danger) * 3 * w.str + 0.6;
    const mx = inp.mx + Math.cos(out) * k;
    const my = inp.my + Math.sin(out) * k;
    const len = Math.hypot(mx, my) || 1;
    inp.mx = mx / len;
    inp.my = my / len;
  }

  _stepBot(bot, dt, map) {
    const st = bot.botState;
    st.thinkCd -= dt;
    st.repath -= dt;

    // 🌊 Tsunami refleksi: Dalga yaklaşıyorsa ve siperde değilse bot su altına dalsın!
    if (this.tsunami && this.tsunami.state === 'sweeping' && !this.tsunami.hitIds.includes(bot.id)) {
      const ts = this.tsunami;
      const isHoriz = ts.dir === 'E' || ts.dir === 'W';
      const bAxis = isHoriz ? bot.x : bot.y;
      const aheadDist = (bAxis - ts.pos) * (ts.dx + ts.dy);
      if (aheadDist > 0 && aheadDist < 190 && !bot.submerged && bot.breath >= 22 && !bot.inShallow && bot.diveCd <= 0) {
        const sheltered = !hasLineOfSight(map, bot.x, bot.y, bot.x - ts.dx * 210, bot.y - ts.dy * 210);
        if (!sheltered && (!this.crown || this.crown.holderId !== bot.id)) {
          this.toggleDive(bot.id);
        }
      }
    }

    // ⚡ Şimşek refleksi: üstüne düşmek üzere olan şimşekten dalarak korun
    if (!bot.submerged && bot.breath >= 22 && !bot.inShallow && !bot.onLand && bot.diveCd <= 0 && (!this.crown || this.crown.holderId !== bot.id)) {
      const danger = this.zones.some(z => z.kind === 'lightning_warn' && z.life < 0.75 && dist(bot.x, bot.y, z.x, z.y) <= z.r + bot.r + 10);
      if (danger) this.toggleDive(bot.id);
    }

    // Find visible enemies
    const lvl = BOT_LEVELS[this.settings.botLevel] || BOT_LEVELS.normal;
    const enemies = this.players.filter(o => o.alive && o.team !== bot.team);
    const allies = lvl.share ? this.players.filter(o => o.alive && o.team === bot.team && o.id !== bot.id) : [];
    const visible = enemies.filter(e => this._canSee(bot, e, map));
    // 🧠 Hafıza: kendi gördüğü (ve takım arkadaşının gördüğü) düşmanların son konumu
    if (!st.mem) st.mem = {};
    if (lvl.memory > 0) {
      for (const e of enemies) {
        if (visible.includes(e) || allies.some(a => this._canSee(a, e, map))) {
          st.mem[e.id] = { x: e.x, y: e.y, vx: e.vx || 0, vy: e.vy || 0, t: this.matchTime };
        }
      }
      for (const id of Object.keys(st.mem)) {
        const m = st.mem[id];
        const alive = enemies.some(e => e.id === id);
        if (!alive || this.matchTime - m.t > lvl.memory) delete st.mem[id];
      }
    }

    // Decoys can fool Hunter bots!
    let target = null;
    let bestD = Infinity;
    for (const e of visible) {
      const d = dist(bot.x, bot.y, e.x, e.y);
      if (d < bestD) { bestD = d; target = e; }
    }
    if (bot.role === 'hunter' && !target) {
      for (const dec of this.decoys) {
        if (dec.team !== bot.team && dist(bot.x, bot.y, dec.x, dec.y) < 340) {
          target = dec;
          bestD = dist(bot.x, bot.y, dec.x, dec.y);
        }
      }
    }

    // 🚀 Uçan bot: hedefle ~260 px mesafede kal, etrafında dön, kısa seriler halinde sık
    if (bot.flyTimer > 0) {
      this._botFlyBrain(bot, lvl, target && target.charId ? target : null, bestD);
      return;
    }

    let mx = 0;
    let my = 0;

    // 👑 Altın Taç Modu: Bot düşen taca koşsun veya taçlıyı kovalasın!
    if (this.crown && !this.crown.holderId) {
      const a = angleBetween(bot.x, bot.y, this.crown.x, this.crown.y);
      bot.aim = a;
      this.inputs[bot.id] = { mx: Math.cos(a), my: Math.sin(a), aim: a };
      return;
    }
    if (this.crown && this.crown.holderId && this.crown.holderId !== bot.id && !target) {
      const holder = this.players.find(pl => pl.id === this.crown.holderId && pl.alive);
      if (holder) {
        target = holder;
        bestD = dist(bot.x, bot.y, holder.x, holder.y);
      }
    }

    // 💰 Sandık Baskını: altın taşı, hırsızı kovala, düşen altını topla, sandığı savun ya da baskına git
    if (this.raid) {
      const plan = this._botRaidPlan(bot, enemies, visible);
      if (plan.target) {
        target = plan.target;
        bestD = dist(bot.x, bot.y, target.x, target.y);
      }
      if (plan.goal && (plan.urgent || !target || bestD > 300)) {
        const mv = this._botMoveTo(bot, map, plan.goal.x, plan.goal.y);
        if (target && bestD < 460) this._botOpportunisticShot(bot, lvl, target, bestD, map);
        this.inputs[bot.id] = { mx: clamp(mv.mx, -1, 1), my: clamp(mv.my, -1, 1), aim: bot.aim };
        return;
      }
    }

    // Bot takım arkadaşının kurtarma şamandırasına koşsun (yakında tehdit yoksa!)
    let allyBuoy = this.rescueBuoys.find(rb => rb.team === bot.team);
    // Akıllı av botu, avcıların beklediği şamandıraya intihar koşusu yapmaz
    if (allyBuoy && lvl.smart && bot.role === 'prey') {
      const camped = enemies.some(e => (visible.includes(e) || st.mem[e.id]) && dist(e.x, e.y, allyBuoy.x, allyBuoy.y) < 380)
        || Object.values(st.mem).some(m => dist(m.x, m.y, allyBuoy.x, allyBuoy.y) < 380);
      if (camped) allyBuoy = null;
    }
    if (allyBuoy && (!target || bestD > 260)) {
      const dBuoy = dist(bot.x, bot.y, allyBuoy.x, allyBuoy.y);
      if (dBuoy > 26) {
        const a = angleBetween(bot.x, bot.y, allyBuoy.x, allyBuoy.y);
        bot.aim = a;
        mx = Math.cos(a);
        my = Math.sin(a);
      }
      this.inputs[bot.id] = { mx: clamp(mx, -1, 1), my: clamp(my, -1, 1), aim: bot.aim };
      return;
    }

    if (bot.role === 'hunter' || bot.role === 'ffa') {
      const mv = this._botHunterBrain(bot, dt, map, lvl, target, bestD);
      mx = mv.mx;
      my = mv.my;
    } else {
      const mv = this._botPreyBrain(bot, dt, map, lvl, visible, enemies);
      mx = mv.mx;
      my = mv.my;
    }

    // Stay inside storm circle!
    if (this.storm.active) {
      const dStorm = dist(bot.x, bot.y, this.storm.cx, this.storm.cy);
      if (dStorm > this.storm.r - 65) {
        const inward = angleBetween(bot.x, bot.y, this.storm.cx, this.storm.cy);
        mx += Math.cos(inward) * 2.0;
        my += Math.sin(inward) * 2.0;
      }
    }

    this.inputs[bot.id] = { mx: clamp(mx, -1, 1), my: clamp(my, -1, 1), aim: bot.aim };
  }

  _botFlyBrain(bot, lvl, target, bestD) {
    const st = bot.botState;
    let mx = 0;
    let my = 0;
    let fh = false;
    if (target) {
      const a = angleBetween(bot.x, bot.y, target.x, target.y);
      bot.aim = this._botAim(bot, target, lvl, FLIGHT.bulletSpeed);
      if (bestD > 300) { mx = Math.cos(a); my = Math.sin(a); }
      else if (bestD < 200) { mx = -Math.cos(a); my = -Math.sin(a); }
      // Hedefin etrafında yay çiz (sabit durup kolay hedef olmasın)
      mx += Math.cos(a + Math.PI / 2) * st.strafeDir * 0.7;
      my += Math.sin(a + Math.PI / 2) * st.strafeDir * 0.7;
      if (Math.random() < 0.006) st.strafeDir *= -1;
      // Kısa seriler: saçılma açılınca bırak, toparlanınca yeniden bas
      if (bot.flyBloom < 0.15) st.flyBurst = true;
      else if (bot.flyBloom > (lvl.smart ? 0.55 : 0.85)) st.flyBurst = false;
      fh = Boolean(st.flyBurst) && bestD <= FLIGHT.range * 0.92;
    } else {
      // Hedef yok: son görülen düşmana ya da merkeze süzül
      const m = Object.values(st.mem || {})[0];
      const tx = m ? m.x : WORLD_W / 2;
      const ty = m ? m.y : WORLD_H / 2;
      if (dist(bot.x, bot.y, tx, ty) > 60) {
        const a = angleBetween(bot.x, bot.y, tx, ty);
        bot.aim = a;
        mx = Math.cos(a);
        my = Math.sin(a);
      }
    }
    if (this.storm.active && dist(bot.x, bot.y, this.storm.cx, this.storm.cy) > this.storm.r - 65) {
      const inward = angleBetween(bot.x, bot.y, this.storm.cx, this.storm.cy);
      mx += Math.cos(inward) * 2.0;
      my += Math.sin(inward) * 2.0;
    }
    this.inputs[bot.id] = { mx: clamp(mx, -1, 1), my: clamp(my, -1, 1), aim: bot.aim, fh };
  }

  // ───────────────────────── 💰 SANDIK BASKINI BOT PLANI ─────────────────────────
  // { goal: {x,y}|null, urgent: hedefe kavga etmeden git, target: kovalanacak düşman }
  _botRaidPlan(bot, enemies, visible) {
    const raid = this.raid;
    const myTeam = bot.team;
    const enemyTeam = myTeam === 'A' ? 'B' : 'A';
    const home = raid.chests[myTeam];
    const away = raid.chests[enemyTeam];
    // 1) Altın bende: eve koş
    if (raid.carriers[bot.id]) return { goal: home, urgent: true, target: null };
    // 2) Bizim altınımızı taşıyan hırsız var: onu kovala
    const thief = enemies.find(e => raid.carriers[e.id] === myTeam);
    if (thief) return { goal: { x: thief.x, y: thief.y }, urgent: false, target: thief };
    // 3) Suya düşmüş altın: bizimkiyse geri al, rakibinkiyse yeniden kap
    let bestG = null;
    let bestGD = Infinity;
    for (const g of raid.loose) {
      const d = dist(bot.x, bot.y, g.x, g.y);
      if (d < bestGD) { bestGD = d; bestG = g; }
    }
    if (bestG && bestGD < 700) {
      const threat = visible.some(e => dist(e.x, e.y, bot.x, bot.y) < 200);
      return { goal: { x: bestG.x, y: bestG.y }, urgent: !threat, target: null };
    }
    // 4) Sandığımıza yaklaşan düşman var ve sandığa en yakın takım üyesi bensem: savun
    const mem = bot.botState.mem || {};
    const nearHome = enemies.some(e => (visible.includes(e) || mem[e.id]) && dist(e.x, e.y, home.x, home.y) < 420);
    if (nearHome) {
      const myD = dist(bot.x, bot.y, home.x, home.y);
      const allyCloser = this.players.some(o => o.alive && o.team === myTeam && o.id !== bot.id && !raid.carriers[o.id]
        && dist(o.x, o.y, home.x, home.y) < myD);
      if (!allyCloser) return { goal: home, urgent: false, target: null };
    }
    // 5) Baskın: rakip sandığa git
    return { goal: away, urgent: false, target: null };
  }

  _botMoveTo(bot, map, gx, gy) {
    const ga = angleBetween(bot.x, bot.y, gx, gy);
    let moveA = ga;
    if (!this._botPathClear(map, bot.x, bot.y, bot.x + Math.cos(ga) * 110, bot.y + Math.sin(ga) * 110, bot.r + 4)) {
      moveA = this._botChooseDir(bot, map, (ang, fx, fy) => -dist(fx, fy, gx, gy) / 100);
    }
    bot.aim = moveA;
    return { mx: Math.cos(moveA), my: Math.sin(moveA) };
  }

  // Yolda giderken menzildeki düşmana ateşli silahla ateş et (yönünü bozmadan)
  _botOpportunisticShot(bot, lvl, target, bestD, map) {
    const st = bot.botState;
    if (st.thinkCd > 0) return;
    st.thinkCd = 0.32 * lvl.thinkMult;
    if (!hasLineOfSight(map, bot.x, bot.y, target.x, target.y)) return;
    for (let i = 0; i < 2; i++) {
      const it = bot.items[i];
      if (!it || it.usesLeft <= 0 || it.cd > 0) continue;
      const def = ALL_ITEMS[it.id];
      if (def.firearm && bestD < (def.id === 'blunderbuss' ? 235 : 460)) {
        this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, def.speed));
        return;
      }
      if (def.melee && bestD < def.range + 24) {
        this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, 0));
        return;
      }
    }
  }

  // ───────────────────────── 🤖 BOT BEYNİ YARDIMCILARI ─────────────────────────
  // Botun gideceği yol kayaya / batığa / barikata çarpıyor mu? (pad = gövde payı)
  _botPathClear(map, x1, y1, x2, y2, pad) {
    for (const obs of map.rocks) {
      if (obs.type === 'rock') {
        if (lineIntersectsCircle(x1, y1, x2, y2, obs.x, obs.y, obs.r + pad)) return false;
      } else if (lineIntersectsRect(x1, y1, x2, y2, obs.x - pad, obs.y - pad, obs.w + pad * 2, obs.h + pad * 2)) {
        return false;
      }
    }
    for (const br of this.breakables) {
      if (lineIntersectsCircle(x1, y1, x2, y2, br.x, br.y, br.r + pad)) return false;
    }
    return true;
  }

  // Kenar / köşe sıkışma cezası (0 = güvenli, negatif = duvara yakın)
  _botEdgePenalty(map, x, y, margin = 180) {
    const minY = map.beach ? map.beach.shallowY : 0;
    const edge = Math.min(x, WORLD_W - x, y - minY, WORLD_H - y);
    let pen = edge < margin ? -(margin - edge) / 45 : 0;
    if (this.storm.active && dist(x, y, this.storm.cx, this.storm.cy) > this.storm.r - 90) pen -= 4;
    // 🌀 Girdabın gözüne yaklaşmak tehlikeli
    if (this.whirl && map.whirlpool && this.whirl.str > 0.2) {
      const dW = dist(x, y, map.whirlpool.x, map.whirlpool.y);
      const danger = map.whirlpool.eye + 120;
      if (dW < danger) pen -= (danger - dW) / 40 * this.whirl.str;
    }
    return pen;
  }

  // 16 yön arasından skoru en yüksek, kayaya çarpmayan yönü seç
  _botChooseDir(bot, map, scoreFn) {
    const st = bot.botState;
    const minY = map.beach ? map.beach.sandY + 40 : 50;
    let best = 0;
    let bestS = -Infinity;
    for (const ang of BOT_DIRS) {
      const c = Math.cos(ang);
      const sn = Math.sin(ang);
      const nx = bot.x + c * 90;
      const ny = bot.y + sn * 90;
      let sc = scoreFn(ang, bot.x + c * 200, bot.y + sn * 200);
      if (nx < 45 || nx > WORLD_W - 45 || ny < minY || ny > WORLD_H - 45) sc -= 6;
      if (!this._botPathClear(map, bot.x, bot.y, nx, ny, bot.r + 4)) sc -= 8;
      if (st.lastDir !== null && st.lastDir !== undefined) sc += Math.cos(ang - st.lastDir) * 0.35;
      if (sc > bestS) {
        bestS = sc;
        best = ang;
      }
    }
    st.lastDir = best;
    return best;
  }

  // Hedefe nişan al: zorluğa göre hareket eden hedefin önüne + sapma
  _botAim(bot, target, lvl, projSpeed) {
    let tx = target.x;
    let ty = target.y;
    if (projSpeed && lvl.lead > 0) {
      const t = dist(bot.x, bot.y, tx, ty) / projSpeed;
      tx += (target.vx || 0) * t * lvl.lead;
      ty += (target.vy || 0) * t * lvl.lead;
    }
    return angleBetween(bot.x, bot.y, tx, ty) + (Math.random() - 0.5) * 2 * lvl.aimErr;
  }

  // ───────────────────────── 🎯 AVCI BOT ─────────────────────────
  _botHunterBrain(bot, dt, map, lvl, target, bestD) {
    const st = bot.botState;
    let mx = 0;
    let my = 0;
    if (target) st.lastContact = this.matchTime;
    if (st.lastContact === undefined) st.lastContact = this.matchTime;
    if (target) {
      // ⏱️ Tepki gecikmesi: hedefin 'lag' sn önceki konumuna göre kovala (ani dönüşlerle atlatılabilir)
      if (!st.trail || st.trailId !== target.id) {
        st.trail = [];
        st.trailId = target.id;
      }
      st.trail.push({ t: this.matchTime, x: target.x, y: target.y });
      while (st.trail.length > 2 && st.trail[1].t <= this.matchTime - lvl.lag) st.trail.shift();
      const seenPos = st.trail[0];
      const a = angleBetween(bot.x, bot.y, seenPos.x, seenPos.y);
      bot.aim = angleBetween(bot.x, bot.y, target.x, target.y);
      let moveA = a;
      if (lvl.smart && !this._botPathClear(map, bot.x, bot.y, seenPos.x, seenPos.y, bot.r + 4)) {
        moveA = this._botChooseDir(bot, map, (ang, fx, fy) => -dist(fx, fy, seenPos.x, seenPos.y) / 100 + Math.cos(ang - a) * 0.4);
      }
      mx = Math.cos(moveA);
      my = Math.sin(moveA);

      if (st.thinkCd <= 0) {
        st.thinkCd = 0.28 * lvl.thinkMult;
        const los = hasLineOfSight(map, bot.x, bot.y, target.x, target.y);
        for (let i = 0; i < 2; i++) {
          const it = bot.items[i];
          if (!it || it.usesLeft <= 0 || it.cd > 0) continue;
          const def = ALL_ITEMS[it.id];
          if (def.firearm) {
            const idealRange = def.id === 'blunderbuss' ? 235 : 520;
            if (bestD < idealRange && los) {
              this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, def.speed));
              break;
            }
          } else if (def.melee && bestD < def.range + 28 && los) {
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, 0));
            break;
          } else if ((def.id === 'capture_net' || def.id === 'grapple_hook') && bestD < 360 && los) {
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, def.speed));
            break;
          } else if (def.id === 'electric_net' && bestD < 430 && los) {
            // ⚡ Elektrik Ağı: düz atış, yakındaki 2. düşmana da sıçrar
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, def.speed));
            break;
          } else if (def.id === 'gravity_bomb' && bestD > 120 && bestD < 330) {
            // 🌀 Çekim Bombası: hedefin üstüne bırak, avı içine çekip çarpmaya hazırla
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, 0));
            break;
          } else if (def.id === 'storm_surge' && bestD < 340 && bestD > 110) {
            this.triggerItem(bot.id, i, bot.aim);
            break;
          }
        }
        // Close range: Suya Bastır Ram!
        if (bestD < 155 && bot.spaceCd <= 0 && Math.random() < lvl.ram) {
          this.triggerSpace(bot.id, this._botAim(bot, target, lvl, 530));
        }
      }
      return { mx, my };
    }

    // 🧠 Hedef görünmüyor: son görülen konumu araştır (Normal/Zor), yoksa sis cebi devriyesi
    let goalX = null;
    let goalY = null;
    const memIds = Object.keys(st.mem || {});
    if (lvl.memory > 0 && memIds.length) {
      let m = null;
      let mId = null;
      for (const id of memIds) {
        if (!m || st.mem[id].t > m.t) {
          m = st.mem[id];
          mId = id;
        }
      }
      const age = this.matchTime - m.t;
      goalX = clamp(m.x + m.vx * Math.min(age, 1.2), 60, WORLD_W - 60);
      goalY = clamp(m.y + m.vy * Math.min(age, 1.2), 60, WORLD_H - 60);
      if (dist(bot.x, bot.y, goalX, goalY) < 70) {
        delete st.mem[mId];
        st.searchSonar = true; // vardı ama yok → sonar at
      }
    }
    if (goalX === null) {
      if (st.repath <= 0 || dist(bot.x, bot.y, st.tx, st.ty) < 60) {
        st.repath = 2.6;
        const fogsNow = this._fogsOf(map);
        const fog = fogsNow[Math.floor(Math.random() * fogsNow.length)];
        st.tx = clamp(fog.x + (Math.random() - 0.5) * 260, 120, WORLD_W - 120);
        st.ty = clamp(fog.y + (Math.random() - 0.5) * 260, 120, WORLD_H - 120);
      }
      goalX = st.tx;
      goalY = st.ty;
    }
    const ga = angleBetween(bot.x, bot.y, goalX, goalY);
    let moveA = ga;
    if (lvl.smart && !this._botPathClear(map, bot.x, bot.y, bot.x + Math.cos(ga) * 110, bot.y + Math.sin(ga) * 110, bot.r + 4)) {
      moveA = this._botChooseDir(bot, map, (ang, fx, fy) => -dist(fx, fy, goalX, goalY) / 100);
    }
    bot.aim = moveA;
    mx = Math.cos(moveA);
    my = Math.sin(moveA);

    // Use sonar or drop anchor while patrolling
    if (st.thinkCd <= 0) {
      st.thinkCd = 1.2 * lvl.thinkMult;
      for (let i = 0; i < 2; i++) {
        const it = bot.items[i];
        if (!it || it.usesLeft <= 0 || it.cd > 0) continue;
        const sonarNow = lvl.sonarWait > 0
          ? (st.searchSonar || this.matchTime - st.lastContact > lvl.sonarWait)
          : Math.random() < 0.4;
        if (it.id === 'sonar' && sonarNow) {
          st.lastContact = this.matchTime; // bir sonraki sonar için yeniden bekle
          st.searchSonar = false;
          this.triggerItem(bot.id, i, moveA);
          break;
        }
        if (it.id === 'anchor_trap' && Math.random() < 0.25) {
          this.triggerItem(bot.id, i, moveA);
          break;
        }
      }
    }
    return { mx, my };
  }

  // ───────────────────────── 🐟 AV BOT ─────────────────────────
  _botPreyBrain(bot, dt, map, lvl, visible, enemies) {
    const st = bot.botState;
    if (st.born === undefined) st.born = this.matchTime;
    let target = null;
    let bestD = Infinity;
    for (const e of visible) {
      const d = dist(bot.x, bot.y, e.x, e.y);
      if (d < bestD) {
        bestD = d;
        target = e;
      }
    }
    if (!lvl.smart) return this._botPreyBrainSimple(bot, map, target, bestD);

    // Tehditler: görünen avcılar + hafızadaki son konumlar (kısa ileri tahminle)
    const threats = [];
    for (const e of visible) threats.push({ x: e.x, y: e.y, seen: true });
    for (const id of Object.keys(st.mem)) {
      if (visible.some(v => v.id === id)) continue;
      const m = st.mem[id];
      const age = this.matchTime - m.t;
      threats.push({ x: m.x + m.vx * Math.min(age, 1.5), y: m.y + m.vy * Math.min(age, 1.5), seen: false });
    }
    const hidden = !enemies.some(e => this._canSee(e, bot, map));
    const away = target ? angleBetween(target.x, target.y, bot.x, bot.y) : bot.aim;
    const canDive = !bot.submerged && bot.diveCd <= 0 && !bot.inShallow && bot.breath >= 30 && bot.stunTimer <= 0 && bot.rootTimer <= 0;

    // ⚡ REFLEKS: avcının Suya Bastırma çarpmasından yana sıçrayarak / dalarak kaç
    if (!bot.submerged) {
      for (const e of visible) {
        if (!(e.ramActive > 0) || st.dodgeKey === e.ramHitIds) continue;
        const d = dist(bot.x, bot.y, e.x, e.y);
        if (d > 240) continue;
        const toMe = angleBetween(e.x, e.y, bot.x, bot.y);
        const va = Math.atan2(e.vy, e.vx);
        if (Math.cos(va - toMe) < 0.5) continue; // bana doğru gelmiyor
        st.dodgeKey = e.ramHitIds;
        if (Math.random() >= lvl.dodge) break;
        if (bot.spaceCd <= 0 && bot.stunTimer <= 0 && bot.rootTimer <= 0) {
          const sides = [va + Math.PI / 2, va - Math.PI / 2];
          const score = ang => (this._botPathClear(map, bot.x, bot.y, bot.x + Math.cos(ang) * 110, bot.y + Math.sin(ang) * 110, bot.r) ? 2 : 0)
            + this._botEdgePenalty(map, bot.x + Math.cos(ang) * 130, bot.y + Math.sin(ang) * 130);
          this.triggerSpace(bot.id, score(sides[0]) >= score(sides[1]) ? sides[0] : sides[1]);
        } else if (canDive) {
          this.toggleDive(bot.id);
        }
        break;
      }
    }

    // 🤿 REFLEKS: avcı çarpma menziline girerken (çarpması hazırsa) önceden dal — su altındakine çarpılmaz
    if (target && !bot.submerged && bestD < 185 && bot.diveCd <= 0 && !bot.inShallow && bot.breath >= 15
      && bot.stunTimer <= 0 && bot.rootTimer <= 0 && target.spaceCd <= 0.4 && !(this.crown && this.crown.holderId === bot.id)) {
      const key = `${target.id}:${Math.floor(this.matchTime / 2.5)}`;
      if (st.diveKey !== key) {
        st.diveKey = key;
        if (Math.random() < lvl.dodge) this.toggleDive(bot.id);
      }
    }

    // 🪞 REFLEKS: üstüne gelen mermiye Ayna Kalkanı, yoksa yana kayarak sıyrıl
    if (!bot.submerged) {
      const mIdx = bot.items.findIndex(it => it.id === 'mirror_shield' && it.usesLeft > 0 && it.cd <= 0);
      for (const pr of this.projectiles) {
        if (pr.team === bot.team || st.dodgedProj === pr.id) continue;
        const d = dist(bot.x, bot.y, pr.x, pr.y);
        if (d > 420) continue;
        const sp = Math.hypot(pr.vx, pr.vy) || 1;
        const rx = bot.x - pr.x;
        const ry = bot.y - pr.y;
        const along = (rx * pr.vx + ry * pr.vy) / sp;
        const cross = (rx * pr.vy - ry * pr.vx) / sp;
        if (along <= 0 || Math.abs(cross) > bot.r + (pr.r || 10) + 22) continue;
        st.dodgedProj = pr.id;
        if (mIdx >= 0 && bot.mirrorTimer <= 0 && d < 260 && Math.random() < lvl.react + 0.25) {
          this.triggerItem(bot.id, mIdx, away);
        } else if (Math.random() < lvl.dodge) {
          // Mermi yoluna dik, zaten kaydığımız tarafa doğru yana kay
          const va = Math.atan2(pr.vy, pr.vx);
          const side = cross >= 0 ? 1 : -1;
          st.sidestep = { a: va - side * Math.PI / 2, t: Math.min(0.45, along / sp + 0.08) };
        }
        break;
      }
    }
    if (st.sidestep) {
      st.sidestep.t -= dt;
      if (st.sidestep.t <= 0 || bot.submerged) st.sidestep = null;
    }

    // 🤔 DÜŞÜNME: dalış / çıkış / sıçrama / item kararları
    if (st.thinkCd <= 0) {
      st.thinkCd = 0.3 * lvl.thinkMult;
      const react = Math.random() < lvl.react;
      if (bot.submerged) {
        // 🦈 Su altından avcının dibinde çık (Sürpriz Çıkış: %65 yavaşlatma) ya da tehlike geçince çık
        const ambush = target && bestD < 64 && bot.diveTime >= 1.0;
        const nearestThreat = threats.reduce((m, t) => Math.min(m, dist(bot.x, bot.y, t.x, t.y)), Infinity);
        const covered = threats.every(t => !hasLineOfSight(map, t.x, t.y, bot.x, bot.y));
        const safe = bot.diveTime >= 1.2 && (nearestThreat > 430 || (covered && nearestThreat > 240) || (bot.inFog && nearestThreat > 190));
        if (ambush || safe || bot.breath < 14) this.toggleDive(bot.id);
      } else if (target && hidden) {
        // 🌫️ Saklanırken avcı dibimize geliyorsa: dal ve altından geç (görünmez + sürpriz çıkış şansı)
        if (canDive && react && bestD < 175 && !(this.crown && this.crown.holderId === bot.id)) {
          this.toggleDive(bot.id);
        }
      } else if (target) {
        const ramReady = target.spaceCd <= 0.35;
        if (canDive && react && bestD < 170 && (ramReady || bestD < 105) && !(this.crown && this.crown.holderId === bot.id)) {
          this.toggleDive(bot.id);
        } else if (bestD < 115 && bot.spaceCd <= 0 && (target.spaceCd > 0.8 || bot.breath < 15 || bot.diveCd > 0) && react) {
          // Avcının çarpması beklemedeyken araya mesafe koy
          this.triggerSpace(bot.id, this._botChooseDir(bot, map, (ang, fx, fy) => dist(fx, fy, target.x, target.y) / 100 + this._botEdgePenalty(map, fx, fy)));
        }
      }
      if (target && !bot.submerged) {
        const los = hasLineOfSight(map, bot.x, bot.y, target.x, target.y);
        const hunterArmed = target.items?.some(it => it.cd <= 0 && it.usesLeft > 0 && (ALL_ITEMS[it.id]?.firearm || ['capture_net', 'grapple_hook', 'electric_net'].includes(it.id)));
        for (let i = 0; i < 2; i++) {
          const it = bot.items[i];
          if (!it || it.usesLeft <= 0 || it.cd > 0) continue;
          const def = ALL_ITEMS[it.id];
          if (def.id === 'buoyancy_kit' && bot.hp < bot.maxHp * 0.55) {
            this.triggerItem(bot.id, i, away);
            break;
          }
          if (def.firearm && los && bestD < (def.id === 'hand_mortar' ? 300 : 420)) {
            // 🔫 Karşı saldırı: hareket eden avcının önüne nişan al
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, def.speed));
            break;
          }
          if (def.melee && los && bestD < def.range + 26) {
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, 0));
            break;
          }
          if (def.id === 'mirror_shield' && bestD < 300 && los && hunterArmed && bot.mirrorTimer <= 0 && react) {
            this.triggerItem(bot.id, i, away);
            break;
          }
          if (hidden && def.id !== 'mirror_shield') continue; // saklıyken yerini belli etme
          if (def.id === 'kelp_trail' && bestD < 300) {
            // 🌿 Yosun İzi: hızlan, arkanda avcıyı yavaşlatan yosun bırak
            this.triggerItem(bot.id, i, away);
            break;
          }
          if (def.id === 'decoy_buoy' && bestD < 260) {
            // Sahte klonu kaçış yönünün tersine yolla, avcıyı ayır
            const fleeA = st.lastDir ?? away;
            this.triggerItem(bot.id, i, fleeA + Math.PI * (Math.random() < 0.5 ? 0.6 : -0.6));
            break;
          }
          if ((def.id === 'ink_cloud' || def.id === 'jet_stream' || def.id === 'sea_mine') && bestD < 240) {
            this.triggerItem(bot.id, i, st.lastDir ?? away);
            break;
          }
          if (def.id === 'flash_flare' && bestD < 280 && los) {
            this.triggerItem(bot.id, i, this._botAim(bot, target, lvl, 0));
            break;
          }
        }
      } else if (!target && bot.hp < bot.maxHp * 0.65) {
        const kIdx = bot.items.findIndex(it => it.id === 'buoyancy_kit' && it.usesLeft > 0 && it.cd <= 0);
        if (kIdx >= 0) this.triggerItem(bot.id, kIdx, bot.aim);
      }
    }

    // 🏃 HAREKET
    if (st.sidestep) return { mx: Math.cos(st.sidestep.a), my: Math.sin(st.sidestep.a) };
    // Su altında 1 sn dolduysa ve avcı yakınsa ona yanaş: sürpriz çıkış pususu
    if (bot.submerged && target && bot.diveTime >= 0.9 && bestD < 170 && bot.breath > 14) {
      const ta = angleBetween(bot.x, bot.y, target.x + (target.vx || 0) * 0.25, target.y + (target.vy || 0) * 0.25);
      bot.aim = ta;
      return { mx: Math.cos(ta), my: Math.sin(ta) };
    }
    const fleeing = bot.submerged ? threats.length > 0 && (target ? bestD < 330 : false)
      : (target && (!hidden || bestD < 185) && bestD < 430);
    if (fleeing) {
      const fa = this._botChooseDir(bot, map, (ang, fx, fy) => {
        let sc = 0;
        const inFogAt = this._fogsOf(map).some(f => dist(fx, fy, f.x, f.y) < f.r - 8);
        for (const t of threats) {
          const dd = dist(fx, fy, t.x, t.y);
          sc += Math.min(dd, 600) / 100 * (t.seen ? 1 : 0.5);
          const losT = hasLineOfSight(map, t.x, t.y, fx, fy);
          if (!losT) sc += 0.9;
          else if (hidden && !inFogAt && dd < 420) sc -= 2.2; // saklıyken açığa çıkma
        }
        if (inFogAt) sc += 0.7;
        for (const c of this._currentsOf(map)) {
          if (fx > c.x && fx < c.x + c.w && fy > c.y && fy < c.y + c.h) sc += (Math.cos(ang) * c.dirX + Math.sin(ang) * c.dirY) * 0.8;
        }
        return sc + this._botEdgePenalty(map, fx, fy);
      });
      bot.aim = target ? angleBetween(bot.x, bot.y, target.x, target.y) : fa;
      st.repath = 0; // tehlike geçince yeni saklanma yeri seç
      return { mx: Math.cos(fa), my: Math.sin(fa) };
    }

    // 🌫️ SAKLAN: avcının bilinen / tahmini konumundan uzak sis cebi veya kaya arkası
    const danger = threats.length ? threats
      : (this.matchTime - st.born < 14 ? (map.hunterSpawns || []).map(sp => ({ x: sp.x, y: sp.y, seen: false })) : []);
    const urgent = threats.some(t => t.seen); // avcıyı görüyoruz ama o bizi görmüyor: hemen siper al
    const goalBad = st.goalX === undefined || danger.some(t => dist(t.x, t.y, st.goalX, st.goalY) < 230);
    const atCover = bot.inFog && dist(bot.x, bot.y, st.goalX ?? bot.x, st.goalY ?? bot.y) < 40;
    if (goalBad || (bot.revealTimer > 0 && st.hideT <= 0) || (urgent && st.repath <= 0) || (!atCover && st.repath <= 0)) {
      st.repath = urgent ? 1.0 : 9 + Math.random() * 5;
      st.hideT = bot.revealTimer > 0 ? 2.5 : 0;
      this._botPickHideSpot(bot, map, danger, urgent);
    }
    st.hideT = Math.max(0, st.hideT - dt);
    const dGoal = dist(bot.x, bot.y, st.goalX, st.goalY);
    if (dGoal > 26) {
      const ga = angleBetween(bot.x, bot.y, st.goalX, st.goalY);
      let moveA = ga;
      if (!this._botPathClear(map, bot.x, bot.y, bot.x + Math.cos(ga) * Math.min(110, dGoal), bot.y + Math.sin(ga) * Math.min(110, dGoal), bot.r + 4)) {
        moveA = this._botChooseDir(bot, map, (ang, fx, fy) => -dist(fx, fy, st.goalX, st.goalY) / 100);
      }
      bot.aim = moveA;
      const spd = dGoal > 120 || urgent ? 1 : 0.6;
      return { mx: Math.cos(moveA) * spd, my: Math.sin(moveA) * spd };
    }
    return { mx: 0, my: 0 };
  }

  // Saklanma yeri: sis cepleri + kaya gölgeleri; yakın olsun, avcının görüşünden geçmeden varılsın
  _botPickHideSpot(bot, map, danger, urgent = false) {
    const st = bot.botState;
    const cands = [];
    for (const f of this._fogsOf(map)) cands.push({ x: f.x + (Math.random() - 0.5) * f.r * 0.6, y: f.y + (Math.random() - 0.5) * f.r * 0.6, fog: true });
    const cx = danger.length ? danger.reduce((sum, t) => sum + t.x, 0) / danger.length : WORLD_W / 2;
    const cy = danger.length ? danger.reduce((sum, t) => sum + t.y, 0) / danger.length : WORLD_H / 2;
    for (const r of map.rocks) {
      const rx = r.type === 'rock' ? r.x : r.x + r.w / 2;
      const ry = r.type === 'rock' ? r.y : r.y + r.h / 2;
      const rr = r.type === 'rock' ? r.r : Math.max(r.w, r.h) / 2;
      const a = angleBetween(cx, cy, rx, ry);
      cands.push({ x: rx + Math.cos(a) * (rr + bot.r + 22), y: ry + Math.sin(a) * (rr + bot.r + 22), fog: false });
    }
    let best = null;
    let bestS = -Infinity;
    for (const c of cands) {
      if (c.x < 60 || c.x > WORLD_W - 60 || c.y < 60 || c.y > WORLD_H - 60) continue;
      if (map.beach && c.y < map.beach.sandY + 40) continue;
      const travel = dist(bot.x, bot.y, c.x, c.y);
      let sc = Math.random() * 0.8;
      for (const t of danger) {
        const dd = dist(c.x, c.y, t.x, t.y);
        sc += Math.min(dd, 650) / 220;
        const los = hasLineOfSight(map, t.x, t.y, c.x, c.y);
        if (!los) sc += 0.8;
        else if (t.seen && !c.fog && dd < 450) sc -= 3; // avcının gözü önünde siper olmaz
        // Avcının yanından / görüşünden geçen rotaları sevme
        const mxp = (bot.x + c.x) / 2;
        const myp = (bot.y + c.y) / 2;
        const dm = dist(mxp, myp, t.x, t.y);
        if (dm < 260) sc -= 2.5;
        else if (t.seen && dm < 420 && hasLineOfSight(map, t.x, t.y, mxp, myp)) sc -= 1.2;
      }
      if (c.fog) sc += 1.6;
      // 2v2: takım arkadaşıyla aynı sise yığılma (tek sonar ikisini birden yakalamasın)
      for (const al of this.players) {
        if (al === bot || !al.alive || al.team !== bot.team) continue;
        const ax = al.botState?.goalX ?? al.x;
        const ay = al.botState?.goalY ?? al.y;
        if (dist(c.x, c.y, ax, ay) < 260) sc -= 1.5;
      }
      sc -= travel / (urgent ? 110 : 260);
      sc += this._botEdgePenalty(map, c.x, c.y, 150);
      if (this.storm.active && dist(c.x, c.y, this.storm.cx, this.storm.cy) > this.storm.r - 140) sc -= 6;
      if (sc > bestS) {
        bestS = sc;
        best = c;
      }
    }
    if (!best) best = { x: WORLD_W / 2, y: WORLD_H / 2 };
    st.goalX = best.x;
    st.goalY = best.y;
  }

  // 'Kolay' av botu: eski basit davranış (düz kaç, rastgele sis cebine git)
  _botPreyBrainSimple(bot, map, target, bestD) {
    const st = bot.botState;
    let mx = 0;
    let my = 0;
    if (target && bestD < 410) {
      const away = angleBetween(target.x, target.y, bot.x, bot.y);
      const toward = angleBetween(bot.x, bot.y, target.x, target.y);
      bot.aim = toward;
      mx = Math.cos(away) + Math.cos(away + Math.PI / 2 * st.strafeDir) * 0.35;
      my = Math.sin(away) + Math.sin(away + Math.PI / 2 * st.strafeDir) * 0.35;
      if (bot.x < 160) mx += 0.9;
      if (bot.x > WORLD_W - 160) mx -= 0.9;
      if (bot.y < 160) my += 0.9;
      if (bot.y > WORLD_H - 160) my -= 0.9;
      if (st.thinkCd <= 0) {
        st.thinkCd = 0.35 * BOT_LEVELS.easy.thinkMult;
        if (!bot.submerged && bestD < 190 && bot.diveCd <= 0 && bot.breath >= 45 && Math.random() < 0.25) {
          this.toggleDive(bot.id);
        } else if (bot.submerged && (bot.diveTime >= 1.5 || bot.breath < 22)) {
          this.toggleDive(bot.id);
        }
        if (bestD < 150 && bot.spaceCd <= 0 && !bot.submerged) {
          this.triggerSpace(bot.id, away);
        }
        for (let i = 0; i < 2; i++) {
          const it = bot.items[i];
          if (!it || it.usesLeft <= 0 || it.cd > 0) continue;
          const def = ALL_ITEMS[it.id];
          if (def.id === 'buoyancy_kit' && bot.hp < bot.maxHp * 0.55) {
            this.triggerItem(bot.id, i, away);
            break;
          }
          if (def.firearm && bestD < 250 && hasLineOfSight(map, bot.x, bot.y, target.x, target.y)) {
            this.triggerItem(bot.id, i, toward + (Math.random() - 0.5) * 2 * BOT_LEVELS.easy.aimErr);
            break;
          }
          if (['ink_cloud', 'jet_stream', 'decoy_buoy', 'sea_mine', 'kelp_trail'].includes(def.id) && bestD < 240) {
            this.triggerItem(bot.id, i, away);
            break;
          }
          if ((def.id === 'flash_flare' && bestD < 260) || (def.id === 'mirror_shield' && bestD < 200)) {
            this.triggerItem(bot.id, i, toward);
            break;
          }
        }
      }
    } else {
      if (st.repath <= 0 || dist(bot.x, bot.y, st.tx, st.ty) < 40) {
        st.repath = 4.0;
        const fogsNow = this._fogsOf(map);
        const fog = fogsNow[Math.floor(Math.random() * fogsNow.length)];
        st.tx = fog.x + (Math.random() - 0.5) * 40;
        st.ty = fog.y + (Math.random() - 0.5) * 40;
      }
      const dGoal = dist(bot.x, bot.y, st.tx, st.ty);
      if (dGoal > 28) {
        const a = angleBetween(bot.x, bot.y, st.tx, st.ty);
        bot.aim = a;
        mx = Math.cos(a) * 0.7;
        my = Math.sin(a) * 0.7;
      }
      if (bot.hp < bot.maxHp * 0.65 && st.thinkCd <= 0) {
        st.thinkCd = 1.0;
        const kIdx = bot.items.findIndex(it => it.id === 'buoyancy_kit' && it.usesLeft > 0);
        if (kIdx >= 0) this.triggerItem(bot.id, kIdx, bot.aim);
      }
    }
    return { mx, my };
  }

  getLobbySnapshot() {
    return {
      version: GAME_VERSION,
      night: this.night.matches ? this.night : null, // 📊 Gece Özeti (misafirler de görür)
      teamPick: this.teamPick, // ⚖️ son takım dağıtımı
      mapVotes: Object.fromEntries(Object.entries(this.mapVotes).map(([id, v]) => [id, v.val])), // 🗳️ harita oyları
      cup: this.cup, // 🏆 Kupa Gecesi
      phase: this.phase,
      totalRounds: this.totalRounds,
      settings: { ...this.settings },
      round: this.round,
      hunterTeam: this.getHunterTeam(),
      mapIndex: this.mapIndex,
      roundEvent: this.roundEvent,
      scores: { ...this.scores },
      ffaScores: { ...this.ffaScores },
      phaseTimer: Math.ceil(this.phaseTimer),
      slots: this.getActiveSlots(this.phase !== 'lobby').map(s => ({
        idx: s.idx,
        team: s.team,
        id: s.id,
        name: s.name,
        isBot: s.isBot,
        away: Boolean(s.away), // 🔌 bağlantısı koptu, dönene kadar bot oynuyor
        charId: s.charId,
        skinId: s.skinId || 'auto',
        lvl: s.isBot && !s.away ? 0 : (s.lvl || 0),
        items: [...s.items],
        readyItems: s.readyItems,
        skills: [...(s.skills || [])],
        skillPoints: s.skillPoints || 0,
        wins: s.id ? (this.sessionWins[s.id] || 0) : 0
      }))
    };
  }

  getStateSnapshot() {
    return {
      phase: this.phase,
      mode: this.settings.mode,
      round: this.round,
      totalRounds: this.totalRounds,
      mapIndex: this.mapIndex,
      roundEvent: this.roundEvent,
      eventTag: this.settings.eventTag || null,
      mt: Math.round(this.matchTime * 1000), // 🏆 an zamanlarını paket zamanına çevirmek için
      // Son ~7 sn'deki anlar (istemci kendi tamponundan klibi keser) ve maç sonunda en iyisi
      moments: (this.phase === 'playing' || this.phase === 'round_end')
        ? this.moments.filter(m => this.matchTime - m.t1 < 7).map(m => this._momentPacket(m))
        : [],
      potg: this.phase === 'match_end' && this.moments.length ? this._momentPacket(this.bestMoment()) : null,
      forceTps: Boolean(this.settings.forceTps),
      banner: this.banner ? { id: this.banner.id, text: this.banner.text, sub: this.banner.sub, color: this.banner.color } : null,
      scores: { ...this.scores },
      lobbyGoals: this.phase === 'lobby' ? { ...this.lobbyGoals } : null,
      lobbyBall: (this.phase === 'lobby' && this.lobbyBall) ? {
        x: Math.round(this.lobbyBall.x),
        y: Math.round(this.lobbyBall.y),
        vx: Math.round(this.lobbyBall.vx),
        vy: Math.round(this.lobbyBall.vy),
        r: this.lobbyBall.r
      } : null,
      lobbyDummy: (this.phase === 'lobby' && this.lobbyDummy) ? {
        x: this.lobbyDummy.x,
        y: this.lobbyDummy.y,
        r: this.lobbyDummy.r,
        hp: Math.round(this.lobbyDummy.hp),
        maxHp: this.lobbyDummy.maxHp,
        hitAnim: Number((this.lobbyDummy.hitAnim || 0).toFixed(2)),
        lastDmg: this.lobbyDummy.lastDmg || 0
      } : null,
      tutorialMarker: this.tutorialMarker ? { ...this.tutorialMarker } : null,
      ffaScores: { ...this.ffaScores },
      crown: this.crown ? { x: Math.round(this.crown.x), y: Math.round(this.crown.y), holderId: this.crown.holderId } : null,
      crownScores: this.crown ? Object.fromEntries(Object.entries(this.crownScores).map(([k, v]) => [k, Math.round(v)])) : null,
      raid: this.raid ? {
        goal: RAID.goal,
        scores: { ...this.raid.scores },
        chests: { A: { x: this.raid.chests.A.x, y: this.raid.chests.A.y }, B: { x: this.raid.chests.B.x, y: this.raid.chests.B.y } },
        loose: this.raid.loose.map(g => ({ id: g.id, owner: g.owner, x: Math.round(g.x), y: Math.round(g.y), life: Number(g.life.toFixed(1)) }))
      } : null,
      breakables: this.breakables.map(br => ({ id: br.id, x: br.x, y: br.y, r: br.r, hp: Math.round(br.hp), maxHp: br.maxHp, ice: Boolean(br.ice), wreck: br.wreck || undefined, loot: br.loot || undefined })),
      tide: this.currentMap.tide ? { sign: this.tideSign, timer: Number(Math.max(0, this.tideTimer).toFixed(1)), warn: this.currentMap.tide.warn } : null,
      fogs: this.fogs ? this.fogs.map(f => ({ x: Math.round(f.x), y: Math.round(f.y), r: f.r })) : null,
      kraken: this.kraken ? {
        id: this.kraken.id,
        x: Math.round(this.kraken.x),
        y: Math.round(this.kraken.y),
        r: this.kraken.r,
        hp: Math.round(this.kraken.hp),
        maxHp: this.kraken.maxHp,
        warn: this.kraken.warnTimer > 0,
        warnPct: this.kraken.warnTimer > 0 ? Number((1 - this.kraken.warnTimer / (this.kraken.warnMax || 0.85)).toFixed(2)) : 0,
        slamR: this.kraken.slamR,
        enraged: Boolean(this.kraken.enraged),
        aim: Number((this.kraken.aim || 0).toFixed(2))
      } : null,
      edgeTentacles: this.edgeTentacles.map(et => ({
        id: et.id,
        x: Math.round(et.x),
        y: Math.round(et.y),
        nx: Number(et.nx.toFixed(2)),
        ny: Number(et.ny.toFixed(2)),
        angle: Number(et.angle.toFixed(2)),
        r: et.r,
        phase: et.phase,
        pct: Number((1 - Math.max(0, et.timer) / (et.maxTimer || 1)).toFixed(2))
      })),
      tsunami: this.tsunami ? {
        id: this.tsunami.id,
        dir: this.tsunami.dir,
        dx: this.tsunami.dx,
        dy: this.tsunami.dy,
        state: this.tsunami.state,
        timer: Number(Math.max(0, this.tsunami.timer).toFixed(2)),
        maxTelegraph: this.tsunami.maxTelegraph,
        pos: Math.round(this.tsunami.pos),
        thickness: this.tsunami.thickness
      } : null,
      whirl: this.whirl ? {
        dir: this.whirl.dir,
        ph: this.whirl.phase,
        t: Number(Math.max(0, this.whirl.t).toFixed(1)),
        str: Number(this.whirl.str.toFixed(3))
      } : null,
      lighthouse: this.currentMap.lighthouse ? {
        x: this.currentMap.lighthouse.x,
        y: this.currentMap.lighthouse.y,
        range: this.currentMap.lighthouse.range,
        halfAngle: this.currentMap.lighthouse.halfAngle,
        angle: Number(this.lighthouseAngle.toFixed(2))
      } : null,
      gale: this.gale ? {
        id: this.gale.id,
        dir: this.gale.dir,
        dx: this.gale.dx,
        dy: this.gale.dy,
        state: this.gale.state,
        timer: Number(Math.max(0, this.gale.timer).toFixed(2)),
        max: this.gale.max,
        push: this.currentMap.gale?.push || 0
      } : null,
      phaseTimer: Number(this.phaseTimer.toFixed(1)),
      roundWinnerRole: this.roundWinnerRole,
      roundWinnerTeam: this.roundWinnerTeam,
      roundWinnerName: this.roundWinnerName,
      roundReason: this.roundReason,
      slowMo: this.phase === 'round_end' && this.phaseTimer > 4.25,
      megaChest: this.megaChest ? {
        x: Math.round(this.megaChest.x),
        y: Math.round(this.megaChest.y),
        r: this.megaChest.r,
        progress: Number(this.megaChest.progress.toFixed(2)),
        duration: this.megaChest.duration,
        contested: Boolean(this.megaChest.contested)
      } : null,
      pings: this.pings.map(pg => ({
        id: pg.id,
        x: Math.round(pg.x),
        y: Math.round(pg.y),
        team: pg.team,
        by: pg.by,
        life: Number(pg.life.toFixed(2)),
        maxLife: pg.maxLife
      })),
      matchWinnerTeam: this.matchWinnerTeam,
      matchWinnerName: this.matchWinnerName,
      matchStats: this.phase === 'match_end' ? Object.values(this.matchStats) : undefined,
      night: this.phase === 'match_end' && this.night.matches ? this.night : undefined, // 📊
      cup: this.phase === 'match_end' && this.cup ? this.cup : undefined, // 🏆
      cupGains: this.phase === 'match_end' && this.cup ? this.lastCupGains : undefined,
      players: this.players.map(p => ({
        id: p.id,
        slotIdx: p.slotIdx,
        name: p.name,
        team: p.team,
        role: p.role,
        isBot: p.isBot,
        charId: p.charId,
        skinId: p.skinId || 'auto',
        x: Number(p.x.toFixed(1)),
        y: Number(p.y.toFixed(1)),
        vx: Math.round(p.vx),
        vy: Math.round(p.vy),
        // İstemci tahmini için: son işlenen input sırası + ne kadar süredir uygulandığı,
        // efektif azami hız ve dash/ram kayma süresi
        seq: this.inputs[p.id]?.seq ?? undefined,
        seqAge: this.inputs[p.id]?.seq != null ? Number(this.inputs[p.id].age.toFixed(3)) : undefined,
        ms: Math.round(p.moveSpd ?? 0),
        glide: Number(Math.max(p.ramActive || 0, p.dashTimer || 0).toFixed(3)),
        aim: Number(p.aim.toFixed(2)),
        hp: Math.round(p.hp),
        maxHp: p.maxHp,
        lives: p.lives ?? 1,
        maxLives: p.maxLives ?? 1,
        respawnTimer: Number((p.respawnTimer || 0).toFixed(1)),
        breath: Math.round(p.breath || 0),
        maxBreath: p.maxBreath || 70,
        breathRegen: p.breathRegenDelay <= 0 && p.breath < p.maxBreath,
        shield: Math.round(p.shield || 0),
        alive: p.alive,
        sinkingAnim: Number(p.sinkingAnim.toFixed(2)),
        items: p.items.map(it => ({
          id: it.id,
          usesLeft: it.usesLeft,
          maxUses: it.maxUses,
          firearm: it.firearm,
          melee: Boolean(it.melee),
          longCd: Boolean(it.longCd),
          cd: Number(it.cd.toFixed(1)),
          maxCd: it.longCd ? 20 : (ALL_ITEMS[it.id]?.cooldown || 1)
        })),
        spaceCd: Number(p.spaceCd.toFixed(1)),
        spaceMaxCd: (p.role === 'hunter' || p.role === 'ffa') ? 2.3 : 4.4,
        submerged: p.submerged,
        fly: p.flyTimer > 0 ? Number(p.flyTimer.toFixed(1)) : undefined, // 🚀 kalan uçuş süresi
        fb: p.flyTimer > 0 ? Number(p.flyBloom.toFixed(2)) : undefined, // 🚀 saçılma (nişangâh halkası)
        diveTime: Number(p.diveTime.toFixed(1)),
        diveCd: Number(p.diveCd.toFixed(1)),
        emote: p.emote || null,
        emoteTimer: p.emote ? Number(p.emoteTimer.toFixed(2)) : 0,
        mirrorTimer: Number((p.mirrorTimer || 0).toFixed(1)),
        ramActive: p.ramActive > 0,
        speedBoost: p.speedBoost > 0,
        speedBoostSec: Number(p.speedBoost.toFixed(1)),
        slowTimer: p.slowTimer > 0,
        slowSec: Number(p.slowTimer.toFixed(1)),
        rootTimer: p.rootTimer > 0,
        rootSec: Number(p.rootTimer.toFixed(1)),
        stunTimer: p.stunTimer > 0,
        stunSec: Number(p.stunTimer.toFixed(1)),
        blindTimer: Number(p.blindTimer.toFixed(2)),
        revealTimer: p.revealTimer > 0,
        inFog: p.inFog,
        inInk: p.inInk,
        inCurrent: p.inCurrent,
        inWhirl: p.inWhirl || undefined,
        inShallow: p.inShallow,
        onIce: Boolean(p.onIce),
        onLand: Boolean(p.onLand),
        inStorm: p.inStorm,
        bounty: Boolean(p.bounty),
        streak: p.streak || 0,
        hasCrown: Boolean(this.crown && this.crown.holderId === p.id),
        hasGold: Boolean(this.raid && this.raid.carriers[p.id]),
        sinks: p.sinks,
        deathRecap: !p.alive && p.deathRecap ? p.deathRecap : null
      })),
      projectiles: this.projectiles.map(pr => ({
        id: pr.id,
        ownerId: pr.ownerId ?? null, // misafir kendi mermisini gecikmesiz çizer
        kind: pr.kind,
        team: pr.team,
        x: Math.round(pr.x),
        y: Math.round(pr.y),
        vx: Math.round(pr.vx),
        vy: Math.round(pr.vy),
        r: pr.r,
        color: pr.color
      })),
      traps: this.traps.map(tr => ({
        id: tr.id,
        kind: tr.kind,
        team: tr.team,
        x: Math.round(tr.x),
        y: Math.round(tr.y),
        r: Math.round(tr.r),
        armed: tr.armTimer <= 0
      })),
      zones: this.zones.map(z => ({
        id: z.id,
        kind: z.kind,
        team: z.team,
        x: Math.round(z.x),
        y: Math.round(z.y),
        r: Math.round(z.r),
        life: Number(z.life.toFixed(1)),
        maxLife: z.maxLife
      })),
      decoys: this.decoys.map(d => ({
        id: d.id,
        team: d.team,
        role: d.role,
        charId: d.charId,
        name: d.name,
        x: Math.round(d.x),
        y: Math.round(d.y),
        aim: Number(d.aim.toFixed(2))
      })),
      powerups: this.powerups.map(pu => ({
        id: pu.id,
        kind: pu.kind,
        x: Math.round(pu.x),
        y: Math.round(pu.y)
      })),
      barrels: this.barrels.map(b => ({
        id: b.id,
        x: Math.round(b.x),
        y: Math.round(b.y),
        vx: Math.round(b.vx),
        vy: Math.round(b.vy),
        hot: b.fuse > 0
      })),
      rescueBuoys: this.rescueBuoys.map(rb => ({
        id: rb.id,
        name: rb.name,
        team: rb.team,
        role: rb.role,
        x: Math.round(rb.x),
        y: Math.round(rb.y),
        r: rb.r,
        pct: Number(clamp(rb.progress / rb.duration, 0, 1).toFixed(2)),
        life: Math.ceil(rb.life)
      })),
      storm: this.storm.active ? {
        active: true,
        cx: Math.round(this.storm.cx),
        cy: Math.round(this.storm.cy),
        r: Math.round(this.storm.r)
      } : { active: false },
      floatTexts: this.floatTexts.map(ft => ({
        id: ft.id,
        x: Math.round(ft.x),
        y: Math.round(ft.y),
        text: ft.text,
        color: ft.color,
        alpha: Number(clamp(ft.life / ft.maxLife, 0, 1).toFixed(2))
      })),
      pulses: this.pulses.map(pu => ({
        id: pu.id,
        x: Math.round(pu.x),
        y: Math.round(pu.y),
        r: Math.round(pu.r),
        maxR: pu.maxR,
        kind: pu.kind,
        team: pu.team,
        alpha: Number(clamp(pu.life / pu.maxLife, 0, 1).toFixed(2))
      })),
      meleeSwings: this.meleeSwings.map(ms => ({
        id: ms.id,
        ownerId: ms.ownerId ?? null,
        kind: ms.kind,
        team: ms.team,
        x: Math.round(ms.x),
        y: Math.round(ms.y),
        angle: Number(ms.angle.toFixed(2)),
        range: ms.range,
        arc: ms.arc,
        pct: Number(clamp(1 - ms.life / ms.maxLife, 0, 1).toFixed(2))
      })),
      sinkEffects: this.sinkEffects.map(se => ({
        id: se.id,
        x: Math.round(se.x),
        y: Math.round(se.y),
        name: se.name,
        life: Number(se.life.toFixed(2)),
        maxLife: se.maxLife
      })),
      feed: this.feed.map(f => ({ id: f.id, text: f.text, kind: f.kind }))
    };
  }
}
