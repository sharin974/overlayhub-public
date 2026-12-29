<script setup>
// Assistant « Nouvel overlay complet » : un écran par étape (type → « Tu as ta DA ? » → DA → style).
// Le projet n'est créé qu'à la confirmation du style, une seule fois ; la DA est importée ensuite.
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import {
  session, ui, currentProject, listProjects, createProject, openCreatedProject, leaveProject, setProjectStyle,
  uploadAssetImage, uploadScreenBg, screenBgToAll, updateEvent, uploadThemeFont,
  FONT_ACCEPT,
} from '../api.js';
import { route, go } from '../router.js';
import { isSolo, canCreateProject, wizardLead } from '../edition.js';
import {
  EVENT_TYPES, LOGO_ACCEPT, WIZARD_BG_ACCEPT, stepsFor, nextStep, prevStep, stepPosition, daSteps, daThemePatch, DA_ITEMS, importFailureMessage,
} from '../wizard.js';
import Icon from '../components/Icon.vue';
import KitPreview from '../components/KitPreview.vue';

// ---------- Étapes ----------
const STEP_LABELS = { type: 'Projet', da: 'DA', 'da-form': 'Ta DA', style: 'Style' };
const step = ref('type');
const hasDa = ref(null); // null tant que la question n'a pas eu de réponse
// Tant que la réponse n'est pas « Non », le parcours compte l'étape de la DA
const flow = computed(() => ({ hasDa: hasDa.value !== false }));
const path = computed(() => stepsFor(flow.value.hasDa));
const position = computed(() => stepPosition(step.value, flow.value));

const title = ref(null);
// Changement d'étape : focus sur son titre, et retour en haut de la page
watch(step, async () => {
  await nextTick();
  window.scrollTo({ top: 0 });
  title.value?.focus();
});

function back() {
  if (step.value === 'type') return go({ name: 'home' });
  step.value = prevStep(step.value, { hasDa: !!hasDa.value });
}
const forward = () => { step.value = nextStep(step.value, { hasDa: !!hasDa.value }); };

// ---------- 1. Projet et type ----------
const form = reactive({ name: '', orgId: null, type: '' });
const errors = reactive({ name: '', type: '' });
const orgs = ref([]);
const existing = ref(null); // projets lus à l'ouverture de l'assistant
onMounted(async () => {
  try {
    const data = await listProjects();
    orgs.value = data.orgs;
    existing.value = [...data.perso, ...data.orgs.flatMap((o) => o.projects)];
  } catch { /* « Mes projets » seulement */ }
});
// Solo avec un projet déjà là (adresse #/nouveau tapée ou gardée en signet) : accueil, sans faire remplir
// l'assistant pour un refus à la fin
watch([() => session.user, existing], ([user, list]) => {
  if (list && !canCreateProject(user, list)) go({ name: 'home' }, { replace: true });
});
const readyTypes = EVENT_TYPES.filter((t) => t.ready);
const soonTypes = EVENT_TYPES.filter((t) => !t.ready);
watch(() => form.name, () => { if (form.name.trim()) errors.name = ''; });
watch(() => form.type, () => { errors.type = ''; });

const nameInput = ref(null);
const typeGroup = ref(null);
function submitType() {
  errors.name = form.name.trim() ? '' : 'Donne un nom au projet.';
  errors.type = form.type ? '' : 'Choisis un type d’événement.';
  if (errors.name) return nameInput.value.focus();
  if (errors.type) return typeGroup.value.querySelector('input:not(:disabled)')?.focus();
  forward();
}

// ---------- 2. « Tu as ta DA ? » ----------
function answer(value) {
  hasDa.value = value;
  forward();
}

