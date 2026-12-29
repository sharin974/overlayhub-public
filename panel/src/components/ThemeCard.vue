<script setup>
// Nom du projet, style du kit, thème (couleurs, polices, polices de la DA) appliqués à tous les overlays
import { computed, onMounted, reactive, ref, watch } from 'vue';
import {
  live, run, busy, updateEvent, loadDemo, removeDemo, setTheme, currentProject, listMedia,
  setProjectStyle, resetThemeToStyle, uploadThemeFont, deleteThemeFont, FONT_ACCEPT,
} from '../api.js';
import FilePick from './FilePick.vue';

// ---------- Style du kit ----------
// Libellés lus dans /o/styles/styles.json (servi avec les overlays) ; Classique en dernier
const KIT_ORDER = ['mignon', 'corporate', 'gaming'];
const styleLabels = ref({ mignon: 'Mignon', corporate: 'Corporate', gaming: 'Gaming' });
const styleOptions = computed(() => [...KIT_ORDER.map((k) => [k, styleLabels.value[k] || k]), ['classique', 'Classique']]);
const styleName = (k) => styleOptions.value.find(([v]) => v === k)?.[1] || k;
onMounted(async () => {
  try {
    const res = await fetch('/o/styles/styles.json');
    if (!res.ok) return;
    const data = await res.json();
    styleLabels.value = Object.fromEntries(KIT_ORDER.map((k) => [k, data[k]?.label || styleLabels.value[k]]));
  } catch { /* libellés par défaut */ }
});

async function changeStyle(e) {
  const select = e.target;
  const style = select.value;
  const ok = confirm(`Passer au style « ${styleName(style)} » ?\n\nLes positions réglées aux curseurs repartent de zéro. `
    + 'Les couleurs et polices que tu as choisies restent.');
  if (!ok) { select.value = currentProject.style; return; }
  const done = await run(async () => { await setProjectStyle(style); return true; }, 'project:style');
  // Échec : la liste revient au style enregistré (sinon elle afficherait un style qui n'est pas appliqué)
  if (!done) select.value = currentProject.style;
}

function resetToStyle() {
  if (!confirm(`Revenir aux couleurs et polices du style « ${styleName(currentProject.style)} » ?\n\n`
    + 'Les couleurs et polices choisies pour ce projet sont abandonnées, polices de DA envoyées comprises.')) return;
  run(resetThemeToStyle, 'theme:reset');
}

// ---------- Polices de la DA ----------
// [emplacement, réglage du thème, libellé]
const FONT_SLOTS = [['font', 'fontUrl', 'Titres'], ['fontBody', 'fontBodyUrl', 'Texte']];
// Nom d'origine des fichiers de police, par adresse (lu dans les fichiers du projet)
const fontNames = reactive({});
const fontName = (url) => fontNames[url] || decodeURIComponent(url.split('/').pop());
watch(() => FONT_SLOTS.map(([, k]) => live.event?.theme?.[k]).filter(Boolean), async (urls) => {
  if (!urls.some((u) => !fontNames[u])) return;
  try {
    const { files } = await listMedia();
    for (const f of files) fontNames[f.url] = f.name;
  } catch { /* nom du fichier sur le serveur à la place */ }
}, { immediate: true });

function uploadFont(slot, setting, file) {
  run(async () => {
    const { theme } = await uploadThemeFont(slot, file);
    if (theme?.[setting]) fontNames[theme[setting]] = file.name;
  }, `font:${slot}`);
}
function removeFont(slot, url, label) {
  if (confirm(`Retirer la police de DA des ${label.toLowerCase()} « ${fontName(url)} » ?`)) run(() => deleteThemeFont(slot), `font:${slot}`);
}

