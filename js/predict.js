// İstemci tarafı hareket tahmini + sunucu uzlaştırması (server reconciliation).
//
// Host her oyuncu için snapshot'ta şunları yollar:
//   seq    → işlediği son input sırası
//   seqAge → o input'un host'ta kaç saniyedir uygulandığı
//   ms     → efektif azami hız, glide → dash/ram kayma süresi
// İstemci host konumunu temel alır, henüz host'ta işlenmemiş kendi input'larını
// (seq > ack, ve ack'in ilk seqAge saniyesinden sonrası) yeniden oynatır.
// Böylece gecikmeli sunucu konumu oyuncuyu "geçmişe" çekmez; kalan küçük
// model farkı görsel ofsetle yumuşakça erir.

import { WORLD_W, WORLD_H, CHAR_MAP, CHARACTERS, whirlAccel } from './data.js?v=15.0';

const SHIP_R = 20;
const HISTORY_MAX_SEC = 2;
const SNAP_DIST = 140;
const CORRECTION_RATE = 12; // 1/s → ofset ~0.25 sn'de erir

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function resolveObstacles(s, breakables, map, bounce) {
  const r = SHIP_R;
  const push = (nx, ny) => {
    if (!bounce) return;
    const dot = s.vx * nx + s.vy * ny;
    s.vx -= 2 * dot * nx;
    s.vy -= 2 * dot * ny;
  };
  for (const br of breakables || []) {
    const d = Math.hypot(s.x - br.x, s.y - br.y);
    const minD = br.r + r;
    if (d < minD && d > 0.001) {
      const nx = (s.x - br.x) / d;
      const ny = (s.y - br.y) / d;
      s.x = br.x + nx * minD;
      s.y = br.y + ny * minD;
      push(nx, ny);
    }
  }
  for (const obs of map.rocks || []) {
    if (obs.type === 'rock') {
      const d = Math.hypot(s.x - obs.x, s.y - obs.y);
      const minD = obs.r + r;
      if (d < minD && d > 0.001) {
        const nx = (s.x - obs.x) / d;
        const ny = (s.y - obs.y) / d;
        s.x = obs.x + nx * minD;
        s.y = obs.y + ny * minD;
        push(nx, ny);
      }
    } else {
      const cx = clamp(s.x, obs.x, obs.x + obs.w);
      const cy = clamp(s.y, obs.y, obs.y + obs.h);
      const d = Math.hypot(s.x - cx, s.y - cy);
      if (d < r && d > 0.001) {
        const nx = (s.x - cx) / d;
        const ny = (s.y - cy) / d;
        s.x = cx + nx * r;
        s.y = cy + ny * r;
        push(nx, ny);
      }
    }
  }
}

