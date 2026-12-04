// DERİN AV — 2v2 Denizde Av & Avcı Oyun Verileri
// 6 Oynanabilir Çar, 2 İtemli Sistem, Ateşli Silahlar Tek Kullanımlık, Deniz Power-Up'ları

export const GAME_VERSION = 'v15.0';
export const EMOTES = ['😂', '🦈', '🔥', '💀'];

// 🚀 BÜYÜK HAZİNE UÇUŞU: Sandığı açan 10 sn barut fıçısı roketiyle uçar.
// Uçarken 2 item / dalış / SPACE kilitli; tek silah sol tık basılı seri atış.
// Saçılma (bloom): basılı tuttukça koni açılır, bırakınca toparlanır. Mermiler kayaların üstünden geçer.
// Karşı hamle: dalan oyuncu vurulmaz, uçan herkese görünür ve %15 fazla hasar alır, yerdeki tuzaklar tutmaz.
export const FLIGHT = {
  duration: 10,
  speedMult: 1.08,
  fireCd: 0.2, // 5 atış/sn
  damage: 6,
  bulletSpeed: 820,
  range: 540,
  falloffStart: 200, // bu mesafeden sonra hasar düşer...
  falloffMin: 0.55, // ...menzil sonunda %55'e kadar
  bloomPerShot: 0.16,
  bloomDecay: 1.8, // atış yokken saniyede toparlanma
  spreadMin: 0.035, // rad (yarım koni)
  spreadMax: 0.4,
  dmgTakenMult: 1.15
};

// 🌀 GİRDAP GÖZÜ (9. harita): merkezdeki dev girdap tekneleri içeri çeker ve döndürür.
// Kenarından girdabın yönünde geçen hızlanır (sapan), gözüne düşen hasar alır.
// Döngü: spin sn döner → calm sn durulur → ters yönde yeniden uyanır. Büyük Hazine ya da Kraken gözdeyken durgun kalır.
// Dalan tekne çekimden daha az etkilenir; uçan tekne hiç etkilenmez. Çekim tekne hızından bağımsızdır:
// ağa / elektriğe yakalanan tekne de sürüklenir (combo), Ağır Çapa ile bağlanan (root) yerinde kalmaz ama yavaş sürüklenir.
export const WHIRL = {
  spin: 30, // dönme süresi (sn)
  calm: 7, // durgunluk süresi (sn)
  warn: 2.5, // durgunluğun son bu kadar saniyesinde "yeniden uyanıyor" uyarısı
  ramp: 0.55, // güç değişimi (saniyede, 0..1)
  swirl: 0.6, // teğet sürüklenme (göz kenarında referans hızın oranı)
  pull: 0.4, // içe çekim (göz kenarında referans hızın oranı)
  refSpd: 205, // tekne hızından bağımsız referans hız (px/sn)
  accelK: 8.5, // tekne hız tepkisiyle aynı (sabit durumda ofset = ivme / accelK)
  subMult: 0.45, // dalan tekne için çekim çarpanı
  eyeDps: 26, // gözde saniyelik hasar (tam güçte)
  eyeTick: 0.25, // hasar adımı (sn)
  creditSec: 4, // gözde batan, son bu kadar saniyede vuran rakibe yazılır
  barrelFuse: 0.7 // göze düşen fıçı bu kadar sn sonra patlar
};

// Girdabın bir noktadaki ivmesi (px/sn²). Sim ve istemci tahmini aynı fonksiyonu kullanır.
// wp: haritanın whirlpool tanımı · ws: anlık durum { dir, str } · sub: su altında mı
export function whirlAccel(wp, ws, x, y, sub = false) {
  if (!wp || !ws || !(ws.str > 0.01)) return { ax: 0, ay: 0, g: 0 };
  const dx = x - wp.x;
  const dy = y - wp.y;
  const d = Math.hypot(dx, dy);
  if (d >= wp.r || d < 0.5) return { ax: 0, ay: 0, g: 0 };
  const g = Math.min(1, (wp.r - d) / (wp.r - wp.eye));
  const k = WHIRL.refSpd * WHIRL.accelK * g * ws.str * (sub ? WHIRL.subMult : 1);
  const nx = dx / d;
  const ny = dy / d;
  const dir = ws.dir < 0 ? -1 : 1;
  // Teğet (dir=1: ekranda saat yönü) + içe çekim
  const ax = (-ny * dir) * k * WHIRL.swirl - nx * k * WHIRL.pull;
  const ay = (nx * dir) * k * WHIRL.swirl - ny * k * WHIRL.pull;
  return { ax, ay, g };
}

export function inWhirlEye(wp, x, y, pad = 0) {
  return Boolean(wp) && Math.hypot(x - wp.x, y - wp.y) <= wp.eye + pad;
}

// 🎲 RASTGELE TUR OLAYLARI (Lobi Ayarında Aç/Kapa!)
export const ROUND_EVENTS = [
  { id: 'barut_yagmuru', name: 'Barut Yağmuru', icon: '🧨', color: '#ff6b35', desc: 'Haritada 2 kat barut fıçısı ve hızlı yenilenme!' },
  { id: 'seken_mermiler', name: 'Seken Mermiler', icon: '🎱', color: '#38bdf8', desc: 'Mermiler, zıpkınlar ve ağlar kayalardan 2 kez seker!' },
  { id: 'gece_sisi', name: 'Karanlık Gece Sisi', icon: '🌫️', color: '#94a3b8', desc: 'Görüş mesafesi %30 daralır — tam gerilim ve pusu!' },
  { id: 'kasirga_hizi', name: 'Kasırga Hızı', icon: '⚡', color: '#38bdf8', desc: 'Tüm tekneler +%25 daha hızlı süzülür!' },
  { id: 'derin_deniz', name: 'Sonsuz Derinlik', icon: '🤿', color: '#06d6a0', desc: 'Su altında nefes tüketimi yarıya iner (%50)!' },
  { id: 'hazine_firtinasi', name: 'Hazine Fırtınası', icon: '📦', color: '#c084fc', desc: '4 deniz sandığı ile başlar ve 2 kat hızlı çıkar!' },
  { id: 'kraken_uyanisi', name: 'Kraken Uyanışı', icon: '🐙', color: '#d946ef', desc: 'Merkezde dev Kraken uyanır — son vuruş takıma FULL şarj, +55 Kalkan & Hız verir!' },
  { id: 'tsunami', name: 'Tsunami', icon: '🌊', color: '#0ea5e9', desc: 'Her ~14 sn\'de bir dev su duvarı haritayı tarar — kaya arkasına saklan ya da SHIFT ile altından dal!' }
];
export const ROUND_EVENT_MAP = Object.fromEntries(ROUND_EVENTS.map(e => [e.id, e]));

// 🚩 TEKNE RENGİ & KÖPÜK İZİ KİŞİSELLEŞTİRME (+ 3 Başarımla Açılan Gizli Kıyafet!)
export const BOAT_SKINS = [
  { id: 'auto', name: 'Çar Rengi', icon: '⚓', hull: null, wake: '210, 245, 255' },
  { id: 'gold', name: 'Altın Korsan', icon: '👑', hull: '#ffb703', wake: '255, 220, 120' },
  { id: 'crimson', name: 'Kızıl Alev', icon: '🔥', hull: '#ef476f', wake: '255, 130, 155' },
  { id: 'neon', name: 'Neon Turkuaz', icon: '💎', hull: '#00f5d4', wake: '100, 255, 235' },
  { id: 'phantom', name: 'Hayalet Mor', icon: '👻', hull: '#a855f7', wake: '205, 160, 255' },
  { id: 'emerald', name: 'Zümrüt', icon: '🐉', hull: '#22c55e', wake: '125, 250, 175' },
  { id: 'galaksi', name: 'Derin Uzay', icon: '🌌', hull: '#6366f1', wake: '165, 180, 255', lockedBy: 'win_5' },
  { id: 'altin_ejder', name: 'Altın Ejderha', icon: '🐲', hull: '#f59e0b', wake: '254, 240, 138', lockedBy: 'sinks_50' },
  { id: 'kraken_mor', name: 'Kraken Zırhı', icon: '🐙', hull: '#d946ef', wake: '240, 171, 252', lockedBy: 'kraken_slayer' },
  { id: 'akademi', name: 'Akademi Laciverti', icon: '🎓', hull: '#1e40af', wake: '147, 197, 253', lockedBy: 'ilk_dalis' },
  // 🗓️ Haftalık Etkinlik ödülleri (o haftanın 3 etkinlik görevini bitirene kalıcı)
  { id: 'ev_kraken', name: 'Mürekkep Avcısı', icon: '🦑', hull: '#7c3aed', wake: '196, 181, 253', lockedByEvent: 'kraken_avi' },
  { id: 'ev_barut', name: 'Barut Kızılı', icon: '🧨', hull: '#b91c1c', wake: '252, 165, 165', lockedByEvent: 'barut_festivali' },
  { id: 'ev_gece', name: 'Gece Gölgesi', icon: '🌑', hull: '#1f2937', wake: '156, 163, 175', lockedByEvent: 'karanlik_pusu' },
  { id: 'ev_dalga', name: 'Dalga Köpüğü', icon: '🌊', hull: '#0284c7', wake: '186, 230, 253', lockedByEvent: 'dev_dalga' },
  { id: 'ev_sekme', name: 'Bilardo Yeşili', icon: '🎱', hull: '#15803d', wake: '187, 247, 208', lockedByEvent: 'sekme_ustasi' },
  { id: 'ev_hazine', name: 'Hazine Altını', icon: '💰', hull: '#ca8a04', wake: '254, 240, 138', lockedByEvent: 'hazine_avcilari' },
  { id: 'ev_buz', name: 'Kutup Fırtınası', icon: '🧊', hull: '#67e8f9', wake: '236, 254, 255', lockedByEvent: 'buz_kasirgasi' },
  { id: 'ev_derin', name: 'Derin Mavi', icon: '🐋', hull: '#1e3a8a', wake: '125, 211, 252', lockedByEvent: 'derin_mavi' },
  // 📈 Kaptan Seviyesi ödülleri
  { id: 'gun_batimi', name: 'Gün Batımı', icon: '🌅', hull: '#fb923c', wake: '255, 190, 140', lockedByLevel: 4 },
  { id: 'buz_kristali', name: 'Buz Kristali', icon: '❄️', hull: '#7dd3fc', wake: '225, 245, 255', lockedByLevel: 8 },
  { id: 'obsidyen', name: 'Obsidyen', icon: '🖤', hull: '#334155', wake: '148, 163, 184', lockedByLevel: 12 },
  { id: 'lav_akintisi', name: 'Lav Akıntısı', icon: '🌋', hull: '#dc2626', wake: '254, 160, 90', lockedByLevel: 18 },
  { id: 'mercan_resifi', name: 'Mercan Resifi', icon: '🪸', hull: '#f472b6', wake: '251, 207, 232', lockedByLevel: 25 }
];
export const BOAT_SKIN_MAP = Object.fromEntries(BOAT_SKINS.map(s => [s.id, s]));

// 🏅 KALICI BAŞARIMLAR & UNVANLAR (Kariyer ekranında takip edilir, 3 gizli kıyafet açar!)
export const ACHIEVEMENTS = [
  { id: 'first_win', icon: '🏆', name: 'İlk Zafer', desc: '1 maç kazan', reward: 'Unvan: Deniz Kurdu' },
  { id: 'win_5', icon: '👑', name: 'Kaptan-ı Derya', desc: '5 maç kazan', reward: '🌌 Derin Uzay Kıyafeti' },
  { id: 'sinks_10', icon: '🌊', name: 'Dip Avcısı', desc: 'Toplam 10 rakip batır', reward: 'Unvan: Derin Avcı' },
  { id: 'sinks_50', icon: '💀', name: 'Yedi Deniz Kabusu', desc: 'Toplam 50 rakip batır', reward: '🐲 Altın Ejderha Kıyafeti' },
  { id: 'parry_1', icon: '⚔️', name: 'Mermi Kesici', desc: 'Korsan Palası ile havada mermi kes', reward: 'Unvan: Pala Ustası' },
  { id: 'kraken_slayer', icon: '🐙', name: 'Kraken Avcısı', desc: 'Dev Kraken’e son vuruşu yap', reward: '🐙 Kraken Zırhı Kıyafeti' },
  { id: 'barrel_boom', icon: '🧨', name: 'Barut Ustası', desc: 'Barut fıçısıyla rakip batır', reward: 'Unvan: Barut Kralı' },
  { id: 'ambush_king', icon: '🦈', name: 'Sessiz Köpekbalığı', desc: 'Toplam 5 Sürpriz Çıkış yap', reward: 'Unvan: Gölge Dalgıç' },
  { id: 'rescue_hero', icon: '🛟', name: 'Can Kurtaran', desc: 'Toplam 3 takım arkadaşını kurtar', reward: 'Unvan: Kıyı Muhafızı' },
  { id: 'tsunami_surfer', icon: '🌊', name: 'Dalga Ustası', desc: 'Tsunami dalgasından siper/dalış/sörfle kurtul', reward: 'Unvan: Dalga Kıran' },
  { id: 'ilk_dalis', icon: '🎓', name: 'İlk Dalış', desc: 'Öğreticiyi ve Mezuniyet Maçını bitir', reward: '🎓 Akademi Laciverti Kıyafeti' }
];
export const ACHIEVEMENT_MAP = Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, a]));

// 🗓️ HAFTALIK ETKİNLİK: her Pazartesi 00:00'da sıradaki kombinasyon (herkeste aynı).
// settings: kurucunun lobisine tek tıkla uygulanır. Sadece bu ayarlarla oynanan maçlar etkinlik görevlerine sayılır.
// quests[].key: maç sonu istatistik paketindeki alan (progress.js questDeltas ile aynı).
export const WEEKLY_EVENTS = [
  {
    id: 'kraken_avi', icon: '🐙', name: 'Kraken Avı', color: '#d946ef', skin: 'ev_kraken',
    desc: 'Herkes Tek, Volkanik Resif’te ve her turda dev Kraken uyanıyor. Son vuruşu yapan avantajı kapar!',
    map: 'volkanik_resif',
    settings: { mode: 'ffa', eventMode: 'kraken_uyanisi', lives: 1, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'sink', icon: '💀', text: 'Etkinlikte 6 rakip batır', key: 'sinks', target: 6, xp: 260 },
      { id: 'dmg', icon: '💥', text: 'Etkinlikte 2000 hasar ver', key: 'damage', target: 2000, xp: 240 }
    ]
  },
  {
    id: 'barut_festivali', icon: '🧨', name: 'Barut Festivali', color: '#ff6b35', skin: 'ev_barut',
    desc: '2v2 Av & Avcı, Korsan Limanı’nda iki kat barut fıçısıyla. Fıçıyı rakibin dibinde patlat!',
    map: 'korsan_limani',
    settings: { mode: '2v2', eventMode: 'barut_yagmuru', lives: 1, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'barrel', icon: '🧨', text: 'Etkinlikte 6 barut fıçısı patlat', key: 'barrels', target: 6, xp: 260 },
      { id: 'round', icon: '🎯', text: 'Etkinlikte 5 tur kazan', key: 'roundsWon', target: 5, xp: 240 }
    ]
  },
  {
    id: 'karanlik_pusu', icon: '🌫️', name: 'Karanlık Pusu', color: '#94a3b8', skin: 'ev_gece',
    desc: '2v2, Hayalet Sis Denizi’nde Karanlık Gece Sisi ile. Görüş dar — sessiz yaklaş, sürpriz çık!',
    map: 'hayalet_sis',
    settings: { mode: '2v2', eventMode: 'gece_sisi', lives: 1, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'ambush', icon: '🦈', text: 'Etkinlikte 3 Sürpriz Çıkış isabeti yap', key: 'ambushes', target: 3, xp: 260 },
      { id: 'prey', icon: '🐟', text: 'Etkinlikte Av olarak 3 tur hayatta kal', key: 'preySurvived', target: 3, xp: 240 }
    ]
  },
  {
    id: 'dev_dalga', icon: '🌊', name: 'Dev Dalga', color: '#0ea5e9', skin: 'ev_dalga',
    desc: 'Altın Taç, Mercan Plajı’nda Tsunami ile. Tacı taşırken dalgadan kaçmak kolay değil!',
    map: 'mercan_plaji',
    settings: { mode: 'crown', eventMode: 'tsunami', lives: 1, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'win', icon: '🏆', text: 'Etkinlikte 1 maç kazan', key: 'wins', target: 1, xp: 260 },
      { id: 'chest', icon: '📦', text: 'Etkinlikte 6 deniz sandığı topla', key: 'powerups', target: 6, xp: 240 }
    ]
  },
  {
    id: 'sekme_ustasi', icon: '🎱', name: 'Sekme Ustası', color: '#38bdf8', skin: 'ev_sekme',
    desc: '1v1 Düello, Korsan Enkazı’nda seken mermilerle. Kayaya nişan al, köşeden vur!',
    map: 'korsan_enkazi',
    settings: { mode: '1v1', eventMode: 'seken_mermiler', lives: 1, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'sink', icon: '🌊', text: 'Etkinlikte 4 rakip batır', key: 'sinks', target: 4, xp: 260 },
      { id: 'win', icon: '🏆', text: 'Etkinlikte 1 maç kazan', key: 'wins', target: 1, xp: 240 }
    ]
  },
  {
    id: 'hazine_avcilari', icon: '💰', name: 'Hazine Avcıları', color: '#ffd166', skin: 'ev_hazine',
    desc: 'Sandık Baskını, Akıntı Koyu’nda Hazine Fırtınası ile. Sandıklar her yerde — altını eve taşı!',
    map: 'akinti_koyu',
    settings: { mode: 'raid', eventMode: 'hazine_firtinasi', lives: 1, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'chest', icon: '📦', text: 'Etkinlikte 8 deniz sandığı topla', key: 'powerups', target: 8, xp: 260 },
      { id: 'round', icon: '🎯', text: 'Etkinlikte 4 tur kazan', key: 'roundsWon', target: 4, xp: 240 }
    ]
  },
  {
    id: 'buz_kasirgasi', icon: '🧊', name: 'Buz Kasırgası', color: '#7dd3fc', skin: 'ev_buz',
    desc: 'Herkes Tek, Buzul Boğazı’nda Kasırga Hızı ve 2 kalple. Buzda kayarken hızını kontrol et!',
    map: 'buzul_bogazi',
    settings: { mode: 'ffa', eventMode: 'kasirga_hizi', lives: 2, randomItems: false },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'sink', icon: '💀', text: 'Etkinlikte 8 rakip batır', key: 'sinks', target: 8, xp: 260 },
      { id: 'survive', icon: '👻', text: 'Etkinlikte 3 turu hayatta bitir', key: 'survived', target: 3, xp: 240 }
    ]
  },
  {
    id: 'derin_mavi', icon: '🐋', name: 'Derin Mavi', color: '#06d6a0', skin: 'ev_derin',
    desc: '2v2, Fırtına Boğazı’nda Sonsuz Derinlik ve her tur sürpriz 2 item. Dal, bekle, pusu kur!',
    map: 'firtina_bogazi',
    settings: { mode: '2v2', eventMode: 'derin_deniz', lives: 1, randomItems: true },
    quests: [
      { id: 'play', icon: '⛵', text: 'Etkinlikte 3 maç oyna', key: 'matches', target: 3, xp: 200 },
      { id: 'ambush', icon: '🦈', text: 'Etkinlikte 3 Sürpriz Çıkış isabeti yap', key: 'ambushes', target: 3, xp: 260 },
      { id: 'rescue', icon: '🛟', text: 'Etkinlikte 2 takım arkadaşını kurtar', key: 'rescues', target: 2, xp: 240 }
    ]
  }
];
export const WEEKLY_EVENT_MAP = Object.fromEntries(WEEKLY_EVENTS.map(e => [e.id, e]));
export const WEEKLY_BONUS_XP = 400;

// Lobi ayarları bu etkinliğin ayarlarıyla birebir aynı mı? (mod reddedildiyse vb. etiket konmaz)
export function weeklySettingsMatch(settings, ev) {
  const want = weeklyEventSettings(ev);
  if (!settings || !want) return false;
  return Object.keys(want).every(k => String(settings[k]) === String(want[k]));
}

// Kurucu lobisine uygulanacak ayar yaması (harita kimliği → sıra numarası)
export function weeklyEventSettings(ev) {
  if (!ev) return null;
  const idx = SEA_MAPS.findIndex(m => m.id === ev.map);
  return { ...ev.settings, mapMode: String(idx >= 0 ? idx : 'rotate') };
}

// 🌿 3 DALLI MAÇ İÇİ YETENEK AĞACI (Her tur +1 Yetenek Puanı!)
export const SKILL_TREE = [
  {
    branch: 'atk',
    title: '⚔️ Saldırı',
    color: '#ffb703',
    nodes: [
      { id: 'atk1', tier: 1, name: 'Keskin Barut', icon: '💥', desc: '+%12 tüm saldırı & fıçı hasarı' },
      { id: 'atk2', tier: 2, name: 'Hızlı Hamle', icon: '🌊', desc: 'SPACE bekleme süresi -%22' },
      { id: 'atk3', tier: 3, name: 'Keskin Nişancı', icon: '🎯', desc: '+%15 mermi hızı & ilk silah isabetinde +1 mermi iadesi' }
    ]
  },
  {
    branch: 'deep',
    title: '🤿 Derinlik',
    color: '#38bdf8',
    nodes: [
      { id: 'deep1', tier: 1, name: 'Geniş Ciğer', icon: '🫁', desc: '+22 Maksimum Nefes' },
      { id: 'deep2', tier: 2, name: 'Yüzgeç Hızı', icon: '🦈', desc: 'Su altı hız +%14, nefes tüketimi -%15' },
      { id: 'deep3', tier: 3, name: 'Jaws Çıkışı', icon: '⚡', desc: 'Sürpriz Çıkış +0.7s slow & +15 şok' }
    ]
  },
  {
    branch: 'def',
    title: '🛡️ Dayanıklılık',
    color: '#06d6a0',
    nodes: [
      { id: 'def1', tier: 1, name: 'Meşe Gövde', icon: '🛡️', desc: '+28 Maksimum Batma Direnci' },
      { id: 'def2', tier: 2, name: 'Derin Soluk', icon: '💨', desc: 'Nefes %30 hızlı ve 0.7s erken dolar' },
      { id: 'def3', tier: 3, name: 'Usta Denizci', icon: '⚓', desc: 'Yardımcı/Tuzak CD -%20 & +%6 hız' }
    ]
  }
];

