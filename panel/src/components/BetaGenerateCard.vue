<script setup>
// Fonds générés par Magnific : descriptions de l'aperçu, avancement, aperçu, puis « Appliquer »
import { computed, onMounted, ref, watch } from 'vue';
import {
  currentProject, live, session, ui, run, busy, listAiKeys, aiCurrentRun, aiStartRun, aiApplyRun, aiDeleteRun,
} from '../api.js';
import {
  BACKGROUNDS, stepLabel, hasMagnificKey, canStart, canAbandon, otherMemberNote, betaState,
} from '../beta.js';

const s = betaState(currentProject.id);
const current = ref(null); // génération du projet
const keys = ref(null);
const error = ref('');      // dernière action (générer, appliquer, abandonner)
const loadError = ref('');  // relecture de la génération
const keysError = ref('');
const useTheme = ref(true);
const useBackgrounds = ref(true);

const mine = computed(() => current.value?.userId === session.user?.id);
const startable = computed(() => canStart(s.preview, s.draft, current.value));
const abandonable = computed(() => canAbandon(current.value, session.user?.id));
const note = computed(() => otherMemberNote(current.value, session.user?.id));
const images = computed(() => BACKGROUNDS.filter(([k]) => current.value?.images[k]));
watch(() => current.value?.id, () => { useTheme.value = true; useBackgrounds.value = true; });

// Relectures en fond : sans run(), qui effacerait le bandeau d'erreur global
let seq = 0; // une réponse plus ancienne n'écrase pas une plus récente
async function load() {
  const n = ++seq;
  try {
    const result = await aiCurrentRun();
    if (n !== seq) return;
    current.value = result.run;
    loadError.value = '';
  } catch (e) {
    if (n === seq && !e.lost) loadError.value = e.message;
  }
}
onMounted(async () => {
  load();
  try {
    keys.value = await listAiKeys();
  } catch (e) {
    keysError.value = e.message;
  }
});
watch(() => live.aiRun, load);
watch(() => live.connected, (connected) => { if (connected) load(); }); // annonces manquées pendant une coupure

async function send(call) {
  error.value = '';
  const result = await run(call, 'ai:run', (message) => { error.value = message; });
  if (!result) return false;
  current.value = result.run;
  load(); // l'avancée a pu dépasser la réponse ; écarte aussi les relectures parties avant
  return true;
}
const start = () => send(() => aiStartRun({ theme: s.preview.theme, ...s.draft }));
async function apply() {
  const patch = { theme: useTheme.value, backgrounds: useBackgrounds.value };
  // Un « Annuler » plus ancien remettrait des valeurs d'avant la génération
  if (await send(() => aiApplyRun(current.value.id, patch)) && patch.theme) ui.lastChange = null;
}
function abandon() {
  const { id } = current.value;
  if (!confirm('Abandonner cette génération ? Les crédits déjà consommés ne sont pas rendus.')) return;
  send(() => aiDeleteRun(id));
}
</script>

<template>
  <!-- Toujours monté : la première avancée est annoncée -->
  <p class="sr-only" role="status">{{ current ? stepLabel(current) : '' }}</p>
  <article v-if="current || (s.preview && s.draft) || loadError || keysError" class="card wide" aria-labelledby="ai-generate">
    <div class="card-head"><h2 id="ai-generate">Générer les fonds avec Magnific</h2></div>

    <template v-if="startable">
      <label v-for="[k, label] in BACKGROUNDS" :key="k" class="field">{{ label }}
        <textarea v-model="s.draft.backgrounds[k]" rows="3" maxlength="1000"></textarea>
      </label>
      <label class="field">Mouvement de la vidéo de début
        <textarea v-model="s.draft.videoPrompt" rows="2" maxlength="1000"></textarea>
      </label>
      <p class="report-warn">Chaque génération consomme des crédits de votre compte Magnific</p>
      <p v-if="keys && !hasMagnificKey(keys)" class="muted">
        Aucune clé Magnific utilisable : ajoutez-la dans <a href="#/compte">Mon compte</a>.
      </p>
      <div class="row wrap">
        <button type="button" :disabled="!hasMagnificKey(keys) || busy('ai:run')" @click="start">Générer les fonds avec Magnific</button>
      </div>
    </template>

    <p v-if="note" class="muted">{{ note }}</p>
    <p v-if="current">{{ stepLabel(current) }}</p>
    <p v-if="current?.error" class="error" role="alert">{{ current.error }}</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="loadError" class="error" role="alert">{{ loadError }}</p>
    <p v-if="keysError" class="error" role="alert">{{ keysError }}</p>

    <div v-if="current && (images.length || current.video)" class="generated">
      <figure v-for="[k, label] in images" :key="k">
        <img :src="current.images[k]" :alt="current.input.backgrounds[k]">
        <figcaption class="muted">{{ label }}</figcaption>
      </figure>
      <figure v-if="current.video">
        <video :src="current.video" controls loop muted playsinline aria-label="Boucle vidéo du fond de début"></video>
        <figcaption class="muted">Boucle vidéo (début)</figcaption>
      </figure>
    </div>

    <template v-if="current?.step === 'ready' && mine">
      <div class="row wrap">
        <label class="check"><input v-model="useTheme" type="checkbox"> Thème</label>
        <label class="check"><input v-model="useBackgrounds" type="checkbox"> Fonds</label>
        <button type="button" :disabled="!(useTheme || useBackgrounds) || busy('ai:run')" @click="apply">Appliquer</button>
        <span class="live-note">Appliqué en direct sur toutes les sorties vMix, sans « Annuler »</span>
      </div>
    </template>
    <div v-if="abandonable" class="row wrap">
      <button type="button" class="ghost danger" :disabled="busy('ai:run')" @click="abandon">Abandonner</button>
    </div>
  </article>
</template>