// GameSim'in tek gemi hareketinin aynası (_stepLobby ve oynanış döngüsü).
// Bölge çekimi / oyuncu çarpışması gibi dış etkiler yok; onları host düzeltir.
export function integrateMove(s, mx, my, dt, ctx) {
  const len = Math.hypot(mx, my);
  if (len > 1) { mx /= len; my /= len; }
  const { map, ch, lobby } = ctx;
  const maxSpd = s.ms;

  // Host zamanlayıcıyı hareketten önce düşürür
  s.glide = Math.max(0, s.glide - dt);

  if (lobby) {
    const onLandLobby = Boolean(
      (map.beach && s.y < map.beach.sandY + 8) ||
      (map.lands && map.lands.some(ln => ln.type === 'circle'
        ? Math.hypot(s.x - ln.x, s.y - ln.y) <= ln.r
        : (s.x >= ln.x && s.x <= ln.x + ln.w && s.y >= ln.y && s.y <= ln.y + ln.h)))
    );
    if (s.glide <= 0) {
      const a = Math.min(1, (onLandLobby ? 13.5 : (ch.turnBonus ? 11.5 : 8.8)) * dt);
      s.vx += (mx * maxSpd - s.vx) * a;
      s.vy += (my * maxSpd - s.vy) * a;
    } else {
      const drag = Math.pow(0.95, dt * 60);
      s.vx *= drag;
      s.vy *= drag;
    }
    for (const cur of map.currents || []) {
      if (s.x >= cur.x && s.x <= cur.x + cur.w && s.y >= cur.y && s.y <= cur.y + cur.h) {
        s.vx += cur.dirX * 140 * dt;
        s.vy += cur.dirY * 140 * dt;
      }
    }
    const minY = 34;
    s.x = clamp(s.x + s.vx * dt, 34, WORLD_W - 34);
    s.y = clamp(s.y + s.vy * dt, minY, WORLD_H - 34);
    resolveObstacles(s, ctx.breakables, map, true);
    s.x = clamp(s.x, 34, WORLD_W - 34);
    s.y = clamp(s.y, minY, WORLD_H - 34);
    return;
  }

  // 🚀 Uçuş (GameSim._stepFlyer aynası): akıntı / kara / engel yok, sadece harita sınırı
  if (ctx.fly) {
    const a = Math.min(1, 7 * dt);
    s.vx += (mx * maxSpd - s.vx) * a;
    s.vy += (my * maxSpd - s.vy) * a;
    s.x = clamp(s.x + s.vx * dt, SHIP_R + 12, WORLD_W - SHIP_R - 12);
    s.y = clamp(s.y + s.vy * dt, SHIP_R + 12, WORLD_H - SHIP_R - 12);
    return;
  }

  const onIce = Boolean(map.iceSheets && map.iceSheets.some(sh => Math.hypot(s.x - sh.x, s.y - sh.y) <= sh.r));
  const onLand = Boolean(
    (map.beach && s.y < map.beach.sandY + 8) ||
    (map.lands && map.lands.some(ln => ln.type === 'circle'
      ? Math.hypot(s.x - ln.x, s.y - ln.y) <= ln.r
      : (s.x >= ln.x && s.x <= ln.x + ln.w && s.y >= ln.y && s.y <= ln.y + ln.h)))
  );
  if (s.glide <= 0) {
    const a = Math.min(1, (onIce ? 2.35 : onLand ? 13.5 : (ch.turnBonus ? 11.5 : 8.5)) * dt);
    s.vx += (mx * maxSpd - s.vx) * a;
    s.vy += (my * maxSpd - s.vy) * a;
  } else {
    const f = Math.pow(0.18, dt);
    s.vx *= f;
    s.vy *= f;
  }
  const tide = ctx.tideSign === -1 ? -1 : 1; // 🌗 Gelgit dönmüşse akıntılar ters (GameSim._currentsOf aynası)
  for (const cur of map.currents || []) {
    if (s.x >= cur.x && s.x <= cur.x + cur.w && s.y >= cur.y && s.y <= cur.y + cur.h) {
      const dirX = cur.dirX * tide;
      const dirY = cur.dirY * tide;
      const dot = mx * dirX + my * dirY;
      if (dot >= -0.15) {
        const bonus = ch.currentBonus ? 1.25 : 1.0;
        const push = maxSpd * (cur.boost - 1.0) * bonus;
        s.vx += dirX * push * Math.min(1, 10 * dt);
        s.vy += dirY * push * Math.min(1, 10 * dt);
      } else if (!ch.currentBonus) {
        s.vx += dirX * 55 * dt * 6;
        s.vy += dirY * 55 * dt * 6;
      }
    }
  }
  // 🌬️ Bora (GameSim aynası): su üstünde ve karada değilken rüzgâr ivmesi
  if (ctx.wind && !ctx.sub && !onLand) {
    s.vx += ctx.wind.x * dt;
    s.vy += ctx.wind.y * dt;
  }
  // 🌀 Girdap Gözü (GameSim ile aynı fonksiyon; durum snapshot'tan: ctx.whirl = { dir, str })
  if (ctx.whirl && map.whirlpool && !onLand) {
    const wa = whirlAccel(map.whirlpool, ctx.whirl, s.x, s.y, ctx.sub);
    s.vx += wa.ax * dt;
    s.vy += wa.ay * dt;
  }
  const minY = SHIP_R + 12;
  const minX = SHIP_R + 12;
  const maxX = WORLD_W - SHIP_R - 12;
  const maxY = WORLD_H - SHIP_R - 12;
  s.x = clamp(s.x + s.vx * dt, minX, maxX);
  s.y = clamp(s.y + s.vy * dt, minY, maxY);
  resolveObstacles(s, ctx.breakables, map, false);
  s.x = clamp(s.x, minX, maxX);
  s.y = clamp(s.y, minY, maxY);
}

function stateFromServer(me, fallbackMs) {
  return {
    x: me.x,
    y: me.y,
    vx: me.vx || 0,
    vy: me.vy || 0,
    glide: me.glide || 0,
    ms: Number.isFinite(me.ms) ? me.ms : fallbackMs
  };
}

export class Predictor {
  constructor() {
    this.seq = 0; // oturum boyunca artar (host eski paketleri seq ile eler)
    this.reset();
  }

  reset() {
    this.s = null;
    this.round = null;
    this.history = [];
    this.historySec = 0;
    this.offX = 0;
    this.offY = 0;
    this.pendingDash = null;
    this.localSpaceCd = 0;
  }

  get active() {
    return this.s !== null;
  }

  // Ekranda çizilecek konum (tahmin + erimekte olan düzeltme ofseti)
  get x() {
    return this.s ? this.s.x + this.offX : 0;
  }

  get y() {
    return this.s ? this.s.y + this.offY : 0;
  }

  nextSeq() {
    this.seq += 1;
    return this.seq;
  }

