<script setup>
// Exporter un projet (copie .ohub) ou l'Archiver (copie puis retrait). <dialog> natif, comme ProjectDialog
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { session, ui, run, busy, exportProject, archiveProject, downloadByTicket } from '../api.js';
import { archiveText, liveWarning, missingText } from '../archives.js';
import Icon from './Icon.vue';

const props = defineProps({
  mode: { type: String, required: true }, // export | archive
  project: { type: Object, required: true },
  projects: { type: Array, required: true },
});
const emit = defineEmits(['close']);

const archiving = props.mode === 'archive';
const title = `${archiving ? 'Archiver' : 'Exporter'} « ${props.project.name} »`;
const text = computed(() => archiveText(props.project));
const onAir = computed(() => (archiving && text.value.onAir) || liveWarning(props.projects));
const keepKeys = ref(false);
const key = `projects:${props.mode}:${props.project.id}`;

// running : opération lancée par cette boîte ; busy sans running : lancée par une boîte fermée de force
const running = ref(false);
const elsewhere = computed(() => !running.value && busy(key));

const dialog = ref(null);
const submitButton = ref(null);
const error = ref('');
let alive = true;
let done = false;
onMounted(() => dialog.value.showModal());
onUnmounted(() => { alive = false; });
const close = () => dialog.value?.close();

async function submit() {
  if (busy(key)) return;
  error.value = '';
  running.value = true;
  const { token } = session;
  const { id, name } = props.project;
  // Le téléchargement part même si la boîte a été fermée entre-temps
  done = !!await run(async () => {
    const res = archiving ? await archiveProject(id) : await exportProject(id, keepKeys.value);
    downloadByTicket(res.ticket);
    const missing = missingText(res.missing);
    if (session.token !== token) return true; // déconnecté entre-temps : pas de bilan pour le compte suivant
    ui.report = {
      title: archiving ? `« ${name} » est archivé.` : `« ${name} » est exporté.`,
      warnings: missing ? [missing] : [],
      notes: [archiving
        ? 'Le téléchargement de l’archive a été lancé. S’il n’a pas démarré : Archives, « Télécharger ».'
        : 'Le téléchargement du fichier .ohub a été lancé. S’il n’a pas démarré, recommencez l’export.'],
    };
    return true;
  }, key, (message) => { if (alive) error.value = message; else ui.error = message; });
  running.value = false;
  if (!alive) return;
  if (done) return close();
  await nextTick(); // bouton réactivé : le focus perdu pendant l'opération lui revient
  submitButton.value?.focus();
}
</script>

<template>
  <dialog ref="dialog" class="dialog" aria-labelledby="export-dialog-title" @cancel="running && $event.preventDefault()" @close="emit('close', done)">
    <form @submit.prevent="submit">
      <div class="dialog-head">
        <h2 id="export-dialog-title">{{ title }}</h2>
        <button type="button" class="ghost icon" aria-label="Fermer" :disabled="running" @click="close"><Icon name="close" /></button>
      </div>

      <template v-if="archiving">
        <p>{{ text.intro }}</p>
        <p class="warn-note">{{ text.warning }}</p>
      </template>
      <template v-else>
        <p class="muted">Une copie du projet et de ses médias dans un fichier .ohub. Rien n’est supprimé.</p>
        <label class="check">
          <input v-model="keepKeys" type="checkbox" :disabled="running">
          <span>Garder les adresses vMix et Companion (même serveur)</span>
        </label>
        <p class="muted small-note">Le fichier contient alors la clé de pilotage : ne la cochez pas pour donner le projet à quelqu’un.</p>
      </template>
      <p v-if="onAir" class="report-warn"><Icon name="alert" /> <span>{{ onAir }}</span></p>

      <p v-if="elsewhere" class="muted" role="status">Cette opération est déjà en cours, attendez sa fin.</p>
      <div v-if="running" class="working" role="status">
        <progress aria-label="Préparation de l’archive"></progress>
        <span>Préparation de l’archive… cela peut prendre plusieurs minutes.</span>
      </div>
      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <div class="dialog-actions">
        <button type="button" class="ghost" :disabled="running" @click="close">Annuler</button>
        <button ref="submitButton" type="submit" :disabled="busy(key)">{{ archiving ? 'Archiver' : 'Exporter' }}</button>
      </div>
    </form>
  </dialog>
</template>