export const SKILL_NODE_MAP = Object.fromEntries(
  SKILL_TREE.flatMap(b => b.nodes.map((n, i) => [n.id, { ...n, branch: b.branch, prereq: i > 0 ? b.nodes[i - 1].id : null }]))
);

export const CHANGELOG = [
  {
    ver: 'v15.0',
    notes: [
      '🌀 YENİ HARİTA — GİRDAP GÖZÜ (9. harita):',
      '🌊 Haritanın ortasında dev bir girdap var. Yaklaşan tekneyi yavaş yavaş içeri çeker ve kendi yönünde döndürür.',
      '🏹 Sapan: Girdabın kenarından onun döndüğü yönde geçen tekne belirgin hızlanır (aynı sürede ~%40 daha fazla yol). Ters yönde giden ise yavaşlar.',
      '💀 Göz: Ortadaki koyu çukura düşen tekne her saniye hasar alır. Tam gaz dışarı sürersen bir saniyeden kısa sürede kurtulursun, kımıldamazsan batarsın.',
      '🔄 Girdap 30 saniye döner, sonra 7 saniye durulur ve ters yönde yeniden uyanır. Uyanmadan önce kenar halkası sarı yanıp söner ve haber verilir.',
      '🎯 Rakibini göze itmek de sayılır: son 4 saniyede seni vuran rakip, gözde batarsan batırmayı alır. Ağ, kanca, Çekim Bombası ve Elektrik Ağı ile yeni kombolar mümkün: girdabın çekimi tekne hızından bağımsız, ağa yakalanan tekne de sürüklenir.',
      '🤿 Dalan tekne çekimden yaklaşık yarı yarıya az etkilenir; Av için bir kaçış yolu. Uçan tekne hiç etkilenmez.',
      '🧨 Fıçılar da girdapta döner. Gözüne düşen fıçının fitili yanar ve patlar; patlama fıçıya son dokunana yazılır.',
      '💎 Büyük Hazine sandığı ya da Kraken gözdeyken girdap durgun kalır; sandık kavgası göz hasarıyla bozulmaz.',
      '🗺️ Dünya haritasında Sis Kuşağı\'nın batı kıyısında; haritadaki eski süs girdabı artık gerçek bir yer. Krokide, mini haritada ve tanıtım uçuşunda görünür.',
      '🏆 Maçın Anı\'nda yeni başlık: 🌀 GİRDABA İTTİ.',
      '⚖️ Botlarla 600+ turluk ölçümde bütün modlarda (2v2, 3v3, 1v1, FFA, Altın Taç, Baskın) diğer haritalarla aynı denge; hiçbir modda kilitli değil.',
      '🔗 Kural kodları 9. haritayı da taşır. Eski kodlar ve favoriler aynen çalışır.',
      '🛠️ Düzeltme: Altın Taç harita kenarındaki bir kayanın yanında düşünce kayanın içine sıkışabiliyordu.'
    ]
  },
  {
    ver: 'v14.9',
    notes: [
      '🌊 PÜRÜZSÜZ AÇILIŞ:',
      '🎬 Ana menü artık önce 2.5D sonra 3D diye iki kez değişmiyor. Arka planda sade bir deniz geçişi durur, 3D sahne tam hazır olunca yavaşça belirir.',
      '🌴 Palmiyeler, kayalar, gemiler ve karakterler sahne görünmeden önce yüklenir; ağaçlar artık sonradan "pat" diye çıkmaz.',
      '⚡ 3D motoru ve modeller oyun koduyla aynı anda inmeye başlar (eskiden sırayla iniyordu), sunucu kütüphanesi de ilk görüntüyü bekletmez.',
      '⏱️ Menü baştan tıklanabilir. Yavaş bağlantıda en geç 7 saniyede sahne açılır, eksik modeller sonradan tamamlanır. Açılış uzarsa altta küçük bir "Deniz hazırlanıyor…" göstergesi çıkar.',
      '🧩 3D açılamayan cihazlarda klasik 2D arka plan beklemeden gelir.'
    ]
  },
  {
    ver: 'v14.8',
    notes: [
      '🔌 KALDIĞIN YERDEN DÖN:',
      '🔁 Bağlantın koparsa oyun seni menüye atmaz; kendiliğinden aynı odaya geri bağlanır (3 deneme).',
      '⚓ Döndüğünde aynı yerdesin: takımın, çarın, itemlerin, skorun ve seviyen değişmez. Sayfayı yenilersen davet penceresinde "Maça Geri Dön" düğmesi çıkar.',
      '🤖 Kopan oyuncunun teknesine bot o anda geçer (eskiden tur bitene kadar sahipsiz dururdu). Dönünce dümeni hemen sana bırakır.',
      '🧠 Draft sırasında kopan oyuncunun itemlerini bot seçer; kimse onu beklemez.',
      '📢 Herkes bildirim görür: "Ali koptu, yerine bot oynuyor" / "Ali geri döndü". Lobide kopan oyuncunun yanında 🔌 KOPTU etiketi çıkar.',
      '⏳ Maç ortasında yeni katılan oyuncu, insanı az olan takıma geçer. Bir sonraki tura kadar takımını izler, sonra oyuna girer.',
      '🧪 Aynı tarayıcıda iki ayrı sekme iki ayrı oyuncu sayılır; kopyalanmış sekme başkasının yerini almaz.'
    ]
  },
  {
    ver: 'v14.7',
    notes: [
      '🧭 DETAYLI DÜNYA HARİTASI:',
      '🏝️ Haritadaki adalar artık her haritanın gerçek krokisi: kayalar, batık gövdeler, akıntılar (yön oklarıyla), sis cepleri, iskeleler, kumsal, buz, fıçılar ve deniz feneri oyundaki yerlerinde.',
      '🔍 Bir haritanın üstüne gelince kroki büyür; dokunmatik ekranda yakınlaşma yapışmaz.',
      '📋 Bilgi sütununda seçili ya da üstüne gelinen haritanın büyük krokisi ve özellik listesi (ör. 🗼 Dönen deniz feneri · 🌊 2 akıntı · 🧨 6 fıçı).',
      '🗺️ Bölge adları ve süsler: Kuzey Buz Denizi, Sis Kuşağı, Fırtına Açıkları, Açık Deniz, Sıcak Sular, Korsan Suları; balina, batık direk, deniz canavarı ve girdap.',
      '🧩 Tur öncesi karttaki mini kroki de aynı çizimi kullanır (akıntı okları ve fener eklendi).'
    ]
  },
  {
    ver: 'v14.6',
    notes: [
      '🧭 HARİTA OYLAMASI ARTIK GÖZDE:',
      '🗳️ Lobi düğmesi ne yaptığını söylüyor: "Harita Oyla · Mercan Plajı"; birkaç kişiyseniz kaç kişinin oy verdiği de yazar (2/4).',
      '✨ Başkaları oy verdi ama sen vermediysen düğme parlar; ilk seferde YENİ etiketi taşır.',
      '🔔 Biri oy verince kısa bildirim çıkar: kim, hangi haritaya.',
      '🏷️ Lobideki 🗺️ harita etiketi de tıklanabilir, oylamayı açar.',
      '🗺️ Oylama penceresi büyüdü: geniş ekranda harita neredeyse tüm pencereyi kaplar, bilgi ve Dönüşümlü sağ sütunda; adalar ve yazılar daha iri.',
      '🧩 Dar ekranda lobi çubuğu düğmeleri ezilmek yerine alt satıra geçer.'
    ]
  },
  {
    ver: 'v14.5',
    notes: [
      '🗳️ HARİTA OYLAMASI:',
      '🗺️ Lobide herkesin gördüğü yeni "🗺️ Harita" düğmesi: deniz haritası açılır, sadece kurucu değil her oyuncu bir haritaya oy verir.',
      '🏆 En çok oy alan harita oynanır; eşitlikte mevcut harita kalır. Aynı haritaya tekrar basınca oyun geri alınır, Dönüşümlü seçeneğine de oy verilebilir.',
      '👥 Oy verenlerin baş harfleri adanın yanında görünür; bilgi satırında kaç oy olduğu, öndeki harita ve senin oyun yazar.',
      '🧹 Hazır ayar, etkinlik ya da kural kodu haritayı değiştirirse oylar sıfırlanır; maç başlayınca da yeni oylama açılır.',
      '✏️ "DERİN AV DENİZİ" yazısı sağ üste taşındı, artık Volkanik Resif etiketinin üstüne binmiyor.'
    ]
  },
  {
    ver: 'v14.4',
    notes: [
      '🗺️ DÜNYA HARİTASI:',
      '🧭 Maç Ayarları\'nda harita seçimi artık tek bir deniz haritası: 8 harita gerçek yerlerinde — Buzul Boğazı kuzeyde, Mercan Plajı ve Volkanik Resif güneyde, Korsan Limanı ortada.',
      '⚓ Rotalar Isınma Koyu\'ndan başlar; seçtiğin haritaya giden rota parlar, Dönüşümlü seçilince bütün duraklar bir sefer halkasıyla bağlanır.',
      '🔒 Bu modda kapalı haritalar sisli ve kilitli görünür; haftanın etkinlik haritasında 🗓️ işareti yanıp söner.',
      '⛵ Tur öncesi ekranda kısa bir yolculuk: gemin önceki duraktan (ilk turda Isınma Koyu\'ndan) bu turun haritasına yelken açar, mesafe deniz mili olarak yazılır.'
    ]
  },
  {
    ver: 'v14.3',
    notes: [
      '🔎 OKUNAKLI BAŞLIK:',
      '🌗 Ana menüde başlığın arkasına hafif koyu bir perde geldi; 3D sahne görünmeye devam ediyor ama yazılar her zeminde seçiliyor.',
      '🔠 "İKİ İTEMLİ OYUN" harfleri koyu konturlu; alt yazı ve "4 MOD · 6 ÇAR…" etiketi koyu zemin üstünde, daha kalın ve açık renk.'
    ]
  },
  {
    ver: 'v14.2',
    notes: [
      '▶ SADE ANA MENÜ:',
      '🎯 Ana menüde tek büyük "▶ OYNA" butonu var. Basınca seçenekler açılır: 🤖 Botlarla · ⚓ Online Oda Kur · 🔑 Odaya Katıl.',
      '🗓️ Haftalık Etkinlik kartında artık tek bir "Etkinliğe Katıl" butonu var: botlarla ya da online, maç etkinlik ayarlarıyla başlar. Görevleri görmek için kartın sağ üstündeki görev sayacına bas.',
      '📐 İlk Dalış, Nasıl Oynanır? ve İstatistiklerim alt satırda küçük butonlar oldu. Menü artık kaydırmadan ekrana sığar.'
    ]
  },
  {
    ver: 'v14.1',
    notes: [
      '🏆 KUPA GECESİ:',
      '🎯 Online odada kurucu "🏆 Kupa Gecesi Başlat" ile 3 ya da 5 maçlık puanlı seri açar. Herkes her maçı oynar, kimse sıra beklemez.',
      '🔀 Karışık modda maçlar FFA · Takım · Altın Taç arasında döner (2 kişide 1v1 düello da gelir); takım maçlarında takımlar her maç kendiliğinden yeniden dengelenir.',
      '🧮 Puanlar: FFA/Taç sıralaması 10-7-5-3-2-1, takım galibiyeti 8 / mağlubiyet 3, her batırma +1 (en fazla 4), maçın en çok batıranı +2. 🏁 Son maç FİNAL: puanlar ×2!',
      '📋 Maç sonunda kim kaç puan aldı, lobide ve serbest yüzme çubuğunda canlı sıralama; son maçta 👑 KUPA ŞAMPİYONU ekranı.',
      '💬 "Discord\'a Kopyala": madalyalı puan tablosu + maç maç sonuçlar. Kurucu sayfayı yenilese de kupa kaldığı yerden sürer.'
    ]
  },
  {
    ver: 'v14.0',
    notes: [
      '⚖️ DENGELİ TAKIM KUR:',
      '👥 Takım lobisinde (2v2 / 3v3 / Sandık Baskını) "⚖️ Dengeli Takım": kurucu tek tuşla takımları güce göre dağıtır. Tekrar basınca başka bir adil dağılım gelir.',
      '📊 Güç = bu gecenin maçları (galibiyet, batırma/batma, hasar) + kaptan seviyesi. Gece ilerledikçe gece performansı belirleyici olur; botlar zorluklarına göre sayılır.',
      '🤝 Gerçek oyuncular iki tarafa eşit bölünür — arkadaşlar hep birbirine karşı.',
      '🎲 "Karıştır": rastgele dağılım. Serbest yüzmede üst çubukta "⚖️ Dengele".',
      '📈 Herkes lobide tahmini güç çubuğunu görür (ALTIN %53 — %47 TURKUAZ); dağıtım yapılınca misafirlere de bildirim düşer.'
    ]
  },
  {
    ver: 'v13.9',
    notes: [
      '🔗 ÖZEL KURAL KODU:',
      '⚙️ Ayarlar penceresinin en üstünde odanın kural kodu: DA-XXXX-XXXX. Mod, tur, süre, kalp, harita, tur olayı, silah, bot zorluğu ve tüm aç/kapa ayarları bu 8 harfte.',
      '📋 "Discord\'a Kopyala": kod + kısa özet tek mesajda. Arkadaşın kodu (ya da mesajın tamamını) kendi odasında yapıştırıp Enter\'a basınca aynı kurallar kurulur.',
      '👀 Yapıştırırken önizleme; yanlış yazılan kod uygulanmaz (sağlama haneli). Küçük harf, boşluk, O/0 karışıklığı sorun değil.',
      '⭐ Favori kurallar: en fazla 8 kural setini kaydet, tek tıkla geri getir.',
      '🎭 Lobideki "Aktif Maç Kuralları"nda 🔗 kod çipi — misafirler de tıklayıp kopyalayabilir.'
    ]
  },
  {
    ver: 'v13.8',
    notes: [
      '📊 GECE ÖZETİ & RAKİPLİK:',
      '  • Aynı akşam oynanan maçlar birikir: kim kaç maç kazandı, batırma, batma, hasar, kurtarma ve gecenin en uzun batırma serisi.',
      '  • ⚔️ Rakiplik: kim kimi kaç kez batırdı (“Mehmet 5 – 4 Ahmet”). Odada 2+ gerçek oyuncu varsa botlar rakiplik listesine girmez. 😈 Baş belan ve 🎯 kurbanın da görünür.',
      '  • 🎬 Her maçın Maçın Anı başlığı “Gecenin Anları” listesine eklenir.',
      '  • Lobide 📊 Gece düğmesi, maç sonu ekranında özet satırı. Online maçta misafirler de aynı tabloyu görür.',
      '  • 📋 Discord’a Kopyala: tablo, Discord’da hizalı görünen bir metin olarak panoya kopyalanır, kanala yapıştır.',
      '  • Kurucu tutar. Sayfa yenilense de o gece için saklanır (son maçtan 10 saat sonra yeni gece başlar). Botlu hızlı maçlar online geceye karışmaz. Kurucu 🔄 Sıfırla ile temizleyebilir.'
    ]
  },
  {
    ver: 'v13.7',
    notes: [
      '🎬 KLİBİ VİDEO OLARAK KAYDET:',
      '  • Maçın Anı ve Killcam tekrarlarında yeni 📥 Video düğmesi: tekrar baştan oynar ve başlık bandıyla birlikte (oyun sesleri dahil) videoya kaydedilir.',
      '  • Kayıt bitince dosya iner. Discord kanalına sürükle bırak, oynatılabilir video olarak düşer. Mobilde paylaşım menüsü açılır (Discord uygulamasına direkt gönderebilirsin).',
      '  • Maç sonu ekranındaki 🏆 Maçın Anı kartından da kaydedebilirsin.',
      '  • Klipler ~5–10 sn ve birkaç MB (Discord’un dosya sınırının altında). Video kaydını desteklemeyen tarayıcılarda düğme görünmez.'
    ]
  },
  {
    ver: 'v13.6',
    notes: [
      '👁️ SEYİRCİ MODU:',
      '  • Elenince kamera artık batık teknende kalmıyor: killcam bitince hayattaki bir oyuncuyu izlemeye geçer (FFA’da seni batıranı, takım modunda takım arkadaşını).',
      '  • ← / → (ya da A / D, mobilde ◀ ▶) ile izlenen oyuncuyu değiştir. Altta adı, canı, nefesi, item’ları ve batırma sayısı görünür.',
      '  • Takım modlarında sadece takım arkadaşların izlenir ve görüş onun görüşüdür: izlerken su altındaki ya da sisteki gizli rakipler görünmez (takımına bilgi taşınamaz).',
      '  • İzlerken T ile takımına işaret atabilirsin. Kurtarma şamandıran açıksa kurtarılma ilerlemesi kartta görünür.',
      '  • Yeniden doğacaksan (can / Altın Taç / Baskın) seyirciye geçilmez; kurtarılınca ya da yeni turda kamera sana döner.'
    ]
  },
  {
    ver: 'v13.5',
    notes: [
      '🏆 MAÇIN ANI:',
      '  • Maç bitince, maçın en etkili anı herkese yavaş çekimle, o anın kahramanının gözünden oynatılır. Sonra sonuç ekranı açılır.',
      '  • Puanlanan anlar: batırma serileri (🔥 Çifte, 💥 Üçlü, 👑 Durdurulamaz), 🧨 fıçıyla, 🦈 pusudan, 🚀 havadan, 🎯 uzaktan, 😮‍💨 kıl payı batırmalar, 💰 kelle avı, 🛟 ateş altında kurtarma ve 🐙 Kraken avı. Turu bitiren an ekstra puan alır.',
      '  • Online maçta herkes aynı anı izler. Sonuç ekranındaki 🏆 Maçın Anı kartından tekrar izleyebilirsin.',
      '  • SPACE / ESC / ENTER ile geçilir. Otomatik oynatma ⚙️ kamera ayarlarından kapatılabilir.'
    ]
  },
  {
    ver: 'v13.4',
    notes: [
      '🗓️ HAFTALIK ETKİNLİK:',
      '  • Her Pazartesi 00:00’da yeni etkinlik: özel bir mod + harita + tur olayı kombinasyonu. Herkeste aynı etkinlik, arkadaşlarınla ortak hedef.',
      '  • 8 etkinlik sırayla döner: 🐙 Kraken Avı, 🧨 Barut Festivali, 🌫️ Karanlık Pusu, 🌊 Dev Dalga, 🎱 Sekme Ustası, 💰 Hazine Avcıları, 🧊 Buz Kasırgası, 🐋 Derin Mavi.',
      '  • Her etkinliğin 3 görevi var. Üçü bitince +400 XP ve o etkinliğe özel, kalıcı bir tekne kıyafeti.',
      '  • Ana menüdeki etkinlik kartından tek tıkla botlarla ya da online oda kurarak başla. Lobide 🗓️ Etkinlik düğmesi ayarları uygular.',
      '  • Sadece etkinlik ayarlarıyla oynanan maçlar sayılır. Kurucu modu, haritayı, olayı, can ya da sürpriz item ayarını değiştirirse maç etkinlik dışı olur (lobide 🗓️ ETKİNLİK MAÇI rozeti kaybolur). Tur sayısı, süre ve bot zorluğu serbest.',
      '  • Online maçta misafirler de görev ilerlemesi kazanır. Görev ilerlemesi 🎯 Görevler penceresinde.'
    ]
  },
  {
    ver: 'v13.3',
    notes: [
      '🎥 KILLCAM — NASIL BATTIĞINI GÖR:',
      '  • Batınca kısa bir an sonra son ~4 saniye, seni batıranın gözünden yeniden oynatılır; ölüm anı yavaş çekimdir.',
      '  • Fırtına, Kraken, tsunami gibi bir şey batırdıysa kamera kendi tekneni izler.',
      '  • Yeniden doğacaksan (2-3 kalp, Altın Taç, Baskın) tekrar doğmadan önce biter: süre kısaysa yavaş çekimsiz kısa tekrar, çok kısaysa hiç gösterilmez.',
      '  • SPACE / ESC / ENTER ile geçilir. K tuşu ya da Gerçek 3D ayar panelindeki (🎯) düğme ile kapatılıp açılır; tekrar ekranındaki 🚫 Kapat da kapatır.',
      '  • Online maçlarda misafirde de çalışır: her oyuncu son saniyeleri kendi tarayıcısında tutar, ek ağ trafiği yok.',
      '  • Tur sonunu getiren son vuruşta tekrar yok — orada zaten Son Vuruş yavaş çekimi var.'
    ]
  },
  {
    ver: 'v13.2',
    notes: [
      '🎓 İLK DALIŞ — OYNANARAK ÖĞRENİLEN ÖĞRETİCİ:',
      '  • Ana menüde yeni 🎓 İlk Dalış düğmesi. Oyuna yeni başlayanlara ana menüde ayrıca önerilir.',
      '  • Isınma Koyunda 5 kısa görev: halkalara yüz, 2 sn dal (nefes barı), Korsan Palası ile kuklaya vur, Korsan Tabancası ile uzaktan vur, SPACE ile kuklaya atıl.',
      '  • Parlayan altın halkalar ve kadraj dışındayken ekran kenarında yön oku (2.5D ve Gerçek 3D).',
      '  • Av & Avcı kuralları tek kartta, ardından kolay bota karşı 2 turluk 1v1 Mezuniyet Maçı: tur başında, maç içinde ve tur sonunda role göre tek satırlık yönlendirme.',
      '  • Mezun olana bir kez +250 XP, 🎓 İlk Dalış başarımı ve 🎓 Akademi Laciverti kıyafeti.',
      '  • Her adım atlanabilir; öğreticiden istediğin an çıkabilirsin. Gerçek 3D’de fare kilitliyken bilgi kartı ENTER ile geçilir.',
      '💡 İLK KEZ İPUÇLARI (TÜM MAÇLARDA):',
      '  • Bir modu ilk kez oynadığında kuralları, Büyük Hazine / uçuş / son fırtına / nefes bitmesi / takım arkadaşı kurtarma ile ilk karşılaştığında kısa bir ipucu kartı çıkar. Her ipucu yalnızca bir kez gösterilir.'
    ]
  },
  {
    ver: 'v13.1',
    notes: [
      '⚡ FPS İYİLEŞTİRMESİ (GERÇEK 3D):',
      '  • Patlama, duman, köpük ve sıçrama efektleri artık yeniden kullanılıyor: yoğun çatışmadaki ani takılmalar azaldı.',
      '  • Mermiler ve kanca halatı her atışta yeni grafik verisi yaratmıyor.',
      '  • Gölgeler her kare yerine 2 karede bir güncelleniyor (fark edilmez, ekran kartını rahatlatır).',
      '  • Ultra kalitede yüksek çözünürlüklü ekranlarda çizim çözünürlüğü biraz düşürüldü (göze neredeyse aynı, daha akıcı).',
      '  • 📊 Ölçüm panelinde (I tuşu) çizim ve ekran kartı sayaçları: FPS düşükse sebebi görmek için.'
    ]
  },
  {
    ver: 'v13.0',
    notes: [
      '🔒 HARİTA–MOD KİLİDİ (DENGE):',
      '  • Bazı haritalar bazı modlarda artık dönüşüme girmez ve ayarlardan seçilemez (🔒 ile gösterilir, üstüne gelince sebebi yazar).',
      '  • 🌋 Volkanik Resif: Sandık Baskınında kapalı — sol taraf belirgin avantajlıydı.',
      '  • 3v3 Sandık Baskınında kapalı: ⛈️ Fırtına Boğazı (sağ taraf avantajlı), 🏝️ Mercan Plajı ve 🏘️ Korsan Limanı (sandık savunması çok kolay, turlar 0–0 bitiyordu).',
      '  • 3v3 Baskın artık Korsan Enkazı, Akıntı Koyu, Hayalet Sis ve Buzul Boğazı’nda oynanır. Av/Avcı, FFA, Altın Taç ve 1v1’de tüm haritalar açık.',
      '  • Kilitli bir harita seçiliyken mod ya da takım boyutu değişirse harita kendiliğinden 🔄 Dönüşümlü’ye döner.'
    ]
  },
  {
    ver: 'v12.9',
    notes: [
      '👥 3v3 TAKIM MAÇLARI — 5. KİŞİ ARTIK DIŞARIDA KALMAZ:',
      '  • 2v2 (Av/Avcı) ve 💰 Sandık Baskını lobisine 5. kişi girince lobi kendiliğinden 3v3 olur; eksik tarafa maç başında bot girer.',
      '  • Kurucu lobideki "Takım: 👥 2v2 / 👥 3v3" düğmesiyle istediği zaman 3v3 açabilir (ör. 3 kişi + 3 bot). Lobide 4’ten fazla kişi varken 2v2’ye inilemez.',
      '  • 2v2’ye dönülünce 5. ve 6. sıradaki oyuncular otomatik olarak ilk 4 yere taşınır.',
      '  • Her haritada her takıma güvenli 3. doğma noktası eklendi.',
      '💰 SANDIK BASKINI EŞİTLİK KURALI:',
      '  • Süre bittiğinde altın eşitse, o turda daha çok rakip batıran takım kazanır.',
      '  • Uzatma turunda her şey yine eşitse yazı-tura atılır — maç sonsuza dek uzamaz.'
    ]
  },
  {
    ver: 'v12.8',
    notes: [
      '💰 YENİ 5. OYUN MODU — SANDIK BASKINI (2v2):',
      '  • Her takımın kendi tarafında bir hazine sandığı var: Takım A solda (altın), Takım B sağda (turkuaz).',
      '  • Rakip sandığa değ, altın kap; kendi sandığına getir. 3 altın teslim eden takım turu kazanır, süre biterse önde olan alır.',
      '  • Sandıktaki altın bitmez — ikiniz birden baskına gidebilirsiniz, ama sandığınızı boş bırakmayın!',
      '  • Altın taşıyan herkese görünür, dalamaz ve %12 yavaşlar. Uçmaya başlarsa altını düşürür.',
      '  • Taşıyıcı batarsa altın suya düşer: sahibi takım dokunursa sandığına döner, rakip dokunursa yeniden kapar. Kimse dokunmazsa 9 sn sonra kendiliğinden döner.',
      '  • Batan herkes 2.6 sn sonra kendi sandığının yanında yeniden doğar; tur en az 2.5 dakika sürer, fırtına çemberi kapalı.',
      '  • Herkes aynı (FFA) eşya havuzundan seçer ve SPACE ile çarpar — iki taraf da eşit.',
      '🤖 Botlar baskına gider, altını eve taşır, hırsızı kovalar, düşen altını toplar ve sandığı savunur.',
      '🎨 Takım renkli sandıklar, suda parlayan altınlar, taşıyıcının başında dönen altın; mini haritada sandıklar ve taşıyıcı halkası.'
    ]
  },
  {
    ver: 'v12.7',
    notes: [
      '🔊 GERÇEK DARBE SESLERİ:',
      '  • İsabetler artık gerçek kayıtlı yumruk/darbe sesiyle duyulur — her vuruşta 5 farklı ses, tonu hafif değişir.',
      '  • 🛶 Ağır Kürek gerçek tahta darbesi, 🛡️ savuşturma metal çınlaması, 🪤 tuzak metal kapanma sesi çıkarır.',
      '  • 💥 Ağır atışlar ve ağır isabetler daha tok vurur; 🌊 tsunami çarpması ve batış tahta kırılmasıyla duyulur.',
      '  • Aynı anda yağan isabetler (saçma, sekme) üst üste binip kulak tırmalamaz.',
      '  • Ses dosyalarını açamayan eski tarayıcılarda eski sesler çalmaya devam eder.',
      '🎨 Sesler: Kenney Impact Sounds (CC0).'
    ]
  },
  {
    ver: 'v12.6',
    notes: [
      '🎥 GERÇEK 3D ARTIK DAHA KOLAY OYNANIYOR:',
      '  • 🔺 Kenar Okları: Kadraj dışında kalan (ama görebildiğin) rakipler ekran kenarında ok olarak çıkar. Kırmızı = tehlike, yakınlaştıkça büyür ve yanıp söner.',
      '  • 🎯 Nişan Yardımı: Nişangâhın yakınındaki görünür rakibe atış kendiliğinden yönelir. Kilitlenince nişangâhta kırmızı çerçeve çıkar. Kamera oynamaz.',
      '  • 🧭 Mini haritada baktığın yönü gösteren görüş konisi.',
      '  • 🎥 Kamera Mesafesi: [C] tuşu ile Yakın · Normal · Geniş. Geniş açı çevreyi çok daha iyi gösterir.',
      '  • 🖱️ Fare Hassasiyeti: Maç içindeki 🎯 butonundan ayarlanır (0.4x – 2.2x), nişan yardımı da buradan kapatılabilir.',
      '  • İlk Gerçek 3D maçında kısa bir ipucu kartı çıkar.',
      '⚖️ Adalet: Oklar ve nişan yardımı yalnızca zaten görebildiğin rakipleri gösterir; dalan, siste veya kaya arkasındaki rakipler gizli kalır.'
    ]
  },
  {
    ver: 'v12.5',
    notes: [
      '🚀 BÜYÜK HAZİNE ARTIK UÇURUYOR:',
      '  • Sandığı açan oyuncu 10 saniye boyunca sırtındaki barut fıçısı roketiyle havalanır!',
      '  • Takım arkadaşları (ve uçan oyuncu) tam cephane alır. Eski kalkan + can ödülü kaldırıldı.',
      '  • Uçarken tek silah uçuş tabancası: sol tık basılı = seri atış. Mobilde nişan parmağıyla ateş.',
      '  • Basılı tuttukça mermiler saçılır (nişan konisi açılır); kısa seriler daha isabetli.',
      '  • Mermiler uzaklaştıkça zayıflar. Kayaların ve adaların üstünden uçulur.',
      '  • Uçuşta iki eşya, SPACE ve dalış kilitli. Süre kayanın üstünde biterse en yakın boş suya inilir.',
      '🛡️ KARŞI HAMLELER:',
      '  • Dalan oyuncuya uçuş mermisi işlemez — dal ve kaç!',
      '  • Uçan oyuncu herkese görünür ve rakip saldırılarından %15 fazla hasar alır.',
      '  • Yerdeki tuzaklar, gayzer ve tsunami havadakini etkilemez; yakın dövüş vurur.',
      '🎨 Suya düşen büyük gölge, süre çubuğu (son 3 sn yanıp söner) ve botlar da uçup seri atış yapar.'
    ]
  },
  {
    ver: 'v12.4',
    notes: [
      '🧍 YENİ KARAKTER MODELLERİ:',
      '  • 6 çarın hepsi yenilendi — haritalarla aynı tarzda, animasyonlu yeni 3D modeller!',
      '  • ⚓ Kaptan: üç köşeli korsan şapkası, tüy ve altın apoletler · 🦈 Köpekbalığı: yüzgeçli kapüşon ve sallanan kuyruk',
      '  • 👻 Hayalet: yarı saydam, parlayan gözlü beden ve sis kuyruğu · 🔦 Fenerci: sarı yağmurluk ve baret feneri',
      '  • 🐙 Ahtapot: gözlü başlık ve 6 dokunaç · 🌊 Dalga Binicisi: sörf gözlüğü, hızlanınca tahtanın üstüne çıkar',
      '  • Karada yürür ve koşar, suda yüzer; eşyaları iki elinde tutar, kullanınca kolunu savurur.',
      '  • Sersemleyince kafa sallar; zafer sahnesinde yeni dans figürleri.',
      '  • Tekne kıyafetinin rengi karakterin kıyafetine işlenir.',
      '⚡ Karakterler eskisine göre yaklaşık yarı yarıya daha az parçadan çizilir.'
    ]
  },
  {
    ver: 'v12.3',
    notes: [
      '🏆 MAÇ SONU ZAFER SAHNESİ:',
      '  • Maç bitince son haritada yüzen bir altın-gümüş-bronz podyum kurulur — MVP ortada dans eder, 2. alkışlar, 3. el sallar!',
      '  • 🕺 MVP’nin 4 figürlü dansı: zıplayıp selamlama, fırıldak dönüşü, disko ve şampiyon pozu — başında dönen altın taç ve yağan konfeti.',
      '  • Herkes kendi seçtiği tekne kıyafetinin rengiyle podyuma çıkar.',
      '  • 🎬 "Kutlamayı İzle" düğmesi sonuç panelini gizler; boş yere dokununca geri gelir.',
      '  • 2D modda da sonuç panelinin üstünde dans eden mini podyum görünür.',
      '🐛 İstatistiklerim’de maçların iki kez sayılması düzeltildi (v12.2).'
    ]
  },
  {
    ver: 'v12.2',
    notes: [
      '📈 KAPTAN SEVİYESİ & XP SİSTEMİ:',
      '  • Her maç sonunda batırma, kazanılan tur, kurtarma, pusu ve hasarına göre XP kazanırsın — maç sonu ekranında ayrıntılı XP dökümü!',
      '  • 50 seviye ve 9 denizci rütbesi: Miço → Tayfa → Lostromo → Kaptan → Amiral → Deniz Efsanesi.',
      '  • 🌐 Gerçek oyuncularla oynanan online maçlarda +%25 XP bonusu.',
      '  • 🎨 Seviye 4, 8, 12, 18 ve 25 ile açılan 5 yeni tekne kıyafeti!',
      '  • Lobide herkesin seviye rozeti görünür.',
      '🎯 GÜNLÜK GÖREVLER:',
      '  • Her gün 3 yeni görev (herkese aynı görevler — arkadaşlarınla birlikte kovala!).',
      '  • Üçünü de bitirene +200 XP Günlük Sandık; günde 1 kez beğenmediğin görevi değiştirebilirsin.'
    ]
  },
  {
    ver: 'v12.1',
    notes: [
      '🗺️ HARİTA KİMLİĞİ & CANLI 3D ÖNİZLEME:',
      '  • Draft (İtem Seçimi) ve VS ekranına seçilen haritanın mini krokisini, ikonunu ve 1 satırlık mekanik özetini gösteren renkli Harita Kartı eklendi!',
      '  • 🎥 Canlı 3D Harita Uçuşu (Flyover): İtem seçerken ve VS ekranında arka planda gireceğin haritanın 3D sahnesi canlı olarak üstten süzülür!',
      '  • 🎯 Tur başlangıcındaki büyük rol açılış anonsunun üstüne parlak harita adı rozeti eklendi.'
    ]
  },
  {
    ver: 'v12.0.1',
    notes: [
      '🏖️ Bekleme Lobisi (Isınma Koyu) ve Mercan Plajında artık altın kumsala çıkıp palmiyelerin arasında doğrudan koşabilirsin!',
      '🗺️ 3D minimapta taş rıhtımlar ve ahşap iskeleler artık net biçimde görünür.'
    ]
  },
  {
    ver: 'v12.0',
    notes: [
      '🏘️ YENİ 8. HARİTA — KORSAN LİMANI (KARA + DENİZ AMFİBİ ARENA):',
      '  • Taş liman meydanları, merkez pazar adası, ahşap iskele köprüleri ve aralarından geçen derin yüzme kanalları!',
      '  • 🏃 Yürünebilir Kara & İskele Fiziği: Karada ve iskelelerde karakterler dik durup koşar (+%12 hız ve keskin dönüş) — suya atlayınca yüzmeye ve SHIFT ile su altı pususuna geçer!',
      '  • 🏝️ Mercan Plajı & Isınma Koyuna da üstüne çıkıp koşabileceğin 2 ahşap plaj iskelesi eklendi!',
      '  • 🧹 Eski "gemi/tekne" ifadeleri karakter odaklı aksiyon diline (Can, Karakter vb.) güncellendi.'
    ]
  },
  {
    ver: 'v11.1.1',
    notes: [
      '🌌 Buzul Boğazı 3D gökyüzü düzeltmesi: Havadaki dikdörtgen plakalar kaldırıldı — Kuzey Işıkları artık gökyüzü shaderı içinde keskin kenarsız, organik dalgalanan perdeler olarak parlar!',
      '🧊 Buzul adalarındaki yanlış tropik palmiyeler kaldırılıp yerlerine buz kristalleri eklendi.',
      '🎥 Gerçek 3D (TPS) omuz kamerası hafif yükseltilip sağa kaydırılarak nişangâh görüşü tamamen açıldı.'
    ]
  },
  {
    ver: 'v11.1',
    notes: [
      '🌊 YENİ NESİL 3D OKYANUS SU SHADERI (SEA OF THIEVES KALİTESİ):',
      '  • 4 katmanlı gerçek 3D Gerstner dalgaları (kabaran sivri dalga sırtları & yüksek detaylı su yüzeyi)!',
      '  • 3 katmanlı akan su normal haritası (yakından keskin rüzgar kırışıklıkları ve kristal yakamoz parıltıları)!',
      '  • Gerçek gökyüzü, bulut, güneş ve Buzul Boğazında yeşil-mor Kuzey Işığı su yansıması!',
      '  • Dalga tepelerinden sızan zümrüt-turkuaz ışık kırılması (Subsurface Scattering), kıyı/dalga dantel köpüğü ve su altı parıltılı dalga tavanı!',
      '  • Performans korumalı: Düşük / Orta / Ultra grafik kademelerine göre otomatik ölçeklenir.'
    ]
  },
  {
    ver: 'v11.0.1',
    notes: [
      '🎥 Varsayılan kamera artık masaüstünde doğrudan Gerçek 3D (Omuz Üstü TPS)! (İsteyen üst buton veya V tuşuyla 📐 2.5D görünümüne geçebilir.)'
    ]
  },
  {
    ver: 'v11.0',
    notes: [
      '🎥 GERÇEK 3D (OMUZ ÜSTÜ TPS) & 📐 2.5D KAMERA DEVRİMİ:',
      '  • Mevcut kuş bakışı 3D görünüm artık "📐 2.5D (Taktik)" oldu — 2D arayüzden kaldırıldı (yalnızca WebGL açılmayan cihazlarda otomatik yedek kalır).',
      '  • YENİ "🎥 Gerçek 3D (TPS)" modu: Omuz üstü kamera, fare kilidi (Pointer Lock), ekran ortası nişangâh + dolum halkası ve baktığın yöne WASD yüzme!',
      '  • 🤿 Gerçek Su Altı Dalış Kamerası: Gerçek 3D modunda SHIFT ile dalınca kamera suyun altına iner, derin mavi denizden rakipleri izleyip Sürpriz Çıkış yaparsın!',
      '  • ⚖️ Yeni Host Ayarı — "🎥 Sadece Gerçek 3D (Eşit TPS)": Açıldığında maçtaki herkes adil biçimde Gerçek 3D (TPS) kamerasıyla oynar! (V tuşu veya üst butonla serbest geçiş yapılabilir.)'
    ]
  },
  {
    ver: 'v10.9.2',
    notes: [
      '🧊 Buzul Boğazı 3D görünüm sadeleştirmesi: Kırılabilir buz kütlelerinin üstündeki yazı etiketi kaldırıldı (yalnızca vurulduğunda ince can barı görünür).'
    ]
  },
  {
    ver: 'v10.9.1',
    notes: [
      '🧊 Buzul Boğazı 3D düzeltmesi: Kırılabilir 6 buz kütlesi artık ahşap sandık yerine parlayan turkuaz Kristal Buz Kuleleri ve ❄️ KIRILIR BUZ etiketiyle görünür!'
    ]
  },
  {
    ver: 'v10.9',
    notes: [
      '🧊 BUZUL BOĞAZI BÜYÜK GÜNCELLEMESİ — 4 ÖZEL KUTUP MEKANİĞİ:',
      '  • ⛸️ Kaygan Buz Tabakaları (Drift): 4 yüzen buz tabakasında hız +%28 artar, tekne yanlayarak kayar ve buz üstünde SHIFT ile dalış yapılamaz!',
      '  • ❄️ Dondurucu Kutup Suyu: Buzul suyunda dalış nefesi %30 daha hızlı tükenir ve su üstüne soğuk buhar halkası çıkar!',
      '  • 💥 Patlayan Kristal Buzdağları: Kırılan buz kütleleri etrafa buz şarapneli saçar (14 hasar + 1.6s donma yavaşlatması) ve yakındaki buzları çatlatır!',
      '  • 🌌 Kuzey Işıkları (Aurora Borealis): 3D gökyüzünde dalgalanan yeşil-mor kutup ışıkları ve parlayan mavi buzul kristalleri!',
      '🔧 Düzeltmeler: Lobi 🎒 İtem Dene menüsü tıklama sorunu ve 3D moddaki uçan hasar yazıları (🎯 -72 vb.) ile Hedef Kuklası can/son hasar barı düzeltildi!'
    ]
  },
  {
    ver: 'v10.8',
    notes: [
      '🧊 YENİ 7. HARİTA — BUZUL BOĞAZI: Bembeyaz karlı buzullar, hafif yağan 3D kar taneleri, kutup akıntıları ve kırılınca gizli geçit açan 6 kristal buz kütlesi!',
      '🎲 YENİ LOBİ MODU — SÜRPRİZ 2 İTEM (RASTGELE): Maç Ayarlarından açıldığında her tur herkese rastgele 2 sürpriz item dağıtılır!',
      '🎯 ISINMA KOYUNDA HEDEF KUKLASI & 24 İTEM DENEME: Beklerken koyun ortasındaki hasar ölçer Hedef Kuklasında istediğin 24 itemi (Zıpkın, Pompalı, Mızrak, Elektrik Ağı, Pala...) 🎒 İtem Dene menüsüyle canlı test et!',
      '💀 NASIL BATTIM? (DEATH RECAP): Suya gömüldüğünde seni kimin, hangi itemlerle ve kaç hasarla batırdığı altta şık bir özet kartla görünür!',
      '🏅 10 KALICI BAŞARIM & 3 GİZLİ AÇILABİLİR KIYAFET: Kariyer ekranına Başarımlar galerisi ve başarımlarla açılan 🌌 Derin Uzay, 🐲 Altın Ejderha & 🐙 Kraken Zırhı kıyafetleri eklendi!'
    ]
  },
  {
    ver: 'v10.7',
    notes: [
      '📡 Bağlantı Kalitesi istatistiklerine grafik kalitesi eklendi: oyuncuların hangi kalitede (Ultra / Orta / Düşük / 2D) oynadığı, hangi kalitede FPS\'in 30\'un altına düştüğü ve otomatik kalite düşürmenin kaç oyuncuda devreye girip sonrasında FPS\'in ne olduğu görülebiliyor.'
    ]
  },
  {
    ver: 'v10.6',
    notes: [
      '🎚️ OTOMATİK GRAFİK KALİTESİ: Maçta ya da lobide FPS birkaç saniye 40\'ın altında kalırsa 3D grafik kalitesi kendiliğinden bir kademe düşer (Ultra → Orta → Düşük), ekranda kısa bir uyarı çıkar. Zayıf bilgisayarda oyun akıcılaşır; kurucunun bilgisayarı rahatlarsa misafirlere giden güncellemeler de düzene girer.',
      '✋ Grafik kalitesini düğmeden kendin seçtiysen bu özellik hiç devreye girmez. Otomatik düşürme kayıtlı ayarını değiştirmez, yalnızca o oturum için geçerlidir.',
      '⚽ Lobi topu: Gol artık sadece top kaleye önden girerse sayılıyor; arka ve yan fileler ile direkler topu durduruyor.'
    ]
  },
  {
    ver: 'v10.5',
    notes: [
      '🔗 DOĞRUDAN BAĞLANTI: Misafir artık kurucuya mümkünse doğrudan (P2P) bağlanıyor; paketler aradaki sunucuda dolaşmadığı için ping belirgin düşer.',
      '🛟 Doğrudan bağlantı kurulamazsa (bazı modem/operatör ağları) hiçbir şey değişmez: oyun sunucu üzerinden eskisi gibi devam eder. Her mesaj iki yoldan gider, hangisi önce gelirse o kullanılır.',
      '📊 Ölçüm ekranında (I tuşu) "🔗 Bağlantı" satırı: Doğrudan (P2P) mı, sunucu üzerinden mi bağlısın görünür.',
      '🚪 Odaya katılırken ara sıra çıkan "oda aktif değil" hatası azaltıldı: sunucuya bağlanma takılırsa misafir artık 4 sn içinde yeniden deniyor (eskiden tek takılma katılımı bitiriyordu).'
    ]
  },
  {
    ver: 'v10.4',
    notes: [
      '🎯 LAG TELAFİSİ: Misafirken "tam üstüne vurdum ama saymadı" dönemi bitti. Kurucu artık mermi ve kılıç/kürek isabetini, rakibin SENİN EKRANINDA göründüğü yere göre kontrol ediyor.',
      '⚖️ Adil olsun diye sınırlı: mermide en fazla 0.15 sn, yakın dövüşte en fazla 0.22 sn geriye bakılır. Kurucunun kendi atışları ve botlar değişmedi.'
    ]
  },
  {
    ver: 'v10.3',
    notes: [
      '📦 AKICILIK DÜZELTMESİ: Misafirler kurucudan saniyede yalnızca ~12-20 paket alabiliyordu; tekneler ara ara zıplıyordu. Kurucu artık saniyede ~30 paket yolluyor.',
      '🗜️ Kurucunun bilgisayarı yoğunken paket sıkıştırma gecikince yeni paketler eskileri siliyordu. Artık paketler paralel sıkıştırılıp sırayla, atlanmadan gönderiliyor.'
    ]
  },
  {
    ver: 'v10.2',
    notes: [
      '📊 ÖLÇÜM EKRANI: Maçta veya lobide I tuşuna bas (ya da sağ üstteki ping rozetine tıkla) — ping, kurucudan gelen paket sayısı, bağlantı dalgalanması, FPS ve takılmalar canlı görünür.',
      '🩺 Ekranın altındaki tek satır teşhis "lag"ın asıl kaynağını söyler: yüksek ping mi, dalgalı Wi-Fi mı, düşük FPS mi, yoksa zorlanan oda kurucusu mu.',
      '👥 Oda kurucusu ölçüm ekranında her misafirin ping/FPS değerini de görür.',
      '🚪 "Oda aktif değil" hatası düzeltildi: Misafir artık iki sunucuya birden bağlanıp kurucuyu hangisinde bulursa orada kalıyor. Eskiden sunucu yavaş cevap verdiğinde misafir başka sunucuya geçip kurucuyu hiç göremiyordu.'
    ]
  },
  {
    ver: 'v10.1',
    notes: [
      '🔫 ANINDA ATIŞ HİSSİ: Misafirken kendi mermilerin ve kılıç/kürek savuruşların artık rakiplerin akıcılık gecikmesini beklemeden, sunucudan gelir gelmez çiziliyor (savuruş tam teknenin üstünde).',
      '🔊 Atış ve savuruş sesleri tuşa bastığın an çalıyor; sunucudan dönen kopyası çift çalmasın diye atlanıyor.',
      '⚖️ DENGE (PvP loglarına göre): 💥 Gemi Pompalısı saçma başına 27 → 22 hasar (maks. 135 → 110) — yakından tek atımda batırma bitti, Keskin Barut ile bile en düşük canlı çarı (125) indiremez.',
      '🔼 Hiç seçilmeyen itemler güçlendi: 🔫 İşaret Tabancası 82 → 95 hasar · 📡 Sonar 3.2 → 4.5 sn gösterir · 🕸️ Balıkçı Ağı 16 → 28 hasar · 🛟 Can Simidi Kiti 1 → 2 kullanım.'
    ]
  },
  {
    ver: 'v10.0',
    notes: [
      '🌊 AKICI RAKİPLER: Misafir ekranında diğer tekneler, mermiler, fıçılar, Kraken ve lobi topu artık iki sunucu karesi arasında ara değerleniyor — paketler düzensiz gelse bile titreme ve sıçrama yok.',
      '🗜️ %70 DAHA AZ VERİ: Canlı oyun paketleri sıkıştırılarak gönderiliyor (~5 KB → ~1.4 KB); yoğun saatlerde sunucu kuyruğunda bekleme ve toplu paket gelişi azalır.',
      '🖥️ Oda kurucusunda (host) her simülasyon adımında değil, ekran karesinde bir kez durum kopyası alınıyor — daha az mikro takılma.'
    ]
  },
  {
    ver: 'v9.9',
    notes: [
      '🛰️ ONLINE LAG DÜZELTMESİ: Misafir oyuncularda kendi teknen artık gecikmeli sunucu konumuna doğru geri çekilmiyor ("lastik / ağır" his bitti) — host her input\'u sıra numarasıyla onaylıyor, istemci onaylanmamış hareketlerini yeniden oynatıyor.',
      '💨 SPACE hamlesi misafirde de anında hissedilir ve sunucuyla tutarlı kalır; küçük farklar zıplamadan ~0.25 sn içinde yumuşakça düzelir.'
    ]
  },
  {
    ver: 'v9.8',
    notes: [
      '👥 6 KİŞİLİK HERKES TEK! (Oyuncu isteği): 💀 FFA ve 👑 Altın Taç artık 6 kişiye kadar destekliyor — lobide 5. ve 6. oyuncu yeri açıldı, 6 çarın hepsi aynı anda sahada!',
      '🗺️ Her haritada 5. ve 6. oyuncu için kayalardan, kumdan ve akıntılardan uzak yeni doğma noktaları (biri üst, biri alt yarıda).',
      '📊 5-6 kişide maç içi skor listesi ekranın iki yanına bölünür; oda doluysa giren kişiye "Oda dolu" uyarısı gösterilir.',
      '🔒 2v2 ve 1v1 hâlâ 4 / 2 kişilik: lobide 5-6 kişi varken takım moduna geçilemez (kaç kişinin çıkması gerektiği yazılır).'
    ]
  },
  {
    ver: 'v9.7',
    notes: [
      '⏳ Ateşli Silah Uzun Dolum Süresi 24 sn → 20 sn olarak güncellendi (oyuncu önerisi)! Artık çatışma temposu daha akıcı; 🔥 Tek Atım (Hardcore) seçeneği Maç Ayarlarında aynen duruyor.'
    ]
  },
  {
    ver: 'v9.6',
    notes: [
      '🎬 8 ÖZGÜN SİNEMATİK TUR OLAYI AÇILIŞ SAHNESİ (Oyuncu fikri!):',
      '⚡ Artık VS ekranı (3.8 sn) tamamen sade şekilde Rolüne ve İtemlere odaklanır; süre bitince 2.2 sn boyunca o turun olayına özel tam ekran hareketli sinematik sahne + özel ses efekti girer!',
      '🐙 Kraken Uyanışı (yükselen dev dokunaçlar & parlayan gözler + kükreme), 🌊 Tsunami (ekranı yaran dev dalga), 🧨 Barut Yağmuru, 🎱 Seken Mermiler, 🌫️ Gece Sisi, ⚡ Kasırga Hızı, 🤿 Sonsuz Derinlik ve 📦 Hazine Fırtınası — her birinin kendine özel 60 FPS animasyonlu açılış sahnesi var! (Olay Kapalıysa direkt 4 sn sonra başlar.)'
    ]
  },
  {
    ver: 'v9.5',
    notes: [
      '🖱️ Yeni Silah Seçme Kontrolü (Oyuncu isteği!): 1 ve 2 tuşları (veya fare tekerleği) artık itemi yanlışlıkla sıkmaz — sadece seçer! Sol Tık seçili olan itemi kullanır/sıkar; Sağ Tık yine 2. item için hızlı kullanım sunar.',
      '✨ Seçili item alt HUD’da parlak çerçeve ve yukarı kalkış efektiyle anında vurgulanır.'
    ]
  },
  {
    ver: 'v9.4',
    notes: [
      '🎯 0.2 SANİYEDE NET ROL ALGISI (Oyuncu eleştirisi!):',
      '⚡ VS / Karşılaşma Ekranı Yenilendi: En tepeye kocaman 🎯 BU TUR AVCISIN (Altın tema) veya 🌊 BU TUR AVSIN (Turkuaz tema) başlığı + tüm pencereye rol rengi parıltısı ve kendi takımına SENİN TAKIMIN vurgusu eklendi — artık 5 saniyenin tamamında rahatça rakibin itemlerini okuyabilirsin!',
      '🚀 Tur Başlangıcı Rol Anonsu: Denize açıldığın ilk 2.2 sn boyunca ekranın üst-ortasında kontrolü engellemeden büyük 🎯 AVCISIN! / 🌊 AVSIN! açılış anonsu belirir.',
      '🎨 Draft penceresi çerçevesi ve oyun içi üst rol rozeti de Avcı (Altın) / Av (Turkuaz) renkleriyle güçlendirildi.'
    ]
  },
  {
    ver: 'v9.3',
    notes: [
      '💪 Akıcı Kol & İtem Sallanma Düzeltmesi (3D & 2D): Hızlanıp yavaşlarken eldeki silahların/itemlerin aşırı hızlı titreşmesine neden olan faz atlaması giderildi; artık yüzerken eldeki itemler sakin, doğal ve sabit bir ritimle süzülür!'
    ]
  },
  {
    ver: 'v9.2',
    notes: [
      '🏝️ AÇIK DÜNYA LOBİ ARTIK VARSAYILAN AÇILIYOR! Oda kurunca veya katılınca panel ekranı kapatmaz — doğrudan Isınma Koyunda yüzerek başlarsın! Üst çubuktan tek tıkla (veya TAB ile) 🎭 Çar & Takım, 🤖 +Bot, ⚙️ Ayarlar ve 🚀 Maçı Başlat’a ulaşabilirsin.',
      '🎨 6 ÖZEL ÇİZİM ÇAR PORTRESİ: Lobi, Takım Kartları, VS Karşılaşma ve Maç Sonu MVP ekranlarında standart emojiler yerine her 6 çara özel renkli çizgi-film SVG portreleri geldi!',
      '🌅 CANLI 3D ANA MENÜ DİORAMASI: 3D modda ana menü açıldığı an arka planda güneşli 3D Mercan Plajı, palmiyeler, parlayan okyanus ve yüzen balık sürüleri canlı döner!',
      '🐠 YAŞAYAN DENİZ HAYATI & KUTLAMA EFEKTLERİ: Suyun altında yüzen tropik balık sürüleri, parlayan denizanaları, SHIFT dalışında 3D hava kabarcıkları ve maç sonu zafer havai fişekleri eklendi!'
    ]
  },
  {
    ver: 'v9.1',
    notes: [
      '🏝️ SERBEST GEZİNMELİ LOBİ — ISINMA KOYU (FREE-ROAM LOBBY)!',
      '🏊‍♂️ Oda kurunca veya odaya katılınca artık Mercan Plajı’nın canlı 3D/2D lagününde beklerken arkadaşlarınla özgürce yüzebilir, SHIFT ile dalabilir, SPACE & 🪵 Dev Kürek / ⚔️ Pala ile şakalaşabilir ve 3-6 emojileri fırlatabilirsin!',
      '🏐 Mini Plaj Topu & Su Topu Kaleleri: Koyun ortasındaki dev plaj topunu iki kaleye şutlayıp beklerken mini maç yapabilirsin (canlı skor + ⚽ GOOOL kutlaması)!',
      '✨ Canlı Çar & Kıyafet Ön İzlemesi: Lobide çarını veya rengini değiştirdiğin an sudaki karakterin anında şekil değiştirir; tek tıkla (veya TAB tuşuyla) Serbest Yüz ↔ Lobi Paneli arasında geçebilirsin!'
    ]
  },
  {
    ver: 'v9.0',
    notes: [
      '⚔️ YAKIN DÖVÜŞ (MELEE) SİLAHLARI GELDİ — 4 Özgün Deniz Silahı (Toplam 24 İtem, 12 Avcı / 12 Av)!',
      '⚔️ Korsan Palası (Avcı/FFA): Geniş 135° çelik kavisli savurma (38 Hasar, 4.2s CD) — havadaki düşman mermilerini kesip yok eder (PARRY!) ve barikatı tek hamlede yarar!',
      '🔱 Poseidon Mızrağı (Avcı/FFA): 138px uzun menzilli ileri saplama (42 Hasar, 4.8s CD) — su altındaki dalgıçları da yakalayıp yüzeye fırlatır!',
      '🪵 Dev Kürek (Av/FFA): Geniş savunma darbesi (24 Hasar, 4.5s CD) — rakibi 680 güçle uzağa fırlatır ve barut fıçılarını 740 hızla füze gibi rakibe şutlar!',
      '🗡️ Dalgıç Hançeri (Av/FFA): Hızlı ileri atılma (30 Hasar + yavaşlatma, 3.2s CD) — sis/mürekkep veya sudan yeni çıkmışken vurursa +%50 PUSU KRİTİĞİ (45 Hasar)!',
      '🔗 2 Yeni İkili Kombo (Korsan Düellosu & Mürekkep Suikastı), elde 3D/2D gerçek melee modelleri, kavisli kesme efektleri ve Draft’ta ⚔️ Yakın Dövüş filtresi!'
    ]
  },
  {
    ver: 'v8.9',
    notes: [
      '🤖 BOT ZORLUĞU: Oda ayarlarına “Bot Zorluğu” eklendi — 🙂 Kolay · 🤖 Normal (varsayılan) · 😈 Zor. Sadece botların karar verme becerisini değiştirir; oyun kuralları, hasarlar ve insan oyuncular etkilenmez.',
      '🐟 AV BOTLARI ARTIK GERÇEKTEN SAKLANIYOR: Avcıdan uzak, yakın sis ceplerini ve kaya arkalarını seçiyor, açık denizde dolaşmıyor; avcı dibine gelince dalıp altından geçiyor, ancak görüş dışındayken yüzeye çıkıyor, fırsat bulunca 🦈 Sürpriz Çıkış yapıyor, mermilerden yana kayıyor ve avcıların beklediği kurtarma şamandırasına intihar koşusu yapmıyor.',
      '🎯 AVCI BOTLARI: Elektrik Ağı ve Çekim Bombası’nı artık kullanıyor; sonarı rastgele harcamak yerine temas kaybedince atıyor, kaybettiği avı son görüldüğü yerde arıyor ve kayalara takılmadan kovalıyor. Normal seviyede insan gibi küçük bir tepki gecikmesi var — ani manevrayla atlatılabilir.',
      '🪞 Ayna Kalkanı ve 🌿 Yosun İzi artık av botlarınca da kullanılıyor (dört item eskiden botlarda hiç kullanılmıyordu).',
      '📊 Ölçüm (bot-bot, Normal): av tarafının tur kazanma oranı 1v1’de ~%1’den ~%42’ye, 2v2’de ~%0’dan ~%13’e çıktı (2000 bot maçı).'
    ]
  },
  {
    ver: 'v8.8',
    notes: [
      '🪙 UZATMA TURU ARTIK ADİL: 4 tur sonunda skor eşitse oynanan final turunda avcı takım yazı-tura ile seçilir. Eskiden 5. turda avcı hep Takım A oluyordu ve bu, avcı tarafı güçlü olduğunda maçı baştan Takım A’ya veriyordu.',
      '🗺️ HARİTA DÖNGÜSÜ DÜZELTİLDİ: “Sırayla” modunda harita sırası artık her maçta karıştırılıyor. Eskiden 4 turluk maçlar hep aynı 4 haritada geçiyor, 👻 Hayalet Sis Denizi hiç açılmıyordu; artık 6 haritanın hepsi eşit sıklıkta gelir ve bir maçta aynı harita tekrar etmez.'
    ]
  },
  {
    ver: 'v8.7',
    notes: [
      '🧹 PERFORMANS: 3D modda uzun maçlarda biriken bellek sızıntısı giderildi — her tur rol değişiminde yeniden oluşturulan çar modelleri, batma animasyonları, mermiler, tuzaklar ve harita yeniden kurulumu artık GPU belleğini düzgün boşaltıyor. Özellikle telefonda uzun oturumlarda yavaşlama/çökme riski ortadan kalktı.'
    ]
  },
  {
    ver: 'v8.6',
    notes: [
      '🎭 ÇARLAR GÖRSEL OLARAK YENİLENDİ — her çar artık uzaktan tek bakışta tanınır!',
      '⚓ Kaptan’a altın apoletler + dalgalanan palto, 🦈 Köpekbalığı’na büyük sırt yüzgeci, 👻 Hayalet’e titreşen yarı saydam beden + sis kuyruğu, 🔦 Fenerci’nin feneri artık suya ışık konisi düşürür, 🐙 Ahtapot 6 dokunaçlı, 🌊 Dalga Binicisi sörf tahtasıyla — hızlanınca ayağa kalkıp dalga sürer!',
      '💥 Yeni durum animasyonları: vurulunca geri savrulma, sersemleyince başın üstünde dönen yıldızlar, çapalanınca/ağa takılınca çırpınma, Flaş ile körleşince elleri gözlere kapama, SPACE hamlesinde süpermen pozu, düşük canda bitkin el sallama.',
      '🎯 İtem kullanınca o eldeki kol ileri savrulur — rakibin hangi itemi kullandığını görebilirsin. Yeniden doğarken sudan fırlama animasyonu eklendi. (3D & 2D)'
    ]
  },
  {
    ver: 'v8.5',
    notes: [
      '🌊 YENİ 8. TUR OLAYI — TSUNAMİ (DEV GELGİT)!',
      '🚨 Uyarı & 4 Yönden Dev Su Duvarı: Her ~14 sn’de bir haritanın farklı bir kenarından 2.3 sn uyarı + sis düdüğü sonrası dev kıvrılan bir tsunami haritayı boydan boya tarar (3D & 2D özel görsel ve ses efektiyle)!',
      '🪨 3 Farklı Kurtulma Yolu: Kayaların/gemilerin arkasına geçersen Dalga Siperi ile sıfır hasar alırsın, SHIFT ile su altına dalarsan altından süzülüp hasardan kurtulursun; Dalga Binicisi dalgayla aynı yönde sörf yapıp hız patlaması kazanır! Açıkta yakalananlar 32 hasar + dev savrulma yer, barut fıçıları ve sandıklar bile dalgayla sürüklenir!',
      '🎛️ Lobideki Tur Olayı Seçicisine 🌊 Tsunami eklendi — istersen tüm turları direkt Tsunami’ye sabitleyebilirsin!'
    ]
  },
  {
    ver: 'v8.4',
    notes: [
      '🎛️ Lobiden Tur Olayı Seçici (Oyuncu önerisi): Host artık ⚙️ Maç Ayarlarından 🎲 Rastgele (7 Olay), 🚫 Olay Kapalı veya doğrudan istediği tek bir olayı (ör. 🐙 Kraken Uyanışı, 🎱 Seken Mermiler, 🧨 Barut Yağmuru) tüm turlara sabitleyebilir!',
      '📋 Seçili tur olayı lobideki Aktif Maç Kuralları çubuğunda tüm oyunculara anında gösterilir.'
    ]
  },
  {
    ver: 'v8.3',
    notes: [
      '⏳ Ateşli Silahlar Artık Varsayılan 24 sn Uzun Dolumlu! (Oyuncu önerisi): Iskaladığında bütün tur boyunca elin boş kalmaz — 24 sn sonra silah tekrar eline gelir! İsteyenler ⚙️ Maç Ayarlarından 🔥 Tek Atım (Hardcore) modunu yine açabilir.',
      '📦 Cephane Sandığı, 💎 Büyük Sandık, 🐙 Kraken ve 🎯 Keskin Nişancı artık beklemedeki ateşli silahın süresini anında sıfırlar!'
    ]
  },
  {
    ver: 'v8.2',
    notes: [
      '📋 Draft Ekranı Tek Ekran Sığdırma: Kombo bandı açıkken bile 2 satırdaki tüm 10 item kartı kaydırma çubuğu olmadan tam görünür hale getirildi (Rol + Tur Olayı tek satıra alındı).'
    ]
  },
  {
    ver: 'v8.1',
    notes: [
      '🏊‍♂️ 3D Yüzücü Duruş & Detay Cilası: Havada kalan bacaklar suya indirildi, zombi gibi düz kollar dirsekten kırık doğal tutuşa alındı, dalışta kafanın ezilmesi düzeltilip yüzüstü gerçek dalış pozuna geçildi!',
      '🏴‍☠️ Kaptan Kara’nın korsan şapkası kırmızı bandana + altın kurdeleli şık siluete, tüm karakter gözleri beyaz-siyah canlı çizgi film ifadesine kavuştu.'
    ]
  },
  {
    ver: 'v8.0',
    notes: [
      '🏊‍♂️ BÜYÜK TEMA DÖNÜŞÜMÜ — ARTIK GEMİ DEĞİL, ELLERİNDE GERÇEK 2 İTEM TUTAN YÜZEN İNSANLARIZ!',
      '🔫 Sağ & Sol Elde Gerçek 20 İtem (3D & 2D): 1. slot sağ elinde, 2. slot sol elinde 3D olarak görünür! Tek atımlık silahı sıktığında o elin boşalır, sandık/Kraken doldurunca geri gelir!',
      '🎭 6 İkonik Yüzücü Kostümü: Kaptan Kara (korsan şapkalı & sakallı), Köpekbalığı (yüzgeçli dalgıç kapüşonu), Sis Hayaleti (parlayan gözlü hayalet dalgıç), Fenerci (sarı yağmurluk + kafa feneri), Ahtapot (mor ahtapot başlıklı + 4 dokunaç), Dalga Binicisi (sörf gözlüklü & bandanalı).',
      '🌊 Yüzme, Suya Bastırma & Komik Batma Animasyonları: Kulaç atan kollar, ayak çırpma, su altı şnorkeli, SPACE’te iki kolla öne atılma ve batınca el sallaya sallaya kabarcıklar içinde dibe gömülme!'
    ]
  },
  {
    ver: 'v7.2',
    notes: [
      '🐙 HARİTA KENARINDAN ÇIKAN DEV TENTAKÜLLER (Oyuncu Önerisi!):',
      '🌊 Kraken Uyanışı sırasında Kraken hayattayken her 5 sn’de bir (Öfke fazında 3.8 sn!) haritanın kenarlarından 2–3 dev vantuzlu tentakül yükselip 1.1 sn uyarı sonrası içeri doğru şamar atar!',
      '💥 Kenara sinmeyi kırar ve yakalananları 490 güçle savaşın ortasına fırlatır — Kraken öldüğünde kenar tentakülleri de durur!'
    ]
  },
  {
    ver: 'v7.1',
    notes: [
      '🐙 EFSANEVİ KRAKEN BOSS YENİLEMESİ (Görsel + 3 Saldırılı Boss AI!):',
      '🎨 3D Heykelsi Dev Kraken: Sırt dikenli dev baş, çatık kaşlı parlayan altın/kızıl gözler, dönen karanlık girdap ve vantuzlu 8 kıvrımlı S-dokunaç!',
      '⚠️ 3D Saldırı Uyarı Halkası & Koreografi: Şamardan önce su üstünde büyüyen kırmızı-mor tehlike çemberi + göğe kalkan dokunaçlar + vuruşta dev su sütunu & mor patlama ışığı!',
      '🟣 Yeni Menzilli Mürekkep Topu & 🔥 %50 Can Öfke Fazı: Kraken artık uzaktaki gemilere yavaşlatan mor mürekkep küresi atar; canı yarıya inince gözleri kızarır, 245px çekim girdabı açar ve saldırıları hızlanır!',
      '🏆 Kraken Gücü Ödülü: Son vuruşu yapan kaptan (ve 2v2’de canlı arkadaşı) TÜM tükenen itemlerini doldurur + 55 Kalkan + 6 sn +%22 Hız kazanır!'
    ]
  },
  {
    ver: 'v7.0',
    notes: [
      '🌟 BÜYÜK ULTRA 3D GÖRSEL & GRAFİK AYARLARI SÜRÜMÜ:',
      '🎚️ 3 Kademeli Canlı Grafik Ayarı (⚡ Düşük / ⚖️ Orta / ✨ Ultra): Her oyuncu kendi cihazına göre Ana Menü, Lobi veya maç ortasında sayfayı yenilemeden 1 tıkla kalite değiştirebilir!',
      '☀️ Haritaya Özel 3D Gökyüzü Kubbesi & Sığ Su Caustics: Her haritada ufuk gradyanı, güneş/ay parlaması, bulutlar ve sığ turkuaz sularda dans eden güneş ışığı kırılmaları!',
      '🚩 Dalgalanan 3D Gemi Bayrakları & Fenerler: Her geminin direğinde rüzgârda canlı dalgalanan takım/rol bayrağı ve pruvada sıcak parlayan gemi feneri.',
      '⚡ İtemlere Özel 3D Efektler & Dinamik Patlama Işığı: Çekiş Kancası 3D halatı, Çekim Bombası dönen 3D girdap hunisi, kristal Ayna Kalkanı kubbesi, Elektrik kafesi, Wind-Waker su sütunları, suda yüzen kırık tahtalar ve patlamalarda çevreyi aydınlatan dinamik ışık!',
      '🏝️ Ada Hikâye Detayları & Hız Hissi: Adalarda titreyen kamp ateşleri, Volkanik Resif lav parıltısı, Mercan Plajı su altı mercanları + hızlanmada dinamik FOV & rüzgâr çizgileri!'
    ]
  },
  {
    ver: 'v6.3',
    notes: [
      '⏱️ VS / Karşılaşma Ekranı süresi 3.8 sn → 5.5 sn olarak uzatıldı — artık hem Tur Olayını hem de rakibin item/kombolarını rahatça okuyup taktik kurabilirsin!'
    ]
  },
  {
    ver: 'v6.2',
    notes: [
      '🧩 Alt HUD Kesilme Düzeltmesi: Tuş kısayolları (1·SOL, 2·SAĞ, SPACE, SHIFT/E) sağ üst köşede mini rozet olarak hizalandı ve alt bar genişletildi — artık tüm item ve yetenek adları kesilmeden net okunur!',
      '🎲 VS Ekranında Görselli Tur Olayı Vitrini: Maç başlamadan hemen önce çıkan VS ekranında aktif tur olayı (🐙 Kraken Uyanışı, 🧨 Barut Yağmuru, 🎱 Seken Mermiler vb.) özel illüstrasyonu ve kuralıyla büyük kart halinde gösterilir!',
      '🔥 VS Ekranı Kombo Rozetleri: İkili item kombosu kuran kaptanların VS kartında aktif kombo rozeti parlar.'
    ]
  },
  {
    ver: 'v6.1',
    notes: [
      '🎨 3D GÖRSEL & ATMOSFER PAKETİ (Sıfır FPS kaybı, maksimum görsel derinlik!):',
      '🌊 Kıyı Köpük Halkaları & V-Köpük İzi: Her kayanın etrafında dalgayla nefes alan beyaz kıyı köpüğü ve teknelerin arkasında yönlü V-köpük şeritleri eklendi!',
      '🚢 Canlı Tekne Fiziği & Hasar Dumanı: Gemiler dönüşlerde gerçekçi yana yatar, atışta geri teper; canı %45 altına düşen teknelerden duman & kıvılcım tüter!',
      '✨ Sıfır-Lag Parlama (Additive Glow) & Su Altı Gölgeleri: Mermiler, Fener, Altın Taç ve Büyük Sandık yumuşak ışık halesiyle parlar; her obje su altında yumuşak temas gölgesi bırakır.',
      '🏝️ Yaşayan Açık Deniz Ufku: Harita dışında sise karışan uzak adacıklar, gökyüzünde süzülen martılar, derin suda dev balina gölgesi ve 6 haritaya özel güneş/ışık açıları!',
      '🎯 Yeni Işıltılı Nişan Hattı & Düşük Can Nabız Efekti: Kesikli ok nişangâhı + kritik canda nabız atan kırmızı kenar uyarısı.'
    ]
  },
  {
    ver: 'v6.0',
    notes: [
      '🚀 BÜYÜK AKŞAM SÜRÜMÜ — 5 YENİ ÇOK OYUNCULU MEKANİK:',
      '🔗 İKİLİ İTEM KOMBOLARI (8 Sinerji): Belli 2 itemi birlikte seçince Draft’ta gizli Kombo Rozeti & pasif bonus açılır! (Örn: Çekiş Kancası + Gemi Pompalısı, Mürekkep + Mayın, Sonar + Zıpkın...)',
      '💎 BÜYÜK HAZİNE SANDIĞI: Turun ortasında harita merkezinde parlayan dev Altın Sandık çıkar — 2.5 sn tutan takım TÜM tükenmiş silahlarını doldurur + 45 Kalkan + 25 Can kazanır!',
      '🎬 SON VURUŞ AĞIR ÇEKİMİ (Slow-Mo): Turu bitiren son darbede 0.9 saniyelik sinematik ağır çekim!',
      '📍 2v2 TAKIM SİNYALİ (T / Orta Tık) & 🟢 CANLI PİNG (ms): Takım arkadaşına haritada anlık sinyal at, sağ üstte canlı pingini gör!',
      '🎵 DİNAMİK GERİLİM MÜZİĞİ: Son 25 sn fırtınada veya 1v1 kaldığında temposu artan WebAudio deniz gerilim ritmi (🎵 aç/kapa).'
    ]
  },
  {
    ver: 'v5.36',
    notes: [
      '📦 Kırılabilir barikatlardaki dev 4 ayaklı masa görünümü yerine suda yüzen 3’lü korsan ahşap sandık barikatı (crate.glb) kondu!',
      '🤿 3D’de su altına dalınca geminin tamamen kaybolma sorunu giderildi — artık su yüzeyinin hemen altında parlayan mavi siluet + yükselen hava kabarcıklarıyla net görünür!',
      '🛟 Harita kenarındaki dağınık sarı silindirler yerine temiz kesikli deniz sınırı + 4 köşede gerçek deniz şamandırası eklendi.'
    ]
  },
  {
    ver: 'v5.35',
    notes: [
      '🪨 3D Kayalık Adalar Baştan Dokulandı: Düz alçı görünümü tamamen gitti — her kayaya prosedürel taş damarı/çatlak bump haritası, ıslak su hattı gölgesi, güneşli kireçtaşı/granit ton geçişi ve tepelere doğal 3D kıyı çimleri (grass-patch.glb) eklendi!'
    ]
  },
  {
    ver: 'v5.34',
    notes: [
      '🪵 Barikat GLB modeline sürüm önbellek kırıcı (?v=5.34) eklendi — eski şişe kasası önbellekten gelmez, gerçek ahşap barikat görünür.',
      '⭕ Tekne ve sandık halkaları dalga sırtlarının hafif üstüne alınarak dalga kesilmesi giderildi.'
    ]
  },
  {
    ver: 'v5.33',
    notes: [
      '🎯 3D nişan çizgisi artık kayalara/enkazlara çarpınca orada kesilir (adanın içinden geçmez).',
      '🌊 Tekne köpük izleri yumuşak bulutsu köpüğe çevrildi; harita kenarındaki düz çizgi yerine yüzen deniz feneri şamandıraları eklendi.'
    ]
  },
  {
    ver: 'v5.32',
    notes: [
      '📐 3D Ölçek & Model Cilası: Kırılabilir barikatlardaki dev şişe kasası gerçek çapraz ahşap korsan barikatı (structure-fence.glb) ile değiştirildi; hazine sandığı ve barut fıçısı gemilere göre gerçekçi boyuta çekildi, kayalara doğal koyu taş tonu ve daha yumuşak sis opaklığı verildi.'
    ]
  },
  {
    ver: 'v5.31',
    notes: [
      '🎨 Tüm 14 Kenney 3D (.glb) modelinin renkli doku haritaları (Textures/colormap.png) eklendi ve Fırtına Boğazı deniz rengi daha canlı hale getirildi!'
    ]
  },
  {
    ver: 'v5.3',
    notes: [
      '🏆 STÜDYO KALİTESİ 3D YENİLEME (GERÇEK .GLB MODELLER + PBR SU SHADER):',
      '⛵ 14 Gerçek 3D Model (.glb): Korsan kalyonu, hayalet gemi, batık enkaz, hız teknesi, fener teknesi, doğal kayalık adalar, kavisli palmiyeler, hazine sandıkları, ahşap fıçılar, iskeleler ve şamandıralar!',
      '🌊 Örümcek Ağı Gitti — Gerçek Fresnel + Specular PBR Okyanus: Yumuşak 3D sıvı dalga normalleri, gökyüzü yansıması, güneşte yakamoz parıltısı ve RoomEnvironment IBL stüdyo ışığı!',
      '🌫️ Plastik halkalar, yaya geçidi akıntılar ve keskin sis balonları tamamen kaldırıldı — yumuşak kenarlı gerçek deniz sisi, akan su akıntı şeritleri ve doğal ada lagünleri geldi.'
    ]
  },
  {
    ver: 'v5.2',
    notes: [
      '✨ 3D GÖRSELLİK DEVRİMİ (WIND WAKER / BRAWL STARS KALİTESİ):',
      '🌊 Gerçek GPU GLSL Okyanus Shader’ı: Organik akan Voronoi su köpüğü ağı, dalga tepelerinde yakamoz parıltıları ve her adanın dibinde parlak turkuaz sığ su halkası!',
      '⛵ Kutu Modeller Gitti — Gerçek Kavisli 3D Modeller + Çizgi-Film Konturu (Toon Outline): Sivri burunlu kalyon, yan toplar, kavisli şişkin yelken, sallanan bayrak, organik köpekbalığı, kıvrımlı ahtapot dokunaçları, kapaklı hazine sandıkları ve halatlı ahşap barikatlar!',
      '🎨 Haritalara Özel Işık Paletleri + Namludan Barut Dumanı + Gemilerin 2.1 saniye yana yatarak köpükler içinde 3D batma animasyonu!'
    ]
  },
  {
    ver: 'v5.1',
    notes: [
      '🧊 3D ARTIK VARSAYILAN GÖRÜNÜM! (WebGL olmayan cihazlar otomatik 2D’ye düşer; isteyen tek tıkla 🎨 2D’ye geçebilir.)',
      '🌊 Canlı Okyanus & V-Köpük İzi: Kayan dalga dokusu, gemi arkasında çift V-köpük izi ve Mercan Plajı’nda hareketli kıyı köpüğü!',
      '💥 3D Çatışma Efektleri: Parlayan 3D mermi kuyrukları, patlama/sonar/fener şok halkaları, dalış & sürpriz çıkış su sıçramaları ve görüş menzili vinyeti!',
      '🏝️ Haritalara Özel 3D Atmosfer: Fırtına Boğazı’nda yağmur & şimşek, Volkanik Resif’te yükselen lav kıvılcımları, Hayalet Sis’te hayalet ışıkları, sahilde süzülen martılar!',
      '🎥 3D Kamera Açısı (C tuşu veya 🎥): Taktiksel Yüksek 3D ↔ Sinematik Alçak 3D arasında akıcı geçiş!'
    ]
  },
  {
    ver: 'v5.01',
    notes: [
      '✨ 3D Görünüm HD keskinlik düzeltmesi (tam ekran WebGL + keskin isim/can barları & mini harita), daha canlı okyanus ışığı ve katmanlı 3D sis bulutları!'
    ]
  },
  {
    ver: 'v5.0',
    notes: [
      '🧊 BÜYÜK GÜNCELLEME — İSTEĞE BAĞLI 3D GÖRÜNÜM (2D ↔ 3D ÇAPRAZ OYNANIŞ):',
      '🎨 2D hiç bozulmadan duruyor! İsteyen ana menüden, lobiden veya maç içinden tek tıkla 🧊 3D (Eğik Kuşbakışı Low-Poly) görünüme geçebilir — aynı odada biri 2D, diğeri 3D adil şekilde oynayabilir!',
      '🏝️ 6 özgün 3D çar modeli, dalgalı low-poly okyanus, 3D Kraken, palmiyeli kumsal, dönen fener ışığı ve su altına gerçek dalış animasyonu!',
      '⚖️ OYUN TEMPOSU DENGELENDİ: Temel tekne hızları %8 sakinleştirildi + üst üste binen hız bonuslarına tavan kondu; ateşli silah mermi hızları ~%15 düşürülerek refleksle dodge kolaylaştırıldı; tüm çarlara +15 Batma Direnci eklendi.'
    ]
  },
  {
    ver: 'v4.68',
    notes: [
      '📱 Mobil oyun içi üst HUD cilalandı: uzun tur olayı başlığının ortadaki sayacı şişirip olay akışıyla çakışma sorunu çözüldü, oda kodu kutusu dar ekrana uyarlandı.'
    ]
  },
  {
    ver: 'v4.67',
    notes: [
      '📱 MOBİL ARAYÜZ & İTEM SEÇİMİ TAMAMEN YENİLENDİ:',
      '🎒 Draft (İtem & Yetenek Seçimi) ekranında item listesinin telefonda 0px’e ezilme hatası giderildi — 2 sütunlu rahat kaydırma, 3 sütunlu kompakt yetenek ağacı ve altta sabit (sticky) Onayla butonu eklendi!',
      '🕹️ Mobil kontroller baştan yapıldı: dokununca yanlışlıkla silah sıkma (sentetik tıklama) ve nişanın sol üste kilitlenmesi çözüldü; görsel sanal joystick + çift parmak hareket/nişan eklendi.',
      '📐 Mobil üst HUD, alt 4 büyük başparmak butonu, mini harita ve lobi/menü ekranları telefon boyutuna tam uyarlandı.'
    ]
  },
  {
    ver: 'v4.66',
    notes: [
      '🧪 80 MAÇLIK KAOS TESTİYLE BULUNAN 2 GİZLİ BUG ÇÖZÜLDÜ:',
      '🏖️ Mercan Plajı’nda iskele/çarpışma itmesiyle teknenin kuru kumsala çıkma hatası giderildi.',
      '🗺️ Akıntı Koyu, Mercan Plajı ve Hayalet Sis haritalarında kaya/iskele içine denk gelen 5 sandık/fıçı doğma noktası açık suya taşındı.'
    ]
  },
  {
    ver: 'v4.65',
    notes: [
      '🔌 Yedek sunucu (EMQX) bağlantısında katılma zaman aşımının erken kesme riski giderildi (sayaç artık sunucu bağlandıktan sonra 4.5 sn sayar).',
      '🔄 Tekrar Oyna (Rematch) sonrası önbellek & kariyer kayıt kilidi temizlendi.',
      '❤️ 3 Kalp açıkken tekne üstü durum yazılarının (Çapalandı / Sersemledi) kalplerin üstüne binmesi düzeltildi.'
    ]
  },
  {
    ver: 'v4.64',
    notes: [
      '🐛 Maç Sonu ekranının saniyede 28 kez yeniden çizilip kaydırmayı bozma hatası giderildi.',
      '🚪 Maç içi sağ üst HUD’a güvenli çift-tıkla Lobiye Dön / Çık butonu eklendi.',
      '⌨️ Klavye UX: ESC ile açık pencereler kapanır, oda kodunda Enter ile direkt girilir, rehber açıkken arkada silah sıkılmaz.',
      '🔌 Oda kurucusu odadan ayrıldığında veya bağlantısı koptuğunda arkadaşlar artık sonsuza kadar beklemez; otomatik bilgilendirilir.',
      '📖 Nasıl Oynanır rehberi İKİ İTEMLİ OYUN ve tüm yeni özelliklerle güncellendi.'
    ]
  },
  {
    ver: 'v4.63',
    notes: [
      '🐛 KRİTİK UX DÜZELTMESİ: Draft (İtem & Yetenek seçimi) ekranında her 0.45 sn’de bir kartların yeniden çizilip imleç/hover titremesi ve tıklama yutması sorunu tamamen çözüldü!'
    ]
  },
  {
    ver: 'v4.62',
    notes: [
      '🗺️ Maç Ayarları Harita Seçici Düzeni: Üstte tam genişlik 🔄 Dönüşümlü, altında simetrik 3×2 ikonlu 6 harita ızgarası!'
    ]
  },
  {
    ver: 'v4.61',
    notes: [
      '⏱️ TUR SÜRESİ SEÇENEKLERİ ARTIRILDI: Maç Ayarlarına 5 süre seçeneği eklendi — 45 sn (Blitz) · 60 sn · 85 sn · 120 sn (2 dk) · 180 sn (3 dk)!',
      '🌊 SPACE (SUYA BASTIR) GÜÇLENDİRİLDİ: Yakın temas darbesi 26 → 42 Hasar (hız takviyesiyle 34 → 52 Hasar) oldu — silah bittiğinde yakın dövüş artık çok daha etkili!'
    ]
  },
  {
    ver: 'v4.6',
    notes: [
      '🏷️ YENİ İSİM: Oyunumuzun resmi adı artık İKİ İTEMLİ OYUN! (Kayıtlı linkleriniz aynı kalır.)',
      '🐙 7. TUR OLAYI — KRAKEN UYANIŞI: Turun ortasında harita merkezinde 8 dokunaçlı dev Kraken uyanır! Yaklaşanlara dokunaç şamarı atar; son vuruşu yapıp batıran anında tükenmiş silahını doldurur + 50 Kalkan kazanır!'
    ]
  },
  {
    ver: 'v4.54',
    notes: [
      '🎱 YENİ TUR OLAYI — SEKEN MERMİLER: Çift Cephane kaldırıldı! Artık bu olayda mermiler, zıpkınlar ve ağlar kayalardan, enkazlardan ve deniz sınırlarından 2 kez seker!',
      '🎯 YETENEK AĞACI (SALDIRI TİER 3) — KESKİN NİŞANCI: +%15 mermi hızı + ateşli silahla rakibe ilk isabetinde anında +1 mermi iadesi!'
    ]
  },
  {
    ver: 'v4.53',
    notes: [
      '✂️ GENEL METİN SADELEŞTİRMESİ: Ana menü, lobi, 6 çar pasifi, 20 item açıklaması ve oyun içi HUD’daki tekrar eden uzun metinler kısaltıldı — tüm ekranlar çok daha temiz ve hızlı okunur hale geldi!'
    ]
  },
  {
    ver: 'v4.52',
    notes: [
      '⛶ TAM EKRAN ARAYÜZ UYUMU: Lobi, Ana Menü, Draft ve VS ekranları artık tam ekranda (1080p / 1440p / geniş ekran) ortalanarak genişler ve ekranı dengeli doldurur!',
      '🌊 Canlı okyanus arka planı artık Lobide de hafifçe akar + Lobi üst çubuğuna ⛶ Tam Ekran kısayolu eklendi.'
    ]
  },
  {
    ver: 'v4.51',
    notes: [
      '🌊 ANA MENÜ CANLANDIRILDI: Arka planda canlı okyanus dalgaları, deniz feneri parıltısı ve yüzen Köpekbalığı / Ahtapot / Kalyon / Hayalet Gemi siluetleri eklendi!',
      '✨ Cam efektli kart cilası, güncel 4 Mod · 20 İtem · 6 Harita metinleri, tek satır dengeli 4 alt rozet ve sağ üst hızlı Ses / Tam Ekran butonları eklendi.'
    ]
  },
  {
    ver: 'v4.5',
    notes: [
      '💥 SAVAŞ HİSSİ (GAME JUICE) CİLASI: İsabet anında beyaz parlama (hit-flash) + hafif ekran sarsılması, barut fıçısında alev kıvılcımları, barikat kırılınca uçuşan tahta parçaları ve batırma anında su köpüğü patlaması eklendi!',
      '🏆 LOBİ OTURUM KUPASI: Aynı odada arka arkaya oynarken lobide her oyuncunun yanında bu akşam kaç maç kazandığı (🏆 X) görünür.'
    ]
  },
  {
    ver: 'v4.41',
    notes: [
      '🔗 Ölü Davet Linki Düzeltmesi: Eski davet linkiyle (?room=XXXX) açıldığında oda hâlâ canlı mı kontrol edilir; kapanmışsa Hemen Katıl çıkmaz ve adres temizlenir.',
      '⏱️ Odaya Katılma Zaman Aşımı: Kapanmış veya yanlış bir oda koduna katılmaya çalışınca 6 sn içinde yanıt gelmezse otomatik ana menüye döner.'
    ]
  },
  {
    ver: 'v4.4',
    notes: [
      '🎨 6 ÇARIN TAMAMI YENİDEN ÇİZİLDİ! Artık hepsi aynı tekne değil — her çarın kendine özgü hareketli 2D silueti var:',
      '🦈 Köpekbalığı (kuyruk sallayan gerçek köpekbalığı!), 🐙 Ahtapot (6 dalgalanan dokunaçlı dev ahtapot!), ⚓ Kaptan Kara (top mazgallı zırhlı kalyon), 👻 Sis Hayaleti (hayalet gemi), 🔦 Fenerci (ışıldaklı katamaran), 🌊 Dalga Binicisi (sörf / jet-ski)!',
      '🚩 Lobideki 6 Renk (Skin) seçimi her çarın gövdesine, dokunaçlarına veya yelkenine otomatik uyarlanır.'
    ]
  },
  {
    ver: 'v4.33',
    notes: [
      '🔒 Denge logu ayrıldı: Online PvP turları (en az 2 gerçek oyuncu) buluta gider; Solo/bot test turları sadece kendi tarayıcında kalır ve denge verisini bozmaz.',
      '📊 Gizli panelde ☁️ Online PvP / 🤖 Solo Testler sekmeleri; bulut okuma iki sunucuyu da dener.'
    ]
  },
  {
    ver: 'v4.32',
    notes: [
      '⏱️ Tur başı İtem & Yetenek Ağacı seçim süresi 22 sn → 45 sn’ye çıkarıldı (herkes onaylayınca yine anında başlar!).'
    ]
  },
  {
    ver: 'v4.31',
    notes: [
      '✨ Lobi & Draft Ekranı Cila: 4 mod ve 1/2/3 Kalp seçicisi tek satıra alındı, Maçı Başlat butonu kaydırmasız tek ekrana sığdırıldı.',
      '🎯 Draft Ekranı: 5×2 kompakt item dizilimi, altta sabit Onayla çubuğu ve koyu okyanus temalı ince kaydırma çubuğu eklendi.'
    ]
  },
  {
    ver: 'v4.3',
    notes: [
      '👑 YENİ 4. OYUN MODU — ALTIN TAÇ: Haritanın ortasındaki Altın Tacı kap, 100 puana ilk ulaşan kazanır! Taç taşıyıcısı parlar, biraz yavaşlar ve su altına dalamaz.',
      '💰 YENİ: Kelle Ödülü (Bounty)! Üst üste 2+ batırma yapanın üzerinde ödül parlar — onu durduran +40 Can, +35 Kalkan ve +1 Yetenek Puanı kazanır!',
      '🗺️ YENİ HARİTA MEKANİKLERİ: Volkanik Resif’te Lav Gayzerleri 🌋, Korsan Enkazı & Hayalet Sis’te Dönen Deniz Feneri 🗼, Fırtına Boğazı & Akıntı Koyu’nda Kırılabilir Barikatlar 🪵!',
      '❤️ MARİO KALP ARAYÜZÜ: Oyun içi büyük Mario Kalp çubuğu + lobide tek tıkla 1 / 2 / 3 Kalp seçicisi eklendi!'
    ]
  },
  {
    ver: 'v4.2',
    notes: [
      '🎯 4 YENİ EGZOTİK İTEM (Toplam 20 İtem): ⚡ Elektrik Ağı (zincirleme sıçrama), 🌪️ Çekim Bombası, 🪞 Ayna Kalkanı (mermiyi geri sektirir!), 🌿 Yosun İzi!',
      '📊 YENİ: Ana menüde kalıcı Kişisel Kariyer & Rekor Defteri (İstatistiklerim) eklendi.',
      '⚖️ Arka plan denge telemetrisi eklendi (gelecek buff/nerf yamaları için).'
    ]
  },
  {
    ver: 'v4.1',
    notes: [
      '🎲 YENİ: Rastgele Tur Olayları! (Barut Yağmuru, Çift Cephane, Karanlık Gece Sisi, Kasırga Hızı, Sonsuz Derinlik, Hazine Fırtınası — lobiden açılıp kapatılabilir.)',
      '🔥 YENİ: Çifte Batırma, Durdurulamaz ve Barut Ustası seri anonsları + hafif okyanus dalga sesi ambıyansı (🌊 aç/kapa).',
      '🚩 YENİ: Lobide 6 farklı Tekne Rengi & Köpük İzi seçimi eklendi!'
    ]
  },
  {
    ver: 'v4.0',
    notes: [
      '❤️ YENİ: Mario Tarzı Can Hakkı (1 / 2 / 3 Kırmızı Kalp ❤️❤️❤️)! Lobi ayarlarından açılır; ölünce 1 kalp kırılır ve 2.6 sn sonra kalkanla yeniden doğarsın!',
      '🌿 YENİ: 3 Dallı Maç İçi Yetenek Ağacı (Skill Tree)! Her turda herkese +1 Yetenek Puanı gelir — Saldırı, Derinlik veya Dayanıklılık dallarından kendi build’ini kur!'
    ]
  },
  {
    ver: 'v3.8',
    notes: [
      '💬 YENİ: Tekne üstü mini emoji tepkileri eklendi! [3] 😂 · [4] 🦈 · [5] 🔥 · [6] 💀 (veya sol alttaki hızlı emoji çubuğu).',
      'Siste, mürekkepte veya su altında gizliyken rakipler emojini göremez — gizlilik bozulmaz!'
    ]
  },
  {
    ver: 'v3.7',
    notes: [
      '🗺️ 3 YENİ DENİZ HARİTASI (Toplam 6 Harita)!',
      '🏝️ Mercan Plajı: Altın kumsal, palmiyeler, ahşap iskeleler ve dalış yapılamayan turkuaz sığ su şeridi!',
      '🌋 Volkanik Resif: Lav parıltılı dar kayalık geçitler, 6 barut fıçısı ve çapraz turbo akıntılar!',
      '🌫️ Hayalet Sis Denizi: Dev sis labirenti ve kırık gemi enkazları — pusu ve sonar cenneti!'
    ]
  },
  {
    ver: 'v3.6',
    notes: [
      '🏆 YENİ: Maç Sonu MVP & Eğlenceli Denizci Ünvanları ekranı eklendi!',
      'Tüm turlar boyunca Batırma, Hasar, Sürpriz Çıkış, Kurtarma, Fıçı Patlatma ve Sandık istatistikleri toplanır.',
      'Maç sonunda 👑 MVP seçilir ve herkese özel denizci lakabı verilir (Köpekbalığı Pusucusu, Barut Delisi, Can Kurtaran, Batmaz Gemi, Çapa Magneti...).'
    ]
  },
  {
    ver: 'v3.5',
    notes: [
      '⚔️ YENİ: Her tur başında 3.8 saniyelik "VS / Karşılaşma Ekranı" eklendi!',
      'İki tarafın (veya Herkes Tek’te tüm oyuncuların) seçtiği çarları ve 2 itemini tur başlamadan hemen önce tek bakışta görebilirsin.'
    ]
  },
  {
    ver: 'v3.4',
    notes: [
      '✨ Arayüz yenilemesi: Alt HUD sıkılaştırıldı, slotlara kayan görsel bekleme (CD) dolumu ve canlı etki rozetleri (Hız, Kalkan, Yavaş, Su Altı) eklendi.',
      '⛶ Sağ üste tek tıkla Tam Ekran butonu eklendi.',
      '🎒 Draft ekranına Tümü / Ateşli / Yardımcı filtresi ve canlı [SLOT 1] + [SLOT 2] önizleme çubuğu eklendi.',
      '⚔️ Lobi üstüne tek tıkla 2v2 / 1v1 / Herkes Tek hızlı mod seçici eklendi.'
    ]
  },
  {
    ver: 'v3.3',
    notes: [
      '💀 YENİ MOD: Herkes Tek (Deathmatch / FFA)! 2, 3 veya 4 kişi botsuz birbirine girebilir — son hayatta kalan turu kazanır!',
      'Ortak 16 itemlik deniz cephaneliğinden istediğin 2 itemi kombinle (ör. Gemi Pompalısı + Mürekkep Bulutu).',
      'Deathmatch’te birini suya gömünce +40 Batma Direnci ve tam Nefes ödülü kazanırsın!'
    ]
  },
  {
    ver: 'v3.2',
    notes: [
      '⚔️ YENİ MOD: Lobi ve Maç Ayarlarına 1v1 Düello modu eklendi! (2 arkadaş botsuz 1v1 kapışabilir.)',
      '📖 YENİ: Ana menü, lobi ve oyun içinden (? butonu) tek tıkla açılan 4 sekmeli "Nasıl Oynanır? (Rehber)" eklendi.'
    ]
  },
  {
    ver: 'v3.1',
    notes: [
      '⚖️ Su altı dengesi: Sürpriz Çıkış alanı 108px → 70px daraltıldı (artık gerçekten rakibin dibinde çıkman gerekiyor!).',
      '⚖️ Su altı hareket hızı %88 → %66 yapıldı (gizlenme ve pusu odaklı).'
    ]
  },
  {
    ver: 'v3.0',
    notes: [
      '🤿 BÜYÜK GÜNCELLEME: Tüm karakterler [SHIFT] veya [E] ile su altına dalıp gizlenebilir ve su altında ilerleyebilir!',
      '🫁 Su altında durmak Nefes Barını tüketir (22/sn) — nefes bitince zorla yüzeye çıkarsın.',
      '🦈 SÜRPRİZ ÇIKIŞ: En az 1 sn su altında kalıp düşmanın dibinde (105px) yukarı çıkarsan 2.0 sn %65 yavaşlatma + dalga şoku vurur!'
    ]
  },
  {
    ver: 'v2.9',
    notes: [
      '🫁 YENİ MEKANİK: Yenilenen Nefes Barı eklendi! Alınan hasar önce Nefes Barından gider; nefes bitince Batma Direncine vurur.',
      'Son hasardan 3.6 sn sonra Nefes Barı hızla dolmaya başlar — kaçış ve baskı taktikleri çok daha derin!',
      'Nefes kırılınca "🫁 NEFESİ KESİLDİ!" efekti ve çift barlı yeni HUD eklendi.'
    ]
  },
  {
    ver: 'v2.8',
    notes: [
      '🔥 Ateşli silahlar güçlendirildi: Zıpkın Topu (112 + iz bırakma), Gemi Pompalısı (maks. 135), İşaret Tabancası (82 + 12s aydınlatma), Korsan Tabancası (85 + 2.0s sersemletme), Kısa Namlu Top (maks. 96 + dev itme)!',
      '💥 Vuruş hissi: Ekranda -112 💥 hasar sayıları, parlak namlu alevi ve kalın mermi izleri eklendi.',
      '⚙️ Lobi Ayarlarına "Ateşli Silah Modu" eklendi: Tek Atım (Ağır) veya 30 sn Uzun Bekleme!'
    ]
  },
  {
    ver: 'v2.7',
    notes: [
      '⚙️ Lobiye kapsamlı Maç Ayarları eklendi: Tur sayısı (2/4/6/8), Tur süresi (60/85/110s), Can çarpanı (%75/%100/%140), Harita seçimi.',
      'Power-Up Sandıkları, Barut Fıçıları, Dev Fırtına ve Takım Arkadaşı Kurtarma artık tek tıkla açılıp kapatılabiliyor!',
      'Aktif maç kuralları lobide tüm oyunculara anlık özet rozetler halinde görünür.'
    ]
  },
  {
    ver: 'v2.6',
    notes: [
      '🧨 YENİ MEKANİK: Haritalarda 5 adet itilebilir & patlatılabilir Korsan Barut Fıçısı yüzüyor!',
      'Tekneyle veya SPACE hamlesiyle fıçıyı rakibe itip mermiyle patlatabilir, yakındaki fıçıları zincirleme patlatabilirsin!'
    ]
  },
  {
    ver: 'v2.5',
    notes: [
      '🌊 Girdaplar tamamen kaldırıldı! Yerine yönlü Turbo Deniz Akıntıları (Hız Koridorları) eklendi.',
      'Akıntı yönünde süzülürsen +%55 hız kazanırsın — pasif hasar yok, yapışma yok!',
      'Dalga Binicisi pasifi akıntılardan ekstra hız alacak şekilde güncellendi; Girdap Koyu haritası Akıntı Koyu oldu.'
    ]
  },
  {
    ver: 'v2.4',
    notes: [
      '🌪️ YENİ MEKANİK: Turun son 25 saniyesinde Dev Fırtına Çemberi daralmaya başlar!',
      'Fırtına dışında kalanlar hızla su alır; rakipleri fırtınaya itip batırma taktiği artık mümkün!'
    ]
  },
  {
    ver: 'v2.3',
    notes: [
      '🛟 YENİ MEKANİK: Suya gömülen takım arkadaşının yerinde 15 sn boyunca Kurtarma Şamandırası kalır!',
      'Hayattaki takım arkadaşı şamandıra halkasında 3 sn durursa arkadaşını %55 canla sudan geri çıkarır (tur başı 1 kez).'
    ]
  },
  {
    ver: 'v2.2',
    notes: [
      'Normal sekmede eski önbellek yüzünden butonların tepki vermemesi sorunu tamamen çözüldü.'
    ]
  },
  {
    ver: 'v2.1',
    notes: [
      'Sağ alt köşeye sürüm etiketi ve yama notları eklendi.',
      'Host ile farklı sürümde olan oyuncular için otomatik yenileme uyarısı eklendi.'
    ]
  },
  {
    ver: 'v2.0',
    notes: [
      'Lag azaltma: istemci hareket tahmini (0ms tepki) ve 28Hz akıcı senkronizasyon.',
      'Host Alt+Tab donma sorunu Web Worker zamanlayıcı ile tamamen çözüldü.',
      'Haritaya 5 çeşit deniz Power-Up sandığı eklendi (Can, Kalkan, Hız, +1 Şarj, Radar).',
      '6 çarın canları %65+ artırıldı ve hasarlar dengelendi (tur süresi 85 sn).'
    ]
  },
  {
    ver: 'v1.0',
    notes: [
      'İlk sürüm: 2v2 Denizde Av & Avcı, her tur değişen roller, 6 çar, 2 item ve tek kullanımlık ateşli silahlar.'
    ]
  }
];

