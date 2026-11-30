// 🎓 İLK DALIŞ — Oynanarak Öğrenilen Öğretici + İlk Kez İpuçları
// Saf mantık: GameSim'i okur/yönetir, DOM'a dokunmaz → Node testlerinde de çalışır.
// Akış: Isınma Koyunda 5 görev (yüz, dal, pala, tabanca, SPACE) → Av & Avcı bilgisi →
// kolay bota karşı 2 turluk 1v1 Mezuniyet Maçı.

export const TUTORIAL_XP = 250;
export const TUTORIAL_ACH = 'ilk_dalis';
export const TIPS_KEY = 'derinav_tips_v1';

// Mezuniyet maçı: kısa, olaysız, kolay bot, sabit ve sade harita (Fırtına Boğazı)
export const TUTORIAL_MATCH_SETTINGS = {
  mode: '1v1',
  totalRounds: 2,
  roundDuration: 60,
  botLevel: 'easy',
  eventMode: 'off',
  lives: 1,
  hpMult: 1,
  mapMode: '0',
  skillTree: false,
  randomItems: false,
  firearmMode: 'long_cd',
  forceTps: false
};

// Mercan Plajı Isınma Koyu koordinatları (kayalara, iskelelere ve sığ suya denk gelmez)
export const TUTORIAL_RINGS = [
  { x: 320, y: 430 },
  { x: 250, y: 690 },
  { x: 560, y: 700 }
];
export const RING_RADIUS = 52;
export const FIRE_SPOT = { x: 680, y: 520 };
export const DIVE_HOLD_SEC = 2;
export const MELEE_HITS = 2;

export const TUTORIAL_STEPS = [
  {
    id: 'move',
    icon: '🏊',
    title: 'Yüzmeyi Öğren',
    text: '<kbd>W A S D</kbd> veya oklarla parlayan altın halkalara yüz.',
    touch: 'Ekranın sol yarısında parmağını kaydırarak parlayan altın halkalara yüz.'
  },
  {
    id: 'dive',
    icon: '🤿',
    title: 'Su Altına Dal',
    text: '<kbd>SHIFT</kbd> (veya <kbd>E</kbd>) ile dal ve <b>2 saniye</b> su altında kal. Dalınca rakipler seni göremez ama <b>nefesin</b> azalır (alttaki mavi bar). Nefes biterse kendiliğinden yüzeye çıkarsın.',
    touch: '🤿 <b>Dal</b> butonuyla dal ve <b>2 saniye</b> su altında kal. Dalınca rakipler seni göremez ama <b>nefesin</b> azalır (alttaki mavi bar).'
  },
  {
    id: 'melee',
    icon: '⚔️',
    title: 'Yakın Dövüş',
    text: '1. slota <b>Korsan Palası</b> verildi. Kırmızı kuklaya yaklaş, <kbd>1</kbd> ile seç ve <b>sol tık</b> ile <b>2 kez</b> vur.',
    touch: '1. slota <b>Korsan Palası</b> verildi. Kırmızı kuklaya yaklaş ve alttaki <b>⚔️ Korsan Palası</b> butonuna <b>2 kez</b> dokun (yüzdüğün yöne vurursun).'
  },
  {
    id: 'firearm',
    icon: '🔫',
    title: 'Ateşli Silah',
    text: '2. slota <b>Korsan Tabancası</b> verildi. <kbd>2</kbd> ile seç, halkaya geç ve kuklaya nişan alıp <b>sol tık</b> ile vur. Maçta ateşli silahların dolumu <b>20 sn</b> — her atış önemli!',
    touch: '2. slota <b>Korsan Tabancası</b> verildi. Halkaya geç, ekranın sağ yarısında parmağınla kuklaya nişan al ve alttaki <b>🔫 Korsan Tabancası</b> butonuna dokun. Maçta ateşli silahların dolumu <b>20 sn</b>!'
  },
  {
    id: 'space',
    icon: '🌊',
    title: 'SPACE Hamlesi',
    text: 'Kuklanın dibine gel ve <kbd>SPACE</kbd> ile üstüne atıl. Avcıyken SPACE <b>Suya Bastır</b> saldırısıdır; Avken seni ileri fırlatan <b>Dalga Kaçışı</b> olur.',
    touch: 'Kuklanın dibine gel ve alttaki <b>🌊 Şut</b> butonuyla üstüne atıl. Avcıyken bu <b>Suya Bastır</b> saldırısıdır; Avken seni ileri fırlatan <b>Dalga Kaçışı</b> olur.'
  },
  {
    id: 'roles',
    icon: '🎯',
    title: 'Av & Avcı',
    info: true,
    text: 'Her turda bir takım <b>🎯 Avcı</b>, diğeri <b>🌊 Av</b> olur ve roller her tur <b>değişir</b>.<br>• <b>Avcı:</b> süre bitmeden tüm Avları suya göm.<br>• <b>Av:</b> süre bitene kadar hayatta kal — saklan, dal, kaç.<br>Tur başında rolüne uygun <b>2 item</b> seçersin. Denizdeki <b>📦 sandıklar</b> can, kalkan ve hız verir.'
  },
  {
    id: 'match',
    icon: '🎓',
    title: 'Mezuniyet Maçı',
    text: 'Kolay bir bota karşı 2 turluk <b>1v1</b>: bir tur Avcı, bir tur Av olacaksın. Maçı bitir, mezun ol!'
  }
];
export const TUTORIAL_STEP_MAP = Object.fromEntries(TUTORIAL_STEPS.map((s, i) => [s.id, { ...s, idx: i }]));

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

