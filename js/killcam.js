// 🎥 KILLCAM — Batınca son birkaç saniyenin katilin gözünden tekrarı
// Her istemci (kurucu ve misafir) son ~6 sn'lik 'state' paketlerini halka tamponda tutar.
// Batınca tampon kesilir ve ölüm anı yavaş çekimle, ara değerlenerek yeniden oynatılır.
// Saf mantık: DOM / renderer yok → Node testlerinde de çalışır.

import { makeEntry, blendEntries } from './interp.js?v=13.9';

export const KILLCAM = {
  keepMs: 6500, // tamponda tutulan süre
  preMs: 3600, // ölümden önce gösterilen süre
  postMs: 700, // ölümden sonra gösterilen süre (batış animasyonu)
  slowBeforeMs: 650, // ölümden şu kadar önce yavaş çekim başlar...
  slowAfterMs: 250, // ...ve şu kadar sonra biter
  slowRate: 0.4, // yavaş çekim hızı
  startDelayMs: 900, // batınca tekrar başlamadan önce kısa bekleme (batış anı canlı görülsün)
  minMs: 1500, // bundan kısa tekrar gösterilmez (ör. hemen yeniden doğulacaksa)
  quickPostMs: 300 // yeniden doğma yakınsa: yavaş çekimsiz kısa tekrar
};

export class KillcamRecorder {
  constructor(keepMs = KILLCAM.keepMs, phases = ['playing']) {
    this.keepMs = keepMs;
    this.phases = phases;
    this.buf = [];
  }

  reset() {
    this.buf = [];
  }

  // Sadece oyun sırasındaki paketler tutulur; tur değişince tampon sıfırlanır.
  record(state) {
    if (!state || !Number.isFinite(state.ts)) return;
    if (!this.phases.includes(state.phase)) {
      if (this.buf.length) this.buf = [];
      return;
    }
    const last = this.buf[this.buf.length - 1];
    if (last) {
      if (state.round !== last.state.round || state.ts < last.ts - 2000) this.buf = [];
      else if (state.ts <= last.ts) return;
    }
    this.buf.push(makeEntry(state));
    while (this.buf.length > 2 && this.buf[0].ts < state.ts - this.keepMs) this.buf.shift();
  }

  // myId'nin canlıdan batığa geçtiği ilk paketin zamanı (yoksa null)
  findDeathTs(myId) {
    let wasAlive = false;
    let deathTs = null;
    for (const e of this.buf) {
      const p = e.players.get(myId);
      if (!p) continue;
      if (p.alive) wasAlive = true;
      else if (wasAlive) { deathTs = e.ts; wasAlive = false; }
    }
    return deathTs;
  }

  clip(fromTs, toTs) {
    return this.buf.filter(e => e.ts >= fromTs && e.ts <= toTs);
  }
}

// Tekrar oynatıcı: sanal saat (paket zaman damgası, ms) ölüm anı çevresinde yavaşlar.
export class KillcamPlayer {
  // Seçenekler: viewerId (kamerayı zorla), focusTs (yavaş çekim anları; varsayılan ölüm anı),
  // slowCfg { before, after, rate } (varsayılan KILLCAM ayarları)
  constructor(clip, { myId, deathTs, slow = true, viewerId = null, focusTs = null, slowCfg = null }) {
    this.clip = clip;
    this.myId = myId;
    this.deathTs = deathTs;
    this.slow = slow;
    this.focusTs = (focusTs && focusTs.length ? focusTs : [deathTs]).filter(Number.isFinite);
    this.slowCfg = slowCfg || { before: KILLCAM.slowBeforeMs, after: KILLCAM.slowAfterMs, rate: KILLCAM.slowRate };
    this.t = clip.length ? clip[0].ts : 0;
    this.startTs = this.t;
    this.endTs = clip.length ? clip[clip.length - 1].ts : 0;
    this.done = clip.length < 2;
    this.i = 0;
    this.deathPassed = false;
    const deathEntry = clip.find(e => e.ts >= deathTs) || clip[clip.length - 1];
    const meAtDeath = deathEntry?.players.get(myId);
    const rec = meAtDeath?.deathRecap || null;
    this.recap = rec;
    // Kamera katili izler; katil yoksa (fırtına, Kraken, tsunami...) ya da tekrarda yoksa kendi tekneni
    const killerId = viewerId || rec?.killerId || null;
    this.viewerId = killerId && clip.some(e => e.players.has(killerId)) ? killerId : myId;
  }