export const WORLD_W = 1600;
export const WORLD_H = 1000;
export const ROUND_DURATION = 85; // dengeli taktiksel kovalamaca süresi (sn)
export const DRAFT_DURATION = 45; // item & yetenek ağacı seçme süresi (sn)
export const MAX_ITEMS = 2;

export const POWERUP_TYPES = [
  {
    id: 'heal',
    name: 'Can Simidi',
    label: '+50 DİRENÇ',
    icon: '🛟',
    color: '#06d6a0',
    desc: '+50 Su Üstü Direnci yeniler'
  },
  {
    id: 'shield',
    name: 'Çelik Gövde',
    label: '+45 KALKAN',
    icon: '🛡️',
    color: '#38bdf8',
    desc: '8 sn boyunca 45 hasar emen kalkan'
  },
  {
    id: 'speed',
    name: 'Rüzgar Akıntısı',
    label: 'HIZ +35%',
    icon: '⚡',
    color: '#ffd166',
    desc: '5 sn boyunca +%35 deniz hızı'
  },
  {
    id: 'reload',
    name: 'Cephane Sandığı',
    label: '+1 ŞARJ',
    icon: '📦',
    color: '#ff6b6b',
    desc: 'Tükenmiş bir itemine +1 kullanım ekler!'
  },
  {
    id: 'reveal',
    name: 'Fener Gözü',
    label: 'RADAR 3.5s',
    icon: '👁️',
    color: '#c084fc',
    desc: 'Düşmanları 3.5 sn haritada açığa çıkarır'
  }
];

