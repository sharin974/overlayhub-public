<script setup>
// Logo de l’événement : cadre du live (avec les partenaires) et gros logo des écrans
import { computed, ref } from 'vue';
import {
  live, ui, run, busy, assetAction, assetConfig, setAssetConfig, uploadAssetImage, IMAGE_ACCEPT, currentProject,
} from '../api.js';
import FilePick from './FilePick.vue';

const logo = computed(() => live.assets.logo);
const off = computed(() => !live.connected);
// Style de kit : sans image, le nom du projet tient lieu de logo (en classique, il faut une image)
const kitStyle = computed(() => !!currentProject.style && currentProject.style !== 'classique');
const set = (patch, label) => setAssetConfig('logo', patch, label);

// Opacité du fond : aperçu en direct pendant le glissement (envoi limité à ~6 par seconde)
const opacity = ref(null);
let opTimer = null;
let opBefore = null;
function onOpacity(e) {
  if (opBefore === null) opBefore = logo.value.config.bgOpacity;
  opacity.value = Number(e.target.value);
  clearTimeout(opTimer);
  opTimer = setTimeout(() => assetConfig('logo', { bgOpacity: opacity.value })
    .then(() => {
      const before = opBefore;
      opBefore = null;
      ui.lastChange = { label: 'Opacité du cadre', undo: () => assetConfig('logo', { bgOpacity: before }) };
    })
    .catch((err) => { ui.error = err.message; }), 150);
}

function onFile(file) {
  run(() => uploadAssetImage('logo', file), 'logo:upload');
}
</script>

<template>
  <article v-if="logo" class="card">
    <div class="card-head">
      <span class="dot" :class="{ on: logo.visible }"></span>
      <h2>Logo / cadre</h2>
      <span v-if="logo.visible" class="onair-pill">EN DIRECT</span>
      <button class="push" :class="{ live: logo.visible }" :disabled="busy('logo:toggle') || off || (!logo.visible && !logo.url && !kitStyle)" @click="run(() => assetAction('logo', 'toggle'), 'logo:toggle')">
        {{ logo.visible ? 'Masquer' : 'Afficher' }}
      </button>
    </div>
    <div class="preview">
      <img v-if="logo.url" :src="logo.url" alt="Logo actuel">
      <span v-else>{{ kitStyle ? live.event?.name || 'Aucune image' : 'Aucune image' }}</span>
    </div>
    <p v-if="kitStyle && !logo.url" class="muted small-note">Sans logo, le nom du projet s’affiche.</p>
    <FilePick :accept="IMAGE_ACCEPT" :disabled="busy('logo:upload')" @pick="onFile">Changer le logo</FilePick>
    <span class="live-note" style="justify-self: start">Réglages appliqués en direct</span>
    <div class="row wrap">
      <label>Position
        <select :value="logo.config.position" @change="set({ position: $event.target.value }, 'Position du cadre')">
          <option value="top-right">Haut droite</option>
          <option value="top-left">Haut gauche</option>
        </select>
      </label>
      <label>Hauteur (px)
        <input type="number" min="50" max="200" :value="logo.config.height" @change="set({ height: Number($event.target.value) }, 'Hauteur du cadre')">
      </label>
      <label>Largeur avec partenaires (px)
        <input type="number" min="250" max="1400" step="10" :value="logo.config.width" @change="set({ width: Number($event.target.value) }, 'Largeur du cadre')">
      </label>
      <label>Style du cadre
        <select :value="logo.config.style" @change="set({ style: $event.target.value }, 'Style du cadre')">
          <option value="metal">Métal (reflets)</option>
          <option value="flat">Plat</option>
        </select>
      </label>
      <label>Part des partenaires (%)
        <input type="number" min="40" max="85" step="5" :value="logo.config.share" @change="set({ share: Number($event.target.value) }, 'Part des partenaires')">
      </label>
    </div>
    <label class="range-row">Opacité du fond
      <input type="range" min="0" max="100" step="5" :value="opacity ?? logo.config.bgOpacity" @input="onOpacity">
      <span class="muted">{{ opacity ?? logo.config.bgOpacity }} %</span>
    </label>
    <p class="muted">Le même logo sert de gros logo sur les écrans intro / pause / fin. Si les scores sont affichés, le cadre est automatiquement rétréci pour ne pas passer dessous.</p>
  </article>
</template>
