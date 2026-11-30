// 🎬 KLİP KAYDI — Maçın Anı / Killcam tekrarını başlık bandıyla birlikte videoya kaydet (Discord'a sürükle-bırak)
// Oyun canvas'ı (3D: WebGL + 2D etiket katmanı) her karede birleştirme canvas'ına çizilir,
// üstüne başlık bandı ve filigran eklenir; MediaRecorder ile WebM/MP4'e kaydedilir. Oyun sesleri de dahil.
// Yardımcılar saf fonksiyon (Node testleri); ClipRecorder sadece tarayıcıda çalışır.

export const CLIP = {
  maxW: 1280, // video genişliği üst sınırı
  fps: 30,
  bitrate: 5_000_000, // ~6 sn ≈ 4 MB (Discord sınırının altında)
  maxMs: 18000 // güvenlik: bundan uzun kayıt kesilir
};

// Desteklenen ilk biçim (WebM önce: Chrome/Firefox'ta en sağlam; Safari MP4 kaydeder)
export function pickClipMime(isTypeSupported, withAudio = true) {
  const list = withAudio
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4;codecs=avc1', 'video/mp4'];
  if (typeof isTypeSupported !== 'function') return null;
  for (const m of list) {
    try {
      if (isTypeSupported(m)) return m;
    } catch (_) {}
  }
  return null;
}

export function clipExt(mime) {
  return /mp4/.test(mime || '') ? 'mp4' : 'webm';
}

// Kaynak oranını koru, genişliği sınırla, kenarlar çift sayı (kodlayıcılar ister)
export function fitClipSize(srcW, srcH, maxW = CLIP.maxW) {
  const w0 = Math.max(2, Math.round(srcW || 0));
  const h0 = Math.max(2, Math.round(srcH || 0));
  const k = Math.min(1, maxW / w0);
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  return { w: even(w0 * k), h: even(h0 * k) };
}

const TR_MAP = { ç: 'c', ğ: 'g', ı: 'i', İ: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', Ö: 'o', Ş: 's', Ü: 'u' };

export function clipSlug(text, maxLen = 32) {
  const s = String(text || '')
    .replace(/[çğıİöşüÇĞÖŞÜ]/g, ch => TR_MAP[ch] || ch)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, maxLen).replace(/-+$/g, '') || 'klip';
}

export function clipFileName(kind, title, date = new Date(), mime = 'video/webm') {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  const k = kind === 'kc' ? 'killcam' : 'macin-ani';
  return `derinav-${k}-${clipSlug(title)}-${stamp}.${clipExt(mime)}`;
}

// ------------------------------------------------------------
// 🩹 WebM süre düzeltmesi: MediaRecorder WebM dosyasına Duration yazmaz →
// Discord / oynatıcılarda süre çubuğu boş kalır, ileri-geri sarılamaz. Segment > Info içine Duration eklenir.
// ------------------------------------------------------------
const EBML_ID = { header: 0x1a45dfa3, segment: 0x18538067, info: 0x1549a966, duration: 0x4489, timecodeScale: 0x2ad7b1, cluster: 0x1f43b675 };

function readEbmlId(buf, pos) {
  const b = buf[pos];
  let len = 1;
  let mask = 0x80;
  while (len <= 4 && !(b & mask)) { len++; mask >>= 1; }
  if (len > 4 || pos + len > buf.length) return null;
  let id = 0;
  for (let i = 0; i < len; i++) id = id * 256 + buf[pos + i];
  return { id, len };
}

function readEbmlSize(buf, pos) {
  const b = buf[pos];
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(b & mask)) { len++; mask >>= 1; }
  if (len > 8 || pos + len > buf.length) return null;
  let val = b & (mask - 1);
  let unknown = val === mask - 1;
  for (let i = 1; i < len; i++) {
    val = val * 256 + buf[pos + i];
    if (buf[pos + i] !== 0xff) unknown = false;
  }
  return { val, len, unknown };
}

function encodeEbmlSize(n) {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const out = new Uint8Array(len);
      let v = n;
      for (let i = len - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
      out[0] |= 0x80 >> (len - 1);
      return out;
    }
  }
  return null;
}

function readUint(buf, pos, len) {
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + buf[pos + i];
  return v;
}

