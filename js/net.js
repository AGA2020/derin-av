// Online 2v2 Multiplayer Transport over WSS MQTT (NAT/CGNAT sorunsuz, tarayıcıda direkt çalışır)
// + 🔗 WebRTC doğrudan kanal (rtc.js): açılabildiğinde her mesaj İKİ yoldan gider, alıcı ilk geleni alır.

import { PeerLink, DupFilter } from './rtc.js?v=15.0';

const BROKERS = [
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://broker.emqx.io:8084/mqtt'
];

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// 🗜️ Sıkıştırma: yalnızca sık ve büyük 'state' paketleri deflate-raw ile ~3-4 kat küçültülür.
// Paket biçimi: [0x00][deflate baytları]. Düz JSON '{' ile başlar → eski/küçük mesajlar aynen okunur.
// 'lobby' gibi mesajlar bilerek düz kalır: eski sürüm istemci "sürüm uyuşmazlığı" uyarısını görebilsin.
const COMPRESSED_MARK = 0x00;
const COMPRESS_TYPES = new Set(['state']);
// Gönderim kuyruğunda bir state'in arkasında bu kadar yeni state birikmişse (≈100 ms) artık eskidir → atılır
export const STATE_BACKLOG_MAX = 3;

// 🔗 P2P ayarları
const RTC_MAX_ATTEMPTS = 3; // misafir başına toplam bağlantı denemesi (kopma sonrası yeniden denemeler dahil)
const RTC_RETRY_MS = 6000;
const RTC_OPEN_TIMEOUT_MS = 12000; // bu sürede açılmayan bağlantı kapatılır → MQTT'de devam
const RTC_MAX_PEERS = 8;
const CLOSE_GRACE_MS = 700;
const P2P_STALE_MS = 4000; // P2P kanalı "açık" ama bu kadar süredir sessiz, MQTT ise canlı → kanal ölü
// P2P'de güvenilmez (UDP gibi) kanaldan gidecek tipler: kaybolanın yerine zaten yenisi gelir
const UNRELIABLE_TYPES = new Set(['state', 'input']);

function nowMs() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
const hasCompression = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
const textEnc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const textDec = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