export class TutorialRunner {
  constructor(onCue = () => {}) {
    this.onCue = onCue; // 'ring' | 'step' | 'graduate'
    this.stepIdx = 0;
    this.count = 0;
    this.ringIdx = 0;
    this.diveHeld = 0;
    this.finished = false;
    this.version = 0; // her görünür değişimde artar (arayüz yeniden çizimi için)
  }

  get step() {
    return TUTORIAL_STEPS[this.stepIdx] || null;
  }

  begin(sim, myId) {
    this.stepIdx = 0;
    this.finished = false;
    this._enter(sim, myId);
  }

  _me(sim, myId) {
    return sim.players.find(p => p.id === myId) || null;
  }

  _setMarker(sim, m) {
    sim.tutorialMarker = m ? { ...m } : null;
  }

  _enter(sim, myId) {
    this.count = 0;
    this.ringIdx = 0;
    this.diveHeld = 0;
    const id = this.step?.id;
    const dm = sim.lobbyDummy;
    if (id === 'move') {
      this._setMarker(sim, { ...TUTORIAL_RINGS[0], r: RING_RADIUS, label: `HALKA 1/${TUTORIAL_RINGS.length}` });
    } else if (id === 'dive') {
      this._setMarker(sim, null);
    } else if (id === 'melee') {
      sim.setLobbyItem(myId, 0, 'cutlass');
      this._setMarker(sim, dm ? { x: dm.x, y: dm.y, r: 70, label: 'KUKLAYA VUR', kind: 'target' } : null);
    } else if (id === 'firearm') {
      sim.setLobbyItem(myId, 1, 'flintlock');
      this._setMarker(sim, { ...FIRE_SPOT, r: RING_RADIUS, label: 'ATIŞ NOKTASI' });
    } else if (id === 'space') {
      this._setMarker(sim, dm ? { x: dm.x, y: dm.y, r: 70, label: 'SPACE İLE ATIL', kind: 'target' } : null);
    } else if (id === 'roles') {
      this._setMarker(sim, null);
    } else if (id === 'match') {
      this._setMarker(sim, null);
      sim.updateSettings(TUTORIAL_MATCH_SETTINGS);
      sim.startMatch();
    }
    this.version++;
  }

  // Bilgi adımında "Devam", diğerlerinde "Atla"
  next(sim, myId) {
    if (this.finished) return;
    if (this.stepIdx >= TUTORIAL_STEPS.length - 1) return; // maç adımı atlanmaz, maç içinden çıkılır
    this.stepIdx += 1;
    this.onCue('step');
    this._enter(sim, myId);
  }

  // Mezuniyet maçından çıkıldıysa (🚪) aynı ayarlarla yeniden başlat
  restartMatch(sim) {
    if (this.step?.id !== 'match' || this.finished || !sim || sim.phase !== 'lobby') return;
    sim.updateSettings(TUTORIAL_MATCH_SETTINGS);
    sim.startMatch();
    this.version++;
  }

  onSimEvent(ev, myId) {
    if (!ev || ev.type !== 'dummy_hit' || ev.by !== myId) return;
    const id = this.step?.id;
    if ((id === 'melee' && ev.kind === 'melee') || (id === 'firearm' && ev.kind === 'shot') || (id === 'space' && ev.kind === 'space')) {
      this.count += 1;
      this.version++;
    }
  }