export const POWERUP_MAP = Object.fromEntries(POWERUP_TYPES.map(p => [p.id, p]));

export const CHARACTERS = [
  {
    id: 'kaptan',
    name: 'Kaptan Kara',
    roleTag: 'Zırhlı Denizci',
    icon: '⚓',
    color: '#e09f3e',
    accent: '#ffd166',
    breath: 85,
    hp: 160,
    speed: 192,
    vision: 390,
    wakeMult: 1.0,
    cdMult: 1.0,
    projSpeedMult: 1.0,
    whirlpoolResist: 0.2,
    firstHitReduction: 0.25,
    passive: 'En yüksek nefes & direnç; ilk darbeden %25 az hasar.',
    stats: { hp: 5, speed: 3, utility: 3 }
  },
  {
    id: 'kopekbaligi',
    name: 'Köpekbalığı',
    roleTag: 'Hızlı Avcı',
    icon: '🦈',
    color: '#ef476f',
    accent: '#ff8fa3',
    breath: 70,
    hp: 130,
    speed: 218,
    vision: 395,
    wakeMult: 1.12,
    cdMult: 0.95,
    projSpeedMult: 1.05,
    whirlpoolResist: 0.2,
    dashBoost: 1.22,
    passive: 'En yüksek hız; SPACE hamlesi %22 daha güçlü.',
    stats: { hp: 3, speed: 5, utility: 3 }
  },
  {
    id: 'hayalet',
    name: 'Sis Hayaleti',
    roleTag: 'Korsan Gölgesi',
    icon: '👻',
    color: '#8ecae6',
    accent: '#caf0f8',
    breath: 65,
    hp: 125,
    speed: 206,
    vision: 400,
    wakeMult: 0.45,
    cdMult: 1.0,
    projSpeedMult: 1.0,
    whirlpoolResist: 0.15,
    stealthBonus: true,
    passive: '-%55 köpük izi; siste çok yakından bile gizli.',
    stats: { hp: 2, speed: 4, utility: 5 }
  },
  {
    id: 'fenerci',
    name: 'Fenerci',
    roleTag: 'Keskin Gözcü',
    icon: '🔦',
    color: '#f4a261',
    accent: '#ffe8d6',
    breath: 70,
    hp: 135,
    speed: 198,
    vision: 495,
    wakeMult: 1.0,
    cdMult: 1.0,
    projSpeedMult: 1.25,
    whirlpoolResist: 0.15,
    passive: '+%25 görüş menzili; mermiler %25 daha hızlı.',
    stats: { hp: 3, speed: 3, utility: 5 }
  },
  {
    id: 'ahtapot',
    name: 'Ahtapot',
    roleTag: 'Tuzak Ustası',
    icon: '🐙',
    color: '#9b5de5',
    accent: '#d8bbff',
    breath: 75,
    hp: 140,
    speed: 200,
    vision: 400,
    wakeMult: 0.9,
    cdMult: 0.78,
    projSpeedMult: 1.05,
    whirlpoolResist: 0.25,
    trapBonus: 1.2,
    passive: 'Tuzak & yardımcı beklemesi -%22, alanı +%20.',
    stats: { hp: 4, speed: 3, utility: 5 }
  },
  {
    id: 'dalgabinici',
    name: 'Dalga Binicisi',
    roleTag: 'Çevik Sörfçü',
    icon: '🌊',
    color: '#06d6a0',
    accent: '#9bf6ff',
    breath: 75,
    hp: 125,
    speed: 214,
    vision: 405,
    wakeMult: 0.85,
    cdMult: 0.9,
    projSpeedMult: 1.0,
    currentBonus: true,
    turnBonus: true,
    passive: 'Çevik dönüş; akıntıda ekstra hız, ters akıntıya bağışık.',
    stats: { hp: 3, speed: 5, utility: 4 }
  }
];