async function pipeBytes(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function packMessage(json) {
  const z = await pipeBytes(textEnc.encode(json), new CompressionStream('deflate-raw'));
  const out = new Uint8Array(z.length + 1);
  out[0] = COMPRESSED_MARK;
  out.set(z, 1);
  return out;
}

export async function unpackMessage(payload) {
  const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
  if (bytes.length && bytes[0] === COMPRESSED_MARK) {
    return textDec.decode(await pipeBytes(bytes.subarray(1), new DecompressionStream('deflate-raw')));
  }
  return textDec.decode(bytes);
}

// 📤 Host 'state' yayın aralıkları (ms). Maçta ~30/sn, ısınma koyunda ~20/sn.
export const STATE_SEND_MS = 33;
export const LOBBY_STATE_SEND_MS = 50;

// Kredi usulü gönderim ritmi. Host ticker'ı ~16 ms'de bir döner; eskiden "now - son >= 35" eşiği
// ancak her 3. tick'te tuttuğu için gerçek hız 28/sn değil ~21/sn çıkıyordu. Burada sıradaki
// gönderim zamanı son gönderime değil plana göre ilerler → ortalama hedefe oturur.
// Vakti gelmediyse null, geldiyse bir sonraki gönderim zamanını döndürür (en fazla yarım aralık geriden
// yetişir; uzun bir takılmadan sonra art arda paket yağdırmaz).
export function paceSend(now, nextAt, intervalMs) {
  if (Number.isFinite(nextAt) && now < nextAt) return null;
  const base = Number.isFinite(nextAt) && nextAt > 0 ? nextAt : now;
  return Math.max(base + intervalMs, now + intervalMs * 0.5);
}

export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

export function generateClientId() {
  return 'p_' + Math.random().toString(36).slice(2, 10);
}

export class NetClient {
  constructor({ onStatus, onMessage, rtc, clientId } = {}) {
    this.onStatus = onStatus || (() => {});
    this.onMessage = onMessage || (() => {});
    // 🔗 WebRTC (testlerde sahtesi verilir; tarayıcı desteklemiyorsa null → yalnız MQTT)
    this._RTC = rtc !== undefined ? rtc : (typeof RTCPeerConnection !== 'undefined' ? RTCPeerConnection : null);
    this.peers = new Map(); // kurucu: misafir id → PeerLink
    this.hostPeer = null; // misafir: kurucuya PeerLink
    this.hostId = null;
    this._txN = 0; // gönderilen her mesaja artan numara (iki yoldan gelen kopyaları ayıklamak için)
    this._dups = new DupFilter();
    this._lastState = { from: null, ts: -Infinity };
    this._rtcAttempts = 0;
    this.guestFailMs = 12000; // misafir: bir sunucuya bu sürede bağlanamazsa o sunucudan vazgeç
    this.client = null;
    this.roomCode = null;
    this.isHost = false;
    // 🔌 Geri dönüş: misafir aynı odaya kopmadan önceki kimliğiyle dönebilir (kurucu onu eski yerine oturtur)
    this.clientId = typeof clientId === 'string' && /^p_[a-z0-9]{1,12}$/.test(clientId) ? clientId : generateClientId();
    this.connected = false;
    this.brokerIndex = 0;
    this._closing = false;
    // Gönderim/alım sırası korunur (sıkıştırma asenkron olsa da paketler yer değiştirmez)
    this._sendQ = Promise.resolve();
    this._recvQ = Promise.resolve();
    this._stateGen = 0;
    // 📊 Ölçüm ekranı için birikimli sayaçlar (hızlar main.js'te farklarından hesaplanır)
    this.stats = {
      rxBytes: 0, rxMsgs: 0, rxStates: 0, txBytes: 0, txMsgs: 0, droppedStates: 0, packMs: 0, packCount: 0,
      rxP2P: 0, txP2P: 0, dupes: 0, staleStates: 0 // 🔗 P2P'den işlenen / gönderilen, ayıklanan kopya, geç kalmış state
    };
  }

  get c2hTopic() {
    return `derinav2v2/r/${this.roomCode}/c2h`;
  }

  get h2cTopic() {
    return `derinav2v2/r/${this.roomCode}/h2c`;
  }

  connect(roomCode, isHost) {
    this.disconnect();
    this._closing = false;
    this.hostId = null;
    this._dups.reset();
    this._lastState = { from: null, ts: -Infinity };
    this._rtcAttempts = 0;
    // Mesaj numarası misafirde saatten başlar: aynı kimlikle geri dönen misafirin yeni paketleri,
    // kurucunun kopya filtresinde eski oturumun numaralarının gerisinde kalıp atılmaz.
    if (!isHost) this._txN = Math.max(this._txN, Date.now());
    this.roomCode = roomCode.toUpperCase().trim();
    this.isHost = isHost;
    this.brokerIndex = 0;
    if (isHost) this._tryConnect();
    else this._connectGuest();
  }

  // 🔎 Misafir: iki sunucuya AYNI ANDA bağlanır, 'join'i ikisine de yollar ve kurucunun cevap
  // verdiği sunucuda kalır (diğeri kapatılır). Eskiden misafir HiveMQ 5.5 sn'de cevap vermezse
  // tek başına EMQX'e geçiyordu; kurucu HiveMQ'da kalınca birbirlerini hiç göremiyorlardı
  // ("oda aktif değil" hatası).
  _connectGuest() {
    if (typeof window.mqtt === 'undefined') {
      this.onStatus('error', 'MQTT kütüphanesi yüklenemedi.');
      return;
    }
    this.onStatus('connecting', 'Oda aranıyor (iki sunucuda birden)...');
    this._winner = null;
    this._outbox = [];
    this._candidates = BROKERS.map((url, idx) => {
      // Sağlıklı bağlantı <1 sn sürer; ara sıra sunucu el sıkışması hiç cevap vermeden takılıyor.
      // 4 sn'de vazgeçip 1 sn sonra yeniden denemek, 12 sn'lik süre içinde 2-3 deneme hakkı verir
      // (eskiden 8 sn bekleyip 2.5 sn sonra deniyordu → tek takılma katılımı bitiriyordu).
      const cli = window.mqtt.connect(url, {
        clientId: `derinav_${this.clientId}_${Math.floor(Math.random() * 9999)}`,
        clean: true,
        connectTimeout: 4000,
        reconnectPeriod: 1000,
        keepalive: 25
      });
      const cand = { cli, idx, ready: false, failed: false };
      const fail = () => {
        if (cand.ready || cand.failed || this._winner) return;
        cand.failed = true;
        try { cli.end(true); } catch (_) {}
        if (this._candidates.every(c => c.failed)) {
          this.onStatus('error', 'Online sunucuya bağlanılamadı. Tekrar deneyin.');
        }
      };
      cand.failTimer = setTimeout(fail, this.guestFailMs);

      cli.on('connect', () => {
        if (this._closing || (this._winner && this._winner !== cli)) {
          try { cli.end(true); } catch (_) {}
          return;
        }
        cli.subscribe(this.h2cTopic, { qos: 0 }, (err) => {
          if (err || cand.failed || this._closing || (this._winner && this._winner !== cli)) return;
          clearTimeout(cand.failTimer);
          const wasReady = cand.ready;
          cand.ready = true;
          if (!this._winner && !wasReady) {
            // Geç bağlanan sunucuya da daha önce yollananları (join vb.) ilet
            for (const p of this._outbox) this._publishRaw(cli, this.c2hTopic, p);
          }
          if (!this.client) this.client = cli; // kurucu bulunana kadar geçici
          const firstReady = this._candidates.filter(c => c.ready).length === 1;
          // İlk hazır sunucuda ve kurucunun sunucusu yeniden bağlandığında (tekrar join) haber ver
          if ((!this._winner && firstReady && !wasReady) || this._winner === cli) {
            this.connected = true;
            this.onStatus('connected', `Oda ${this.roomCode} bağlı`);
          }
        });
      });
      // Tek bir hata adayı öldürmesin: mqtt.js kendisi yeniden dener, 12 sn sınırı (failTimer) karar verir
      cli.on('error', () => {});
      cli.on('reconnect', () => {
        if (!this._closing && this._winner === cli) this.onStatus('reconnecting', 'Yeniden bağlanılıyor...');
      });
      this._attachMessageHandler(cli);
      return cand;
    });
  }

  // Kurucudan ilk paket hangi sunucudan geldiyse orada kal, diğerini kapat
  _promote(cli) {
    this._winner = cli;
    this.client = cli;
    this.connected = true;
    this._outbox = [];
    for (const c of this._candidates || []) {
      clearTimeout(c.failTimer);
      if (c.cli === cli) {
        this.brokerIndex = c.idx;
      } else {
        try { c.cli.end(true); } catch (_) {}
      }
    }
  }

  _isSearching() {
    return !this.isHost && !this._winner && Array.isArray(this._candidates);
  }

  // Kurucu henüz bulunamadı ama bir sunucuya hâlâ bağlanılıyor → "oda kapalı" demek için erken
  isStillSearching() {
    return this._isSearching() && this._candidates.some(c => !c.ready && !c.failed);
  }

  _publishRaw(cli, topic, data) {
    try {
      cli.publish(topic, data, { qos: 0 });
      this.stats.txBytes += data.length || 0;
      this.stats.txMsgs += 1;
    } catch (_) {}
  }

  _attachMessageHandler(cli) {
    cli.on('message', (_topic, payload) => {
      this.stats.rxBytes += payload?.length || 0;
      this.stats.rxMsgs += 1;
      const deliver = (text) => {
        if (this._closing) return;
        try {
          const msg = JSON.parse(text);
          if (!msg || msg.from === this.clientId) return;
          if (this._isSearching() && this._candidates.some(c => c.cli === cli)) this._promote(cli);
          if (this.client !== cli) return;
          this._accept(msg, 'mqtt');
        } catch (_) {}
      };
      const compressed = payload && payload.length && payload[0] === COMPRESSED_MARK;
      if (!compressed) {
        // Düz JSON: sırayı korumak için kuyruk boşsa anında, değilse kuyruğun arkasında
        this._recvQ = this._recvQ.then(() => deliver(payload.toString()));
        return;
      }
      if (!hasCompression) return;
      this._recvQ = this._recvQ
        .then(() => unpackMessage(payload))
        .then(deliver)
        .catch(() => {});
    });
  }

  _tryConnect() {
    if (this._closing) return;
    const url = BROKERS[this.brokerIndex % BROKERS.length];
    this.onStatus('connecting', `Sunucuya bağlanılıyor (${this.brokerIndex + 1}/${BROKERS.length})...`);

    if (typeof window.mqtt === 'undefined') {
      this.onStatus('error', 'MQTT kütüphanesi yüklenemedi.');
      return;
    }

    let settled = false;
    const fallbackTimer = setTimeout(() => {
      if (!settled && !this._closing) {
        settled = true;
        try { this.client?.end(true); } catch (_) {}
        this.brokerIndex++;
        if (this.brokerIndex < BROKERS.length * 2) {
          this._tryConnect();
        } else {
          this.onStatus('error', 'Online sunucuya bağlanılamadı. Tekrar deneyin.');
        }
      }
    }, 5500);

    const cli = window.mqtt.connect(url, {
      clientId: `derinav_${this.clientId}_${Math.floor(Math.random() * 9999)}`,
      clean: true,
      connectTimeout: 5000,
      reconnectPeriod: 2500,
      keepalive: 25
    });
    this.client = cli;

    cli.on('connect', () => {
      if (this._closing) {
        cli.end(true);
        return;
      }
      settled = true;
      clearTimeout(fallbackTimer);
      this.connected = true;
      const subTopic = this.isHost ? this.c2hTopic : this.h2cTopic;
      cli.subscribe(subTopic, { qos: 0 }, (err) => {
        if (err) {
          this.onStatus('error', 'Oda kanalına abone olunamadı.');
          return;
        }
        this.onStatus('connected', `Oda ${this.roomCode} bağlı`);
      });
    });

    this._attachMessageHandler(cli);

    cli.on('reconnect', () => {
      if (!this._closing) {
        this.onStatus('reconnecting', 'Yeniden bağlanılıyor...');
      }
    });

    cli.on('error', () => {
      if (!settled && !this._closing) {
        settled = true;
        clearTimeout(fallbackTimer);
        try { cli.end(true); } catch (_) {}
        this.brokerIndex++;
        if (this.brokerIndex < BROKERS.length * 2) {
          this._tryConnect();
        } else {
          this.onStatus('error', 'Bağlantı hatası oluştu.');
        }
      }
    });
  }

  send(msg) {
    if (!this.client || !this.connected || this._closing) return;
    const topic = this.isHost ? this.h2cTopic : this.c2hTopic;
    const packet = JSON.stringify({ ...msg, from: this.clientId, n: ++this._txN });
    if (this._isSearching()) {
      // Kurucu aranırken: hazır olan TÜM sunuculara yolla, geç bağlanan için de sakla
      this._outbox.push(packet);
      if (this._outbox.length > 8) this._outbox.shift();
      for (const c of this._candidates) if (c.ready) this._publishRaw(c.cli, topic, packet);
      return;
    }
    const cli = this.client;
    const publish = (data) => {
      if (this._closing || this.client !== cli || !this.connected) return;
      this._publishRaw(cli, topic, typeof data !== 'string' && typeof window !== 'undefined' && window.mqtt?.Buffer
        ? window.mqtt.Buffer.from(data) : data);
      this._sendP2P(msg, data);
    };
    if (!hasCompression || !COMPRESS_TYPES.has(msg.type)) {
      this._sendQ = this._sendQ.then(() => publish(packet));
      return;
    }
    // Sıkıştırma HEMEN başlar (paketler paralel sıkışır), gönderim sırası kuyrukla korunur.
    // Eskiden bir paket sıkışmadan sonrakine başlanmıyor, araya girenler atılıyordu: kurucunun
    // bilgisayarı yoğunken sıkıştırma 30-80 ms sürünce gönderim 28/sn'den ~12/sn'ye düşüyordu.
    // Artık yalnızca gerçekten çok geride kalmış (arkasında STATE_BACKLOG_MAX yeni paket olan) state atılır.
    const gen = ++this._stateGen;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const packed = packMessage(packet).then(
      (bytes) => {
        if (t0) { this.stats.packMs += performance.now() - t0; this.stats.packCount += 1; }
        return bytes;
      },
      () => null
    );
    this._sendQ = this._sendQ
      .then(async () => {
        const bytes = await packed;
        if (this._stateGen - gen >= STATE_BACKLOG_MAX) { this.stats.droppedStates += 1; return; }
        publish(bytes || packet);
      })
      .catch(() => publish(packet));
  }

  // ---- Alım: MQTT ve P2P'den gelen her mesaj buradan geçer ----
  _accept(msg, via, peerFrom = null) {
    if (this._closing) return;
    if (peerFrom && msg.from !== peerFrom) return; // P2P kanalında başkası adına mesaj yok
    if (msg.type === 'rtc') {
      if (via === 'mqtt') this._onSignal(msg);
      return;
    }
    // Aynı mesaj iki yoldan gelir → ilk gelen işlenir
    if (!this._dups.accept(msg.from, msg.n)) {
      this.stats.dupes += 1;
      return;
    }
    if (!this.isHost) {
      // Yollar arası sıra karışabilir: daha yenisi işlenmişken gelen eski state'i at (tahmin geri sarmasın)
      if (msg.type === 'state' && Number.isFinite(msg.data?.ts)) {
        const last = this._lastState;
        // Saat (performance.now) aynı sayfada hep ileri gider; kurucu sayfayı yenilerse kimliği de değişir
        if (last.from === msg.from && msg.data.ts <= last.ts) {
          this.stats.staleStates += 1;
          return;
        }
        this._lastState = { from: msg.from, ts: msg.data.ts };
      }
      if (!this.hostId && msg.from) {
        this.hostId = msg.from;
        this._startRtc();
      }
      // P2P "açık" görünüp sustuysa (ağ değişti vb.) kapat → biraz sonra yeniden denenir
      if (via === 'mqtt' && this.hostPeer?.open && nowMs() - this.hostPeer.lastRx > P2P_STALE_MS) this.hostPeer.close();
    }
    if (via === 'p2p') this.stats.rxP2P += 1;
    if (msg.type === 'state') this.stats.rxStates += 1;
    this.onMessage(msg);
  }

  _onP2PData(data, peerFrom) {
    const deliver = (text) => {
      try {
        const msg = JSON.parse(text);
        if (msg) this._accept(msg, 'p2p', peerFrom);
      } catch (_) {}
    };
    if (typeof data === 'string') {
      this._recvQ = this._recvQ.then(() => deliver(data));
      return;
    }
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.length && bytes[0] === COMPRESSED_MARK) {
      if (!hasCompression) return;
      this._recvQ = this._recvQ.then(() => unpackMessage(bytes)).then(deliver).catch(() => {});
      return;
    }
    this._recvQ = this._recvQ.then(() => deliver(textDec.decode(bytes)));
  }

  _sendP2P(msg, data) {
    const unreliable = UNRELIABLE_TYPES.has(msg.type);
    if (this.isHost) {
      if (!this.peers.size) return;
      if (msg.to) {
        if (this.peers.get(msg.to)?.send(data, unreliable)) this.stats.txP2P += 1;
        return;
      }
      for (const p of this.peers.values()) if (p.send(data, unreliable)) this.stats.txP2P += 1;
    } else if (this.hostPeer?.send(data, unreliable)) {
      this.stats.txP2P += 1;
    }
  }

  // ---- 🔗 P2P tanışma (SDP teklif/cevap) — yalnız MQTT üzerinden ----
  _sendSignal(to, sdp) {
    if (!this.client || !this.connected) return;
    const topic = this.isHost ? this.h2cTopic : this.c2hTopic;
    this._publishRaw(this.client, topic, JSON.stringify({ type: 'rtc', to, sdp, from: this.clientId }));
  }

  _onSignal(msg) {
    if (msg.to !== this.clientId || !msg.sdp || !this._RTC || this._closing) return;
    if (this.isHost && msg.sdp.type === 'offer') {
      this._hostAcceptOffer(msg.from, msg.sdp);
    } else if (!this.isHost && msg.sdp.type === 'answer' && msg.from === this.hostId && this.hostPeer) {
      const link = this.hostPeer;
      link.acceptAnswer(msg.sdp).catch(() => link.close());
    }
  }

  _newLink(peerFrom, onState) {
    return new PeerLink({ RTCPeerConnection: this._RTC, onMessage: (d) => this._onP2PData(d, peerFrom), onState });
  }

  // Misafir: kurucu bulununca doğrudan bağlantı teklif eder (kurulamaz/koparsa birkaç kez yeniden dener)
  _startRtc() {
    if (!this._RTC || this.isHost || this._closing || this.hostPeer || !this.hostId) return;
    if (this._rtcAttempts >= RTC_MAX_ATTEMPTS) return;
    this._rtcAttempts += 1;
    let link = null;
    try {
      link = this._newLink(this.hostId, (s) => {
        if (s === 'open') {
          clearTimeout(this._rtcOpenTimer);
        } else if (s === 'closed' && this.hostPeer === link) {
          this.hostPeer = null;
          clearTimeout(this._rtcOpenTimer);
          if (!this._closing) this._rtcRetryTimer = setTimeout(() => this._startRtc(), RTC_RETRY_MS);
        }
      });
    } catch (_) {
      return;
    }
    this.hostPeer = link;
    this._rtcOpenTimer = setTimeout(() => {
      if (this.hostPeer === link && !link.open) link.close();
    }, RTC_OPEN_TIMEOUT_MS);
    link.createOffer()
      .then((sdp) => { if (this.hostPeer === link && sdp) this._sendSignal(this.hostId, sdp); })
      .catch(() => link.close());
  }

  _hostAcceptOffer(guestId, offer) {
    const old = this.peers.get(guestId);
    if (old) old.close();
    else if (this.peers.size >= RTC_MAX_PEERS) return;
    let link = null;
    try {
      link = this._newLink(guestId, (s) => {
        if (s === 'closed' && this.peers.get(guestId) === link) this.peers.delete(guestId);
      });
    } catch (_) {
      return;
    }
    this.peers.set(guestId, link);
    link.acceptOffer(offer)
      .then((sdp) => { if (this.peers.get(guestId) === link && sdp) this._sendSignal(guestId, sdp); })
      .catch(() => link.close());
  }

  // Kurucu: atılan / ayrılan misafirin doğrudan bağlantısını kapat
  dropPeer(id) {
    this.peers.get(id)?.close();
  }

  // 📊 Ölçüm ekranı: bağlantı türü
  linkInfo() {
    if (this.isHost) {
      let open = 0;
      for (const p of this.peers.values()) if (p.open) open += 1;
      return { role: 'host', supported: Boolean(this._RTC), open, total: this.peers.size };
    }
    const state = this.hostPeer
      ? (this.hostPeer.open ? 'p2p' : 'connecting')
      : (this._rtcAttempts > 0 ? 'relay' : 'off');
    return { role: 'guest', supported: Boolean(this._RTC), state };
  }

  publishRetained(topic, data) {
    if (!this.client || !this.connected) return;
    try {
      this.client.publish(topic, JSON.stringify(data), { qos: 0, retain: true });
    } catch (_) {}
  }

  close(finalMessage) {
    if (this._closing) return;
    if (!this.connected || !this.client) {
      this.disconnect();
      return;
    }

    // Kapanış paketi eski durum paketlerinin arkasında beklemesin.
    const topic = this.isHost ? this.h2cTopic : this.c2hTopic;
    const packet = JSON.stringify({ ...finalMessage, from: this.clientId, n: ++this._txN });
    const brokers = this._isSearching()
      ? this._candidates.filter(c => c.ready).map(c => c.cli)
      : [this.client];
    this._closing = true;
    this._sendP2P(finalMessage, packet);
    this._closeTimer = setTimeout(() => this.disconnect(), CLOSE_GRACE_MS);
    let waiting = brokers.length;
    for (const broker of brokers) {
      try {
        // PUBACK geldiğinde kapat; ağ yoksa zaman aşımı soketi temizler.
        broker.publish(topic, packet, { qos: 1 }, (err) => {
          if (!err && --waiting === 0 && this._closeTimer) this.disconnect();
        });
      } catch (_) {}
    }
  }

  disconnect() {
    this._closing = true;
    this.connected = false;
    clearTimeout(this._closeTimer);
    this._closeTimer = null;
    clearTimeout(this._rtcRetryTimer);
    clearTimeout(this._rtcOpenTimer);
    this.hostPeer?.close();
    this.hostPeer = null;
    for (const p of [...this.peers.values()]) p.close();
    this.peers.clear();
    for (const c of this._candidates || []) {
      clearTimeout(c.failTimer);
      if (c.cli !== this.client) {
        try { c.cli.end(true); } catch (_) {}
      }
    }
    this._candidates = null;
    this._winner = null;
    this._outbox = [];
    if (this.client) {
      try { this.client.end(true); } catch (_) {}
      this.client = null;
    }
  }
}