  // Baştan oynat (🎬 klip kaydı için)
  restart() {
    this.t = this.startTs;
    this.i = 0;
    this.done = this.clip.length < 2;
    this.deathPassed = false;
  }

  rateAt(ts) {
    if (!this.slow) return 1;
    const c = this.slowCfg;
    for (const f of this.focusTs) if (ts >= f - c.before && ts <= f + c.after) return c.rate;
    return 1;
  }

  // Gerçek süre (ms) kadar ilerle. Ölüm anı geçildiği karede true döner (ses vb. için).
  step(realMs) {
    if (this.done) return false;
    const before = this.t;
    this.t += Math.max(0, realMs) * this.rateAt(this.t);
    if (this.t >= this.endTs) {
      this.t = this.endTs;
      this.done = true;
    }
    // Bir odak anı (ölüm / batırma) bu karede geçildiyse true (ses vb. için)
    const crossed = this.focusTs.some(f => before < f && this.t >= f);
    if (crossed && this.t >= this.deathTs) this.deathPassed = true;
    return crossed;
  }

  // Toplam gerçek süre (ms) — ilerleme çubuğu için
  totalRealMs() {
    let total = 0;
    const stepMs = 10;
    for (let ts = this.startTs; ts < this.endTs; ts += stepMs * this.rateAt(ts)) total += stepMs;
    return total;
  }

  progress() {
    const span = this.endTs - this.startTs;
    return span > 0 ? Math.max(0, Math.min(1, (this.t - this.startTs) / span)) : 1;
  }

  view() {
    const n = this.clip.length;
    if (!n) return null;
    while (this.i < n - 2 && this.clip[this.i + 1].ts <= this.t) this.i++;
    const a = this.clip[this.i];
    const b = this.clip[Math.min(n - 1, this.i + 1)];
    if (a === b || b.ts <= a.ts) return { ...a.state, __interp: true, __killcam: true };
    const k = Math.max(0, Math.min(1, (this.t - a.ts) / (b.ts - a.ts)));
    const v = blendEntries(a, b, k, null);
    v.__killcam = true;
    return v;
  }
}

// Batınca tekrar gösterilmeli mi, gösterilecekse hangi parametrelerle?
// me: canlı durumdaki oyuncu kaydı; deathTs: tampondaki ölüm zamanı; newestTs: tampondaki son paket.
// Döner: null (gösterme) | { fromTs, toTs, slow }
export function planKillcam(me, deathTs, newestTs) {
  if (!me || me.alive || !Number.isFinite(deathTs) || !Number.isFinite(newestTs)) return null;
  // Yeniden doğacaksan tekrar, doğmadan önce bitmeli
  const respawning = (me.lives || 0) > 0 && (me.respawnTimer || 0) > 0;
  const availMs = respawning ? me.respawnTimer * 1000 - 150 : Infinity;
  const full = { fromTs: deathTs - KILLCAM.preMs, toTs: Math.min(newestTs, deathTs + KILLCAM.postMs), slow: true };
  const fullReal = (full.toTs - full.fromTs) + (KILLCAM.slowBeforeMs + Math.min(KILLCAM.slowAfterMs, full.toTs - deathTs)) * (1 / KILLCAM.slowRate - 1);
  if (fullReal <= availMs) return full;
  if (availMs < KILLCAM.minMs) return null;
  const toTs = Math.min(newestTs, deathTs + KILLCAM.quickPostMs);
  return { fromTs: toTs - availMs, toTs, slow: false };
}
