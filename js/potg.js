// 🏆 MAÇIN ANI — maçın en etkili anı, maç sonunda herkese yavaş çekim tekrar
// Kurucu (sim) anları puanlar ve paketlere koyar: state.moments (son ~7 sn) ve maç sonunda state.potg.
// Her istemci kendi aldığı paketlerden anın klibini keser ve saklar (en iyi birkaç an);
// maç sonunda kurucunun seçtiği anı oynatır. Saf mantık: DOM / renderer yok → Node testlerinde çalışır.

import { KillcamRecorder, KillcamPlayer } from './killcam.js?v=13.7';

export const POTG = {
  keepMs: 16000, // tampon (seri batırmalar uzun sürebilir)
  preMs: 3000, // ilk vuruştan önce
  postMs: 1300, // son vuruştan sonra
  roundEndPostMs: 1800, // tur bitiren anda batış ağır çekimi biraz daha uzun
  closeMs: 4700, // seri bitti sayılması için son batırmadan sonra beklenen süre (sim 4.5 sn birleştirir)
  maxSpanMs: 11000, // en uzun klip
  maxClips: 4, // saklanan en iyi an sayısı
  minFrames: 12, // bundan az paketli klip tutulmaz
  slowCfg: { before: 550, after: 320, rate: 0.42 }
};

// Paket zamanı: an süresi (mt, ms) → kurucu zaman damgası (ts, ms). En yakın paket referans alınır.
export function tsAtMatchTime(buf, mtMs) {
  let best = null;
  let bestD = Infinity;
  for (const e of buf) {
    const mt = e.state.mt;
    if (!Number.isFinite(mt)) continue;
    const d = Math.abs(mt - mtMs);
    if (d < bestD) { bestD = d; best = e; }
  }
  return best ? best.ts + (mtMs - best.state.mt) : NaN;
}

export class MomentCollector {
  constructor() {
    this.rec = new KillcamRecorder(POTG.keepMs, ['playing', 'round_end']);
    this.clips = new Map(); // momentId -> { m, clip, focusTs, deathTs }
    this.pending = new Map(); // momentId -> son görülen an
    this.lastRound = 0;
    this.lastPhase = null;
  }

  reset() {
    this.rec.reset();
    this.clips.clear();
    this.pending.clear();
    this.lastRound = 0;
    this.lastPhase = null;
  }

  record(state) {
    if (!state || !Number.isFinite(state.ts)) return;
    // Yeni maç (lobiye dönüş ya da 1. tur yeniden): eski anlar silinir
    if (state.phase === 'lobby' || (state.round < this.lastRound) || (state.phase === 'draft' && state.round === 1 && this.lastPhase && this.lastPhase !== 'draft')) {
      if (this.clips.size || this.pending.size || this.rec.buf.length) {
        this.clips.clear();
        this.pending.clear();
        this.rec.reset();
      }
    }
    const live = state.phase === 'playing' || state.phase === 'round_end';
    // Tur bitip tampon sıfırlanmadan önce bekleyen anlar elde ne varsa onunla kesilir
    if (this.pending.size && (!live || state.round !== this.lastRound)) {
      for (const m of [...this.pending.values()]) this._capture(m);
      this.pending.clear();
    }
    this.lastRound = state.round;
    this.lastPhase = state.phase;
    this.rec.record(state);
    if (!live) return;
    for (const m of state.moments || []) {
      if (!this.clips.has(m.id) || this.pending.has(m.id) || m.t1 > (this.clips.get(m.id)?.m.t1 ?? Infinity)) {
        this.pending.set(m.id, m);
      }
    }
    if (!Number.isFinite(state.mt)) return;
    for (const [id, m] of [...this.pending]) {
      const waitMs = state.phase === 'round_end' ? POTG.roundEndPostMs : POTG.closeMs;
      if (state.mt - m.t1 >= waitMs) {
        this._capture(m);
        this.pending.delete(id);
      }
    }
  }

  _capture(m) {
    const buf = this.rec.buf;
    if (buf.length < POTG.minFrames) return false;
    const newest = buf[buf.length - 1].ts;
    const t0 = tsAtMatchTime(buf, m.t0);
    const t1 = tsAtMatchTime(buf, m.t1);
    if (!Number.isFinite(t0) || !Number.isFinite(t1)) return false;
    const toTs = Math.min(newest, t1 + POTG.postMs + 500);
    let fromTs = t0 - POTG.preMs;
    if (toTs - fromTs > POTG.maxSpanMs) fromTs = toTs - POTG.maxSpanMs;
    const clip = this.rec.clip(fromTs, toTs);
    if (clip.length < POTG.minFrames) return false;
    const focusTs = (m.ks && m.ks.length ? m.ks : [m.t1]).map(k => tsAtMatchTime(buf, k)).filter(x => Number.isFinite(x) && x >= fromTs);
    this.clips.set(m.id, { m, clip, focusTs, deathTs: t1 });
    // Sadece en iyi birkaç an saklanır (bellek)
    if (this.clips.size > POTG.maxClips) {
      let worst = null;
      for (const c of this.clips.values()) if (!worst || c.m.w < worst.m.w) worst = c;
      this.clips.delete(worst.m.id);
    }
    return true;
  }

  // Kurucunun seçtiği an (yoksa / kaçırıldıysa elimizdeki en iyi an)
  pick(potg) {
    if (potg && this.clips.has(potg.id)) {
      const c = this.clips.get(potg.id);
      return { ...c, m: { ...c.m, ...potg } };
    }
    let best = null;
    for (const c of this.clips.values()) if (!best || c.m.w >= best.m.w) best = c;
    return best;
  }

  makePlayer(pick, myId) {
    if (!pick) return null;
    const p = new KillcamPlayer(pick.clip, {
      myId,
      deathTs: pick.deathTs,
      slow: true,
      viewerId: pick.m.pid,
      focusTs: pick.focusTs,
      slowCfg: POTG.slowCfg
    });
    return p.done ? null : p;
  }
}