// ---------- 3. Saisie de la DA ----------
const MB = 1024 * 1024;
const extOf = (file) => (file.name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();
// Champs fichier : formats et poids vérifiés ici (le serveur revérifie à l'envoi)
const FILES = {
  logo: {
    label: 'Logo', accept: LOGO_ACCEPT, exts: ['.png', '.svg', '.webp'], max: 20 * MB,
    hint: 'PNG, SVG ou WebP, 20 Mo au plus. Un fond transparent rend mieux à l’antenne.',
    refused: 'Format accepté : PNG, SVG ou WebP.',
  },
  background: {
    label: 'Fond des écrans', accept: WIZARD_BG_ACCEPT, exts: ['.png', '.jpg', '.jpeg', '.webp', '.webm'], max: 20 * MB,
    hint: 'Image PNG, JPEG ou WebP en 1920 × 1080 (20 Mo au plus), ou vidéo WebM en boucle. Utilisé pour les écrans d’intro, de pause et de fin.',
    refused: 'Format accepté : image PNG, JPEG ou WebP, ou vidéo WebM.',
  },
  font: {
    label: 'Police des titres', accept: FONT_ACCEPT, exts: ['.woff2', '.ttf', '.otf'], max: 5 * MB,
    hint: 'WOFF2, TTF ou OTF, 5 Mo au plus.', refused: 'Format accepté : WOFF2, TTF ou OTF.',
  },
  fontBody: {
    label: 'Police du texte', accept: FONT_ACCEPT, exts: ['.woff2', '.ttf', '.otf'], max: 5 * MB,
    hint: 'WOFF2, TTF ou OTF, 5 Mo au plus.', refused: 'Format accepté : WOFF2, TTF ou OTF.',
  },
};
const isVideo = (file) => extOf(file) === '.webm';

const files = reactive({ logo: null, background: null, font: null, fontBody: null });
const fileErrors = reactive({ logo: '', background: '', font: '', fontBody: '' });
// Vignettes du logo et du fond (image) : adresses locales, libérées quand le fichier change ou à la sortie
const thumbs = reactive({ logo: '', background: '' });
function setThumb(key, file) {
  if (!(key in thumbs)) return;
  if (thumbs[key]) URL.revokeObjectURL(thumbs[key]);
  thumbs[key] = file && !isVideo(file) ? URL.createObjectURL(file) : '';
}

function pickFile(key, e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const f = FILES[key];
  if (!f.exts.includes(extOf(file))) { fileErrors[key] = f.refused; return; }
  if (!(key === 'background' && isVideo(file)) && file.size > f.max) {
    fileErrors[key] = `Fichier trop lourd : ${f.max / MB} Mo au plus.`;
    return;
  }
  fileErrors[key] = '';
  files[key] = file;
  setThumb(key, file);
}
function clearFile(key) {
  files[key] = null;
  fileErrors[key] = '';
  setThumb(key, null);
}
const sizeText = (file) => (file.size >= MB ? `${(file.size / MB).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(file.size / 1024))} ko`);

// Couleurs : « Laisser le style choisir » coché par défaut ; text = saisie du code, recopiée si elle est valide
const HEX = /^#[0-9a-f]{6}$/i;
const COLORS = [
  ['primary', 'Couleur principale', 'EN DIRECT, barres des lower thirds et du quiz, compte à rebours', '#4f46e5'],
  ['secondary', 'Couleur secondaire', 'Halo des écrans d’intro, de pause et de fin', '#f59e0b'],
  ['text', 'Couleur du texte', 'Titres des écrans, quiz, scores', '#ffffff'],
];
const colors = reactive(Object.fromEntries(COLORS.map(([k, , , def]) => [k, { auto: true, value: def, text: def }])));
const colorErrors = reactive({ primary: '', secondary: '', text: '' });
function pickColor(key, value) {
  Object.assign(colors[key], { value, text: value });
  colorErrors[key] = '';
}
function typeColor(key, text) {
  const t = text.trim();
  colors[key].text = t;
  if (HEX.test(t)) { colors[key].value = t.toLowerCase(); colorErrors[key] = ''; }
}

const firstError = ref(null);
function submitDa() {
  for (const [k] of COLORS) {
    const c = colors[k];
    colorErrors[k] = !c.auto && !HEX.test(c.text) ? 'Code attendu : # suivi de 6 chiffres ou lettres de a à f (ex. #1a2b3c).' : '';
  }
  const bad = COLORS.find(([k]) => colorErrors[k]);
  if (bad) return document.getElementById(`color-${bad[0]}-hex`)?.focus();
  forward();
}

// DA à importer : vide si la réponse est « Non » (même si des champs avaient été remplis avant)
const daValue = computed(() => {
  if (!hasDa.value) return {};
  return {
    ...files,
    colors: Object.fromEntries(COLORS.map(([k]) => [k, colors[k].auto ? null : colors[k].value])),
  };
});

// ---------- 4. Style ----------
const STYLE_ORDER = ['mignon', 'corporate', 'gaming'];
const styles = ref([
  { key: 'mignon', label: 'Mignon', description: 'Formes arrondies, pastel, petits rebonds' },
  { key: 'corporate', label: 'Corporate', description: 'Lignes sobres, bleu nuit et or, fondus discrets' },
  { key: 'gaming', label: 'Gaming', description: 'Coupes en biais, néons, animations rapides' },
]);
onMounted(async () => {
  try {
    const res = await fetch('/o/styles/styles.json');
    if (!res.ok) return;
    const data = await res.json();
    styles.value = styles.value.map((s) => ({ ...s, label: data[s.key]?.label || s.label, description: data[s.key]?.description || s.description }));
  } catch { /* libellés par défaut */ }
});
const typeLabel = computed(() => EVENT_TYPES.find((t) => t.key === form.type)?.label || '');

// Style agrandi : <dialog> monté seulement tant qu'il est ouvert (ses trois aperçus sont des pages complètes)
const enlarged = ref(null);
const enlargedStyle = computed(() => styles.value.find((s) => s.key === enlarged.value) || null);
const styleDialog = ref(null);
watch(enlarged, async (key) => {
  if (!key) return;
  await nextTick();
  styleDialog.value?.showModal();
});
const closeStyle = () => styleDialog.value?.close();
// Échap ou « Revenir aux 3 styles » : retour aux cartes (le navigateur rend le focus à la carte ouverte).
// Pendant la création, la boîte reste ouverte.
function onDialogCancel(e) { if (creating.value) e.preventDefault(); }
function onDialogClose() {
  // Chromium ferme quand même la boîte au 2e Échap malgré preventDefault : pendant la création, on la rouvre
  // (progression et erreurs restent visibles)
  if (creating.value && alive) { styleDialog.value?.showModal(); return; }
  enlarged.value = null;
  createError.value = '';
}

// ---------- Création ----------
const created = ref(null); // projet déjà créé : une nouvelle confirmation le réutilise
const creating = ref(false);
const createError = ref('');
const progress = ref(null); // { label, pct? }
let alive = true;

const IMPORTS = {
  logo: (da) => uploadAssetImage('logo', da.logo),
  background: async (da) => {
    await uploadScreenBg('intro', da.background, (pct) => { progress.value = { label: DA_ITEMS.background.doing, pct }; });
    if (!alive) return; // assistant quitté pendant l'envoi : rien de plus sur ce projet
    progress.value = { label: 'Fond appliqué aux 3 écrans…' };
    await screenBgToAll('intro');
  },
  colors: (da) => updateEvent({ theme: daThemePatch(da) }),
  font: (da) => uploadThemeFont('font', da.font),
  fontBody: (da) => uploadThemeFont('fontBody', da.fontBody),
};

async function confirmStyle() {
  if (creating.value || !enlarged.value) return;
  const style = enlarged.value;
  creating.value = true;
  createError.value = '';
  try {
    if (!created.value) {
      progress.value = { label: 'Création du projet…' };
      created.value = await createProject({
        name: form.name.trim(),
        ...(form.orgId !== null ? { orgId: form.orgId } : {}),
        type: form.type,
        style,
      });
    }
  } catch (e) {
    createError.value = `Projet non créé : ${e.message}`;
    creating.value = false;
    progress.value = null;
    return;
  }
  if (!alive) return;

  const project = created.value;
  const failures = [];
  openCreatedProject(project);
  const stillHere = () => alive && currentProject.id === project.id;
  // Projet déjà créé avec un autre style (retour puis nouveau choix) : on change seulement le style
  if (currentProject.style !== style) {
    progress.value = { label: DA_ITEMS.style.doing };
    try { await setProjectStyle(style); } catch (e) { failures.push(['style', e.message]); }
  }
  const da = daValue.value;
  for (const key of daSteps(da)) {
    if (!stillHere()) break;
    progress.value = { label: DA_ITEMS[key].doing };
    try { await IMPORTS[key](da); } catch (e) { failures.push([key, e.message]); }
  }
  if (!alive || route.name !== 'new') return releaseProject(); // page quittée en cours de route
  // Projet perdu pendant les imports (supprimé ailleurs) : l'accueil affiche déjà le message
  if (currentProject.id !== project.id) return go({ name: 'home' }, { replace: true });
  go({ name: 'project', id: project.id, tab: hasDa.value ? 'habillage' : 'regie' }, { replace: true });
  if (failures.length) ui.error = importFailureMessage(failures);
}

// Assistant quitté (« Quitter l'assistant », Précédent…) après l'ouverture du projet créé : l'adresse ne le
// désigne pas, App ne le fermera donc pas (son identifiant de route reste null) ; on le ferme ici (WebSocket,
// état « Connecté », progression d'envoi). Arrivé sur sa page, il reste ouvert.
function releaseProject() {
  const id = created.value?.id;
  if (!id || currentProject.id !== id) return;
  if (route.name === 'project' && route.id === id) return;
  leaveProject();
}

onBeforeUnmount(() => {
  alive = false;
  releaseProject();
  for (const k of Object.keys(thumbs)) setThumb(k, null);
});
</script>

<template>
  <div class="wizard">
    <div class="wizard-top">
      <nav class="wizard-steps" aria-label="Étapes de l’assistant">
        <ol>
          <li v-for="(s, i) in path" :key="s" :class="{ done: i < position.index - 1, current: s === step }"
            :aria-current="s === step ? 'step' : undefined">
            <span class="wizard-dot" aria-hidden="true">
              <Icon v-if="i < position.index - 1" name="check" />
              <template v-else>{{ i + 1 }}</template>
            </span>
            <span class="wizard-step-label">{{ STEP_LABELS[s] }}</span>
          </li>
        </ol>
      </nav>
      <a class="wizard-quit" href="#/">Quitter l’assistant</a>
    </div>

    <!-- 1. Projet et type -->
    <section v-if="step === 'type'" class="wizard-step" aria-labelledby="wizard-title">
      <header class="wizard-head">
        <p class="wizard-count">Étape {{ position.index }} sur {{ position.total }}</p>
        <h1 id="wizard-title" ref="title" tabindex="-1">Nouvel overlay complet</h1>
        <p class="wizard-lead">{{ wizardLead(session.user) }}</p>
      </header>

      <form class="wizard-form" novalidate @submit.prevent="submitType">
        <div class="wizard-fields">
          <div class="field wizard-field">
            <label for="wizard-name">Nom du projet</label>
            <input id="wizard-name" ref="nameInput" v-model="form.name" required maxlength="80" autocomplete="off"
              placeholder="ex. Talk-show du 20 décembre" :aria-invalid="errors.name ? 'true' : undefined"
              :aria-describedby="errors.name ? 'wizard-name-error' : undefined">
            <p v-if="errors.name" id="wizard-name-error" class="field-error">{{ errors.name }}</p>
          </div>
          <div v-if="orgs.length && !isSolo(session.user)" class="field wizard-field">
            <label for="wizard-space">Espace</label>
            <select id="wizard-space" v-model="form.orgId">
              <option :value="null">Mes projets</option>
              <option v-for="o in orgs" :key="o.id" :value="o.id">{{ o.name }}</option>
            </select>
          </div>
        </div>

        <fieldset ref="typeGroup" class="wizard-types" :aria-describedby="errors.type ? 'wizard-type-error' : undefined">
          <legend>Type d’événement</legend>
          <p v-if="errors.type" id="wizard-type-error" class="field-error">{{ errors.type }}</p>
          <div class="type-grid">
            <label v-for="t in readyTypes" :key="t.key" class="type-card" :class="{ selected: form.type === t.key }">
              <input v-model="form.type" type="radio" name="wizard-type" :value="t.key">
              <span class="type-text">
                <strong>{{ t.label }}</strong>
                <span>{{ t.hint }}</span>
              </span>
            </label>
          </div>
          <p class="soon-title">Bientôt disponibles</p>
          <div class="soon-grid">
            <label v-for="t in soonTypes" :key="t.key" class="soon-card">
              <input type="radio" name="wizard-type" :value="t.key" disabled>
              <span>{{ t.label }}</span>
              <span class="soon-tag">Bientôt</span>
            </label>
          </div>
        </fieldset>

        <div class="wizard-actions">
          <button type="button" class="ghost" @click="back"><Icon name="prev" /> Retour</button>
          <button type="submit">Continuer <Icon name="next" /></button>
        </div>
      </form>
    </section>

    <!-- 2. « Tu as ta DA ? » -->
    <section v-else-if="step === 'da'" class="wizard-step" aria-labelledby="wizard-title">
      <header class="wizard-head">
        <p class="wizard-count">Étape {{ position.index }} sur {{ position.total }}</p>
        <h1 id="wizard-title" ref="title" tabindex="-1">Tu as déjà ta DA (logo, fond, couleurs) ?</h1>
        <p class="wizard-lead">La direction artistique de l’événement : ce que tu fournis remplace ce que propose le style.</p>
      </header>
      <div class="da-choice">
        <button type="button" class="choice" :class="{ was: hasDa === true }" @click="answer(true)">
          <strong>Oui</strong>
          <span>J’importe mon logo, mon fond, mes couleurs ou mes polices.</span>
        </button>
        <button type="button" class="choice" :class="{ was: hasDa === false }" @click="answer(false)">
          <strong>Non</strong>
          <span>Le style choisi fournit tout. Tu pourras ajouter ta DA plus tard dans Habillage.</span>
        </button>
      </div>
      <div class="wizard-actions">
        <button type="button" class="ghost" @click="back"><Icon name="prev" /> Retour</button>
      </div>
    </section>

    <!-- 3. Saisie de la DA -->
    <section v-else-if="step === 'da-form'" class="wizard-step" aria-labelledby="wizard-title">
      <header class="wizard-head">
        <p class="wizard-count">Étape {{ position.index }} sur {{ position.total }}</p>
        <h1 id="wizard-title" ref="title" tabindex="-1">Ta DA</h1>
        <p class="wizard-lead">Tout est facultatif : ce que tu laisses vide vient du style choisi à l’étape suivante.</p>
      </header>

      <form class="wizard-form" novalidate @submit.prevent="submitDa">
        <div class="da-group">
          <h2>Logo et fond</h2>
          <div class="da-files">
            <div v-for="key in ['logo', 'background']" :key="key" class="da-file">
              <span :id="`da-${key}-label`" class="da-label">{{ FILES[key].label }}</span>
              <div class="da-file-row">
                <span class="da-thumb" :class="{ empty: !files[key] }" aria-hidden="true">
                  <img v-if="thumbs[key]" :src="thumbs[key]" alt="">
                  <Icon v-else-if="files[key]" name="film" />
                  <Icon v-else name="upload" />
                </span>
                <div class="da-file-info">
                  <template v-if="files[key]">
                    <span class="da-file-name">{{ files[key].name }}</span>
                    <span class="da-file-size mono">{{ isVideo(files[key]) ? 'Vidéo WebM · ' : '' }}{{ sizeText(files[key]) }}</span>
                  </template>
                  <span v-else class="da-file-none">Aucun fichier</span>
                </div>
                <label class="upload ghost small">
                  <span>{{ files[key] ? 'Remplacer' : 'Choisir' }}<span class="sr-only"> : {{ FILES[key].label }}</span></span>
                  <input class="sr-only" type="file" :accept="FILES[key].accept"
                    :aria-describedby="`da-${key}-hint${fileErrors[key] ? ` da-${key}-error` : ''}`" @change="pickFile(key, $event)">
                </label>
                <button v-if="files[key]" type="button" class="ghost icon" :aria-label="`Retirer : ${FILES[key].label}`" @click="clearFile(key)">
                  <Icon name="close" />
                </button>
              </div>
              <p :id="`da-${key}-hint`" class="da-hint">{{ FILES[key].hint }}</p>
              <p v-if="fileErrors[key]" :id="`da-${key}-error`" class="field-error" role="alert">{{ fileErrors[key] }}</p>
            </div>
          </div>
        </div>

        <div class="da-group">
          <h2>Couleurs</h2>
          <div class="da-colors">
            <fieldset v-for="[k, label, where] in COLORS" :key="k" class="da-color">
              <legend>{{ label }}</legend>
              <p class="da-hint">{{ where }}</p>
              <label class="da-check">
                <input v-model="colors[k].auto" type="checkbox"> Laisser le style choisir
              </label>
              <div v-if="!colors[k].auto" class="da-color-pick">
                <input :id="`color-${k}`" type="color" :value="colors[k].value" :aria-label="label" @input="pickColor(k, $event.target.value)">
                <label class="sr-only" :for="`color-${k}-hex`">Code de la {{ label.toLowerCase() }}</label>
                <input :id="`color-${k}-hex`" class="mono da-hex" :value="colors[k].text" maxlength="7" spellcheck="false" autocomplete="off"
                  :aria-invalid="colorErrors[k] ? 'true' : undefined" :aria-describedby="colorErrors[k] ? `color-${k}-error` : undefined"
                  @input="typeColor(k, $event.target.value)">
              </div>
              <p v-if="colorErrors[k]" :id="`color-${k}-error`" class="field-error">{{ colorErrors[k] }}</p>
            </fieldset>
          </div>
        </div>

        <div class="da-group">
          <h2>Polices</h2>
          <div class="da-files">
            <div v-for="key in ['font', 'fontBody']" :key="key" class="da-file">
              <span class="da-label">{{ FILES[key].label }}</span>
              <div class="da-file-row">
                <span class="da-thumb" :class="{ empty: !files[key] }" aria-hidden="true"><Icon name="font" /></span>
                <div class="da-file-info">
                  <template v-if="files[key]">
                    <span class="da-file-name">{{ files[key].name }}</span>
                    <span class="da-file-size mono">{{ sizeText(files[key]) }}</span>
                  </template>
                  <span v-else class="da-file-none">Police du style</span>
                </div>
                <label class="upload ghost small">
                  <span>{{ files[key] ? 'Remplacer' : 'Choisir' }}<span class="sr-only"> : {{ FILES[key].label }}</span></span>
                  <input class="sr-only" type="file" :accept="FILES[key].accept"
                    :aria-describedby="`da-${key}-hint${fileErrors[key] ? ` da-${key}-error` : ''}`" @change="pickFile(key, $event)">
                </label>
                <button v-if="files[key]" type="button" class="ghost icon" :aria-label="`Retirer : ${FILES[key].label}`" @click="clearFile(key)">
                  <Icon name="close" />
                </button>
              </div>
              <p :id="`da-${key}-hint`" class="da-hint">{{ FILES[key].hint }}</p>
              <p v-if="fileErrors[key]" :id="`da-${key}-error`" class="field-error" role="alert">{{ fileErrors[key] }}</p>
            </div>
          </div>
        </div>

        <div class="wizard-actions">
          <button type="button" class="ghost" @click="back"><Icon name="prev" /> Retour</button>
          <button type="submit">Continuer <Icon name="next" /></button>
        </div>
      </form>
    </section>

    <!-- 4. Style -->
    <section v-else-if="step === 'style'" class="wizard-step" aria-labelledby="wizard-title">
      <header class="wizard-head">
        <p class="wizard-count">Étape {{ position.index }} sur {{ position.total }}</p>
        <h1 id="wizard-title" ref="title" tabindex="-1">Choisis un style</h1>
        <p class="wizard-lead">
          Chaque aperçu montre le style avec ses propres couleurs et des contenus d’exemple ({{ typeLabel }}), pour voir où se place chaque élément.
          <template v-if="hasDa">Ta DA s’applique une fois le style confirmé.</template>
        </p>
      </header>

      <ul class="style-grid">
        <li v-for="s in styles" :key="s.key" class="style-card">
          <KitPreview page="main" :style="s.key" :type="form.type" :label="`Aperçu du style ${s.label} à l’antenne`" />
          <div class="style-body">
            <h2>{{ s.label }}</h2>
            <p>{{ s.description }}</p>
          </div>
          <button type="button" class="ghost small style-open" aria-haspopup="dialog" @click="enlarged = s.key">
            Voir en grand<span class="sr-only"> : style {{ s.label }}</span>
          </button>
        </li>
      </ul>

      <div class="wizard-actions">
        <button type="button" class="ghost" @click="back"><Icon name="prev" /> Retour</button>
      </div>

      <dialog v-if="enlargedStyle" ref="styleDialog" class="dialog style-dialog" aria-labelledby="style-dialog-title"
        @cancel="onDialogCancel" @close="onDialogClose">
        <div class="dialog-head">
          <div>
            <h2 id="style-dialog-title">Style {{ enlargedStyle.label }}</h2>
            <p class="muted">{{ enlargedStyle.description }}</p>
          </div>
          <button type="button" class="ghost icon" aria-label="Revenir aux 3 styles" :disabled="creating" @click="closeStyle"><Icon name="close" /></button>
        </div>

        <div class="style-shots">
          <figure class="shot-main">
            <KitPreview page="main" :style="enlargedStyle.key" :type="form.type" :label="`Style ${enlargedStyle.label} à l’antenne`" />
            <figcaption>À l’antenne</figcaption>
          </figure>
          <figure>
            <KitPreview page="intro" :style="enlargedStyle.key" :type="form.type" :label="`Style ${enlargedStyle.label}, écran d’intro`" />
            <figcaption>Écran d’intro</figcaption>
          </figure>
          <figure>
            <KitPreview page="end" :style="enlargedStyle.key" :type="form.type" :label="`Style ${enlargedStyle.label}, écran de fin`" />
            <figcaption>Écran de fin</figcaption>
          </figure>
        </div>

        <div v-if="creating && progress" class="create-progress">
          <span aria-hidden="true">{{ progress.label }}<template v-if="progress.pct !== undefined"> {{ progress.pct }} %</template></span>
          <span class="sr-only" role="status">{{ progress.label }}</span>
          <progress v-if="progress.pct !== undefined" max="100" :value="progress.pct" aria-label="Envoi du fond"></progress>
        </div>
        <p v-if="createError" class="field-error" role="alert">{{ createError }}</p>

        <div class="dialog-actions">
          <button type="button" class="ghost" :disabled="creating" @click="closeStyle">Revenir aux 3 styles</button>
          <button type="button" :disabled="creating" @click="confirmStyle"><Icon name="check" /> Confirmer ce style</button>
        </div>
      </dialog>
    </section>
  </div>
</template>

<style scoped>
.wizard { display: grid; gap: 20px; max-width: 980px; margin: 0 auto; }

/* Fil des étapes */
.wizard-top { display: flex; align-items: center; gap: 12px 24px; flex-wrap: wrap; }
.wizard-steps { flex: 1 1 320px; }
.wizard-steps ol { display: flex; align-items: center; gap: 8px; list-style: none; margin: 0; padding: 0; }
.wizard-steps li { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 14px; }
.wizard-steps li + li::before { content: ''; width: 28px; height: 2px; border-radius: 1px; background: var(--line-strong); }
.wizard-steps li.done + li::before, .wizard-steps li.done::before { background: var(--accent); }
.wizard-dot {
  display: grid; place-items: center; width: 28px; height: 28px; flex: none; border-radius: 50%;
  border: 2px solid var(--line-strong); font-weight: 700; font-size: 13px; color: var(--muted);
}
.wizard-dot .icon-svg { width: 16px; height: 16px; }
li.done .wizard-dot { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
li.current .wizard-dot { border-color: var(--accent); color: var(--accent); }
li.current { color: var(--text); font-weight: 600; }
.wizard-quit { display: inline-flex; align-items: center; min-height: 44px; font-size: 14px; margin-left: auto; }

/* Écran d'une étape */
.wizard-step { display: grid; gap: 24px; }
.wizard-head { display: grid; gap: 6px; }
.wizard-head h1 { font-size: 26px; letter-spacing: -.01em; }
.wizard-head h1:focus { outline: none; }
.wizard-head h1:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.wizard-count { margin: 0; font-size: 13px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--accent); }
.wizard-lead { margin: 0; color: var(--muted); max-width: 68ch; }
.wizard-form { display: grid; gap: 24px; }
.wizard-fields { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 16px; }
.wizard-fields:has(> :only-child) { grid-template-columns: minmax(0, 1fr); max-width: 560px; }
.wizard-field label { font-size: 14px; font-weight: 600; color: var(--text); }
.wizard-field input, .wizard-field select { min-height: 44px; }
.field-error { margin: 0; color: var(--warn); font-size: 14px; font-weight: 600; }
.wizard-actions {
  display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap;
  padding-top: 16px; border-top: 1px solid var(--line);
}

/* Types d'événement */
.wizard-types { display: grid; gap: 12px; margin: 0; padding: 0; border: 0; min-width: 0; }
.wizard-types legend { padding: 0; margin-bottom: 12px; font-size: 14px; font-weight: 600; }
.type-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr)); gap: 12px; }
.type-card {
  display: flex; align-items: flex-start; gap: 12px; padding: 16px; cursor: pointer;
  background: var(--surface); border: 2px solid var(--line); border-radius: 12px;
  transition: border-color .15s ease-out, background-color .15s ease-out;
}
.type-card:hover { border-color: var(--line-strong); }
.type-card.selected { border-color: var(--accent); background: var(--accent-soft); }
.type-card:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.type-card input, .soon-card input { width: 20px; height: 20px; margin: 2px 0 0; flex: none; accent-color: var(--accent); }
.type-text { display: grid; gap: 4px; }
.type-text strong { font-size: 17px; }
.type-text span { font-size: 14px; color: var(--muted); }
.soon-title { margin: 8px 0 0; font-size: 13px; font-weight: 600; color: var(--muted); }
.soon-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr)); gap: 8px; }
.soon-card {
  display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 8px 12px;
  border: 1px dashed var(--line-strong); border-radius: 8px; color: var(--muted); font-size: 14px; cursor: not-allowed;
}
.soon-card input { margin: 0; }
.soon-tag {
  margin-left: auto; font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px;
  background: var(--surface-2); color: var(--muted);
}