  step(dt, mx, my, ctx) {
    if (!this.s || !(dt > 0)) return;
    const entry = { seq: this.seq, dt, mx, my, dash: this.pendingDash };
    this.pendingDash = null;
    integrateMove(this.s, mx, my, dt, ctx);
    this.history.push(entry);
    this.historySec += dt;
    while (this.historySec > HISTORY_MAX_SEC && this.history.length > 1) {
      this.historySec -= this.history.shift().dt;
    }
    if (this.localSpaceCd > 0) this.localSpaceCd -= dt;
    const k = Math.exp(-CORRECTION_RATE * dt);
    this.offX *= k;
    this.offY *= k;
    if (Math.abs(this.offX) < 0.05) this.offX = 0;
    if (Math.abs(this.offY) < 0.05) this.offY = 0;
  }

  // SPACE dash/ram'ı anında tahmin et. nextSeq() bu dash'i taşıyan input'tan
  // ÖNCE çağrılmış olmalı (dash o seq ile host'a gider).
  predictDash(aim, me, ctx) {
    if (!this.s || this.localSpaceCd > 0) return;
    if (!me || me.spaceCd > 0 || me.stunTimer || me.rootTimer) return;
    const ch = ctx.ch;
    const boost = ch.dashBoost || 1.0;
    const ram = ctx.lobby || me.role === 'hunter' || me.role === 'ffa';
    const power = ram ? (530 + (me.speedBoost ? 105 : 0)) * boost : 620 * boost;
    const dash = {
      seq: this.seq,
      vx: Math.cos(aim) * power,
      vy: Math.sin(aim) * power,
      glide: ram ? 0.28 : 0.24
    };
    this.s.vx = dash.vx;
    this.s.vy = dash.vy;
    this.s.glide = dash.glide;
    this.pendingDash = dash;
    this.localSpaceCd = 0.35;
  }

  reconcile(me, round, ctx) {
    const fallbackMs = ctx.fallbackMs;
    if (!this.s || this.round !== round) {
      this.reset();
      this.s = stateFromServer(me, fallbackMs);
      this.round = round;
      return;
    }

    const base = stateFromServer(me, fallbackMs);
    if (Number.isFinite(me.seq)) {
      const ack = me.seq;
      let skip = Math.max(0, me.seqAge || 0);
      // Host'un tamamen işlediği eski girdileri at
      let drop = 0;
      while (drop < this.history.length && this.history[drop].seq < ack) {
        this.historySec -= this.history[drop].dt;
        drop++;
      }
      if (drop) this.history.splice(0, drop);

      for (const e of this.history) {
        if (e.seq === ack) {
          if (skip >= e.dt) { skip -= e.dt; continue; }
          const rest = e.dt - skip;
          skip = 0;
          integrateMove(base, e.mx, e.my, rest, ctx);
        } else {
          if (e.dash && e.dash.seq > ack) {
            base.vx = e.dash.vx;
            base.vy = e.dash.vy;
            base.glide = e.dash.glide;
          }
          integrateMove(base, e.mx, e.my, e.dt, ctx);
        }
      }
    }

    // Ekrandaki konum zıplamasın: farkı ofsete aktar, step() içinde erisin
    const dispX = this.s.x + this.offX;
    const dispY = this.s.y + this.offY;
    this.s = base;
    const prevOffX = this.offX;
    const prevOffY = this.offY;
    this.offX = dispX - base.x;
    this.offY = dispY - base.y;
    if (Math.hypot(this.offX, this.offY) > SNAP_DIST) {
      // Büyük knockback / kanca / ışınlanma: anında hizala
      this.offX = 0;
      this.offY = 0;
    } else {
      // 📊 Ölçüm: bu paketin getirdiği küçük düzeltme (px); ölçüm ekranında ortalaması gösterilir.
      // Anında hizalamalar (knockback) tahmin hatası sayılmaz.
      const corr = Math.hypot(this.offX - prevOffX, this.offY - prevOffY);
      this.correctionAvg = (this.correctionAvg ?? corr) * 0.9 + corr * 0.1;
    }
  }
}

// Eski host (ms alanı yok) için azami hız tahmini
export function estimateMaxSpeed(me, st) {
  const ch = CHAR_MAP[me.charId] || CHARACTERS[0];
  if (st.phase === 'lobby') {
    let s = ch.speed * (me.speedBoost ? 1.25 : 1.08);
    if (me.submerged) s *= 0.72;
    return s;
  }
  let s = ch.speed * (me.speedBoost ? 1.38 : 1) * (me.slowTimer ? 0.45 : 1);
  if (st.roundEvent === 'kasirga_hizi') s *= 1.2;
  if (me.role === 'hunter') s *= 1.03;
  if (me.hasCrown) s *= 0.87;
  if (me.hasGold) s *= 0.88; // 💰 Sandık Baskını altın taşıyıcısı (sim RAID.carrySlow ile aynı)
  if (me.submerged) s *= 0.66;
  s = Math.min(s, ch.speed * 1.62);
  if (me.rootTimer || me.stunTimer) s = 0;
  return s;
}
