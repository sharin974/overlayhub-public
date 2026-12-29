<script setup>
// Partenaires : Habillage › Partenaires (edit : liste complète) ; edit=false : afficher et réglages seulement
import { computed, ref } from 'vue';
import {
  live, run, busy, assetAction, setAssetConfig, IMAGE_ACCEPT,
  addSponsor, updateSponsor, deleteSponsor, orderSponsors, moved, replaceSponsorLogo,
} from '../api.js';
import Icon from './Icon.vue';
import FilePick from './FilePick.vue';

defineProps({ edit: { type: Boolean, default: true } });

function onReplace(s, file) {
  run(() => replaceSponsorLogo(s.id, file), `sponsor:${s.id}:logo`);
}

const asset = computed(() => live.assets.sponsors);
const off = computed(() => !live.connected);
const set = (patch, label) => setAssetConfig('sponsors', patch, label);
const newName = ref('');
const activeCount = computed(() => live.sponsors.filter((s) => s.active).length);

function onFile(file) {
  run(async () => {
    await addSponsor(newName.value.trim(), file);
    newName.value = '';
  }, 'sponsor:add');
}

function move(i, dir) {
  const ids = moved(live.sponsors, i, dir);
  if (ids) run(() => orderSponsors(ids), 'sponsor:order');
}

function remove(s) {
  if (confirm(`Supprimer « ${s.name} » ?`)) run(() => deleteSponsor(s.id), `sponsor:${s.id}:del`);
}
</script>

<template>
  <article v-if="asset" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: asset.visible }"></span>
      <h2>Partenaires</h2>
      <span v-if="asset.visible" class="onair-pill">EN DIRECT</span>
      <span class="muted">{{ activeCount }} actif(s)</span>
      <button class="push" :class="{ live: asset.visible }" :disabled="busy('sponsors:toggle') || off || (!asset.visible && !activeCount)" @click="run(() => assetAction('sponsors', 'toggle'), 'sponsors:toggle')">
        {{ asset.visible ? 'Masquer' : 'Afficher' }}
      </button>
    </div>

    <div class="row wrap">
      <span class="live-note">Appliqué en direct</span>
      <label>Affichage
        <select :value="asset.config.mode" @change="set({ mode: $event.target.value }, 'Affichage des partenaires')">
          <option value="bug">Dans le cadre du logo</option>
          <option value="carousel">Carrousel (bas droite)</option>
          <option value="ticker">Bandeau défilant (bas)</option>
        </select>
      </label>
      <label v-if="asset.config.mode !== 'ticker'">Effet
        <select :value="asset.config.effect" @change="set({ effect: $event.target.value }, 'Effet des partenaires')">
          <option value="fade">Fondu</option>
          <option value="flip-up">Rotation vers le haut</option>
          <option value="flip-down">Rotation vers le bas</option>
        </select>
      </label>
      <label v-if="asset.config.mode !== 'ticker'">Durée par logo (s)
        <input type="number" min="2" max="60" :value="asset.config.interval" @change="set({ interval: Number($event.target.value) }, 'Durée par logo')">
      </label>
      <label v-else>Vitesse (px/s)
        <input type="number" min="10" max="400" :value="asset.config.speed" @change="set({ speed: Number($event.target.value) }, 'Vitesse du bandeau')">
      </label>
      <label v-if="asset.config.mode !== 'bug'">Titre
        <input :value="asset.config.label" placeholder="(aucun)" maxlength="40" @change="set({ label: $event.target.value }, 'Titre des partenaires')">
      </label>
    </div>
    <p v-if="asset.config.mode === 'ticker'" class="muted small-note">Bandeau : les changements de liste ou de vitesse s’appliquent à la fin du tour en cours (pas de saut à l’antenne). Les lower thirds, le quiz et « Suivez-nous » remontent au-dessus du bandeau.</p>

    <ul v-if="!edit" class="list compact">
      <li v-for="s in live.sponsors" :key="s.id" :class="{ off: !s.active }">
        <img class="thumb" :src="s.url" :alt="s.name">
        <span class="grow">{{ s.name }}</span>
        <label class="row"><input type="checkbox" :checked="s.active" @change="run(() => updateSponsor(s.id, { active: $event.target.checked }), `sponsor:${s.id}:active`)"> actif</label>
      </li>
      <li v-if="!live.sponsors.length" class="muted">Aucun partenaire — Habillage › Partenaires pour en ajouter.</li>
    </ul>

    <ul v-if="edit" class="list">
      <li v-for="(s, i) in live.sponsors" :key="s.id" class="sponsor-row" :class="{ off: !s.active }">
        <img class="thumb big" :src="s.url" :alt="s.name">
        <FilePick small :accept="IMAGE_ACCEPT" :disabled="busy(`sponsor:${s.id}:logo`)" title="Remplacer le logo" @pick="onReplace(s, $event)">Changer<span class="sr-only"> le logo de {{ s.name }}</span></FilePick>
        <input class="grow" :value="s.name" maxlength="80" :aria-label="`Nom du partenaire ${s.id}`" @change="run(() => updateSponsor(s.id, { name: $event.target.value }), `sponsor:${s.id}:name`)">
        <label class="row"><input type="checkbox" :checked="s.active" @change="run(() => updateSponsor(s.id, { active: $event.target.checked }), `sponsor:${s.id}:active`)"> actif</label>
        <button class="ghost icon" :disabled="i === 0" :aria-label="`Monter ${s.name}`" title="Monter" @click="move(i, -1)"><Icon name="up" /></button>
        <button class="ghost icon" :disabled="i === live.sponsors.length - 1" :aria-label="`Descendre ${s.name}`" title="Descendre" @click="move(i, 1)"><Icon name="down" /></button>
        <button class="ghost icon danger" :aria-label="`Supprimer ${s.name}`" title="Supprimer" @click="remove(s)"><Icon name="close" /></button>
      </li>
      <li v-if="!live.sponsors.length" class="muted">Aucun partenaire.</li>
    </ul>

    <div v-if="edit" class="row wrap">
      <label class="field grow">Nom du partenaire (facultatif)<input v-model="newName" maxlength="80"></label>
      <FilePick variant="primary" class="push" :accept="IMAGE_ACCEPT" :disabled="busy('sponsor:add')" @pick="onFile">Ajouter un logo</FilePick>
    </div>
    <p v-if="edit" class="muted small-note">Pour les écrans intro / pause / fin en « logos en blanc », préférez des PNG ou SVG détourés (fond transparent).</p>
  </article>
</template>