/* « Tu as ta DA ? » */
.da-choice { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 16px; }
button.choice {
  flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: 8px; min-height: 140px; padding: 24px;
  background: var(--surface); color: var(--text); border: 2px solid var(--line-strong); border-radius: 12px; text-align: left;
  transition: border-color .15s ease-out, background-color .15s ease-out;
}
button.choice:hover:not(:disabled) { opacity: 1; border-color: var(--accent); background: var(--accent-soft); }
button.choice.was { border-color: var(--accent); }
.choice strong { font-size: 24px; }
.choice span { color: var(--muted); font-weight: 400; }

/* Saisie de la DA */
.da-group { display: grid; gap: 12px; padding: 20px; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; }
.da-group h2 { font-size: 16px; }
.da-files { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: 20px; }
.da-file { display: grid; gap: 6px; align-content: start; }
.da-label { font-size: 14px; font-weight: 600; }
.da-file-row { display: flex; align-items: center; gap: 12px; }
.da-thumb {
  display: grid; place-items: center; width: 72px; height: 48px; flex: none; overflow: hidden;
  border-radius: 8px; border: 1px solid var(--line); color: var(--muted);
  background: repeating-conic-gradient(var(--surface-2) 0 25%, var(--surface) 0 50%) 0 0 / 12px 12px;
}
.da-thumb.empty { background: var(--surface-2); border-style: dashed; border-color: var(--line-strong); }
.da-thumb img { width: 100%; height: 100%; object-fit: contain; }
.da-file-info { display: grid; flex: 1; min-width: 0; }
.da-file-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.da-file-size, .da-file-none { font-size: 13px; color: var(--muted); }
.da-hint { margin: 0; font-size: 13px; color: var(--muted); }
.da-colors { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 16px; }
.da-color { display: grid; gap: 8px; align-content: start; margin: 0; padding: 12px 14px; border: 1px solid var(--line); border-radius: 8px; min-width: 0; }
.da-color legend { padding: 0 4px; font-size: 14px; font-weight: 600; }
.da-check { display: flex; align-items: center; gap: 8px; min-height: 32px; font-size: 14px; cursor: pointer; }
.da-check input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); }
.da-color-pick { display: flex; align-items: center; gap: 8px; }
.da-color-pick input[type="color"] { width: 48px; height: 40px; padding: 0; border: 1px solid var(--line-strong); border-radius: 8px; background: none; cursor: pointer; }
.da-hex { width: 110px; text-transform: lowercase; }

