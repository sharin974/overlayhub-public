<script setup>
// Appel à l'action (« Suivez-nous sur Twitch / TikTok… ») : lancer à la demande ou toutes les X minutes
import { computed } from 'vue';
import { live, run, busy, assetAction, setAssetConfig } from '../api.js';

const NETWORKS = [
  ['twitch', 'Twitch', 'nom de la chaîne'], ['tiktok', 'TikTok', '@compte'], ['youtube', 'YouTube', '@chaîne'],
  ['instagram', 'Instagram', '@compte'], ['x', 'X', '@compte'], ['kick', 'Kick', 'nom de la chaîne'],
];
const cta = computed(() => live.assets.cta);
const off = computed(() => !live.connected);
const set = (patch, label) => setAssetConfig('cta', patch, label);
const ctaAction = computed(() => (cta.value?.visible ? 'stop' : 'play'));
const filled = computed(() => NETWORKS.filter(([k]) => String(cta.value?.config[k] || '').trim()));
const total = computed(() => filled.value.length * (Number(cta.value?.config.duration) || 7));
</script>

<template>
  <article v-if="cta" class="card">
    <div class="card-head">
      <span class="dot" :class="{ on: cta.visible }"></span>
      <h2>Suivez-nous</h2>
      <span v-if="cta.visible" class="onair-pill">EN DIRECT</span>
      <span class="muted">{{ filled.length ? `${filled.map(([, l]) => l).join(' → ')} · ${total} s` : 'aucune chaîne' }}</span>
      <button class="push" :class="{ live: cta.visible }" :disabled="busy(`cta:${ctaAction}`) || off || (!cta.visible && !filled.length)"
        @click="run(() => assetAction('cta', ctaAction), `cta:${ctaAction}`)">
        {{ cta.visible ? 'Arrêter' : 'Lancer' }}
      </button>
    </div>
    <span class="live-note" style="justify-self: start">Réglages appliqués en direct</span>
    <label class="row">Texte
      <input class="grow" :value="cta.config.text" maxlength="40" @change="set({ text: $event.target.value }, 'Texte « Suivez-nous »')">
    </label>
    <div class="cta-nets">
      <label v-for="[k, l, ph] in NETWORKS" :key="k" class="row">
        <span class="net-name">{{ l }}</span>
        <input class="grow" :value="cta.config[k]" :placeholder="ph" maxlength="60" @change="set({ [k]: $event.target.value.trim() }, `Chaîne ${l}`)">
      </label>
    </div>
    <div class="row wrap">
      <label>Durée par chaîne (s)
        <input type="number" min="2" max="60" :value="cta.config.duration" @change="set({ duration: Number($event.target.value) }, 'Durée par chaîne')">
      </label>
      <label>Relancer toutes les (min)
        <input type="number" min="0" max="240" :value="cta.config.every" title="0 = jamais" @change="set({ every: Number($event.target.value) }, 'Relance automatique')">
      </label>
      <label>Position
        <select :value="cta.config.position" @change="set({ position: $event.target.value }, 'Position « Suivez-nous »')">
          <option value="bottom-left">Bas gauche</option>
          <option value="bottom-right">Bas droite</option>
        </select>
      </label>
    </div>
    <p class="muted small-note">Les chaînes vides sont ignorées ; elles passent dans l’ordre de la liste. Relance auto : 0 = jamais.</p>
  </article>
</template>