export const CHAR_MAP = Object.fromEntries(CHARACTERS.map(c => [c.id, c]));

// AVCILARIN İTEMLERİ (2 adet seçilir)
// firearm: true => TEK KULLANIMLIK (uses: 1)
export const HUNTER_ITEMS = [
  {
    id: 'harpoon_cannon',
    name: 'Zıpkın Topu',
    icon: '🎯',
    category: 'ATEŞLİ SİLAH',
    firearm: true,
    uses: 1,
    cooldown: 0.5,
    range: 760,
    speed: 910,
    damage: 112,
    knockback: 320,
    slowDur: 2.2,
    revealHitDur: 3.5,
    desc: '112 Hasar + 2.2 sn yavaşlatma + 3.5 sn iz bırakır.'
  },
  {
    id: 'blunderbuss',
    name: 'Gemi Pompalısı',
    icon: '💥',
    category: 'ATEŞLİ SİLAH',
    firearm: true,
    uses: 1,
    cooldown: 0.5,
    range: 350,
    speed: 690,
    pellets: 5,
    spread: 0.34,
    damage: 22, // 5 x 22 = 110 maks yakın hasar (Keskin Barut'la 123 < en düşük can 125 — tek atım yok)
    knockback: 280,
    slowDur: 0.65,
    desc: '5 iri saçma (maks. 110 Hasar) + güçlü savurma.'
  },
  {
    id: 'flare_gun',
    name: 'İşaret Tabancası',
    icon: '🔫',
    category: 'ATEŞLİ SİLAH',
    firearm: true,
    uses: 1,
    cooldown: 0.5,
    range: 640,
    speed: 720,
    damage: 95,
    knockback: 230,
    revealHitDur: 3.5,
    flareRadius: 285,
    flareDur: 12.0,
    desc: '95 Hasar + 3.5 sn işaretler, bölgeyi 12 sn aydınlatır.'
  },
  {
    id: 'sonar',
    name: 'Denizaltı Sonarı',
    icon: '📡',
    category: 'YARDIMCI',
    firearm: false,
    uses: 2,
    cooldown: 11,
    revealDur: 4.5,
    desc: 'Tüm rakipleri 4.5 sn kayalık ve sis arkasından gösterir.'
  },
  {
    id: 'anchor_trap',
    name: 'Ağır Çapa',
    icon: '⚓',
    category: 'TUZAK',
    firearm: false,
    uses: 2,
    cooldown: 6,
    trapRadius: 44,
    damage: 30,
    rootDur: 2.1,
    desc: 'Gizli çapa: basanı 2.1 sn kilitler, 30 Hasar + açığa çıkarır.'
  },
  {
    id: 'capture_net',
    name: 'Balıkçı Ağı',
    icon: '🕸️',
    category: 'KONTROL',
    firearm: false,
    uses: 2,
    cooldown: 8,
    range: 440,
    speed: 600,
    slowDur: 2.6,
    slowFactor: 0.3,
    damage: 28,
    desc: 'İsabet ettiği rakibi 2.6 sn %70 yavaşlatır (+28 Hasar).'
  },
  {
    id: 'storm_surge',
    name: 'Fırtına Türbini',
    icon: '⚡',
    category: 'HIZ',
    firearm: false,
    uses: 2,
    cooldown: 11,
    dur: 4.0,
    speedMult: 1.4,
    desc: '4 sn +%40 hız ve güçlendirilmiş SPACE darbesi.'
  },
  {
    id: 'grapple_hook',
    name: 'Çekiş Kancası',
    icon: '🪝',
    category: 'KONTROL',
    firearm: false,
    uses: 2,
    cooldown: 9,
    range: 470,
    speed: 800,
    damage: 24,
    desc: 'Rakibi direkt sana çeker (+24 Hasar).'
  },
  {
    id: 'electric_net',
    name: 'Elektrik Ağı',
    icon: '⚡',
    category: 'KONTROL',
    firearm: false,
    uses: 2,
    cooldown: 9.5,
    range: 480,
    speed: 680,
    damage: 32,
    chainDamage: 28,
    chainRange: 230,
    slowDur: 1.4,
    desc: '32 Hasar + yavaşlatma; yakındaki 2. düşmana elektrik sıçratır.'
  },
  {
    id: 'gravity_bomb',
    name: 'Çekim Bombası',
    icon: '🌀',
    category: 'TUZAK',
    firearm: false,
    uses: 2,
    cooldown: 11,
    range: 340,
    radius: 175,
    dur: 3.3,
    desc: '3.3 sn girdap alanı — yakındaki rakipleri merkeze çeker.'
  },
  {
    id: 'cutlass',
    name: 'Korsan Palası',
    icon: '⚔️',
    category: 'YAKIN DÖVÜŞ',
    firearm: false,
    melee: true,
    uses: 99,
    cooldown: 4.2,
    range: 102,
    arc: 2.35,
    damage: 38,
    knockback: 220,
    lunge: 230,
    canParry: true,
    desc: '38 Hasar + geniş savurma (4.2s CD); havadaki mermiyi keser!'
  },
  {
    id: 'trident',
    name: 'Poseidon Mızrağı',
    icon: '🔱',
    category: 'YAKIN DÖVÜŞ',
    firearm: false,
    melee: true,
    uses: 99,
    cooldown: 4.8,
    range: 138,
    arc: 0.72,
    damage: 42,
    knockback: 260,
    lunge: 270,
    hitsSubmerged: true,
    desc: '42 Hasar uzun saplama (4.8s CD); su altındakileri de vurur!'
  }
];