/* Styles */
.style-grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr)); gap: 16px; }
.style-card {
  position: relative; display: grid; grid-template-rows: auto 1fr auto; gap: 12px; padding: 12px;
  background: var(--surface); border: 2px solid var(--line); border-radius: 12px;
  transition: border-color .15s ease-out, transform .15s ease-out;
}
.style-card:hover { border-color: var(--accent); }
.style-body { display: grid; gap: 4px; padding: 0 4px; }
.style-body h2 { font-size: 17px; }
.style-body p { margin: 0; font-size: 14px; color: var(--muted); }
/* Le bouton couvre toute la carte : un clic n'importe où l'agrandit */
.style-open { justify-self: start; margin: 0 4px 4px; }
.style-open::after { content: ''; position: absolute; inset: 0; border-radius: 10px; }
.style-open:focus-visible { outline: 2px solid var(--accent); }

/* Style agrandi */
.style-dialog { width: min(1120px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow: auto; display: grid; gap: 16px; }
.style-dialog:not([open]) { display: none; }
.style-dialog .muted { margin-top: 4px; }
.style-shots { display: grid; grid-template-columns: 2fr 1fr; grid-template-rows: auto auto; gap: 12px; }
.style-shots figure { margin: 0; display: grid; gap: 6px; align-content: start; }
.style-shots .shot-main { grid-row: span 2; }
.style-shots figcaption { font-size: 13px; color: var(--muted); }
/* Boutons toujours visibles, même quand les aperçus dépassent la hauteur de l'écran */
.style-dialog .dialog-actions {
  position: sticky; bottom: -20px; margin: 0 -20px -20px; padding: 12px 20px 20px;
  background: var(--surface); border-top: 1px solid var(--line);
}
.create-progress { display: flex; align-items: center; gap: 12px; font-weight: 600; }
.create-progress progress { flex: 1; height: 8px; accent-color: var(--accent); }

@media (max-width: 720px) {
  .wizard-fields { grid-template-columns: minmax(0, 1fr); }
  .wizard-head h1 { font-size: 22px; }
  /* Libellés des autres étapes masqués à l'écran seulement (toujours lus par les lecteurs d'écran) */
  li:not(.current) .wizard-step-label {
    position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
  }
  .style-shots { grid-template-columns: minmax(0, 1fr); }
  .style-shots .shot-main { grid-row: auto; }
  .da-group { padding: 16px; }
  /* Nom du fichier lisible : les boutons passent à la ligne */
  .da-file-row { flex-wrap: wrap; }
  .da-file-info { flex-basis: 150px; }
}
/* Tactile : cibles de 44 px (après les règles de base ci-dessus, de même poids) */
@media (max-width: 600px), (pointer: coarse) {
  .da-check { min-height: 44px; }
  .da-color-pick input[type="color"] { height: 44px; }
}
</style>