// Retained telemetri kanalını okur. Telemetri her zaman BROKERS[0]'a yazılır (host o sunucudaysa);
// yine de iki sunucuyu da deneyip bulunan tüm host kayıtlarını birleştirir.
// Hiçbir sunucuya bağlanılamazsa reject eder (panel "bulut okunamadı" der).
export function fetchCloudTelemetry(topicPrefix, timeoutMs = 3000) {
  const readOne = (url) => new Promise((resolve) => {
    const collected = new Map();
    let connected = false;
    let done = false;
    let cli = null;
    const finish = () => {
      if (done) return;
      done = true;
      try { cli?.end(true); } catch (_) {}
      resolve({ connected, list: [...collected.entries()] });
    };
    const timer = setTimeout(finish, timeoutMs);
    try {
      cli = window.mqtt.connect(url, {
        clientId: `derinav_adm_${Math.random().toString(36).slice(2, 8)}`,
        clean: true,
        connectTimeout: Math.min(2800, timeoutMs),
        reconnectPeriod: 0
      });
      cli.on('connect', () => {
        connected = true;
        cli.subscribe(`${topicPrefix}/#`, { qos: 0 });
      });
      cli.on('message', (topic, payload) => {
        try {
          const obj = JSON.parse(payload.toString());
          if (obj && typeof obj === 'object' && obj.items) collected.set(topic, obj);
        } catch (_) {}
      });
      cli.on('error', () => { clearTimeout(timer); finish(); });
    } catch (_) {
      clearTimeout(timer);
      finish();
    }
  });

  if (typeof window === 'undefined' || typeof window.mqtt === 'undefined') {
    return Promise.reject(new Error('mqtt yok'));
  }
  return Promise.all(BROKERS.map(readOne)).then((results) => {
    if (!results.some(r => r.connected)) throw new Error('bulut okunamadı');
    // Aynı host kanalı iki sunucuda varsa daha güncel olanı al
    const byTopic = new Map();
    for (const r of results) {
      for (const [topic, obj] of r.list) {
        const prev = byTopic.get(topic);
        if (!prev || (obj.updatedAt || '') > (prev.updatedAt || '')) byTopic.set(topic, obj);
      }
    }
    return [...byTopic.values()];
  });
}