// AVLARIN İTEMLERİ (2 adet seçilir)
// firearm: true => TEK KULLANIMLIK (uses: 1)
export const PREY_ITEMS = [
  {
    id: 'flintlock',
    name: 'Korsan Tabancası',
    icon: '🔫',
    category: 'ATEŞLİ SİLAH',
    firearm: true,
    uses: 1,
    cooldown: 0.5,
    range: 580,
    speed: 765,
    damage: 85,
    knockback: 330,
    stunDur: 2.0,
    desc: '85 Hasar + 2.0 sn tam sersemletme.'
  },
  {
    id: 'hand_mortar',
    name: 'Kısa Namlu Top',
    icon: '💣',
    category: 'ATEŞLİ SİLAH',
    firearm: true,
    uses: 1,
    cooldown: 0.5,
    range: 335,
    speed: 640,
    pellets: 3,
    spread: 0.36,
    damage: 32, // 3 x 32 = 96 maks hasar!
    knockback: 540,
    slowDur: 0.7,
    desc: '3 saçma (maks. 96 Hasar) + güçlü geri itme.'
  },
  {
    id: 'ink_cloud',
    name: 'Mürekkep Bulutu',
    icon: '🦑',
    category: 'GİZLİLİK',
    firearm: false,
    uses: 2,
    cooldown: 11,
    radius: 140,
    dur: 6.5,
    desc: '6.5 sn siyah bulut — içindekiler görünmez ve sonardan saklı.'
  },
  {
    id: 'flash_flare',
    name: 'Kör Edici Fener',
    icon: '✨',
    category: 'KONTROL',
    firearm: false,
    uses: 2,
    cooldown: 10,
    range: 390,
    blastRadius: 160,
    blindDur: 2.2,
    desc: 'Yakındaki rakipleri 2.2 sn kör eder ve yavaşlatır.'
  },
  {
    id: 'decoy_buoy',
    name: 'Sahte Klon Tekne',
    icon: '🛟',
    category: 'ALDATMA',
    firearm: false,
    uses: 2,
    cooldown: 10,
    dur: 5.5,
    speed: 235,
    desc: 'İleri giden sahte klon yollar, rakipleri şaşırtır.'
  },
  {
    id: 'jet_stream',
    name: 'Jet Akıntısı',
    icon: '💨',
    category: 'KAÇIŞ',
    firearm: false,
    uses: 2,
    cooldown: 11,
    dur: 3.6,
    speedMult: 1.44,
    desc: '3.6 sn +%44 hız, sessiz kaçış + yavaşlatmaları siler.'
  },
  {
    id: 'sea_mine',
    name: 'Su Altı Mayını',
    icon: '✹',
    category: 'TUZAK',
    firearm: false,
    uses: 2,
    cooldown: 7,
    trapRadius: 48,
    damage: 32,
    stunDur: 1.8,
    desc: 'Patlayan mayın: 32 Hasar + 1.8 sn sersemletme.'
  },
  {
    id: 'buoyancy_kit',
    name: 'Can Simidi Kiti',
    icon: '🛟',
    category: 'HAYATTA KALMA',
    firearm: false,
    uses: 2,
    cooldown: 4,
    healSelf: 78,
    healAlly: 42,
    allyRadius: 240,
    desc: '+78 Direnç yeniler (yakındaki dostuna +42).'
  },
  {
    id: 'mirror_shield',
    name: 'Ayna Kalkanı',
    icon: '🪞',
    category: 'SAVUNMA',
    firearm: false,
    uses: 2,
    cooldown: 11,
    dur: 1.8,
    desc: '1.8 sn gelen ilk mermiyi aynen rakibe geri sektirir!'
  },
  {
    id: 'kelp_trail',
    name: 'Yosun İzi',
    icon: '🌿',
    category: 'KAÇIŞ',
    firearm: false,
    uses: 2,
    cooldown: 10,
    dur: 4.0,
    speedMult: 1.18,
    desc: '4 sn +%18 hız + arkanda rakipleri %60 yavaşlatan yosun izi.'
  },
  {
    id: 'heavy_oar',
    name: 'Dev Kürek',
    icon: '🪵',
    category: 'YAKIN DÖVÜŞ',
    firearm: false,
    melee: true,
    uses: 99,
    cooldown: 4.5,
    range: 112,
    arc: 2.2,
    damage: 24,
    knockback: 680,
    lunge: 140,
    barrelLaunch: 740,
    desc: '24 Hasar + dev savurma (4.5s CD); barut fıçısını füze gibi şutlar!'
  },
  {
    id: 'coral_dagger',
    name: 'Dalgıç Hançeri',
    icon: '🗡️',
    category: 'YAKIN DÖVÜŞ',
    firearm: false,
    melee: true,
    uses: 99,
    cooldown: 3.2,
    range: 88,
    arc: 1.55,
    damage: 30,
    knockback: 165,
    lunge: 280,
    slowDur: 1.3,
    ambushCrit: true,
    desc: '30 Hasar + yavaşlatma (3.2s CD); sis/dalıştan çıkınca +%50 kritik!'
  }
];

