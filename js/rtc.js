// 🔗 WebRTC doğrudan bağlantı (P2P): kurucu ↔ misafir arasında, MQTT sunucusunu aradan çıkaran kanal.
//
// Neden: MQTT'de her paket önce herkese açık sunucuya (HiveMQ/EMQX), oradan karşı tarafa gider.
// Ping'in büyük kısmı bu aracıdan gelir. WebRTC veri kanalı iki tarayıcıyı doğrudan bağlar.
//
// Tanışma (SDP teklif/cevap) mevcut MQTT kanalından yapılır. Bağlantı kurulamazsa (bazı NAT /
// CGNAT ağları) hiçbir şey bozulmaz: oyun MQTT üzerinden eskisi gibi devam eder.
//
// İki kanal açılır (ikisi de önceden anlaşmalı, id ile):
//   'r' (id 0): güvenilir & sıralı → lobi, ses, item kullanımı gibi kaybolmaması gerekenler
//   'u' (id 1): güvenilmez & sırasız (UDP gibi) → 'state' ve 'input': kaybolan paketin yerine
//               zaten yenisi gelir; tekrar gönderim beklemek takılma yaratırdı.

export const RTC_CONFIG = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]
};
const GATHER_TIMEOUT_MS = 2500; // aday toplama en fazla bu kadar beklenir (trickle yok: tek mesajda SDP)
const UNRELIABLE_MAX_BUFFER = 256 * 1024; // tıkanan güvenilmez kanala yığmak yerine paketi atla

export class PeerLink {
  constructor({ RTCPeerConnection, config = RTC_CONFIG, onMessage, onState }) {
    this.onMessage = onMessage || (() => {});
    this.onState = onState || (() => {});
    this.state = 'connecting'; // connecting | open | closed
    this.lastRx = 0;
    this.pc = new RTCPeerConnection(config);
    this.rel = this._setupChannel(this.pc.createDataChannel('r', { negotiated: true, id: 0 }));
    this.unrel = this._setupChannel(this.pc.createDataChannel('u', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 }));
    this.pc.addEventListener('connectionstatechange', () => {
      const s = this.pc.connectionState;
      if (s === 'failed' || s === 'closed') this.close();
    });
  }

  _setupChannel(dc) {
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => this._checkOpen();
    dc.onclose = () => this.close();
    dc.onmessage = (e) => {
      this.lastRx = now();
      this.onMessage(e.data);
    };
    return dc;
  }

  _checkOpen() {
    if (this.state === 'connecting' && this.rel.readyState === 'open' && this.unrel.readyState === 'open') {
      this.state = 'open';
      this.lastRx = now();
      this.onState('open');
    }
  }

  get open() {
    return this.state === 'open';
  }

  _waitGathering() {
    const pc = this.pc;
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        pc.removeEventListener?.('icegatheringstatechange', check);
        resolve();
      };
      const check = () => { if (pc.iceGatheringState === 'complete') done(); };
      const timer = setTimeout(done, GATHER_TIMEOUT_MS);
      pc.addEventListener('icegatheringstatechange', check);
    });
  }

  _localSdp() {
    const d = this.pc.localDescription;
    return d ? { type: d.type, sdp: d.sdp } : null;
  }

  // Misafir: teklif oluştur (adaylar toplanınca tek seferde gönderilir)
  async createOffer() {
    await this.pc.setLocalDescription(await this.pc.createOffer());
    await this._waitGathering();
    return this._localSdp();
  }

  // Kurucu: gelen teklife cevap
  async acceptOffer(offer) {
    await this.pc.setRemoteDescription(offer);
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await this._waitGathering();
    return this._localSdp();
  }

  // Misafir: kurucunun cevabı
  async acceptAnswer(answer) {
    if (this.state === 'closed') return;
    await this.pc.setRemoteDescription(answer);
  }

  // Kanal açık değilse false döner (çağıran zaten MQTT'den de gönderiyor)
  send(data, unreliable = false) {
    if (this.state !== 'open') return false;
    const dc = unreliable ? this.unrel : this.rel;
    if (dc.readyState !== 'open') return false;
    if (unreliable && dc.bufferedAmount > UNRELIABLE_MAX_BUFFER) return false;
    try {
      dc.send(data);
      return true;
    } catch (_) {
      return false;
    }
  }

  close() {
    if (this.state === 'closed') return;
    this.state = 'closed';
    try { this.rel.close(); } catch (_) {}
    try { this.unrel.close(); } catch (_) {}
    try { this.pc.close(); } catch (_) {}
    this.onState('closed');
  }
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

// İki yoldan (MQTT + P2P) gelen kopyaları ayıklar: her gönderici mesajlarına artan bir numara (n) koyar,
// alıcı ilk geleni işler, ikincisini atar. Paketler yollar arasında sırasız gelebildiği için son 512
// numara akılda tutulur.
export class DupFilter {
  constructor(windowSize = 512) {
    this.windowSize = windowSize;
    this.bySender = new Map();
  }

  // true → yeni (işle), false → kopya ya da çok eski (at)
  accept(from, n) {
    if (!from || !Number.isFinite(n)) return true;
    let s = this.bySender.get(from);
    if (!s) {
      s = { max: -Infinity, seen: new Set() };
      this.bySender.set(from, s);
    }
    if (n <= s.max - this.windowSize) return false;
    if (s.seen.has(n)) return false;
    s.seen.add(n);
    if (n > s.max) s.max = n;
    if (s.seen.size > this.windowSize * 2) {
      const cut = s.max - this.windowSize;
      for (const v of s.seen) if (v <= cut) s.seen.delete(v);
    }
    return true;
  }

  reset() {
    this.bySender.clear();
  }
}
