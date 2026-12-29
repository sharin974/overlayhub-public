<script setup>
// Bandeau « sortie déconnectée » (Régie et téléphone). La durée qui défile est cachée aux lecteurs
// d'écran : sinon l'alerte serait réannoncée chaque seconde.
import { computed, nextTick, ref } from 'vue';
import { ignoreLostOutput } from '../api.js';
import { bannerLines, bannerName, formatDuration, ignoredLost, ignoreOutput } from '../health.js';
import Icon from './Icon.vue';

const props = defineProps({
  lost: { type: Array, default: () => [] }, // { id, label, since }
  now: { type: Number, default: 0 },        // heure du serveur, comme « since »
  expired: { type: Boolean, default: false }, // session expirée : ces lignes ne sont plus mises à jour
});
const lines = computed(() => bannerLines(props.lost, ignoredLost));

// Le bouton cliqué disparaît avec sa ligne : le focus passe au suivant, sinon au titre de la page
const banner = ref(null);
const error = ref('');
async function ignore(id) {
  error.value = '';
  const sent = ignoreOutput(id, ignoreLostOutput);
  await nextTick();
  (banner.value?.querySelector('button') || document.querySelector('h1[tabindex]'))?.focus({ preventScroll: true });
  try {
    await sent;
  } catch (e) {
    error.value = `Sortie non ignorée : ${e.message}`;
  }
}
</script>

<template>
  <div v-if="lines.length" ref="banner" class="lost-banner" role="alert">
    <ul>
      <li v-for="l in lines" :key="l.id">
        <Icon name="alert" />
        <span class="grow">Sortie {{ bannerName(l.label) }} déconnectée<span aria-hidden="true"> depuis {{ formatDuration(now - l.since) }}</span>{{ expired ? ' (état non relevé)' : '' }}</span>
        <button type="button" class="ghost" :aria-label="`Ignorer la sortie ${bannerName(l.label)}`" @click="ignore(l.id)">Ignorer</button>
      </li>
    </ul>
    <p v-if="error" class="error">{{ error }}</p>
  </div>
</template>
