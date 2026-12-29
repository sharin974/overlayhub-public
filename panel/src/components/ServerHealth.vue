<script setup>
// Administration › État du serveur : une tuile par sonde du dernier relevé, puis les projets et leurs
// sorties connectées. Relu toutes les 5 s tant que la page est visible ; une session expirée ne
// déconnecte pas. Relevé en échec : la dernière mesure reste, sans niveau (jamais de vert périmé).
import { computed } from 'vue';
import { getServerHealth } from '../api.js';
import { useHealth, tileLevel } from '../health.js';
import Icon from './Icon.vue';

const { health } = useHealth(getServerHealth);
const data = computed(() => health.data);
const time = computed(() => (data.value?.at ? new Date(data.value.at).toLocaleTimeString('fr-FR') : ''));
const tiles = computed(() => (data.value?.tiles ?? []).map((t) => ({ ...t, state: tileLevel(t, health.failed) })));
const problem = computed(() => {
  if (health.expired) return 'Session expirée : état non relevé';
  return health.failed ? 'Relevé impossible : serveur injoignable ou accès refusé' : '';
});
const outputsText = (n) => {
  if (health.failed) return 'sorties : inconnu';
  return n ? `${n} sortie${n > 1 ? 's' : ''} connectée${n > 1 ? 's' : ''}` : 'aucune sortie connectée';
};
</script>

<template>
  <div class="server-health">
    <p v-if="problem" class="error" role="alert">{{ problem }}</p>
    <p v-if="!tiles.length && !problem" class="muted" role="status">{{ data ? 'Premier relevé en cours…' : 'Chargement…' }}</p>

    <template v-if="tiles.length">
      <ul class="health-tiles" aria-label="Services et mesures du serveur">
        <li v-for="t in tiles" :key="t.key" class="card health-tile">
          <h2>{{ t.label }}</h2>
          <span class="health-chip" :class="t.state.tone"><Icon :name="t.state.icon" />{{ t.state.word }}</span>
          <!-- Sonde absente : le mot du niveau dit déjà « non installé » ou « non disponible » -->
          <p v-if="t.value && t.level !== 'absent'" class="health-value">{{ t.value }}</p>
          <p v-if="t.detail" class="muted">{{ t.detail }}</p>
          <p class="muted">Relevé à {{ time }}</p>
        </li>
      </ul>

      <article class="card">
        <h2>Sorties par projet</h2>
        <p v-if="!data.projects?.length" class="muted">Aucun projet sur le serveur.</p>
        <ul v-else class="list">
          <li v-for="p in data.projects" :key="p.id">
            <span class="grow">{{ p.name }}</span>
            <span :class="{ muted: health.failed || !p.outputs }">{{ outputsText(p.outputs) }}</span>
          </li>
        </ul>
      </article>
    </template>
  </div>
</template>
