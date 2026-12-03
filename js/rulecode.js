// 🔗 ÖZEL KURAL KODU — oda ayarlarını kısa bir koda sıkıştırır (DA-XXXX-XXXX)
// Discord'a yapıştırılır, başka biri kendi odasında tek tıkla aynı kuralları kurar.
// Karışık tabanlı (mixed radix) paket + 11 bit sağlama + karıştırma → Crockford base32, 8 karakter.
// Saf mantık: DOM yok → Node testlerinde çalışır.

import { SEA_MAPS, ROUND_EVENT_MAP } from './data.js?v=15.0';

const BOOL = [false, true];

// Sıra DEĞİŞMEMELİ (eski kodlar bozulur). Yeni alan eklenecekse RULE_VERSION artırılır.
export const RULE_FIELDS = [
  { key: 'mode', vals: ['2v2', '1v1', 'ffa', 'crown', 'raid'] },
  { key: 'teamSize', vals: [2, 3] },
  { key: 'totalRounds', vals: [2, 4, 6, 8] },
  { key: 'roundDuration', vals: [45, 60, 85, 120, 180] },
  { key: 'hpMult', vals: [0.75, 1, 1.4] },
  { key: 'lives', vals: [1, 2, 3] },
  { key: 'mapMode', vals: ['rotate', '0', '1', '2', '3', '4', '5', '6', '7', '8'] },
  { key: 'eventMode', vals: ['random', 'off', 'barut_yagmuru', 'seken_mermiler', 'gece_sisi', 'kasirga_hizi', 'derin_deniz', 'hazine_firtinasi', 'kraken_uyanisi', 'tsunami'] },
  { key: 'firearmMode', vals: ['long_cd', 'single'] },
  { key: 'botLevel', vals: ['easy', 'normal', 'hard'] },
  { key: 'skillTree', vals: BOOL },
  { key: 'randomItems', vals: BOOL },
  { key: 'forceTps', vals: BOOL },
  { key: 'powerups', vals: BOOL },
  { key: 'barrels', vals: BOOL },
  { key: 'storm', vals: BOOL },
  { key: 'rescue', vals: BOOL }
];

export const RULE_VERSION = 0; // 0..3
const VERSIONS = 4;

// 🌀 v15.0: 9. harita (Girdap Gözü, '8') için mapMode genişledi. Yer kalmadığından iki düzen var:
//  · Eski düzen (v0): mapMode 0..7. Bu değerlere sığan ayarlar AYNI kodu üretmeye devam eder
//    (eski kodlar, favoriler ve Discord'a yapıştırılmış kodlar bozulmaz).
//  · Geniş düzen: n = LEGACY_PAYLOAD + paket. Eski istemci bunu "gelecek sürümün kodu" sayıp reddeder.
const LEGACY_FIELDS = RULE_FIELDS.map(f => (f.key === 'mapMode' ? { ...f, vals: f.vals.slice(0, 9) } : f));
const LEGACY_PAYLOAD = LEGACY_FIELDS.reduce((m, f) => m * f.vals.length, 1);
const WIDE_PAYLOAD = RULE_FIELDS.reduce((m, f) => m * f.vals.length, 1);
const CHK = 2048; // 11 bit sağlama
const SPACE = 2 ** 40; // 32^8
const MUL = 0x9e3779b1; // tek sayı → mod 2^40 tersinir
const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford (I L O U yok)

// Standart (varsayılan) kurallar — özet sadece farkları yazar
export const RULE_DEFAULTS = {
  mode: '2v2', teamSize: 2, totalRounds: 4, roundDuration: 85, hpMult: 1, lives: 1,
  mapMode: 'rotate', eventMode: 'random', firearmMode: 'long_cd', botLevel: 'normal',
  skillTree: true, randomItems: false, forceTps: false, powerups: true, barrels: true, storm: true, rescue: true
};

const PAYLOAD_SPACE = LEGACY_PAYLOAD * VERSIONS;

