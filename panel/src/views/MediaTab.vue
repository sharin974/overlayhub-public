<script setup>
// Conversion vidéo, puis fichiers du projet (lecture seule : ajoutés et retirés depuis l'onglet Habillage)
import { computed, onMounted, ref, watch } from 'vue';
import { busy, cancelJob, convertVideo, deleteMedia, listJobs, listMedia, live, run, ui, useAsScreenBg } from '../api.js';
import { formatJob, isActive, upsertJob, visibleJobs } from '../jobs.js';
import FilePick from '../components/FilePick.vue';
import { formatDay, formatSize } from '../format.js';
import Icon from '../components/Icon.vue';

const data = ref(null);
const error = ref('');
const loading = ref(false);

// L'erreur reste dans l'onglet (avec « Réessayer ») : elle ne concerne que cette liste.
// quiet : relecture en fond, la liste reste affichée
async function load({ quiet = false } = {}) {
  loading.value = !quiet;
  error.value = '';
  try {
    data.value = await listMedia();
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => load());

const video = ref(null);
const profile = ref('720p');
const loop = ref(false);
const sending = ref(false);
const jobs = ref([]);
const jobsError = ref('');
const report = (message) => { jobsError.value = message; };
const PROFILES = { '720p': '720p (conseillé)', '1080p': '1080p', alpha: 'Alpha (transparence)' };
const shownJobs = computed(() => visibleJobs(jobs.value));
const SCREENS = { intro: 'Intro', pause: 'Pause', end: 'Fin' };
const done = ref(''); // confirmation d'une action sur un WebM

async function loadJobs() {
  const list = await run(listJobs, 'jobs', report);
  if (list) jobs.value = list;
}
onMounted(loadJobs);

watch(() => live.job, (job) => {
  if (!job) return;
  jobs.value = upsertJob(jobs.value, job);
  if (job.status === 'done') load({ quiet: true });
});
// Annonces manquées pendant une coupure du WebSocket
watch(() => live.connected, (connected) => {
  if (!connected) return;
  loadJobs();
  load({ quiet: true });
});

async function convert() {
  jobsError.value = '';
  sending.value = true;
  const job = await run(() => convertVideo(video.value, profile.value, loop.value), 'convert', report);
  sending.value = false;
  if (!job) return;
  video.value = null;
  // Une annonce plus récente a pu arriver avant la réponse
  if (!jobs.value.some((j) => j.id === job.id)) jobs.value = upsertJob(jobs.value, job);
}

async function setBackground(job, kind) {
  jobsError.value = '';
  done.value = '';
  const screen = await run(() => useAsScreenBg(kind, job.resultMediaId), `bg-${job.id}`, report);
  if (!screen) return;
  done.value = `« ${job.sourceName} » : fond de l’écran ${SCREENS[kind]}.`;
  load({ quiet: true }); // l'ancien fond a pu être supprimé
  loadJobs();
}

async function remove(job) {
  if (!confirm(`Supprimer le WebM de « ${job.sourceName} » ? La vidéo d’origine n’est pas conservée sur le serveur.`)) return;
  jobsError.value = '';
  done.value = '';
  if (!await run(() => deleteMedia(job.resultMediaId), `del-${job.id}`, report)) return;
  done.value = `WebM de « ${job.sourceName} » supprimé.`;
  load({ quiet: true });
  loadJobs();
}

async function cancel(id) {
  jobsError.value = '';
  const job = await run(() => cancelJob(id), `job-${id}`, report);
  if (job) jobs.value = upsertJob(jobs.value, job);
  else loadJobs(); // « Tâche déjà terminée » : la liste affichée est en retard
}

const VIDEO_ACCEPT = '.mp4,.mov,.mkv,video/mp4,video/quicktime,video/x-matroska';
const KINDS = { image: 'Image', video: 'Vidéo', audio: 'Son', font: 'Police' };
const ICONS = { video: 'film', font: 'font' };
const type = (f) => `${KINDS[f.kind] || 'Fichier'} ${String(f.mime || '').split('/').pop().replace('+xml', '').toUpperCase()}`.trim();
const count = computed(() => data.value?.files.length || 0);
</script>

<template>
  <div class="page">
  <article class="card">
    <div class="card-head">
      <h2>Convertir une vidéo (MP4, MOV, MKV)</h2>
    </div>
    <p class="report-warn"><Icon name="alert" />Conversion lourde : à faire hors direct</p>
    <div class="row wrap">
      <FilePick :accept="VIDEO_ACCEPT" :disabled="sending || !!ui.upload" @pick="video = $event">Choisir la vidéo</FilePick>
      <span class="muted grow file-name">{{ video ? video.name : 'Aucune vidéo choisie' }}</span>
    </div>
    <div class="row wrap">
      <label class="field">Profil
        <select v-model="profile">
          <option v-for="(label, value) in PROFILES" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="check"><input v-model="loop" type="checkbox"> Boucle douce (sans le son)</label>
      <button type="button" :disabled="!video || sending || !!ui.upload" @click="convert">Convertir</button>
    </div>
    <div v-if="ui.upload && sending" class="upload-progress" role="status">
      <progress max="100" :value="ui.upload.pct" aria-label="Envoi de la vidéo"></progress>
      <span class="muted">{{ ui.upload.pct }} % — {{ ui.upload.name }}</span>
    </div>
    <p v-if="jobsError" class="error" role="alert">{{ jobsError }}</p>
    <p v-if="done" class="muted" role="status">{{ done }}</p>
    <ul v-if="jobs.length" class="list jobs" aria-label="Conversions">
      <li v-for="j in shownJobs" :key="j.id">
        <span class="text grow">
          <strong>{{ j.sourceName }}</strong>
          <span class="muted">{{ PROFILES[j.profile] }}{{ j.loop ? ', boucle douce' : '' }} · {{ formatJob(j) }}</span>
          <progress v-if="j.status === 'running'" max="100" :value="j.progress" :aria-label="`Conversion de ${j.sourceName}`"></progress>
        </span>
        <button v-if="isActive(j)" type="button" class="ghost small" :disabled="busy(`job-${j.id}`)" @click="cancel(j.id)">
          Annuler<span class="sr-only"> : {{ j.sourceName }}</span>
        </button>
        <div v-if="j.status === 'done' && j.resultMediaId" class="actions job-actions">
          <span class="muted">Utiliser comme fond :</span>
          <button v-for="(label, kind) in SCREENS" :key="kind" type="button" class="ghost small" :disabled="busy(`bg-${j.id}`)" @click="setBackground(j, kind)">
            {{ label }}<span class="sr-only"> : {{ j.sourceName }}</span>
          </button>
          <button type="button" class="ghost small danger" :disabled="busy(`del-${j.id}`)" @click="remove(j)">
            Supprimer<span class="sr-only"> : {{ j.sourceName }}</span>
          </button>
        </div>
      </li>
    </ul>
  </article>

  <article class="card">
    <div class="card-head">
      <h2>Fichiers du projet</h2>
      <span v-if="count" class="muted mono push">{{ count }} fichier{{ count > 1 ? 's' : '' }} · {{ formatSize(data.bytes) }}</span>
    </div>

    <p v-if="loading" class="muted" role="status">Chargement des fichiers…</p>
    <template v-else-if="error">
      <p class="error" role="alert">Fichiers non chargés : {{ error }}</p>
      <div class="actions"><button type="button" class="ghost small" @click="load">Réessayer</button></div>
    </template>
    <p v-else-if="!count" class="muted">
      Aucun fichier pour l’instant. On les ajoute depuis l’onglet Habillage : logo, logos des partenaires et des équipes, fonds des écrans. Les vidéos converties arrivent aussi ici.
    </p>
    <div v-else class="table-scroll" tabindex="0" role="region" aria-label="Liste des fichiers">
      <table class="media-table">
        <thead>
          <tr>
            <th scope="col"><span class="sr-only">Aperçu</span></th>
            <th scope="col">Nom</th>
            <th scope="col">Type</th>
            <th scope="col" class="num">Taille</th>
            <th scope="col">Ajouté le</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="f in data.files" :key="f.id">
            <td>
              <img v-if="f.kind === 'image'" class="thumb" :src="f.url" alt="" loading="lazy">
              <span v-else class="media-icon"><Icon :name="ICONS[f.kind] || 'play'" /></span>
            </td>
            <th scope="row"><a :href="f.url" target="_blank" rel="noopener">{{ f.name }}</a></th>
            <td>{{ type(f) }}</td>
            <td class="num mono">{{ formatSize(f.size) }}</td>
            <td class="date">{{ formatDay(f.createdAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </article>
  </div>
</template>