export const FFA_ITEMS = [...HUNTER_ITEMS, ...PREY_ITEMS];

export const ALL_ITEMS = Object.fromEntries(
  FFA_ITEMS.map(i => [i.id, i])
);

// 🔗 İKİ İTEMLİ OYUN — 8 İMZA İKİLİ KOMBO / SİNERJİ!
export const ITEM_COMBOS = [
  { id: 'kanca_pompa', items: ['grapple_hook', 'blunderbuss'], icon: '🪝', name: 'Kanca-Pompa Kasabı', desc: 'Kancayla çekilen hedef 2.5 sn +%15 ekstra hasar alır!' },
  { id: 'avci_kilidi', items: ['sonar', 'harpoon_cannon'], icon: '📡', name: 'Keskin Avcı Kilidi', desc: 'Zıpkın Topu +%15 daha hızlı uçar, işaretli hedefe +12 hasar!' },
  { id: 'firtina_kapani', items: ['storm_surge', 'anchor_trap'], icon: '⚡', name: 'Fırtına Kapanı', desc: 'Hız takviyesinde SPACE darbesi +12 hasar & çapa CD -%15!' },
  { id: 'sok_girdabi', items: ['electric_net', 'gravity_bomb'], icon: '🌀', name: 'Şok Girdabı', desc: 'Girdap içindeki düşmanlara Elektrik Ağı +%25 hasar vurur!' },
  { id: 'karanlik_pusu', items: ['ink_cloud', 'sea_mine'], icon: '🦑', name: 'Karanlık Pusu', desc: 'Su Altı Mayını anında kurulur (0.15s) ve +10 ekstra hasar verir!' },
  { id: 'kor_atis', items: ['flash_flare', 'flintlock'], icon: '✨', name: 'Kör Atış Ustası', desc: 'Kör veya sersemlemiş rakibe Korsan Tabancası +18 hasar vurur!' },
  { id: 'hayalet_kacisi', items: ['jet_stream', 'decoy_buoy'], icon: '👻', name: 'Hayalet Kaçışı', desc: 'Sahte Klon çıkarınca +1.5 sn hız takviyesi kazanırsın!' },
  { id: 'zirhli_yosun', items: ['mirror_shield', 'kelp_trail'], icon: '🪞', name: 'Zırhlı Yosun', desc: 'Yosun İzi açınca anında +18 Kalkan kazanırsın!' },
  { id: 'kanca_pala', items: ['grapple_hook', 'cutlass'], icon: '⚔️', name: 'Korsan Düellosu', desc: 'Kancayla çekilen rakibe Korsan Palası +14 ekstra hasar vurur!' },
  { id: 'sis_hanceri', items: ['ink_cloud', 'coral_dagger'], icon: '🗡️', name: 'Mürekkep Suikastı', desc: 'Dalgıç Hançeri isabeti +1.5 sn +%26 kaçış hızı verir!' }
];

export function getActiveCombo(itemIds = []) {
  if (!Array.isArray(itemIds) || itemIds.length < 2) return null;
  for (const c of ITEM_COMBOS) {
    if (itemIds.includes(c.items[0]) && itemIds.includes(c.items[1])) return c;
  }
  return null;
}

export function getComboPartners(itemId) {
  const res = [];
  for (const c of ITEM_COMBOS) {
    if (c.items[0] === itemId) res.push({ partnerId: c.items[1], combo: c });
    else if (c.items[1] === itemId) res.push({ partnerId: c.items[0], combo: c });
  }
  return res;
}

// 🌬️ Bora yönleri (Fırtına Boğazı): esiş yönü ve arayüz etiketi
export const GALE_DIRS = [
  { dir: 'E', dx: 1, dy: 0, label: 'BATIDAN ESİYOR ➡️' },
  { dir: 'W', dx: -1, dy: 0, label: 'DOĞUDAN ESİYOR ⬅️' },
  { dir: 'S', dx: 0, dy: 1, label: 'KUZEYDEN ESİYOR ⬇️' },
  { dir: 'N', dx: 0, dy: -1, label: 'GÜNEYDEN ESİYOR ⬆️' }
];