// mod 2^40 çarpma (Number taşmasın diye 20 bitlik parçalarla)
function mulMod40(a, b) {
  const lo = 2 ** 20;
  const aH = Math.floor(a / lo), aL = a % lo;
  const bH = Math.floor(b / lo), bL = b % lo;
  const mid = (aH * bL + aL * bH) % lo;
  return ((mid * lo) % SPACE + aL * bL) % SPACE;
}
// MUL'un mod 2^40 tersi (Newton)
const MUL_INV = (() => {
  let x = MUL; // MUL*x ≡ 1 (mod 2^k) — her adımda doğru bit sayısı ikiye katlanır
  for (let i = 0; i < 6; i++) x = mulMod40(x, (2 + SPACE - mulMod40(MUL, x)) % SPACE);
  return x;
})();

function checksum(n) {
  // FNV benzeri 32 bit karışım → 11 bit
  let h = 2166136261 >>> 0;
  let v = n;
  for (let i = 0; i < 6; i++) {
    h = (h ^ (v % 256)) >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
    v = Math.floor(v / 256);
  }
  h = (h ^ (h >>> 15)) >>> 0;
  return h % CHK;
}

function fieldIndex(f, v) {
  if (f.key === 'eventMode' && v === undefined) return 0;
  const i = f.vals.findIndex(x => String(x) === String(v));
  return i;
}

// Ayarlar → 'DA-XXXX-XXXX' (geçersiz alan varsa varsayılan değer kullanılır)
export function encodeRules(settings) {
  const s = { ...RULE_DEFAULTS, ...(settings || {}) };
  if (!settings?.eventMode && settings?.roundEvents === false) s.eventMode = 'off';
  const idx = RULE_FIELDS.map(f => {
    const i = fieldIndex(f, s[f.key]);
    return i < 0 ? fieldIndex(f, RULE_DEFAULTS[f.key]) : i;
  });
  const legacy = LEGACY_FIELDS.every((f, k) => idx[k] < f.vals.length);
  let n = legacy ? RULE_VERSION : 0;
  RULE_FIELDS.forEach((f, k) => {
    n = n * (legacy ? LEGACY_FIELDS[k] : f).vals.length + idx[k];
  });
  if (!legacy) n += LEGACY_PAYLOAD;
  let v = mulMod40(n * CHK + checksum(n), MUL);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out = ALPHA[v % 32] + out;
    v = Math.floor(v / 32);
  }
  return `DA-${out.slice(0, 4)}-${out.slice(4)}`;
}

// Metinden kodu bul (Discord mesajının tamamı yapıştırılsa da çalışır)
export function extractRuleCode(text) {
  const t = String(text || '').toUpperCase();
  const m = t.match(/DA[\s-]*([0-9A-Z]{4})[\s-]*([0-9A-Z]{4})(?![0-9A-Z])/) || t.match(/^\s*([0-9A-Z]{4})[\s-]*([0-9A-Z]{4})\s*$/);
  if (!m) return null;
  return (m[1] + m[2]).replace(/O/g, '0').replace(/[IL]/g, '1');
}

// Kod (ya da kodu içeren metin) → ayar yaması | null (bozuk/yanlış yazılmışsa)
export function decodeRules(text) {
  const raw = extractRuleCode(text);
  if (!raw || raw.length !== 8) return null;
  let v = 0;
  for (const ch of raw) {
    const d = ALPHA.indexOf(ch);
    if (d < 0) return null;
    v = v * 32 + d;
  }
  const x = mulMod40(v, MUL_INV);
  const chk = x % CHK;
  let n = Math.floor(x / CHK);
  if (checksum(n) !== chk) return null;
  let fields = LEGACY_FIELDS;
  if (n >= LEGACY_PAYLOAD && n < LEGACY_PAYLOAD + WIDE_PAYLOAD) {
    fields = RULE_FIELDS; // 🌀 geniş düzen
    n -= LEGACY_PAYLOAD;
  } else if (n >= PAYLOAD_SPACE) {
    return null;
  }
  const patch = {};
  for (let i = fields.length - 1; i >= 0; i--) {
    const f = fields[i];
    patch[f.key] = f.vals[n % f.vals.length];
    n = Math.floor(n / f.vals.length);
  }
  if (n !== RULE_VERSION) return null; // gelecek sürümün kodu
  patch.roundEvents = patch.eventMode !== 'off';
  return patch;
}

