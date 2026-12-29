// Chrono : temps affiché à partir de l'état du serveur (fonctions pures, testées sous Node).
// startedAt est une heure du serveur : passer serverNow() (lib/client.js), jamais Date.now().

const MAX_SECONDS = 99 * 60 + 59;

// Millisecondes à afficher : reste (« down ») ou temps écoulé (« up »)
export function timerMs(cfg, now) {
  const c = cfg || {};
  const elapsed = Math.max(0, (Number(c.elapsed) || 0) + (c.running ? now - (Number(c.startedAt) || 0) : 0));
  if (c.mode === 'up') return elapsed;
  return Math.max(0, (Number(c.duration) || 0) * 1000 - elapsed);
}

// « M:SS » (minutes sans zéro devant, 99:59 au plus) ; seconde arrondie au-dessus en « down »
// (0:01 jusqu'au bout, 0:00 seulement à la fin), en dessous en « up »
export function formatTimer(ms, mode) {
  const s = Math.min(MAX_SECONDS, mode === 'up' ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Délai (ms) avant que l'affichage change
export function nextChangeIn(ms, mode) {
  const rest = ms % 1000;
  return mode === 'up' ? 1000 - rest : rest || 1000;
}