// buf: Uint8Array (WebM). Döner: Duration eklenmiş yeni Uint8Array (zaten varsa / çözülemezse aynısı)
export function fixWebmDuration(buf, durationMs) {
  try {
    if (!(buf instanceof Uint8Array) || !(durationMs > 0)) return buf;
    let pos = 0;
    const head = readEbmlId(buf, pos);
    if (!head || head.id !== EBML_ID.header) return buf;
    const headSize = readEbmlSize(buf, pos + head.len);
    pos += head.len + headSize.len + headSize.val;
    const seg = readEbmlId(buf, pos);
    if (!seg || seg.id !== EBML_ID.segment) return buf;
    const segSize = readEbmlSize(buf, pos + seg.len);
    if (!segSize) return buf;
    const segSizePos = pos + seg.len;
    let p = segSizePos + segSize.len;
    const segEnd = segSize.unknown ? buf.length : Math.min(buf.length, p + segSize.val);
    while (p < segEnd) {
      const el = readEbmlId(buf, p);
      if (!el) return buf;
      const sz = readEbmlSize(buf, p + el.len);
      if (!sz) return buf;
      const dataStart = p + el.len + sz.len;
      if (el.id === EBML_ID.cluster || sz.unknown) return buf; // Info'dan önce küme geldi → dokunma
      if (el.id === EBML_ID.info) {
        const dataEnd = dataStart + sz.val;
        let scale = 1000000;
        let q = dataStart;
        while (q < dataEnd) {
          const c = readEbmlId(buf, q);
          const cs = c && readEbmlSize(buf, q + c.len);
          if (!c || !cs) return buf;
          const cData = q + c.len + cs.len;
          if (c.id === EBML_ID.duration) return buf; // zaten var
          if (c.id === EBML_ID.timecodeScale && cs.val > 0 && cs.val <= 8) scale = readUint(buf, cData, cs.val) || scale;
          q = cData + cs.val;
        }
        const durEl = new Uint8Array(11);
        durEl[0] = 0x44;
        durEl[1] = 0x89;
        durEl[2] = 0x88; // boyut: 8 bayt
        new DataView(durEl.buffer).setFloat64(3, (durationMs * 1e6) / scale, false);
        const newSize = encodeEbmlSize(sz.val + durEl.length);
        const grow = el.len + newSize.length + sz.val + durEl.length - (dataEnd - p);
        const out = new Uint8Array(buf.length + grow);
        out.set(buf.subarray(0, p), 0);
        let o = p;
        out.set(buf.subarray(p, p + el.len), o); o += el.len;
        out.set(newSize, o); o += newSize.length;
        out.set(buf.subarray(dataStart, dataEnd), o); o += sz.val;
        out.set(durEl, o); o += durEl.length;
        out.set(buf.subarray(dataEnd), o);
        // Segment boyutu biliniyorsa aynı uzunlukta güncelle
        if (!segSize.unknown) {
          const nv = segSize.val + grow;
          if (nv >= 2 ** (7 * segSize.len) - 1) return buf;
          let v = nv;
          for (let i = segSize.len - 1; i >= 0; i--) { out[segSizePos + i] = v % 256; v = Math.floor(v / 256); }
          out[segSizePos] |= 0x80 >> (segSize.len - 1);
        }
        return out;
      }
      p = dataStart + sz.val;
    }
    return buf;
  } catch (_) {
    return buf;
  }
}

export function clipSupported() {
  try {
    return typeof window !== 'undefined'
      && typeof window.MediaRecorder === 'function'
      && typeof HTMLCanvasElement !== 'undefined'
      && typeof HTMLCanvasElement.prototype.captureStream === 'function'
      && Boolean(pickClipMime(t => window.MediaRecorder.isTypeSupported(t), false));
  } catch (_) {
    return false;
  }
}

export class ClipRecorder {
  // opts: { kind, badge, title, sub, color, audioStream }
  constructor(opts) {
    this.opts = opts;
    this.kind = opts.kind;
    this.canvas = null;
    this.ctx = null;
    this.rec = null;
    this.chunks = [];
    this.startedAt = 0;
    this.failed = false;
    this.mime = null;
  }

  _start(srcW, srcH) {
    const { w, h } = fitClipSize(srcW, srcH);
    this.canvas = document.createElement('canvas');
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext('2d');
    const stream = this.canvas.captureStream(CLIP.fps);
    const aTracks = this.opts.audioStream ? this.opts.audioStream.getAudioTracks() : [];
    for (const t of aTracks) stream.addTrack(t);
    this.mime = pickClipMime(t => MediaRecorder.isTypeSupported(t), aTracks.length > 0)
      || pickClipMime(t => MediaRecorder.isTypeSupported(t), false);
    this.rec = new MediaRecorder(stream, { mimeType: this.mime, videoBitsPerSecond: CLIP.bitrate });
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.rec.start(250);
    this.startedAt = performance.now();
  }

