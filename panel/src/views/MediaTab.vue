<script setup>
// Fichiers du projet (lecture seule) : ils sont ajoutés et retirés depuis l'onglet Habillage
import { computed, onMounted, ref } from 'vue';
import { listMedia } from '../api.js';
import { formatDay, formatSize } from '../format.js';
import Icon from '../components/Icon.vue';

const data = ref(null);
const error = ref('');
const loading = ref(false);

// L'erreur reste dans l'onglet (avec « Réessayer ») : elle ne concerne que cette liste
async function load() {
  loading.value = true;
  error.value = '';
  try {
    data.value = await listMedia();
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const KINDS = { image: 'Image', video: 'Vidéo', audio: 'Son', font: 'Police' };
const ICONS = { video: 'film', font: 'font' };
const type = (f) => `${KINDS[f.kind] || 'Fichier'} ${String(f.mime || '').split('/').pop().replace('+xml', '').toUpperCase()}`.trim();
const count = computed(() => data.value?.files.length || 0);
</script>

<template>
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
      Aucun fichier pour l’instant. On les ajoute depuis l’onglet Habillage : logo, logos des partenaires et des équipes, fonds des écrans.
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
</template>
