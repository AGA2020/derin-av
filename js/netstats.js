// 📊 Ağ & performans ölçümü: ölçüm ekranı (I tuşu / ping rozeti) ve bulut telemetrisi için
// saf yardımcılar. DOM'a dokunmaz → node testlerinde de çalışır.

// Son `windowMs` içindeki olayların saniyelik hızı (paket/s, bayt/s, kare/s ...)
export class RollingRate {
  constructor(windowMs = 2000) {
    this.windowMs = windowMs;
    this.events = [];
  }

  add(now, amount = 1) {
    this.events.push([now, amount]);
    this._trim(now);
  }

  _trim(now) {
    const cut = now - this.windowMs;
    let i = 0;
    while (i < this.events.length && this.events[i][0] < cut) i++;
    if (i) this.events.splice(0, i);
  }

  perSec(now) {
    this._trim(now);
    if (!this.events.length) return 0;
    const span = Math.max(500, Math.min(this.windowMs, now - this.events[0][0]));
    let sum = 0;
    for (const e of this.events) sum += e[1];
    return (sum * 1000) / span;
  }
}

// Kare süreleri: FPS ve son 2 sn'deki en kötü kare (takılma)
export class FrameStats {
  constructor(windowMs = 2000) {
    this.windowMs = windowMs;
    this.frames = [];
  }

  add(now, dtMs) {
    this.frames.push([now, dtMs]);
    const cut = now - this.windowMs;
    let i = 0;
    while (i < this.frames.length && this.frames[i][0] < cut) i++;
    if (i) this.frames.splice(0, i);
  }

  get fps() {
    const n = this.frames.length;
    if (n < 2) return 0;
    const span = this.frames[n - 1][0] - this.frames[0][0];
    return span > 0 ? ((n - 1) * 1000) / span : 0;
  }

  get worstMs() {
    let w = 0;
    for (const f of this.frames) w = Math.max(w, f[1]);
    return w;
  }
}

// Ping örnekleri: ortalama + dalgalanma (ardışık farkların ortalaması)
export class PingStats {
  constructor(keep = 10) {
    this.keep = keep;
    this.samples = [];
  }

  add(ms) {
    if (!Number.isFinite(ms)) return;
    this.samples.push(ms);
    if (this.samples.length > this.keep) this.samples.shift();
  }

  get avg() {
    if (!this.samples.length) return null;
    return this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
  }

  get jitter() {
    if (this.samples.length < 2) return null;
    let d = 0;
    for (let i = 1; i < this.samples.length; i++) d += Math.abs(this.samples[i] - this.samples[i - 1]);
    return d / (this.samples.length - 1);
  }
}

// 🎚️ Otomatik grafik kalitesi: FPS bir süre düşük kalırsa kaliteyi bir kademe düşürür.
// Yalnızca düşürür (geri yükseltmez → kalite gidip gelmez). Oyuncu kaliteyi kendisi
// seçtiyse main.js bunu hiç çalıştırmaz.
export const QUALITY_ORDER = ['ultra', 'medium', 'low'];

export class AutoQuality {
  constructor({ lowFps = 40, holdMs = 4000, warmupMs = 3000, cooldownMs = 8000 } = {}) {
    this.lowFps = lowFps;
    this.holdMs = holdMs; // FPS bu kadar süre üst üste düşük kalmalı
    this.warmupMs = warmupMs; // ekrana girince / sekme dönünce yükleme takılmalarını sayma
    this.cooldownMs = cooldownMs; // iki düşürme arasında yeni kalitenin oturmasını bekle
    this.activeSince = 0;
    this.lowSince = 0;
    this.lastChangeAt = -Infinity;
    this.downgrades = 0;
  }

  // Ekran değişince ya da uzun kare boşluğundan (arka plan sekmesi) sonra baştan say
  reset(now) {
    this.activeSince = now;
    this.lowSince = 0;
  }

  // Düşürülmesi gerekiyorsa yeni kaliteyi, gerekmiyorsa null döndürür
  update(now, fps, quality, active) {
    if (!active) {
      this.activeSince = 0;
      this.lowSince = 0;
      return null;
    }
    if (!this.activeSince) this.activeSince = now;
    if (now - this.activeSince < this.warmupMs) return null;
    const idx = QUALITY_ORDER.indexOf(quality);
    if (idx < 0 || idx >= QUALITY_ORDER.length - 1) return null; // zaten en düşük
    if (!(fps > 0) || fps >= this.lowFps) {
      this.lowSince = 0;
      return null;
    }
    if (!this.lowSince) this.lowSince = now;
    if (now - this.lowSince < this.holdMs || now - this.lastChangeAt < this.cooldownMs) return null;
    this.lowSince = 0;
    this.lastChangeAt = now;
    this.downgrades += 1;
    return QUALITY_ORDER[idx + 1];
  }
}