  // Her karede çağrılır. Adım tamamlanınca bir sonrakine geçer.
  update(sim, myId, dt) {
    if (!sim || this.finished) return;
    const id = this.step?.id;
    if (id === 'match') {
      if (sim.phase === 'match_end') {
        this.finished = true;
        this.version++;
        this.onCue('graduate');
      }
      return;
    }
    if (sim.phase !== 'lobby') return;
    const me = this._me(sim, myId);
    if (!me) return;

    let done = false;
    if (id === 'move') {
      const ring = TUTORIAL_RINGS[this.ringIdx];
      if (ring && dist(me.x, me.y, ring.x, ring.y) <= RING_RADIUS) {
        this.ringIdx += 1;
        this.version++;
        if (this.ringIdx >= TUTORIAL_RINGS.length) {
          done = true;
        } else {
          this.onCue('ring');
          const nx = TUTORIAL_RINGS[this.ringIdx];
          this._setMarker(sim, { ...nx, r: RING_RADIUS, label: `HALKA ${this.ringIdx + 1}/${TUTORIAL_RINGS.length}` });
        }
      }
    } else if (id === 'dive') {
      const before = Math.floor(this.diveHeld * 4);
      this.diveHeld = me.submerged ? this.diveHeld + dt : 0;
      if (Math.floor(this.diveHeld * 4) !== before) this.version++;
      if (this.diveHeld >= DIVE_HOLD_SEC) done = true;
    } else if (id === 'melee') {
      done = this.count >= MELEE_HITS;
    } else if (id === 'firearm' || id === 'space') {
      done = this.count >= 1;
    }
    if (done) this.next(sim, myId);
  }

  // Panelde gösterilecek ilerleme satırı
  progressText() {
    const id = this.step?.id;
    if (id === 'move') return `Halka ${Math.min(this.ringIdx, TUTORIAL_RINGS.length)}/${TUTORIAL_RINGS.length}`;
    if (id === 'dive') return `Su altında: ${Math.min(DIVE_HOLD_SEC, this.diveHeld).toFixed(1)} / ${DIVE_HOLD_SEC} sn`;
    if (id === 'melee') return `Pala vuruşu: ${Math.min(this.count, MELEE_HITS)}/${MELEE_HITS}`;
    if (id === 'firearm') return `Tabanca isabeti: ${Math.min(this.count, 1)}/1`;
    if (id === 'space') return `SPACE çarpması: ${Math.min(this.count, 1)}/1`;
    return '';
  }
}

// 🎓 Mezuniyet maçında faza ve role göre tek satırlık yönlendirme
export function matchHint(sim, myId) {
  if (!sim) return '';
  const slot = sim.slots.find(s => s.id === myId);
  const me = sim.players.find(p => p.id === myId);
  // Draft/VS ekranında sim.players hâlâ önceki turdan olabilir → rol slottan, bu tura göre hesaplanır
  const role = (sim.phase === 'draft' || sim.phase === 'intro')
    ? (slot ? sim.getTeamRole(slot.team) : null)
    : (me?.role || (slot ? sim.getTeamRole(slot.team) : null));
  if (sim.phase === 'draft') {
    return role === 'hunter'
      ? '🎒 Bu tur <b>Avcısın</b>: rakibi batıracak 2 item seç — örneğin bir ateşli silah + bir tuzak ya da yakın dövüş. Seçip <b>Onayla</b>.'
      : '🎒 Bu tur <b>Avsın</b>: hayatta kalmanı sağlayacak 2 item seç — kaçış (Jet Akıntısı), gizlenme (Mürekkep Bulutu) ya da savunma. Seçip <b>Onayla</b>.';
  }
  if (sim.phase === 'intro') {
    return role === 'hunter' ? '🎯 Birazdan denize açılıyorsun — <b>Avcısın</b>!' : '🌊 Birazdan denize açılıyorsun — <b>Avsın</b>, saklanmaya hazırlan!';
  }
  if (sim.phase === 'round_end') return '🔄 Tur bitti! Sonraki turda <b>roller değişiyor</b>.';
  if (sim.phase === 'match_end') return '';
  if (sim.phase !== 'playing' || !me) return '';
  if (!me.alive) return '💀 Battın! Tur bitene kadar izle — sonraki turda rövanş.';
  if (me.flyTimer > 0) return '🚀 <b>Büyük Hazine</b> uçuşu! Sol tık basılı tut: seri atış. Dalan rakibe mermi işlemez.';
  if (me.submerged && me.breath < me.maxBreath * 0.3) return '🫁 Nefesin bitiyor! <kbd>SHIFT</kbd> ile yüzeye çık, yoksa zorla çıkarsın.';
  if (sim.storm?.active) return '🌪️ <b>Fırtına</b> daralıyor! Halkanın içinde kal, dışarısı hasar verir.';
  if (sim.megaChest) return '💎 <b>Büyük Hazine</b> çıktı! Üstünde dur ve aç: 10 sn uçarak ateş edersin.';
  // Tur başındaki 10 sn: önce rolün ne yapacağı. Sandık ipucu, ilk sandık alınana kadar.
  const elapsed = (sim.settings.roundDuration || 60) - (sim.phaseTimer || 0);
  const gotChest = (sim.matchStats?.[myId]?.powerups || 0) > 0;
  const near = (sim.powerups || []).find(pu => dist(pu.x, pu.y, me.x, me.y) < 320);
  if (near && !gotChest && elapsed > 10) return '📦 Yakında <b>deniz sandığı</b> var: üstünden geç, can / kalkan / hız kap!';
  return role === 'hunter'
    ? '🎯 <b>Avcısın:</b> rakibi bul ve batır. <kbd>1</kbd>/<kbd>2</kbd> item seç, sol tık kullan, yakındayken <kbd>SPACE</kbd> ile Suya Bastır. Dalan rakip çıkınca yakala!'
    : '🌊 <b>Avsın:</b> süre bitene kadar hayatta kal. Kayaların arkasına saklan, <kbd>SHIFT</kbd> ile dal, sıkışınca <kbd>SPACE</kbd> ile Dalga Kaçışı.';
}

