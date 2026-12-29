<script setup>
// Carton de sujet (Talkshow) : intitulé et texte du sujet, affiché / masqué à la demande
import { computed, ref, watch } from 'vue';
import { live, run, busy, assetAction, setAssetConfig } from '../api.js';

const MAX = 120; // même limite que le serveur (ASSET_TEXT_LIMITS.topic.text)

const topic = computed(() => live.assets.topic);
const off = computed(() => !live.connected);
// Texte en cours de frappe : le compteur suit la saisie, l'envoi se fait à la validation du champ
const draft = ref('');
watch(() => topic.value?.config.text, (t) => { draft.value = t || ''; }, { immediate: true });
const count = computed(() => draft.value.length);

function saveText() {
  const text = draft.value.trim();
  if (text !== (topic.value.config.text || '')) setAssetConfig('topic', { text }, 'Texte du sujet');
}
function saveLabel(e) {
  const label = e.target.value.trim();
  if (label !== topic.value.config.label) setAssetConfig('topic', { label }, 'Intitulé du sujet');
}
</script>

<template>
  <article v-if="topic" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: topic.visible }"></span>
      <h2>Carton de sujet</h2>
      <span v-if="topic.visible" class="onair-pill">EN DIRECT</span>
      <button class="push" :class="{ live: topic.visible }" :aria-label="topic.visible ? 'À l’antenne : masquer le carton de sujet' : 'Afficher le carton de sujet'"
        :disabled="busy('topic:toggle') || off || (!topic.visible && !topic.config.text?.trim())"
        @click="run(() => assetAction('topic', 'toggle'), 'topic:toggle')">
        {{ topic.visible ? 'Masquer' : 'Afficher' }}
      </button>
    </div>
    <span class="live-note" style="justify-self: start">Appliqué en direct</span>
    <label class="field">Intitulé
      <input :value="topic.config.label" maxlength="60" placeholder="Sujet" @change="saveLabel">
    </label>
    <label class="field">Texte du sujet
      <input v-model="draft" :maxlength="MAX" aria-describedby="topic-count" @change="saveText">
    </label>
    <p id="topic-count" class="muted small-note">{{ count }} / {{ MAX }} caractères</p>
  </article>
</template>
