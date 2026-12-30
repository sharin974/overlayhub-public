// Onglet Beta, thème par IA (sans navigateur, testé sous Node)
import { reactive } from 'vue';

const TABS = [['regie', 'Régie'], ['habillage', 'Habillage'], ['medias', 'Médias'], ['sorties', 'Sorties'], ['pilotage', 'Pilotage']];

// Onglets d'un projet : « Beta » seulement si le serveur annonce aiBeta sur le compte
export const projectTabs = (user) => (user?.aiBeta ? [...TABS, ['beta', 'Beta']] : TABS);

const COLORS = [
  ['primary', 'Couleur principale'], ['secondary', 'Couleur secondaire'], ['bg', 'Fond des écrans'],
  ['text', 'Texte des écrans'], ['panel', 'Cadre logo / partenaires'], ['panelText', 'Texte du cadre'],
  ['highlight', 'Mise en avant'],
];
const FONTS = [['font', 'Police des titres'], ['fontBody', 'Police du texte']];
export const BACKGROUNDS = [['intro', 'Fond de début'], ['pause', 'Fond de pause'], ['end', 'Fond de fin']];

// Lignes de l'aperçu : [clé, libellé, valeur], seulement pour les clés gardées par le serveur
const rows = (list, theme) => list.filter(([k]) => theme[k]).map(([k, label]) => [k, label, theme[k]]);
export const previewColors = (theme) => rows(COLORS, theme);
export const previewFonts = (theme) => rows(FONTS, theme);

// Génération des fonds avec Magnific
export const ACTIVE_STEPS = ['images', 'video', 'convert'];
const STEPS = {
  images: 'Création des images', video: 'Création de la vidéo', convert: 'Conversion de la vidéo',
  ready: 'Fonds prêts : à appliquer', applied: 'Fonds et thème appliqués', failed: 'La génération a échoué',
};
export const stepLabel = (run) => (run.step === 'images'
  ? `${STEPS.images} (${Object.keys(run.images).length} sur ${BACKGROUNDS.length} reçues)`
  : STEPS[run.step] || run.step);
export const hasMagnificKey = (keys) => !!keys?.some((k) => k.provider === 'magnific' && !k.unreadable);
// Une génération en cours ou prête bloque une nouvelle (409 du serveur)
export const canStart = (preview, draft, run) => !!(preview && draft)
  && !ACTIVE_STEPS.includes(run?.step) && run?.step !== 'ready';
// Abandon : tout membre si la génération n'engage plus de crédit (conversion comprise : worker arrêté),
// l'auteur seul pendant la création des images et de la vidéo
export const canAbandon = (run, userId) => ['convert', 'ready', 'failed'].includes(run?.step)
  || (ACTIVE_STEPS.includes(run?.step) && run.userId === userId);
// Mention sur la génération d'un autre membre ('' pour la sienne)
export const otherMemberNote = (run, userId) => {
  if (!run || run.userId === userId) return '';
  return canAbandon(run, userId)
    ? 'Génération lancée par un autre membre : vous pouvez l’abandonner, pas l’appliquer.'
    : 'Génération lancée par un autre membre du projet (lecture seule).';
};
// Champs modifiables avant de générer, remplis depuis l'aperçu
export const draftFrom = (preview) => ({
  backgrounds: Object.fromEntries(BACKGROUNDS.map(([k]) => [k, preview.backgrounds[k] || ''])),
  videoPrompt: preview.videoPrompt || '',
});

// Saisie de l'onglet, par projet : gardée en changeant d'onglet, perdue au rechargement
const states = new Map();
export function betaState(projectId) {
  if (!states.has(projectId)) {
    states.set(projectId, reactive({ pitch: '', mood: '', prompt: '', answer: '', preview: null, draft: null, error: '', applied: false }));
  }
  return states.get(projectId);
}
export const clearBetaStates = () => states.clear(); // déconnexion

// Thème à envoyer : une police importée depuis l'aperçu n'est pas remplacée
export const applicableTheme = (theme, current) => Object.fromEntries(
  Object.entries(theme).filter(([k]) => !((k === 'font' || k === 'fontBody') && current?.[`${k}Url`])),
);