// [clé, nom, où elle s'applique]
const COLORS = [
  ['primary', 'Couleur principale', 'EN DIRECT, barres des lower thirds et du quiz, titre des scores, compte à rebours'],
  ['secondary', 'Couleur secondaire', 'Halo en bas à droite des écrans intro / pause / fin'],
  ['bg', 'Fond des écrans', 'Intro / pause / fin, quand il n’y a pas d’image ou de vidéo'],
  ['text', 'Texte des écrans', 'Titres des écrans, quiz, scores'],
  ['panel', 'Cadre logo / partenaires', 'Aussi : carrousel et bandeau des partenaires'],
  ['panelText', 'Texte du cadre logo / partenaires', 'Séparateur, titre des partenaires'],
  ['countdown', 'Cases du compte à rebours', 'Écrans intro / pause / fin'],
  ['countdownText', 'Chiffres du compte à rebours', 'Écrans intro / pause / fin'],
  ['win', 'Gagné / bonne réponse', 'Manche gagnée, bonne réponse du quiz'],
  ['lose', 'Perdu', 'Manche perdue'],
  ['highlight', 'Mise en avant', '« VS » des scores et de l’intro, victoire sur l’écran de fin'],
];

// Palettes prêtes à l'emploi : couleurs + polices + style d'un clic (tout reste modifiable ensuite)
const PRESETS = {
  neon: {
    style: 'neon', glow: 60, font: 'Orbitron', fontBody: 'Rajdhani',
    primary: '#ff2d8a', secondary: '#2ee6d6', bg: '#070a12', text: '#eef2ff',
    panel: '#0b1120', panelText: '#e6ecff', countdown: '#0b1120', countdownText: '#2ee6d6',
    win: '#2ee6a0', lose: '#ff2d8a', highlight: '#ffc53d',
  },
  classic: {
    style: 'classic', glow: 60, font: '', fontBody: '',
    primary: '#e5484d', secondary: '#3b82f6', bg: '#0f1218', text: '#ffffff',
    panel: '#ffffff', panelText: '#111318', countdown: '#ffffff', countdownText: '#111318',
    win: '#30a46c', lose: '#e5484d', highlight: '#ffc53d',
  },
};
function applyPreset(key) {
  const name = key === 'neon' ? 'Néon arcade' : 'Classique';
  if (confirm(`Remplacer les couleurs et les polices par la palette « ${name} » ?`)) setTheme(PRESETS[key], `Palette ${name}`);
}
const theme = computed(() => live.event?.theme || {});
const colorName = Object.fromEntries(COLORS.map(([k, l]) => [k, l]));
</script>

