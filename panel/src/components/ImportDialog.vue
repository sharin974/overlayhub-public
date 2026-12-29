<script setup>
// Importer un fichier .ohub, ou Restaurer une archive (prop « archive »). Version solo avec un projet : le
// remplacement est annoncé avant tout envoi, avec « Exporter le projet actuel » proposé d'abord
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { session, ui, run, busy, importOhub, restoreArchive, exportProject, downloadByTicket } from '../api.js';
import { KEYS_CHANGED, liveWarning, missingText, replaceText, sendingText, spaceHint } from '../archives.js';
import Icon from './Icon.vue';

const props = defineProps({
  archive: { type: Object, default: null }, // null : import d'un fichier
  orgs: { type: Array, required: true },
  solo: Boolean,
  replaced: { type: Object, default: null }, // version solo : projet qui sera remplacé
  projects: { type: Array, required: true },
});
const emit = defineEmits(['close']);

const title = props.archive ? `Restaurer « ${props.archive.name} »` : 'Importer un projet';
const action = props.archive ? 'Restaurer' : 'Importer';
const KEY = 'archives:import';
const EXPORT_KEY = 'archives:export-current';

const file = ref(null);
const space = ref('perso');
const pct = ref(0);
// Projet signalé par le serveur (409) quand la liste de l'accueil ne le montrait pas encore
const refused = ref(null);
const target = computed(() => refused.value ?? props.replaced);
const onAir = computed(() => liveWarning(props.projects));
// running : envoi lancé par cette boîte ; busy sans running : lancé par une boîte fermée de force
const running = ref(false);
const elsewhere = computed(() => !running.value && busy(KEY));
const working = computed(() => running.value || busy(EXPORT_KEY));
const submitButton = ref(null);
// Boutons réactivés : le focus perdu pendant l'opération revient sur le bouton principal
async function refocus() {
  await nextTick();
  submitButton.value?.focus();
}
const exported = ref('');

const dialog = ref(null);
const error = ref('');
const hint = computed(() => (props.archive ? '' : spaceHint(error.value)));
let alive = true;
let done = false;
onMounted(() => dialog.value.showModal());
onUnmounted(() => { alive = false; });
const close = () => dialog.value?.close();
const report = (message) => { if (alive) error.value = message; else ui.error = message; };

async function exportCurrent() {
  if (working.value) return;
  error.value = '';
  exported.value = '';
  const { id } = target.value;
  await run(async () => {
    const res = await exportProject(id, false);
    downloadByTicket(res.ticket);
    exported.value = ['Téléchargement du projet actuel lancé. Vérifiez que le fichier est bien arrivé avant de remplacer.',
      missingText(res.missing)].join(' ').trim();
  }, EXPORT_KEY, report);
  if (alive) refocus();
}

async function submit() {
  if (working.value || busy(KEY) || (!props.archive && !file.value)) return;
  error.value = '';
  pct.value = 0;
  running.value = true;
  const { token } = session;
  const replace = !!target.value;
  done = !!await run(async () => {
    let res;
    try {
      res = props.archive
        ? await restoreArchive(props.archive.id, replace)
        : await importOhub(file.value, { space: space.value, replace }, (value) => { pct.value = value; });
    } catch (e) {
      // Le serveur demande une confirmation qu'on n'avait pas : on la montre, l'envoi sera refait
      if (!e.replace || !alive) throw e;
      refused.value = e.replace;
      error.value = `Confirmez le remplacement : « Remplacer et ${action.toLowerCase()} » ${props.archive ? 'relance la restauration' : 'renvoie le fichier'}.`;
      return false;
    }
    if (session.token !== token) return true; // déconnecté entre-temps : pas de bilan pour le compte suivant
    ui.report = {
      title: props.archive ? `« ${props.archive.name} » est restauré.` : 'Le projet est importé.',
      warnings: res.keysChanged ? [KEYS_CHANGED] : [],
      notes: [],
      projectId: res.id,
    };
    return true;
  }, KEY, report);
  running.value = false;
  if (!alive) return;
  if (done) return close();
  refocus();
}
</script>

<template>
  <dialog ref="dialog" class="dialog" aria-labelledby="import-dialog-title" @cancel="working && $event.preventDefault()" @close="emit('close', done)">
    <form @submit.prevent="submit">
      <div class="dialog-head">
        <h2 id="import-dialog-title">{{ title }}</h2>
        <button type="button" class="ghost icon" aria-label="Fermer" :disabled="working" @click="close"><Icon name="close" /></button>
      </div>

      <template v-if="target">
        <p class="warn-note">{{ replaceText(target.name) }}</p>
        <button type="button" :disabled="working" @click="exportCurrent"><Icon name="download" /> Exporter le projet actuel</button>
        <p v-if="busy(EXPORT_KEY)" class="muted" role="status">Préparation de l’export…</p>
        <p v-else class="muted small-note" role="status">{{ exported }}</p>
      </template>

      <template v-if="!archive">
        <label class="field">Fichier .ohub
          <input type="file" accept=".ohub" required :disabled="working" @change="file = $event.target.files[0] ?? null">
        </label>
        <label v-if="!solo && orgs.length" class="field">Espace
          <select v-model="space" :disabled="working">
            <option value="perso">Mes projets</option>
            <option v-for="o in orgs" :key="o.id" :value="o.id">{{ o.name }}</option>
          </select>
        </label>
      </template>
      <p v-if="onAir" class="report-warn"><Icon name="alert" /> <span>{{ onAir }}</span></p>

      <p v-if="elsewhere" class="muted" role="status">Un import ou une restauration est déjà en cours, attendez sa fin.</p>
      <div v-if="running" class="working">
        <template v-if="archive">
          <progress aria-label="Restauration"></progress>
          <span role="status">Restauration en cours…</span>
        </template>
        <template v-else>
          <progress max="100" :value="pct < 100 ? pct : undefined" aria-label="Envoi du fichier"></progress>
          <span aria-hidden="true">{{ sendingText(pct) }}</span>
          <!-- Annoncé à chaque changement d'étape, pas à chaque pour cent -->
          <span class="sr-only" role="status">{{ pct < 100 ? 'Envoi du fichier en cours' : sendingText(pct) }}</span>
        </template>
      </div>
      <div v-if="error" role="alert">
        <p class="error">{{ error }}</p>
        <p v-if="hint" class="muted">{{ hint }}</p>
      </div>

      <div class="dialog-actions">
        <button type="button" class="ghost" :disabled="working" @click="close">Annuler</button>
        <button ref="submitButton" type="submit" :class="{ ghost: target }" :disabled="working || elsewhere || (!archive && !file)">
          {{ target ? `Remplacer et ${action.toLowerCase()}` : action }}
        </button>
      </div>
    </form>
  </dialog>
</template>
