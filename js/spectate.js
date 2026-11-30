// 👁️ SEYİRCİ MODU — elenince hayattaki oyuncuları izle
// Takım modlarında sadece takım arkadaşları izlenir (rakibin gözünden gizli bilgi sızmasın);
// tek kişilik modlarda (FFA / Altın Taç) herkes. Görüş, izlenen oyuncunun görüşüdür.
// Saf mantık: DOM / renderer yok → Node testlerinde çalışır.

export const SPECTATE = {
  startDelayMs: 1600 // batınca kendi batışını görmek için kısa bekleme (killcam yoksa)
};

const SOLO_MODES = new Set(['ffa', 'crown']);

export function isSoloModeName(mode) {
  return SOLO_MODES.has(mode);
}

// Seyirci moduna girilmeli mi? (Elendin, yeniden doğmayacaksın, tur sürüyor)
export function shouldSpectate(st, myId) {
  if (!st || (st.phase !== 'playing' && st.phase !== 'round_end')) return false;
  const me = st.players?.find(p => p.id === myId);
  if (!me || me.alive) return false;
  if ((me.respawnTimer || 0) > 0) return false; // birazdan yeniden doğacak
  return spectateCandidates(st, myId).length > 0;
}

// İzlenebilir oyuncular (slot sırasına göre — ←/→ ile tahmin edilebilir sıra)
export function spectateCandidates(st, myId) {
  const players = st?.players || [];
  const me = players.find(p => p.id === myId);
  if (!me) return [];
  const solo = isSoloModeName(st.mode);
  return players
    .filter(p => p.id !== myId && p.alive && (solo || p.team === me.team))
    .sort((a, b) => (a.slotIdx ?? 99) - (b.slotIdx ?? 99) || String(a.id).localeCompare(String(b.id)));
}

// Hedef seç: mevcut hedef hâlâ geçerliyse kalır; yoksa seni batıran (izlenebiliyorsa),
// sonra en çok batıran, eşitlikte en sağlam oyuncu.
export function pickSpectateTarget(st, myId, currentId = null) {
  const cands = spectateCandidates(st, myId);
  if (!cands.length) return null;
  if (currentId && cands.some(p => p.id === currentId)) return currentId;
  const me = st.players.find(p => p.id === myId);
  const killerId = me?.deathRecap?.killerId;
  if (killerId && cands.some(p => p.id === killerId)) return killerId;
  const best = [...cands].sort((a, b) => (b.sinks || 0) - (a.sinks || 0) || (b.hp || 0) / (b.maxHp || 1) - (a.hp || 0) / (a.maxHp || 1))[0];
  return best.id;
}

// ←/→: sıradaki / önceki oyuncu
export function cycleSpectate(st, myId, currentId, dir = 1) {
  const cands = spectateCandidates(st, myId);
  if (!cands.length) return null;
  const i = cands.findIndex(p => p.id === currentId);
  if (i < 0) return pickSpectateTarget(st, myId, null);
  const n = cands.length;
  return cands[(((i + (dir < 0 ? -1 : 1)) % n) + n) % n].id;
}