// Davet linkindeki odanın hâlâ aktif (Host'un canlı) olup olmadığını hızlıca yoklar.
// Host 'pingRoom' alınca anında 'pongRoom' döner (~150ms); yanıt yoksa oda kapanmıştır.
export function checkRoomAlive(roomCode, timeoutMs = 2600) {
  const code = String(roomCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (!code || typeof window === 'undefined' || typeof window.mqtt === 'undefined') {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    const clients = [];
    const finish = (alive) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const c of clients) {
        try { c.end(true); } catch (_) {}
      }
      resolve(alive);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    const probeId = `probe_${Math.random().toString(36).slice(2, 8)}`;
    const h2c = `derinav2v2/r/${code}/h2c`;
    const c2h = `derinav2v2/r/${code}/c2h`;

    for (const url of BROKERS) {
      try {
        const cli = window.mqtt.connect(url, {
          clientId: `derinav_${probeId}_${Math.floor(Math.random() * 999)}`,
          clean: true,
          connectTimeout: 2200,
          reconnectPeriod: 0
        });
        clients.push(cli);
        cli.on('connect', () => {
          if (settled) { try { cli.end(true); } catch (_) {} return; }
          cli.subscribe(h2c, { qos: 0 }, (err) => {
            if (!err && !settled) {
              try { cli.publish(c2h, JSON.stringify({ type: 'pingRoom', from: probeId }), { qos: 0 }); } catch (_) {}
            }
          });
        });
        cli.on('message', (_topic, payload) => {
          try {
            const msg = JSON.parse(payload.toString());
            if (msg && msg.from && msg.from !== probeId) {
              finish(true);
            }
          } catch (_) {}
        });
        cli.on('error', () => {
          try { cli.end(true); } catch (_) {}
        });
      } catch (_) {}
    }
  });
}
