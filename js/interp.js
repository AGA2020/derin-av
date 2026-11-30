// Misafir (client) için snapshot interpolasyonu.
//
// Host her 'state' paketine kendi saatinden bir zaman damgası (ts, ms) koyar.
// İstemci paketleri tamponlar ve ekranı host zamanında biraz GERİDEN
// (delay ≈ paket aralığı + ölçülen jitter) çizer; iki snapshot arasında
// diğer oyuncuları, mermileri, fıçıları, Kraken'i ve lobi topunu doğrusal
// olarak ara değerler. Paketler düzensiz/toplu gelse bile hareket akıcı kalır.
// Kendi teknemiz bu gecikmeye girmez (predict.js ile tahmin edilir).

const BUFFER_MS = 1500;
const MAX_EXTRAPOLATE_MS = 120;
const OWN_EXTRAPOLATE_MS = 150;
const TELEPORT_DIST = 180;

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function byId(list) {
  const m = new Map();
  for (const e of list || []) m.set(e.id, e);
  return m;
}

function lerpEntity(ea, eb, t) {
  if (!ea || Math.hypot(eb.x - ea.x, eb.y - ea.y) > TELEPORT_DIST) return eb;
  const out = { ...eb, x: lerp(ea.x, eb.x, t), y: lerp(ea.y, eb.y, t) };
  if (Number.isFinite(ea.aim) && Number.isFinite(eb.aim)) out.aim = lerpAngle(ea.aim, eb.aim, t);
  return out;
}

function extrapolateEntity(e, sec) {
  if (!Number.isFinite(e.vx) || !Number.isFinite(e.vy)) return e;
  return { ...e, x: e.x + e.vx * sec, y: e.y + e.vy * sec };
}

// Tampon kaydı: snapshot + id → varlık haritaları (ara değerleme için)
export function makeEntry(state, recvNow = 0) {
  return {
    ts: state.ts,
    recv: recvNow,
    state,
    players: byId(state.players),
    projectiles: byId(state.projectiles),
    barrels: byId(state.barrels),
    decoys: byId(state.decoys)
  };
}

// İki kayıt arasında (t: 0..1) ara değerlenmiş durum. myId'nin konumu değiştirilmez.
// Killcam tekrarı da bunu kullanır (myId = null → herkes ara değerlenir).
export function blendEntries(a, b, t, myId = null) {
  const sb = b.state;
  const sa = a.state;
  return {
    ...sb,
    __interp: true,
    players: (sb.players || []).map(p => {
      if (p.id === myId) return p;
      const pa = a.players.get(p.id);
      if (!pa || !pa.alive || !p.alive) return p;
      return lerpEntity(pa, p, t);
    }),
    // Henüz 'a' anında var olmayan mermi gösterilmez (atıcı da gecikmeli çiziliyor)
    projectiles: (sb.projectiles || []).filter(pr => a.projectiles.has(pr.id)).map(pr => lerpEntity(a.projectiles.get(pr.id), pr, t)),
    barrels: (sb.barrels || []).map(br => lerpEntity(a.barrels.get(br.id), br, t)),
    decoys: (sb.decoys || []).map(d => lerpEntity(a.decoys.get(d.id), d, t)),
    kraken: sb.kraken && sa.kraken && sa.kraken.id === sb.kraken.id ? lerpEntity(sa.kraken, sb.kraken, t) : sb.kraken,
    lobbyBall: sb.lobbyBall && sa.lobbyBall ? lerpEntity(sa.lobbyBall, sb.lobbyBall, t) : sb.lobbyBall
  };
}

export class SnapshotInterpolator {
  constructor({ minDelay = 45, maxDelay = 140 } = {}) {
    this.minDelay = minDelay;
    this.maxDelay = maxDelay;
    this.reset();
  }

  reset() {
    this.buf = [];
    this.offset = null; // host saati - yerel saat (en hızlı paket gecikmesiyle)
    this.jitter = 8;
    this.interval = 35;
    this.delay = 70;
    this.clock = null; // çizim zamanı (host saatinde); asla geri gitmez
    this.lastNow = null;
    // 📊 Ölçüm: kaç karede paket yetişmedi de ileri tahmin yapıldı
    this.stats = { views: 0, extrap: 0 };
    // 🎯 Rakipler kendi mermilerimize göre ne kadar geriden çiziliyor (ms) → host lag telafisi için
    this.viewLag = 0;
  }

