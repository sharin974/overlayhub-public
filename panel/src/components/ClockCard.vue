<script setup>
import { computed } from 'vue';
import { live, run, busy, assetAction, setAssetConfig } from '../api.js';

const clock = computed(() => live.assets.clock);
const off = computed(() => !live.connected);
const set = (patch, label) => setAssetConfig('clock', patch, label);
</script>

<template>
  <article v-if="clock" class="card">
    <div class="card-head">
      <span class="dot" :class="{ on: clock.visible }"></span>
      <h2>Horloge / En direct</h2>
      <span v-if="clock.visible" class="onair-pill">EN DIRECT</span>
      <button class="push" :class="{ live: clock.visible }" :disabled="busy('clock:toggle') || off" @click="run(() => assetAction('clock', 'toggle'), 'clock:toggle')">
        {{ clock.visible ? 'Masquer' : 'Afficher' }}
      </button>
    </div>
    <span class="live-note" style="justify-self: start">Réglages appliqués en direct</span>
    <div class="row">
      <label class="row"><input type="checkbox" :checked="clock.config.live" @change="set({ live: $event.target.checked }, 'Pastille EN DIRECT')"> Pastille</label>
      <input class="grow" :value="clock.config.liveLabel" maxlength="30" aria-label="Texte de la pastille" @change="set({ liveLabel: $event.target.value }, 'Texte de la pastille')">
    </div>
    <label class="row">
      <input type="checkbox" :checked="clock.config.seconds" @change="set({ seconds: $event.target.checked }, 'Secondes de l’horloge')">
      Afficher les secondes
    </label>
    <label class="row">Position
      <select :value="clock.config.position" @change="set({ position: $event.target.value }, 'Position de l’horloge')">
        <option value="top-left">Haut gauche</option>
        <option value="top-right">Haut droite</option>
      </select>
    </label>
  </article>
</template>
