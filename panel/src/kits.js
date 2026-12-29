// Kits côté panel (fonctions pures, testées sous Node) : calques proposés selon le type du projet,
// libellés des tuiles, éléments à positionner, temps affiché du chrono.

// Élément proposé pour ce projet ? Liste absente : tous ; liste vide (tout décoché dans Paramètres) : aucun.
export function hasLayer(layers, key) {
  return !Array.isArray(layers) || layers.includes(key);
}

// Tuile de la Régie : calque du type de projet, ou calque hors kit mis à l'antenne autrement (Companion)
// — il faut pouvoir le masquer. outside = hors kit (petite mention sur la tuile).
export function consoleTile(layers, key, visible) {
  const inKit = hasLayer(layers, key);
  return { shown: inKit || !!visible, outside: !inKit };
}

// Cases de la page Paramètres : mêmes clés et même ordre que LAYER_KEYS de l'api
export const LAYER_LABELS = {
  lower: 'Lower third',
  quiz: 'Quiz',
  scoreboard: 'Scores',
  logo: 'Logo / cadre',
  sponsors: 'Partenaires',
  clock: 'Horloge',
  cta: 'Appel à l’action',
  challenge: 'Carton d’épreuve',
  announce: 'Annonce plein écran',
  timer: 'Chrono',
  ranking: 'Classement',
  topic: 'Carton de sujet',
  audience: 'Question du public',
  chat: 'Message du chat',
};

// Libellés des tuiles de la Régie propres aux kits
export const TILE_LABELS = {
  challenge: 'Carton d’épreuve',
  announce: 'Annonce plein écran',
  timer: 'Chrono',
  ranking: 'Classement',
  topic: 'Carton de sujet',
  audience: 'Question du public',
  chat: 'Message du chat',
};

// Sections de l'onglet Habillage : [adresse, libellé, calques] ; sans calques = toujours là.
// Une section reste si l'un de ses calques est proposé.
const SECTIONS = [
  ['elements', 'Éléments'],
  ['partenaires', 'Partenaires'],
  ['lower-thirds', 'Lower thirds'],
  ['plateau', 'Plateau', ['topic', 'audience']],
  ['epreuves', 'Épreuves', ['challenge', 'announce', 'timer']],
  ['quiz', 'Quiz', ['quiz']],
  ['equipes', 'Équipes', ['scoreboard', 'ranking']],
  ['ecrans', 'Écrans'],
  ['positions', 'Positions'],
  ['theme', 'Thème'],
  ['parametres', 'Paramètres'],
];

export function sectionsFor(layers) {
  return SECTIONS
    .filter(([, , keys]) => !keys || keys.some((k) => hasLayer(layers, k)))
    .map(([s, label]) => [s, label]);
}

// ---------- Chat ----------

// Liste affichée : figée (frozen) tant que le pointeur est dessus, pour que le clic vise le message lu ;
// waiting = messages arrivés depuis. Liste vidée ou identifiant réattribué par la base : on reprend la liste reçue.
export function chatView(frozen, list) {
  const seen = new Map((frozen || []).map((m) => [m.id, m.receivedAt]));
  const stale = !frozen || !list.length || list.some((m) => seen.has(m.id) && seen.get(m.id) !== m.receivedAt);
  return stale ? { list, waiting: 0 } : { list: frozen, waiting: list.filter((m) => !seen.has(m.id)).length };
}

// Au toucher, « pointerleave » part avant « click » : défiger là décalerait la liste sous le doigt
export const chatThaw = (frozen, pointerType) => (pointerType === 'touch' ? frozen : null);

// ---------- Positions ----------
// Éléments dont la position se règle aux curseurs (même liste que POSITION_KEYS de l'api) ;
// « screen » : bloc de texte des écrans intro / pause / fin. L'annonce et le classement, plein écran, n'y sont pas.
export const POSITION_LABELS = {
  logo: 'Logo',
  clock: 'Horloge',
  scoreboard: 'Scores',
  lower: 'Lower third',
  sponsors: 'Partenaires',
  cta: 'Appel à l’action',
  quiz: 'Quiz',
  challenge: 'Carton d’épreuve',
  timer: 'Chrono',
  topic: 'Carton de sujet',
  audience: 'Question du public',
  chat: 'Message du chat',
  screen: 'Textes des écrans',
};

// Éléments réglables pour ce projet : ceux dont le calque est proposé, puis les écrans (toujours là)
export function positionKeysFor(layers) {
  return Object.keys(POSITION_LABELS).filter((k) => k !== 'screen' && hasLayer(layers, k)).concat('screen');
}

// Valeur saisie pour un curseur de position : nombre ramené dans [min, max] et sur le pas ;
// null si le champ est vide ou illisible (jamais 0 par défaut : ce serait une vraie position à l'antenne)
export function snapPosition(value, min, max, step) {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n / step) * step));
}

// ---------- Chrono ----------
// Copie de overlays/lib/timer.js (le panel est compilé sans le dossier overlays/) : garder les deux pareils.
// startedAt est une heure du serveur : passer Date.now() + live.clockOffset, jamais Date.now() seul.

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

// ---------- Participants ----------

// Mots pour « équipe » ou « joueur » selon le réglage du tableau des scores (participants : teams | players)
export function participantWords(participants) {
  return participants === 'players'
    ? { one: 'joueur', many: 'joueurs', the: 'le joueur', of: 'du joueur', none: 'Aucun joueur' }
    : { one: 'équipe', many: 'équipes', the: 'l’équipe', of: 'de l’équipe', none: 'Aucune équipe' };
}
