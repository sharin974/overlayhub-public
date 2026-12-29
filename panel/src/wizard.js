// Assistant « Nouvel overlay complet » : types d'événement, enchaînement des étapes et imports de la DA.
// Fonctions pures, sans navigateur (testées sous Node).

// Types d'événement ; ready: false = visible mais pas encore choisissable (« Bientôt »)
export const EVENT_TYPES = [
  { key: 'talkshow', label: 'Talkshow', ready: true, hint: 'Plateau, invités, sujets et questions du public' },
  { key: 'jeux-irl', label: 'Jeux IRL', ready: true, hint: 'Équipes, épreuves, scores, chrono et classement' },
  ...[
    ['conference', 'Conférence'],
    ['concert', 'Concert'],
    ['sport', 'Sport amateur'],
    ['ceremonie', 'Cérémonie'],
    ['quiz-tele', 'Quiz télé'],
    ['webinaire', 'Webinaire'],
    ['salon', 'Salon'],
    ['electorale', 'Soirée électorale'],
    ['telethon', 'Téléthon'],
    ['course', 'Course'],
    ['prive', 'Événement privé'],
  ].map(([key, label]) => ({ key, label, ready: false })),
];

// Formats acceptés par l'assistant : logo (PNG, SVG, WebP) et fond des écrans (image PNG / JPEG / WebP ou vidéo WebM)
export const LOGO_ACCEPT = 'image/png,image/svg+xml,image/webp';
export const WIZARD_BG_ACCEPT = 'image/png,image/jpeg,image/webp,video/webm,.webm';

export const STEPS = ['type', 'da', 'da-form', 'style'];

// Étapes réellement parcourues : sans DA, sa saisie est sautée
export const stepsFor = (hasDa) => STEPS.filter((s) => hasDa || s !== 'da-form');

// Étape suivante (la dernière reste en place)
export function nextStep(step, { hasDa } = {}) {
  const steps = stepsFor(hasDa);
  return steps[Math.min(steps.indexOf(step) + 1, steps.length - 1)];
}

// Étape précédente (la première reste en place)
export function prevStep(step, { hasDa } = {}) {
  const steps = stepsFor(hasDa);
  return steps[Math.max(steps.indexOf(step) - 1, 0)];
}

// Rang de l'étape et nombre d'étapes du parcours (« Étape 2 sur 4 »)
export function stepPosition(step, { hasDa } = {}) {
  const steps = stepsFor(hasDa);
  return { index: steps.indexOf(step) + 1, total: steps.length };
}

const COLOR_KEYS = ['primary', 'secondary', 'text'];

// Couleurs choisies (« Laisser le style choisir » décoché) : { primary?, secondary?, text? }
export function daThemePatch(da) {
  const colors = da?.colors || {};
  return Object.fromEntries(COLOR_KEYS.filter((k) => colors[k]).map((k) => [k, colors[k]]));
}

// Imports à faire après la création, dans l'ordre, pour les seuls champs remplis
export function daSteps(da) {
  const d = da || {};
  return ['logo', 'background', 'colors', 'font', 'fontBody']
    .filter((k) => (k === 'colors' ? Object.keys(daThemePatch(d)).length > 0 : !!d[k]));
}

// Éléments importés après la création : ce qu'on affiche pendant l'import, et en cas d'échec
export const DA_ITEMS = {
  style: { doing: 'Application du style…', what: 'le style', failed: 'n’a pas pu être appliqué' },
  logo: { doing: 'Import du logo…', what: 'le logo', failed: 'n’a pas pu être importé' },
  background: { doing: 'Import du fond…', what: 'le fond des écrans', failed: 'n’a pas pu être importé' },
  colors: { doing: 'Application des couleurs…', what: 'les couleurs', failed: 'n’ont pas pu être importées' },
  font: { doing: 'Import de la police des titres…', what: 'la police des titres', failed: 'n’a pas pu être importée' },
  fontBody: { doing: 'Import de la police du texte…', what: 'la police du texte', failed: 'n’a pas pu être importée' },
};

const clean = (message) => String(message || 'erreur inconnue').trim().replace(/[.\s]+$/, '');

// Message affiché dans le projet quand des imports ont échoué ; failures : [[clé, message], …]
export function importFailureMessage(failures) {
  if (!failures.length) return '';
  if (failures.length === 1) {
    const [[key, message]] = failures;
    const item = DA_ITEMS[key];
    return `Projet créé, mais ${item.what} ${item.failed} : ${clean(message)}. Tu peux le refaire dans Habillage.`;
  }
  const list = failures.map(([key, message]) => `${DA_ITEMS[key].what} (${clean(message)})`).join(', ');
  return `Projet créé, mais certains éléments n’ont pas pu être importés : ${list}. Tu peux les refaire dans Habillage.`;
}
