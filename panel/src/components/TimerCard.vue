<script setup>
// Chrono : Démarrer / Pause / Remettre à zéro et temps affiché (Régie et Habillage) ;
// dans Habillage › Épreuves (edit), intitulé, durée et sens.
import { computed } from 'vue';
import { live, run, busy, assetAction, setAssetConfig, useTimerView } from '../api.js';

const props = defineProps({ edit: { type: Boolean, default: true } });

const asset = computed(() => live.assets.timer);
const off = computed(() => !live.connected);
const { text, running } = useTimerView();
const act = (action) => run(() => assetAction('timer', action), `timer:${action}`);
const lock = (action) => busy(`timer:${action}`) || off.value;

const MAX = 5999; // 99:59, comme le serveur
const minutes = computed(() => Math.floor((asset.value?.config.duration || 0) / 60));
const seconds = computed(() => (asset.value?.config.duration || 0) % 60);
// Durée en minutes et secondes, ramenée entre 1 s et 99:59
function setDuration(m, s) {
  const total = Math.round(Number(m) || 0) * 60 + Math.round(Number(s) || 0);
  setAssetConfig('timer', { duration: Math.min(MAX, Math.max(1, total)) }, 'Durée du chrono');
}
const set = (patch, label) => setAssetConfig('timer', patch, label);
</script>

<template>
  <article v-if="asset" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: asset.visible }"></span>
      <h2>Chrono</h2>
      <span v-if="asset.visible" class="onair-pill">EN DIRECT</span>
      <span class="muted onair-label" :class="{ stale: off }" aria-live="polite">
        {{ asset.visible ? 'À l’antenne' : 'Masqué' }} · {{ running ? 'en marche' : 'en pause' }}
      </span>
      <button :class="asset.visible ? 'live' : 'ghost'" :disabled="lock('toggle')" @click="act('toggle')">
        {{ asset.visible ? 'Masquer' : 'Afficher' }}
      </button>
    </div>

    <div class="timer-row">
      <span class="timer-time" :class="{ stale: off }">
        <span v-if="asset.config.label" class="muted">{{ asset.config.label }}</span>
        <strong class="mono" role="timer" aria-label="Temps affiché">{{ text }}</strong>
      </span>
      <span class="actions push">
        <button class="ok" :disabled="lock('start') || running" @click="act('start')">Démarrer</button>
        <button class="ghost" :disabled="lock('pause') || !running" @click="act('pause')">Pause</button>
        <button class="ghost" :disabled="lock('reset')" @click="act('reset')">Remettre à zéro</button>
      </span>
    </div>

    <div v-if="props.edit" class="row wrap">
      <span class="live-note">Appliqué en direct</span>
      <label>Intitulé <input :value="asset.config.label" maxlength="40" placeholder="ex. Temps restant" @change="set({ label: $event.target.value }, 'Intitulé du chrono')"></label>
      <fieldset class="timer-duration">
        <legend>Durée</legend>
        <label>Minutes <input type="number" min="0" max="99" :value="minutes" @change="setDuration($event.target.value, seconds)"></label>
        <label>Secondes <input type="number" min="0" max="59" :value="seconds" @change="setDuration(minutes, $event.target.value)"></label>
      </fieldset>
      <label>Sens
        <select :value="asset.config.mode" @change="set({ mode: $event.target.value }, 'Sens du chrono')">
          <option value="down">Compte à rebours</option>
          <option value="up">Chronomètre</option>
        </select>
      </label>
    </div>
  </article>
</template>