  // Her karede oyun render edildikten hemen sonra çağrılır (WebGL tamponu hâlâ geçerliyken)
  frame(sources, { slow = false } = {}) {
    if (this.failed) return;
    const main = sources.find(c => c && c.width > 0 && c.height > 0);
    if (!main) return;
    try {
      if (!this.rec) this._start(main.width, main.height);
      if (performance.now() - this.startedAt > CLIP.maxMs) return;
      const { ctx, canvas } = this;
      const W = canvas.width;
      const H = canvas.height;
      ctx.fillStyle = '#04101e';
      ctx.fillRect(0, 0, W, H);
      for (const c of sources) if (c && c.width > 0 && c.height > 0) ctx.drawImage(c, 0, 0, W, H);
      this._drawBand(ctx, W, H, slow);
    } catch (err) {
      this.failed = true;
      console.warn('Klip kaydı başarısız:', err);
    }
  }

  _drawBand(ctx, W, H, slow) {
    const o = this.opts;
    const bandH = Math.round(Math.max(44, H * 0.1));
    // Sinematik siyah bantlar
    ctx.fillStyle = 'rgba(0,0,0,0.72)';
    ctx.fillRect(0, 0, W, bandH);
    ctx.fillRect(0, H - Math.round(bandH * 0.55), W, Math.round(bandH * 0.55));
    const fs = Math.round(bandH * 0.36);
    const font = (wgt, size) => `${wgt} ${size}px system-ui, "Segoe UI", Roboto, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textBaseline = 'middle';
    let x = Math.round(W * 0.025);
    const y = Math.round(bandH * 0.5);
    ctx.font = font(900, Math.round(fs * 0.78));
    ctx.fillStyle = o.color || '#ffd166';
    ctx.fillText(o.badge || '', x, y);
    x += ctx.measureText(o.badge || '').width + fs * 0.7;
    ctx.font = font(800, fs);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(o.title || '', x, y);
    x += ctx.measureText(o.title || '').width + fs * 0.6;
    if (o.sub) {
      ctx.font = font(600, Math.round(fs * 0.72));
      ctx.fillStyle = '#cbd5e1';
      const room = W - x - W * 0.025;
      let sub = o.sub;
      while (sub.length > 4 && ctx.measureText(sub).width > room) sub = sub.slice(0, -2);
      if (sub !== o.sub) sub = `${sub.trimEnd()}…`;
      if (room > fs * 2) ctx.fillText(sub, x, y);
    }
    // Alt bant: yavaş çekim + filigran
    const by = H - Math.round(bandH * 0.275);
    ctx.font = font(900, Math.round(fs * 0.62));
    if (slow) {
      ctx.fillStyle = '#c4b5fd';
      ctx.textAlign = 'left';
      ctx.fillText('🐢 YAVAŞ ÇEKİM', Math.round(W * 0.025), by);
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText('İKİ İTEMLİ OYUN · DERİN AV', W - Math.round(W * 0.025), by);
    ctx.textAlign = 'left';
  }

  get elapsedMs() {
    return this.startedAt ? performance.now() - this.startedAt : 0;
  }

  // Kaydı bitir → Blob (hiç kare yoksa null)
  stop() {
    return new Promise((resolve) => {
      const rec = this.rec;
      if (!rec || rec.state === 'inactive') {
        resolve(this.chunks.length ? new Blob(this.chunks, { type: this.mime || 'video/webm' }) : null);
        return;
      }
      rec.onstop = async () => {
        for (const t of rec.stream.getTracks()) t.stop();
        const type = (this.mime || 'video/webm').split(';')[0];
        if (!this.chunks.length) { resolve(null); return; }
        let blob = new Blob(this.chunks, { type });
        if (type === 'video/webm') {
          try {
            const fixed = fixWebmDuration(new Uint8Array(await blob.arrayBuffer()), performance.now() - this.startedAt);
            blob = new Blob([fixed], { type });
          } catch (_) {}
        }
        resolve(blob);
      };
      try {
        rec.requestData();
      } catch (_) {}
      rec.stop();
    });
  }
}