// 3 DÖNÜŞÜMLÜ DENİZ HARİTASI (Turbo Deniz Akıntıları & Power-up noktaları)
export const SEA_MAPS = [
  {
    id: 'firtina_bogazi',
    name: 'Fırtına Boğazı',
    icon: '⛈️',
    accent: '#38bdf8',
    subtitle: 'Bora rüzgârı su üstündeki tekneleri sürükler, şimşek açıktakileri çarpar — dal ve korun!',
    excludeModes: ['raid@3'],
    lockNote: '3v3 Baskında sağ taraf (B) belirgin avantajlı',
    // 🌬️ Bora: her `every` sn'de `warn` sn uyarı → `blow` sn rüzgâr (su üstü ivme `push` px/s²) + `strikes` şimşek
    gale: { first: 9, every: 13, warn: 2.4, blow: 5, push: 600, strikes: 3, strikeR: 64, strikeWarn: 1.1, dmg: 30 },
    theme: { deep: '#051624', mid: '#09273d', foam: 'rgba(165, 228, 255, 0.14)' },
    hunterSpawns: [
      { x: 150, y: 380 },
      { x: 150, y: 620 }
    ],
    preySpawns: [
      { x: 1440, y: 320 },
      { x: 1440, y: 680 }
    ],
    powerupSpots: [
      { x: 800, y: 310 },
      { x: 800, y: 690 },
      { x: 520, y: 340 },
      { x: 1080, y: 660 },
      { x: 520, y: 660 },
      { x: 1080, y: 340 },
      { x: 800, y: 65 },
      { x: 800, y: 935 },
      { x: 300, y: 200 },
      { x: 1300, y: 800 }
    ],
    rocks: [
      { type: 'ship', x: 710, y: 445, w: 180, h: 110, label: 'BATIK' },
      { type: 'rock', x: 420, y: 230, r: 58 },
      { type: 'rock', x: 420, y: 770, r: 58 },
      { type: 'rock', x: 1180, y: 230, r: 58 },
      { type: 'rock', x: 1180, y: 770, r: 58 },
      { type: 'rock', x: 800, y: 155, r: 48 },
      { type: 'rock', x: 800, y: 845, r: 48 },
      { type: 'rock', x: 560, y: 500, r: 40 },
      { type: 'rock', x: 1040, y: 500, r: 40 }
    ],
    fogs: [
      { x: 310, y: 500, r: 95 },
      { x: 1290, y: 500, r: 95 },
      { x: 640, y: 270, r: 85 },
      { x: 960, y: 730, r: 85 },
      { x: 960, y: 270, r: 80 },
      { x: 640, y: 730, r: 80 }
    ],
    currents: [
      { x: 540, y: 295, w: 520, h: 68, dirX: 1, dirY: 0, boost: 1.55 },
      { x: 540, y: 637, w: 520, h: 68, dirX: -1, dirY: 0, boost: 1.55 }
    ],
    barrelSpots: [
      { x: 640, y: 500 },
      { x: 960, y: 500 },
      { x: 800, y: 330 },
      { x: 800, y: 670 },
      { x: 460, y: 410 },
      { x: 1140, y: 590 }
    ],
    breakables: [
      { x: 420, y: 500, r: 34 },
      { x: 1180, y: 500, r: 34 },
      { x: 800, y: 265, r: 32 },
      { x: 800, y: 735, r: 32 }
    ]
  },
  {
    id: 'korsan_enkazi',
    name: 'Korsan Enkazı',
    icon: '🗼',
    accent: '#fbbf24',
    subtitle: 'Çürük enkaz gövdeleri kırılır, ortalarındaki ganimet düşer — ama siperin de gider!',
    theme: { deep: '#061922', mid: '#0c2f3b', foam: 'rgba(145, 240, 220, 0.13)' },
    hunterSpawns: [
      { x: 165, y: 220 },
      { x: 165, y: 780 }
    ],
    preySpawns: [
      { x: 1430, y: 240 },
      { x: 1430, y: 760 }
    ],
    powerupSpots: [
      { x: 580, y: 500 },
      { x: 1020, y: 500 },
      { x: 960, y: 240 },
      { x: 640, y: 760 },
      { x: 360, y: 490 },
      { x: 1240, y: 510 },
      { x: 800, y: 90 },
      { x: 800, y: 910 }
    ],
    rocks: [
      { type: 'ship', x: 755, y: 170, w: 90, h: 175, label: 'GÜVERTE' },
      { type: 'ship', x: 755, y: 655, w: 90, h: 175, label: 'GÜVERTE' },
      { type: 'rock', x: 350, y: 670, r: 52 },
      { type: 'rock', x: 1250, y: 330, r: 52 },
      { type: 'rock', x: 800, y: 500, r: 44 }
    ],
    fogs: [
      { x: 580, y: 500, r: 105 },
      { x: 1020, y: 500, r: 105 },
      { x: 320, y: 170, r: 85 },
      { x: 1280, y: 830, r: 85 },
      { x: 1220, y: 170, r: 85 },
      { x: 380, y: 830, r: 85 }
    ],
    currents: [
      { x: 625, y: 205, w: 68, h: 590, dirX: 0, dirY: 1, boost: 1.55 },
      { x: 907, y: 205, w: 68, h: 590, dirX: 0, dirY: -1, boost: 1.55 }
    ],
    barrelSpots: [
      { x: 660, y: 360 },
      { x: 940, y: 640 },
      { x: 660, y: 640 },
      { x: 940, y: 360 },
      { x: 480, y: 500 },
      { x: 1120, y: 500 }
    ],
    // ⚓ Çürük enkaz gövdeleri: 3'er kırılır parça; ortadaki (loot) kırılınca güç kutusu düşürür
    breakables: [
      { x: 458, y: 366, r: 31, wreck: true },
      { x: 515, y: 366, r: 31, wreck: true, loot: true },
      { x: 572, y: 366, r: 31, wreck: true },
      { x: 1028, y: 634, r: 31, wreck: true },
      { x: 1085, y: 634, r: 31, wreck: true, loot: true },
      { x: 1142, y: 634, r: 31, wreck: true }
    ]
  },
  {
    id: 'akinti_koyu',
    name: 'Akıntı Koyu',
    icon: '🌊',
    accent: '#22d3ee',
    subtitle: 'Gelgit her ~28 sn\'de akıntıları ters çevirir — kaçış yolun bir anda tuzağa döner!',
    // 🌗 Gelgit: ilk dönüş `first` sn'de, sonra her `every` sn'de; dönmeden `warn` sn önce uyarı
    tide: { first: 28, every: 28, warn: 3 },
    theme: { deep: '#041226', mid: '#0a2246', foam: 'rgba(160, 210, 255, 0.15)' },
    hunterSpawns: [
      { x: 170, y: 420 },
      { x: 170, y: 580 }
    ],
    preySpawns: [
      { x: 1430, y: 400 },
      { x: 1430, y: 600 }
    ],
    powerupSpots: [
      { x: 800, y: 500 },
      { x: 800, y: 355 },
      { x: 800, y: 645 },
      { x: 470, y: 250 },
      { x: 1130, y: 750 },
      { x: 470, y: 750 },
      { x: 1130, y: 250 },
      { x: 650, y: 580 },
      { x: 950, y: 420 }
    ],
    rocks: [
      { type: 'rock', x: 470, y: 500, r: 52 },
      { type: 'rock', x: 1130, y: 500, r: 52 },
      { type: 'rock', x: 800, y: 220, r: 54 },
      { type: 'rock', x: 800, y: 780, r: 54 },
      { type: 'rock', x: 580, y: 210, r: 38 },
      { type: 'rock', x: 1020, y: 210, r: 38 },
      { type: 'rock', x: 580, y: 790, r: 38 },
      { type: 'rock', x: 1020, y: 790, r: 38 }
    ],
    fogs: [
      { x: 340, y: 290, r: 95 },
      { x: 340, y: 710, r: 95 },
      { x: 1260, y: 290, r: 95 },
      { x: 1260, y: 710, r: 95 }
    ],
    currents: [
      { x: 560, y: 462, w: 480, h: 76, dirX: 1, dirY: 0, boost: 1.62 },
      { x: 460, y: 325, w: 680, h: 64, dirX: -1, dirY: 0, boost: 1.55 },
      { x: 460, y: 611, w: 680, h: 64, dirX: -1, dirY: 0, boost: 1.55 }
    ],
    barrelSpots: [
      { x: 800, y: 500 },
      { x: 640, y: 355 },
      { x: 960, y: 645 },
      { x: 960, y: 355 },
      { x: 640, y: 645 },
      { x: 470, y: 380 }
    ],
    breakables: [
      { x: 350, y: 500, r: 34 },
      { x: 1250, y: 500, r: 34 },
      { x: 800, y: 390, r: 32 },
      { x: 800, y: 610, r: 32 }
    ]
  },
  {
    id: 'mercan_plaji',
    name: 'Mercan Plajı',
    icon: '🏝️',
    accent: '#34d399',
    subtitle: 'Üst kıyıda altın kumsal, koşulabilir ahşap iskeleler ve dalış yapılamayan sığ su!',
    excludeModes: ['raid@3'],
    lockNote: '3v3 Baskında sandıklar kolay savunuluyor, turlar çoğu zaman 0–0 bitiyor',
    theme: { deep: '#072a40', mid: '#0d4a66', foam: 'rgba(186, 245, 255, 0.18)' },
    lands: [
      { type: 'rect', kind: 'pier', x: 560, y: 155, w: 92, h: 128 },
      { type: 'rect', kind: 'pier', x: 948, y: 155, w: 92, h: 128 }
    ],
    beach: {
      sandY: 145,
      shallowY: 270,
      palms: [
        { x: 130, y: 68, r: 34 },
        { x: 380, y: 54, r: 38 },
        { x: 690, y: 72, r: 32 },
        { x: 960, y: 58, r: 38 },
        { x: 1270, y: 66, r: 35 },
        { x: 1480, y: 74, r: 32 }
      ],
      umbrellas: [
        { x: 255, y: 82, color: '#ef476f' },
        { x: 540, y: 86, color: '#ffb703' },
        { x: 830, y: 78, color: '#06d6a0' },
        { x: 1125, y: 84, color: '#38bdf8' },
        { x: 1390, y: 88, color: '#fb8500' }
      ]
    },
    hunterSpawns: [
      { x: 165, y: 450 },
      { x: 165, y: 740 }
    ],
    preySpawns: [
      { x: 1435, y: 450 },
      { x: 1435, y: 740 }
    ],
    powerupSpots: [
      { x: 600, y: 215 }, // Sığ su risk-ödül sandığı!
      { x: 260, y: 215 },
      { x: 1340, y: 215 },
      { x: 800, y: 580 },
      { x: 520, y: 760 },
      { x: 1080, y: 760 },
      { x: 800, y: 880 }
    ],
    rocks: [
      // Kumsaldan denize uzanan ahşap iskeleler!
      { type: 'pier', x: 390, y: 145, w: 46, h: 175 },
      { type: 'pier', x: 1164, y: 145, w: 46, h: 175 },
      { type: 'pier', x: 774, y: 145, w: 52, h: 140 },
      // Mercan kayalıkları & batık tekne
      { type: 'ship', x: 715, y: 620, w: 170, h: 86, label: 'YAT' },
      { type: 'rock', x: 480, y: 540, r: 48 },
      { type: 'rock', x: 1120, y: 540, r: 48 },
      { type: 'rock', x: 340, y: 800, r: 44 },
      { type: 'rock', x: 1260, y: 800, r: 44 }
    ],
    fogs: [
      { x: 610, y: 440, r: 82 },
      { x: 990, y: 440, r: 82 },
      { x: 610, y: 820, r: 90 },
      { x: 990, y: 820, r: 90 }
    ],
    currents: [
      // Kıyıdan açık denize çeken akıntı + alt kıyı paralel akıntısı
      { x: 560, y: 310, w: 480, h: 62, dirX: 1, dirY: 0, boost: 1.55 },
      { x: 480, y: 845, w: 640, h: 62, dirX: -1, dirY: 0, boost: 1.55 }
    ],
    barrelSpots: [
      { x: 600, y: 215 },
      { x: 1000, y: 215 },
      { x: 800, y: 470 },
      { x: 580, y: 670 },
      { x: 1020, y: 670 },
      { x: 800, y: 785 }
    ]
  },
  {
    id: 'volkanik_resif',
    name: 'Volkanik Resif',
    icon: '🌋',
    accent: '#fb7185',
    subtitle: 'Su altı lav gayzerleri, bol barut fıçısı ve çapraz turbo akıntılar!',
    excludeModes: ['raid'],
    lockNote: 'Baskında sol taraf (A) belirgin avantajlı',
    geysers: true,
    theme: { deep: '#17080d', mid: '#2d111a', foam: 'rgba(255, 160, 110, 0.14)' },
    hunterSpawns: [
      { x: 155, y: 260 },
      { x: 155, y: 740 }
    ],
    preySpawns: [
      { x: 1445, y: 260 },
      { x: 1445, y: 740 }
    ],
    powerupSpots: [
      { x: 800, y: 500 },
      { x: 520, y: 500 },
      { x: 1080, y: 500 },
      { x: 800, y: 220 },
      { x: 800, y: 780 },
      { x: 370, y: 220 },
      { x: 1230, y: 780 }
    ],
    rocks: [
      { type: 'rock', lava: true, x: 800, y: 355, r: 54 },
      { type: 'rock', lava: true, x: 800, y: 645, r: 54 },
      { type: 'rock', lava: true, x: 520, y: 290, r: 58 },
      { type: 'rock', lava: true, x: 1080, y: 710, r: 58 },
      { type: 'rock', lava: true, x: 520, y: 710, r: 50 },
      { type: 'rock', lava: true, x: 1080, y: 290, r: 50 },
      { type: 'rock', lava: true, x: 330, y: 500, r: 44 },
      { type: 'rock', lava: true, x: 1270, y: 500, r: 44 }
    ],
    fogs: [
      { x: 660, y: 170, r: 78 },
      { x: 940, y: 830, r: 78 },
      { x: 940, y: 170, r: 78 },
      { x: 660, y: 830, r: 78 }
    ],
    currents: [
      { x: 430, y: 468, w: 740, h: 64, dirX: 1, dirY: 0, boost: 1.62 },
      { x: 645, y: 120, w: 62, h: 760, dirX: 0, dirY: 1, boost: 1.58 },
      { x: 893, y: 120, w: 62, h: 760, dirX: 0, dirY: -1, boost: 1.58 }
    ],
    barrelSpots: [
      { x: 800, y: 500 },
      { x: 675, y: 350 },
      { x: 925, y: 650 },
      { x: 675, y: 650 },
      { x: 925, y: 350 },
      { x: 420, y: 390 },
      { x: 1180, y: 610 }
    ]
  },
  {
    id: 'hayalet_sis',
    name: 'Hayalet Sis Denizi',
    icon: '🌫️',
    accent: '#a78bfa',
    subtitle: 'Yavaşça sürüklenen hayalet sis ve dönen deniz feneri — saklandığın yer yerinde durmaz!',
    lighthouse: { x: 800, y: 500, range: 600, halfAngle: 0.24, speed: 0.62 },
    // 🌫️ Sis bulutları taban konumları etrafında `amp` px genlikle, ~2π/speed sn'lik turlarla sürüklenir
    fogDrift: { amp: 85, speed: 0.17 },
    theme: { deep: '#041414', mid: '#092929', foam: 'rgba(130, 245, 225, 0.13)' },
    hunterSpawns: [
      { x: 150, y: 340 },
      { x: 150, y: 660 }
    ],
    preySpawns: [
      { x: 1450, y: 340 },
      { x: 1450, y: 660 }
    ],
    powerupSpots: [
      { x: 800, y: 380 },
      { x: 470, y: 500 },
      { x: 1130, y: 500 },
      { x: 800, y: 180 },
      { x: 800, y: 820 },
      { x: 470, y: 200 },
      { x: 1130, y: 800 }
    ],
    rocks: [
      { type: 'ship', x: 540, y: 230, w: 165, h: 68, label: 'HAYALET' },
      { type: 'ship', x: 895, y: 702, w: 165, h: 68, label: 'HAYALET' },
      { type: 'ship', x: 895, y: 230, w: 165, h: 68, label: 'ENKAZ' },
      { type: 'ship', x: 540, y: 702, w: 165, h: 68, label: 'ENKAZ' },
      { type: 'rock', x: 800, y: 500, r: 46 },
      { type: 'rock', x: 350, y: 500, r: 42 },
      { type: 'rock', x: 1250, y: 500, r: 42 }
    ],
    fogs: [
      { x: 640, y: 420, r: 118 },
      { x: 960, y: 580, r: 118 },
      { x: 960, y: 420, r: 118 },
      { x: 640, y: 580, r: 118 },
      { x: 360, y: 240, r: 105 },
      { x: 1240, y: 760, r: 105 },
      { x: 1240, y: 240, r: 105 },
      { x: 360, y: 760, r: 105 }
    ],
    currents: [
      { x: 540, y: 110, w: 520, h: 58, dirX: 1, dirY: 0, boost: 1.52 },
      { x: 540, y: 832, w: 520, h: 58, dirX: -1, dirY: 0, boost: 1.52 }
    ],
    barrelSpots: [
      { x: 640, y: 500 },
      { x: 960, y: 500 },
      { x: 800, y: 310 },
      { x: 800, y: 690 },
      { x: 460, y: 370 },
      { x: 1140, y: 630 }
    ]
  },
  {
    id: 'buzul_bogazi',
    name: 'Buzul Boğazı',
    icon: '🧊',
    accent: '#7dd3fc',
    arctic: true,
    subtitle: 'Kuzey Işıkları, kaygan drift buz tabakaları, dondurucu kutup suyu ve patlayınca donduran 6 kristal buzdağı!',
    theme: { deep: '#05152b', mid: '#0c2f54', foam: 'rgba(224, 247, 255, 0.24)' },
    iceSheets: [
      { x: 660, y: 500, r: 96 },
      { x: 940, y: 500, r: 96 },
      { x: 800, y: 185, r: 86 },
      { x: 800, y: 815, r: 86 }
    ],
    hunterSpawns: [
      { x: 145, y: 340 },
      { x: 145, y: 660 }
    ],
    preySpawns: [
      { x: 1455, y: 340 },
      { x: 1455, y: 660 }
    ],
    powerupSpots: [
      { x: 800, y: 145 },
      { x: 800, y: 855 },
      { x: 660, y: 615 },
      { x: 940, y: 385 },
      { x: 380, y: 210 },
      { x: 1220, y: 790 },
      { x: 380, y: 790 }
    ],
    rocks: [
      { type: 'rock', ice: true, x: 800, y: 500, r: 52 },
      { type: 'rock', ice: true, x: 520, y: 270, r: 54 },
      { type: 'rock', ice: true, x: 1080, y: 730, r: 54 },
      { type: 'rock', ice: true, x: 1080, y: 270, r: 54 },
      { type: 'rock', ice: true, x: 520, y: 730, r: 54 },
      { type: 'rock', ice: true, x: 320, y: 500, r: 44 },
      { type: 'rock', ice: true, x: 1280, y: 500, r: 44 }
    ],
    breakables: [
      { x: 800, y: 270, r: 34, ice: true },
      { x: 800, y: 730, r: 34, ice: true },
      { x: 520, y: 500, r: 34, ice: true },
      { x: 1080, y: 500, r: 34, ice: true },
      { x: 660, y: 385, r: 32, ice: true },
      { x: 940, y: 615, r: 32, ice: true }
    ],
    fogs: [
      { x: 360, y: 340, r: 84 },
      { x: 1240, y: 660, r: 84 },
      { x: 1240, y: 340, r: 84 },
      { x: 360, y: 660, r: 84 }
    ],
    currents: [
      { x: 560, y: 120, w: 480, h: 60, dirX: 1, dirY: 0, boost: 1.58 },
      { x: 560, y: 820, w: 480, h: 60, dirX: -1, dirY: 0, boost: 1.58 }
    ],
    barrelSpots: [
      { x: 660, y: 270 },
      { x: 940, y: 730 },
      { x: 940, y: 270 },
      { x: 660, y: 730 },
      { x: 420, y: 500 },
      { x: 1180, y: 500 }
    ]
  },
  {
    id: 'korsan_limani',
    name: 'Korsan Limanı',
    icon: '🏘️',
    accent: '#f59e0b',
    subtitle: 'Koşulabilir taş rıhtımlar, ahşap iskele köprüleri, merkez pazar meydanı ve su altı pusu kanalları!',
    excludeModes: ['raid@3'],
    lockNote: '3v3 Baskında sandıklar kolay savunuluyor, turlar çoğu zaman 0–0 bitiyor',
    theme: { deep: '#0b2538', mid: '#14445c', foam: 'rgba(255, 224, 178, 0.2)' },
    lands: [
      { type: 'rect', kind: 'stone', x: 35, y: 140, w: 365, h: 720 },
      { type: 'rect', kind: 'stone', x: 1200, y: 140, w: 365, h: 720 },
      { type: 'rect', kind: 'stone', x: 640, y: 310, w: 320, h: 380 },
      { type: 'rect', kind: 'pier', x: 390, y: 210, w: 820, h: 112 },
      { type: 'rect', kind: 'pier', x: 390, y: 678, w: 820, h: 112 },
      { type: 'rect', kind: 'pier', x: 390, y: 448, w: 260, h: 104 },
      { type: 'rect', kind: 'pier', x: 950, y: 448, w: 260, h: 104 }
    ],
    hunterSpawns: [
      { x: 150, y: 320 },
      { x: 150, y: 680 }
    ],
    preySpawns: [
      { x: 1450, y: 320 },
      { x: 1450, y: 680 }
    ],
    powerupSpots: [
      { x: 800, y: 370 },
      { x: 800, y: 630 },
      { x: 520, y: 266 },
      { x: 1080, y: 734 },
      { x: 520, y: 385 },
      { x: 1080, y: 615 },
      { x: 800, y: 105 }
    ],
    rocks: [
      { type: 'ship', kind: 'harbor_house', x: 265, y: 440, w: 74, h: 120, label: 'KULE' },
      { type: 'ship', kind: 'harbor_house', x: 1261, y: 440, w: 74, h: 120, label: 'KULE' },
      { type: 'ship', kind: 'harbor_house', x: 755, y: 455, w: 90, h: 90, label: 'PAZAR' },
      { type: 'rock', x: 520, y: 105, r: 38 },
      { type: 'rock', x: 1080, y: 105, r: 38 },
      { type: 'rock', x: 520, y: 895, r: 38 },
      { type: 'rock', x: 1080, y: 895, r: 38 }
    ],
    breakables: [
      { x: 520, y: 500, r: 30 },
      { x: 1080, y: 500, r: 30 },
      { x: 800, y: 266, r: 30 },
      { x: 800, y: 734, r: 30 }
    ],
    fogs: [
      { x: 240, y: 220, r: 82 },
      { x: 1360, y: 780, r: 82 },
      { x: 1360, y: 220, r: 82 },
      { x: 240, y: 780, r: 82 }
    ],
    currents: [
      { x: 610, y: 60, w: 380, h: 52, dirX: 1, dirY: 0, boost: 1.55 },
      { x: 610, y: 888, w: 380, h: 52, dirX: -1, dirY: 0, boost: 1.55 }
    ],
    barrelSpots: [
      { x: 685, y: 365 },
      { x: 915, y: 635 },
      { x: 915, y: 365 },
      { x: 685, y: 635 },
      { x: 360, y: 266 },
      { x: 1240, y: 734 }
    ]
  },
  {
    id: 'girdap_gozu',
    name: 'Girdap Gözü',
    icon: '🌀',
    accent: '#2dd4bf',
    subtitle: 'Merkezde dev girdap: içe çeker, kenarından geçeni fırlatır, gözüne düşeni batırır. Her 30 sn durulur ve ters yönde uyanır!',
    // Girdap: r = çekim alanı, eye = hasar veren göz (WHIRL sabitleri data.js başında)
    whirlpool: { x: 800, y: 500, r: 330, eye: 74 },
    theme: { deep: '#03161c', mid: '#0a3138', foam: 'rgba(150, 245, 230, 0.16)' },
    hunterSpawns: [
      { x: 150, y: 330 },
      { x: 150, y: 670 }
    ],
    preySpawns: [
      { x: 1450, y: 330 },
      { x: 1450, y: 670 }
    ],
    powerupSpots: [
      { x: 800, y: 500 }, // Gözdeki risk-ödül sandığı!
      { x: 800, y: 270 },
      { x: 800, y: 730 },
      { x: 455, y: 500 },
      { x: 1145, y: 500 },
      { x: 420, y: 165 },
      { x: 1180, y: 835 },
      { x: 420, y: 835 },
      { x: 1180, y: 165 }
    ],
    rocks: [
      // Girdabın kıyısına sürüklenmiş batıklar ve kayalar: çekimden saklanma yerleri
      { type: 'ship', x: 690, y: 105, w: 220, h: 62, label: 'BATIK' },
      { type: 'ship', x: 690, y: 833, w: 220, h: 62, label: 'BATIK' },
      { type: 'rock', x: 565, y: 275, r: 50 },
      { type: 'rock', x: 1035, y: 725, r: 50 },
      { type: 'rock', x: 1035, y: 275, r: 46 },
      { type: 'rock', x: 565, y: 725, r: 46 },
      { type: 'rock', x: 330, y: 500, r: 44 },
      { type: 'rock', x: 1270, y: 500, r: 44 }
    ],
    breakables: [
      // Girdabın içinde tutunulabilecek enkaz yığınları
      { x: 610, y: 500, r: 32 },
      { x: 990, y: 500, r: 32 }
    ],
    fogs: [
      { x: 330, y: 250, r: 88 },
      { x: 1270, y: 750, r: 88 },
      { x: 1270, y: 250, r: 88 },
      { x: 330, y: 750, r: 88 }
    ],
    currents: [
      // Dış halka: girdabın ilk dönüş yönüyle (saat yönü) aynı
      { x: 560, y: 30, w: 480, h: 56, dirX: 1, dirY: 0, boost: 1.5 },
      { x: 560, y: 914, w: 480, h: 56, dirX: -1, dirY: 0, boost: 1.5 }
    ],
    barrelSpots: [
      { x: 660, y: 360 },
      { x: 940, y: 640 },
      { x: 940, y: 360 },
      { x: 660, y: 640 },
      { x: 440, y: 330 },
      { x: 1160, y: 670 }
    ]
  }
];

// 🔒 Harita–Mod Kilidi: bazı haritalar bazı mod/takım boyutlarında dengesiz (botlarla 100'er turluk ölçüm, v13.0).
// Anahtarlar: mod adı ('2v2' | '1v1' | 'ffa' | 'crown' | 'raid') ya da takım modlarında 'mod@boyut' ('raid@3', '2v2@3').
// excludeModes: bu modlarda dönüşüme girmez ve seçilemez · onlyModes: (verilirse) sadece bu modlarda açılır
export function mapModeKeys(mode, teamSize = 2) {
  const keys = [mode];
  if (mode === '2v2' || mode === 'raid') keys.push(`${mode}@${teamSize === 3 ? 3 : 2}`);
  return keys;
}

export function isMapAllowed(map, mode, teamSize = 2) {
  if (!map) return false;
  const keys = mapModeKeys(mode, teamSize);
  if (map.onlyModes && !map.onlyModes.some(k => keys.includes(k))) return false;
  if (map.excludeModes && map.excludeModes.some(k => keys.includes(k))) return false;
  return true;
}

// Geçerli harita ayarı: 'rotate' ya da SEA_MAPS indeksi ('0'..'8')
export function isMapModeValue(v) {
  const s = String(v);
  return s === 'rotate' || (/^\d+$/.test(s) && Number(s) < SEA_MAPS.length);
}

// Bu mod/takım boyutunda açık harita indeksleri (hiçbiri açık değilse hepsi)
export function allowedMapIndices(mode, teamSize = 2) {
  const out = SEA_MAPS.map((m, i) => (isMapAllowed(m, mode, teamSize) ? i : -1)).filter(i => i >= 0);
  return out.length ? out : SEA_MAPS.map((_, i) => i);
}