// Eşikler: [iyi sınırı, idare eder sınırı]. higherIsBetter → büyük değer iyi (FPS, paket/s).
export const THRESHOLDS = {
  ping: { good: 90, warn: 180 },
  jitter: { good: 15, warn: 40 },
  extrapPct: { good: 3, warn: 10 },
  correction: { good: 4, warn: 12 },
  fps: { good: 50, warn: 30, higherIsBetter: true },
  worstFrame: { good: 40, warn: 80 },
  stateRate: { good: 20, warn: 12, higherIsBetter: true },
  tickRate: { good: 55, warn: 45, higherIsBetter: true },
  tickGap: { good: 40, warn: 80 }
};

export function grade(metric, value) {
  const t = THRESHOLDS[metric];
  if (!t || value == null || !Number.isFinite(value)) return 'na';
  if (t.higherIsBetter) return value >= t.good ? 'good' : value >= t.warn ? 'warn' : 'bad';
  return value <= t.good ? 'good' : value <= t.warn ? 'warn' : 'bad';
}

// Ölçümlerden tek satırlık, oyuncunun anlayacağı teşhis: lag'in asıl kaynağı ne?
// m: { role: 'client'|'host', ping, jitter, extrapPct, stateRate, fps, worstFrame, correction, tickRate, tickGap, linkState }
export function diagnose(m) {
  const issues = [];
  const add = (sev, text) => issues.push({ sev, text });
  const g = (k) => grade(k, m[k]);

  if (g('fps') === 'bad') add(3, 'FPS düşük — grafik kalitesini düşür (lag ağdan değil, bilgisayardan)');
  else if (g('worstFrame') === 'bad') add(2, 'Ara ara kare takılması — arka plandaki uygulamaları kapat ya da kaliteyi düşür');

  if (m.role === 'host') {
    if (g('tickRate') === 'bad' || g('tickGap') === 'bad') add(3, 'Oda kurucusu zorlanıyor — simülasyon yavaş, odadaki herkes etkilenir');
  } else {
    if (g('stateRate') === 'bad') add(3, 'Kurucudan paket az geliyor — kurucunun bağlantısı ya da sunucu tıkanık');
    if (g('ping') === 'bad') {
      add(2, m.linkState === 'relay'
        ? 'Ping yüksek — kurucuya doğrudan bağlanılamadı, paketler sunucu üzerinden dolaşıyor'
        : 'Ping yüksek — sunucuya uzaklık / internet hattı');
    }
    if (g('jitter') === 'bad' || g('extrapPct') === 'bad') add(2, 'Bağlantı dalgalı — paketler düzensiz geliyor (Wi-Fi ise kabloya geçmeyi dene)');
    if (g('correction') === 'bad') add(1, 'Tahmin sık düzeltiliyor — çarpışma/itme yoğun ya da ping dalgalı');
  }
  if (!issues.length) {
    const warn = ['fps', 'ping', 'jitter', 'extrapPct', 'stateRate', 'tickRate'].some(k => g(k) === 'warn');
    return { level: warn ? 'warn' : 'good', text: warn ? 'İdare eder — sınırda değerler var' : 'Her şey yolunda' };
  }
  issues.sort((a, b) => b.sev - a.sev);
  return { level: issues[0].sev >= 2 ? 'bad' : 'warn', text: issues[0].text };
}

// ---- Bulut telemetrisi: tur sonunda oyuncu başına ağ örneği toplanır ----

export function emptyNetAgg() {
  return {
    samples: 0,
    pingSum: 0,
    jitterSum: 0,
    fpsSum: 0,
    extrapSum: 0,
    ping: { lt80: 0, lt150: 0, lt250: 0, ge250: 0 },
    fps: { lt30: 0, lt50: 0, ge50: 0 },
    hostSamples: 0,
    hostFpsSum: 0,
    hostFpsCount: 0,
    hostTickGapSum: 0,
    hostStruggling: 0,
    p2p: 0, // 🔗 doğrudan (P2P) bağlı misafir örneği
    p2pKnown: 0, // bağlantı türünü bildiren (v10.5+) misafir örneği
    // 🎚️ Grafik kalitesi (v10.7+): hangi kalitede oynanıyor, düşük FPS'liler hangi kalitedeydi,
    // otomatik düşürme kaç örnekte devreye girdi ve o oyuncuların FPS'i ne oldu
    gfx: { ultra: 0, medium: 0, low: 0, '2d': 0 },
    gfxLt30: { ultra: 0, medium: 0, low: 0, '2d': 0 },
    autoQ: 0,
    autoQFpsSum: 0,
    autoQFpsCount: 0,
    hostGfx: { ultra: 0, medium: 0, low: 0, '2d': 0 },
    hostAutoQ: 0
  };
}