export function formatRuleCode(text) {
  const raw = extractRuleCode(text);
  return raw ? `DA-${raw.slice(0, 4)}-${raw.slice(4)}` : null;
}

// İki ayar seti kodlanabilir alanlarda aynı mı?
export function rulesEqual(a, b) {
  return encodeRules(a) === encodeRules(b);
}

const MODE_LABEL = { '2v2': '👥 Takım', '1v1': '⚔️ 1v1', ffa: '💀 FFA', crown: '👑 Altın Taç', raid: '💰 Sandık Baskını' };

// Kısa özet: mod · tur · süre · kalp + standarttan farklı olanlar
export function rulesSummary(settings, maxParts = 99) {
  const s = { ...RULE_DEFAULTS, ...(settings || {}) };
  const tsl = s.teamSize === 3 ? '3v3' : '2v2';
  let mode = MODE_LABEL[s.mode] || s.mode;
  if (s.mode === '2v2') mode = `👥 ${tsl}`;
  if (s.mode === 'raid') mode = `💰 Baskın ${tsl}`;
  const parts = [mode, `${s.totalRounds} Tur`, `${s.roundDuration} sn`, `${'❤️'.repeat(s.lives || 1)}`];
  if (Number(s.hpMult) !== 1) parts.push(`%${Math.round(s.hpMult * 100)} Can`);
  if (s.mapMode !== 'rotate') {
    const m = SEA_MAPS[Number(s.mapMode)];
    parts.push(m ? `${m.icon || '🗺️'} ${m.name}` : '🗺️ Sabit Harita');
  }
  if (s.eventMode === 'off') parts.push('🚫 Olay Yok');
  else if (ROUND_EVENT_MAP[s.eventMode]) parts.push(`${ROUND_EVENT_MAP[s.eventMode].icon} ${ROUND_EVENT_MAP[s.eventMode].name}`);
  if (s.firearmMode === 'single') parts.push('🔥 Tek Atım');
  if (s.botLevel !== 'normal') parts.push(s.botLevel === 'hard' ? '😈 Zor Bot' : '🙂 Kolay Bot');
  if (s.randomItems) parts.push('🎲 Sürpriz İtem');
  if (s.forceTps) parts.push('🎥 Sadece 3D');
  if (!s.skillTree) parts.push('🌿 Ağaç Yok');
  if (!s.powerups) parts.push('📦 Sandık Yok');
  if (!s.barrels) parts.push('🧨 Fıçı Yok');
  if (!s.storm) parts.push('🌪️ Fırtına Yok');
  if (!s.rescue && s.mode === '2v2') parts.push('🛟 Kurtarma Yok');
  return parts.slice(0, maxParts).join(' · ');
}

// Discord'a yapıştırılacak tek satır (kod `...` içinde → tek tıkla seçilir)
export function ruleShareText(settings) {
  return `🔗 **Derin Av kural kodu:** \`${encodeRules(settings)}\`\n${rulesSummary(settings)}\n_(Lobi → ⚙️ Ayarlar → 🔗 Kural Kodu → yapıştır)_`;
}

// ⭐ Favori kurallar (tarayıcıda saklanır)
export const RULE_FAVS_MAX = 8;

export function normalizeFavs(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set();
  const out = [];
  for (const f of list) {
    const code = formatRuleCode(f?.code);
    if (!code || seen.has(code) || !decodeRules(code)) continue;
    seen.add(code);
    out.push({ code, name: String(f.name || '').slice(0, 40) || rulesSummary(decodeRules(code), 3) });
    if (out.length >= RULE_FAVS_MAX) break;
  }
  return out;
}

// En yeni başa; aynı kod varsa adı güncellenip başa alınır; sınır aşılırsa en eskisi düşer
export function addFav(list, settings, name) {
  const code = encodeRules(settings);
  const rest = normalizeFavs(list).filter(f => f.code !== code);
  return normalizeFavs([{ code, name: name || rulesSummary(settings, 4) }, ...rest]);
}

export function removeFav(list, code) {
  const c = formatRuleCode(code);
  return normalizeFavs(list).filter(f => f.code !== c);
}