<template>
  <article v-if="live.event" class="card wide">
    <div class="card-head"><h2>Projet et thème</h2></div>
    <label class="row">Nom
      <input class="grow" :value="live.event.name" maxlength="80" @change="run(() => updateEvent({ name: $event.target.value }), 'event:name')">
    </label>
    <fieldset class="settings">
      <legend>Style du kit</legend>
      <div class="row wrap">
        <label>Style
          <select :value="currentProject.style" :disabled="busy('project:style')" @change="changeStyle">
            <option v-for="[k, l] in styleOptions" :key="k" :value="k">{{ l }}</option>
          </select>
        </label>
        <button type="button" class="ghost push" :disabled="busy('theme:reset')" @click="resetToStyle">Revenir aux couleurs et polices du style</button>
      </div>
      <p class="muted small-note">Changer de style garde les adresses vMix et la clé Companion. Les positions réglées repartent de zéro.</p>
    </fieldset>
    <fieldset class="settings">
      <legend>Police de DA</legend>
      <div v-for="[slot, setting, label] in FONT_SLOTS" :key="slot" class="row wrap font-slot">
        <strong class="font-slot-name">{{ label }}</strong>
        <span class="grow" :class="{ muted: !theme[setting] }">{{ theme[setting] ? fontName(theme[setting]) : 'Police du style' }}</span>
        <FilePick :accept="FONT_ACCEPT" small :disabled="busy(`font:${slot}`)" @pick="uploadFont(slot, setting, $event)">{{ theme[setting] ? 'Remplacer' : 'Envoyer une police' }}<span class="sr-only"> ({{ label.toLowerCase() }})</span></FilePick>
        <button v-if="theme[setting]" type="button" class="ghost small" :disabled="busy(`font:${slot}`)"
          :aria-label="`Retirer la police des ${label.toLowerCase()}`" @click="removeFont(slot, theme[setting], label)">Retirer</button>
      </div>
      <p class="muted small-note">WOFF2, TTF ou OTF. La police envoyée remplace celle du style sur toutes les sorties.</p>
    </fieldset>
    <span class="live-note" style="justify-self: start">Thème appliqué en direct sur toutes les sorties vMix (bouton « Annuler » en haut de page)</span>
    <div class="row wrap">
      <label>Rendu
        <select :value="theme.style" @change="setTheme({ style: $event.target.value }, 'Rendu')">
          <option value="classic">Classique</option>
          <option value="neon">Néon arcade (halos, fond animé)</option>
        </select>
      </label>
      <span class="muted grow"></span>
      <button class="ghost small" :disabled="busy('set:Palette Néon arcade')" @click="applyPreset('neon')">Palette Néon arcade</button>
      <button class="ghost small" :disabled="busy('set:Palette Classique')" @click="applyPreset('classic')">Palette classique</button>
    </div>
    <div class="row wrap">
      <label>Animations continues
        <select :value="theme.motion || 'full'" @change="setTheme({ motion: $event.target.value }, 'Animations')">
          <option value="full">Complètes</option>
          <option value="reduced">Réduites (fond néon allégé)</option>
          <option value="none">Aucune (seulement entrées / sorties)</option>
        </select>
      </label>
      <label>Marges de sécurité
        <select :value="theme.safe || 'stream'" @change="setTheme({ safe: $event.target.value }, 'Marges de sécurité')">
          <option value="stream">Stream web (48 / 40 px)</option>
          <option value="tv">Écran TV ou de salle (zone titre 96 / 54 px)</option>
        </select>
      </label>
    </div>
    <p class="muted small-note">Animations : « Réduites » ou « Aucune » allège la charge du PC vMix (plusieurs inputs navigateur tournent en permanence, même hors programme).</p>
    <label v-if="theme.style === 'neon'" class="range-row">Halos
      <input type="range" min="0" max="100" step="5" :value="theme.glow" @change="setTheme({ glow: Number($event.target.value) }, 'Halos')">
      <span>{{ theme.glow }} %</span>
    </label>
    <div class="colors">
      <label v-for="[k, l, hint] in COLORS" :key="k" class="color">
        <input type="color" :value="theme[k]" @change="setTheme({ [k]: $event.target.value }, colorName[k])">
        <span><strong>{{ l }}</strong><small class="muted">{{ hint }}</small></span>
      </label>
    </div>
    <div class="row wrap">
      <span class="muted grow">Exemples (logo, 4 partenaires, lower thirds, questions, 2 équipes) pour voir le rendu — rien n’est affiché à l’antenne.</span>
      <button v-if="!live.event.demo" class="ghost" :disabled="busy('demo')" @click="run(loadDemo, 'demo')">Charger les exemples</button>
      <button v-else class="ghost danger" :disabled="busy('demo')" @click="run(removeDemo, 'demo')">Retirer les exemples</button>
    </div>
    <label class="row">Police des titres
      <input class="grow" :value="theme.font" list="theme-fonts" placeholder="(police système) — ex. Orbitron, déclarée dans overlays/fonts/fonts.css" maxlength="80" @change="setTheme({ font: $event.target.value }, 'Police des titres')">
    </label>
    <label class="row">Police du texte
      <input class="grow" :value="theme.fontBody" list="theme-fonts" placeholder="(comme les titres) — ex. Rajdhani" maxlength="80" @change="setTheme({ fontBody: $event.target.value }, 'Police du texte')">
    </label>
    <datalist id="theme-fonts"><option value="Orbitron"></option><option value="Rajdhani"></option></datalist>
    <p class="muted small-note">Couleurs des équipes : section Équipes. Titre sur deux lignes en deux couleurs : « QUIZ|BATTLE ».</p>
  </article>
</template>