export const GFX_LEVELS = ['ultra', 'medium', 'low', '2d'];

// Örnekteki kalite bilgisini sayaçlara ekle (misafirden gelen veri: bilinmeyen değerler yok sayılır)
function addGfx(agg, s, gfxKey, autoKey) {
  if (!GFX_LEVELS.includes(s.q)) return;
  agg[gfxKey] = agg[gfxKey] || {};
  agg[gfxKey][s.q] = (agg[gfxKey][s.q] || 0) + 1;
  if (s.aq === 1) agg[autoKey] = (agg[autoKey] || 0) + 1;
}

// Misafir örneği: { ping, jitter, fps, extrapPct, p2p, q: grafik kalitesi, aq: 1 = otomatik düşürüldü }
export function addGuestSample(agg, s) {
  if (!s || !Number.isFinite(s.ping)) return agg;
  agg.samples += 1;
  agg.pingSum += s.ping;
  agg.jitterSum += Number.isFinite(s.jitter) ? s.jitter : 0;
  agg.fpsSum += Number.isFinite(s.fps) ? s.fps : 0;
  agg.extrapSum += Number.isFinite(s.extrapPct) ? s.extrapPct : 0;
  const p = s.ping;
  agg.ping[p < 80 ? 'lt80' : p < 150 ? 'lt150' : p < 250 ? 'lt250' : 'ge250'] += 1;
  if (Number.isFinite(s.fps)) agg.fps[s.fps < 30 ? 'lt30' : s.fps < 50 ? 'lt50' : 'ge50'] += 1;
  if (s.p2p === 0 || s.p2p === 1) {
    agg.p2pKnown = (agg.p2pKnown || 0) + 1;
    agg.p2p = (agg.p2p || 0) + s.p2p;
  }
  addGfx(agg, s, 'gfx', 'autoQ');
  if (GFX_LEVELS.includes(s.q) && Number.isFinite(s.fps)) {
    if (s.fps < 30) {
      agg.gfxLt30 = agg.gfxLt30 || {};
      agg.gfxLt30[s.q] = (agg.gfxLt30[s.q] || 0) + 1;
    }
    if (s.aq === 1) {
      agg.autoQFpsSum = (agg.autoQFpsSum || 0) + s.fps;
      agg.autoQFpsCount = (agg.autoQFpsCount || 0) + 1;
    }
  }
  return agg;
}

// Host örneği: { fps, tickGap, tickRate, q, aq }
export function addHostSample(agg, s) {
  if (!s) return agg;
  agg.hostSamples += 1;
  if (Number.isFinite(s.fps)) {
    agg.hostFpsSum += s.fps;
    agg.hostFpsCount = (agg.hostFpsCount || 0) + 1;
  }
  agg.hostTickGapSum += Number.isFinite(s.tickGap) ? s.tickGap : 0;
  if (grade('tickRate', s.tickRate) === 'bad' || grade('tickGap', s.tickGap) === 'bad') agg.hostStruggling += 1;
  addGfx(agg, s, 'hostGfx', 'hostAutoQ');
  return agg;
}

export function mergeNetAgg(a, b) {
  const out = a || emptyNetAgg();
  if (!b) return out;
  for (const k of ['samples', 'pingSum', 'jitterSum', 'fpsSum', 'extrapSum', 'hostSamples', 'hostFpsSum', 'hostFpsCount', 'hostTickGapSum', 'hostStruggling', 'p2p', 'p2pKnown', 'autoQ', 'autoQFpsSum', 'autoQFpsCount', 'hostAutoQ']) {
    out[k] = (out[k] || 0) + (b[k] || 0);
  }
  for (const group of ['ping', 'fps', 'gfx', 'gfxLt30', 'hostGfx']) {
    out[group] = out[group] || {};
    for (const [k, v] of Object.entries(b[group] || {})) out[group][k] = (out[group][k] || 0) + (v || 0);
  }
  return out;
}