  push(state, recvNow) {
    if (!state || !Number.isFinite(state.ts)) return;
    const last = this.buf[this.buf.length - 1];
    if (last) {
      if (state.ts <= last.ts) {
        // Host yeniden başladıysa (saat geri gitti) sıfırla; sıra dışı eski paketi at
        if (state.ts < last.ts - 2000) this.reset();
        else return;
      } else {
        this.interval += (Math.min(250, state.ts - last.ts) - this.interval) * 0.1;
      }
    }

    const sample = state.ts - recvNow;
    if (this.offset === null) {
      this.offset = sample;
    } else if (sample > this.offset) {
      // Bugüne kadarki en hızlı paket: saat farkı tahminini hızla güncelle
      this.offset += (sample - this.offset) * 0.5;
    } else {
      // Geciken paket: jitter'ı ölç, saat kaymasına yavaşça uyum sağla
      this.jitter += ((this.offset - sample) - this.jitter) * 0.1;
      this.offset += (sample - this.offset) * 0.01;
    }
    const target = Math.max(this.minDelay, Math.min(this.maxDelay, this.interval + this.jitter * 1.5 + 8));
    this.delay += (target - this.delay) * 0.08;

    this.buf.push(makeEntry(state, recvNow));
    while (this.buf.length > 2 && this.buf[0].ts < state.ts - BUFFER_MS) this.buf.shift();
  }

  // Hedef çizim zamanı (now + saat farkı - gecikme) jitter ölçümüyle oynar; doğrudan kullanılırsa
  // gecikme arttığında görüntü GERİ sarar. Bunun yerine çizim saati gerçek zamanla ilerler ve
  // hedefe en fazla %12 hızlanıp/yavaşlayarak yaklaşır.
  renderTime(now) {
    const target = now + (this.offset ?? 0) - this.delay;
    if (this.clock === null || this.lastNow === null || Math.abs(target - this.clock) > 300) {
      this.clock = target;
    } else {
      const step = Math.max(0, now - this.lastNow);
      this.clock += step;
      const err = target - this.clock;
      this.clock += Math.max(-0.12 * step, Math.min(0.12 * step, err));
    }
    this.lastNow = now;
    return this.clock;
  }

  // Ekrana çizilecek durum: host zamanında `delay` kadar geriden, ara değerlenmiş.
  // myId'nin konumu değiştirilmez (tahmin edilen tekne renderer'a ayrıca verilir).
  // KENDİ mermilerimiz ve kılıç/kürek savuruşlarımız bu gecikmeye girmez: en yeni paketten
  // alınır (mermi, paketin gelişinden bu yana hızıyla ileri taşınır), savuruş da tahmin edilen
  // teknenin (selfPos) üzerine oturtulur. Böylece ateş tepkisi interpolasyon gecikmesi kadar hızlanır.
  view(now, myId, selfPos = null) {
    const v = this._delayedView(now, myId);
    if (!v) return v;
    const newest = this.buf[this.buf.length - 1];
    const ownAheadMs = Math.max(0, Math.min(OWN_EXTRAPOLATE_MS, now - newest.recv));
    // Kendi mermimiz host zamanında (newest.ts + ownAheadMs) noktasında, rakipler `clock` noktasında çizilir
    this.viewLag = Math.max(0, newest.ts + ownAheadMs - this.clock);
    if (!myId) return v;
    const ns = newest.state;
    const sec = ownAheadMs / 1000;
    const ownProj = (ns.projectiles || []).filter(pr => pr.ownerId === myId).map(pr => extrapolateEntity(pr, sec));
    const ownSwings = (ns.meleeSwings || []).filter(ms => ms.ownerId === myId)
      .map(ms => (selfPos ? { ...ms, x: selfPos.x, y: selfPos.y } : ms));
    v.projectiles = (v.projectiles || []).filter(pr => pr.ownerId !== myId).concat(ownProj);
    v.meleeSwings = (v.meleeSwings || []).filter(ms => ms.ownerId !== myId).concat(ownSwings);
    return v;
  }

  _delayedView(now, myId) {
    const n = this.buf.length;
    if (!n) return null;
    const rt = this.renderTime(now);
    let i = 0;
    while (i < n && this.buf[i].ts < rt) i++;

    this.stats.views += 1;
    if (i === 0) return { ...this.buf[0].state, __interp: true };

    if (i === n) {
      this.stats.extrap += 1;
      // Yeni paket gecikti: en son durumu kısa süre hızla ileri taşı
      const b = this.buf[n - 1];
      const sec = Math.min(MAX_EXTRAPOLATE_MS, rt - b.ts) / 1000;
      const st = b.state;
      return {
        ...st,
        __interp: true,
        players: (st.players || []).map(p => (p.id === myId || !p.alive ? p : extrapolateEntity(p, sec))),
        projectiles: (st.projectiles || []).map(pr => extrapolateEntity(pr, sec)),
        barrels: (st.barrels || []).map(br => extrapolateEntity(br, sec)),
        lobbyBall: st.lobbyBall ? extrapolateEntity(st.lobbyBall, sec) : st.lobbyBall
      };
    }

    const a = this.buf[i - 1];
    const b = this.buf[i];
    const t = Math.max(0, Math.min(1, (rt - a.ts) / Math.max(1, b.ts - a.ts)));
    return blendEntries(a, b, t, myId);
  }
}
