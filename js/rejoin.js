// 🔌 KALDIĞIN YERDEN DÖN — kopma takibi (kurucu) ve geri dönüş kaydı (misafir)
// Saf mantık: DOM yok → Node testlerinde çalışır. Depolama / kanal dışarıdan verilir.

export const PRESENCE = {
  heartbeatMs: 2000, // misafir: maçta/lobide bu aralıkla "buradayım" der (arka plan sekmesinde de)
  dropMs: 8000, // kurucu: sessiz kalan misafirin yeri lobide boşalır, maçta bot devralır
  stallMs: 3000, // kurucunun kendi denetimi bu kadar aksadıysa (sekme dondu) kimseyi düşürme
  checkMs: 1000
};

export const REJOIN = {
  key: 'derinav_rejoin_v1',
  ttlMs: 6 * 60 * 60 * 1000, // aynı oda koduna 6 saat içinde dönen eski kimliğini kullanır
  maxAutoTries: 3, // misafir: kurucu sessizleşince kendiliğinden kaç kez geri bağlanmayı dener
  joinMs: 15000, // MQTT bağlantısı ve kurucunun katılımı onaylaması için toplam süre
  roomReplyMs: 4500, // hazır sunucularda kurucudan yanıt bekleme süresi
  retryMs: 1500,
  busyCheckMs: 150 // aynı kimlik başka sekmede kullanılıyor mu (kopyalanmış sekme) diye bekleme
};

// Kurucu: misafirlerin son duyulma zamanı
export class PeerPresence {
  constructor(opts = {}) {
    this.dropMs = opts.dropMs ?? PRESENCE.dropMs;
    this.stallMs = opts.stallMs ?? PRESENCE.stallMs;
    this.last = new Map();
    this.checkedAt = 0;
  }

  seen(id, now) {
    if (id) this.last.set(id, now);
  }

  forget(id) {
    this.last.delete(id);
  }

  reset() {
    this.last.clear();
    this.checkedAt = 0;
  }

  // Sessiz kalan kimlikler (ids: şu an insan olarak oturan misafirler).
  // İlk kez görülen kimlik şimdiden sayılır; denetim uzun süre aksadıysa herkes tazelenir.
  silent(ids, now) {
    const stalled = this.checkedAt > 0 && now - this.checkedAt > this.stallMs;
    this.checkedAt = now;
    const out = [];
    for (const id of ids) {
      const t = this.last.get(id);
      if (t === undefined || stalled) {
        this.last.set(id, now);
        continue;
      }
      if (now - t > this.dropMs) out.push(id);
    }
    return out;
  }
}

// Misafir: { room, id, at } — sekmeye özel depoda (sessionStorage): iki ayrı sekme ayrı oyuncudur,
// aynı sekmede sayfa yenilense de kayıt kalır.
export function saveRejoin(store, room, id, now = Date.now()) {
  if (!store || !room || !id) return;
  try {
    store.setItem(REJOIN.key, JSON.stringify({ room: String(room).toUpperCase(), id, at: now }));
  } catch (_) {}
}

export function loadRejoin(store, room, now = Date.now()) {
  if (!store || !room) return null;
  try {
    const rec = JSON.parse(store.getItem(REJOIN.key) || 'null');
    if (!rec || typeof rec.id !== 'string' || typeof rec.room !== 'string') return null;
    if (rec.room !== String(room).toUpperCase()) return null;
    if (!Number.isFinite(rec.at) || now - rec.at > REJOIN.ttlMs || rec.at - now > 60000) return null;
    if (!/^p_[a-z0-9]{1,12}$/.test(rec.id)) return null;
    return rec;
  } catch (_) {
    return null;
  }
}

export function clearRejoin(store) {
  try { store?.removeItem(REJOIN.key); } catch (_) {}
}

// Kopyalanmış sekme aynı sekme deposunu taşır → aynı kimlik iki sekmede olmasın.
// channel: BroadcastChannel benzeri { postMessage, addEventListener, removeEventListener } ya da null.
export function isIdBusyElsewhere(channel, id, waitMs = REJOIN.busyCheckMs) {
  if (!channel || !id) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const onMsg = (e) => {
      if (e?.data?.busy === id) finish(true);
    };
    const finish = (v) => {
      if (done) return;
      done = true;
      try { channel.removeEventListener('message', onMsg); } catch (_) {}
      resolve(v);
    };
    try {
      channel.addEventListener('message', onMsg);
      channel.postMessage({ q: id });
    } catch (_) {
      finish(false);
      return;
    }
    setTimeout(() => finish(false), waitMs);
  });
}