// 💡 İLK KEZ İPUÇLARI — her biri bir kez gösterilir (normal maçlarda da)
export const TIPS = {
  mode_2v2: { icon: '👥', title: '2v2 Av & Avcı', text: 'Avcı takım süre bitmeden tüm Avları batırmalı; Av takım hayatta kalmalı. Batan arkadaşının yerindeki 🛟 şamandırada 3 sn durursan onu kurtarırsın.' },
  mode_1v1: { icon: '⚔️', title: '1v1 Düello', text: 'Her tur roller değişir. Avcıysan avla, Avsan süre bitene kadar hayatta kal.' },
  mode_ffa: { icon: '💀', title: 'Herkes Tek', text: 'Herkes herkese karşı! Son ayakta kalan turu kazanır. Kalabalıktan uzak dur, zayıflayanı bitir.' },
  mode_crown: { icon: '👑', title: 'Altın Taç', text: 'Tacı kap ve tut: taşırken puan toplarsın, 100 puana ulaşan kazanır. Taç taşıyan herkese görünür ve dalamaz.' },
  mode_raid: { icon: '💰', title: 'Sandık Baskını', text: 'Rakibin sandığından altın kap, kendi sandığına getir. 3 teslim eden takım turu alır. Altın taşıyan herkese görünür ve dalamaz.' },
  megachest: { icon: '💎', title: 'Büyük Hazine', text: 'Haritanın ortasında dev sandık çıktı! Üstünde durup açan 10 sn uçar ve seri ateş eder.' },
  flight: { icon: '🚀', title: 'Hazine Uçuşu', text: 'Sol tıkı basılı tut: seri atış. Basılı tuttukça saçılma artar, kısa aralıklarla ateş et. Uçarken herkes seni görür.' },
  storm: { icon: '🌪️', title: 'Son Fırtına', text: 'Turun sonunda fırtına halkası daralır. Dışarıda kalan hasar alır — merkeze doğru yüz.' },
  breath: { icon: '🫁', title: 'Nefes', text: 'Nefesin azalıyor! Biterse zorla yüzeye çıkarsın. Yüzeyde kısa bir süre sonra yeniden dolar.' },
  rescue: { icon: '🛟', title: 'Kurtarma', text: 'Takım arkadaşın battı! Yerindeki şamandırada 3 sn durursan onu geri getirirsin.' }
};

export function loadSeenTips(storage) {
  try {
    const arr = JSON.parse(storage?.getItem(TIPS_KEY) || '[]');
    return new Set(Array.isArray(arr) ? arr.filter(k => typeof k === 'string') : []);
  } catch (_) {
    return new Set();
  }
}

export function saveSeenTips(storage, seen) {
  try { storage?.setItem(TIPS_KEY, JSON.stringify([...seen])); } catch (_) {}
}

// Şu anki duruma uyan ve henüz görülmemiş ilk ipucunun anahtarı (yoksa null). `st`: getStateSnapshot() çıktısı.
export function pickTip(st, myId, seen) {
  if (!st || st.phase !== 'playing') return null;
  const me = (st.players || []).find(p => p.id === myId);
  const cands = [];
  if (st.mode && TIPS[`mode_${st.mode}`]) cands.push(`mode_${st.mode}`);
  if (me?.fly) cands.push('flight');
  if (st.megaChest) cands.push('megachest');
  if (st.storm?.active) cands.push('storm');
  if (me?.alive && me.submerged && me.breath < (me.maxBreath || 70) * 0.35) cands.push('breath');
  if (me?.alive && (st.rescueBuoys || []).some(rb => rb.team === me.team)) cands.push('rescue');
  return cands.find(k => !seen.has(k)) || null;
}

// Mezuniyet ödülü (ilerleme kaydı yerinde değişir). Bir kez verilir; verilen XP'yi döner.
export function claimTutorialReward(prog) {
  if (!prog || prog.tutorialDone) return 0;
  prog.tutorialDone = true;
  prog.xp = Math.max(0, Math.floor(Number(prog.xp) || 0)) + TUTORIAL_XP;
  return TUTORIAL_XP;
}
