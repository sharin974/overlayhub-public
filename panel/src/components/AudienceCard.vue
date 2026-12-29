<script setup>
// Questions du public (Talkshow) : dans Régie (edit=false) « Afficher » par question, « Suivante », « Masquer » ;
// dans Habillage › Plateau, auteur, question, ordre et suppression en plus.
import { computed, reactive } from 'vue';
import {
  live, run, busy, assetAction, moved,
  addAudience, updateAudience, deleteAudience, orderAudience, showAudience,
} from '../api.js';
import Icon from './Icon.vue';

const props = defineProps({ edit: { type: Boolean, default: true } });

const MAX_AUTHOR = 60; // mêmes limites que le serveur (routes/audience.js)
const MAX_TEXT = 280;

const asset = computed(() => live.assets.audience);
const off = computed(() => !live.connected);
const onAirId = computed(() => (asset.value?.visible ? asset.value.config.current : null));
const onAir = computed(() => live.audience.find((q) => q.id === onAirId.value) || null);
const short = (q) => (q.text.length > 60 ? `${q.text.slice(0, 59).trimEnd()}…` : q.text);
const who = (q) => q.author || 'Anonyme';

const act = (a) => run(() => assetAction('audience', a), `audience:${a}`);
// Le bouton d'une question à l'antenne la retire de l'antenne ; sinon il la met à l'antenne
function toggle(q) {
  if (q.id === onAirId.value) act('hide');
  else run(() => showAudience(q.id), `audience:${q.id}:show`);
}

const form = reactive({ author: '', text: '' });
const canAdd = computed(() => !!form.text.trim());
function add() {
  if (!canAdd.value) return;
  run(async () => {
    await addAudience({ author: form.author.trim(), text: form.text.trim() });
    Object.assign(form, { author: '', text: '' });
  }, 'audience:add');
}

function setAuthor(q, e) {
  const author = e.target.value.trim();
  if (author !== q.author) run(() => updateAudience(q.id, { author }), `audience:${q.id}:author`);
}
function setText(q, e) {
  const text = e.target.value.trim();
  if (!text) { e.target.value = q.text; return; }
  if (text !== q.text) run(() => updateAudience(q.id, { text }), `audience:${q.id}:text`);
}

function move(i, dir) {
  const ids = moved(live.audience, i, dir);
  if (ids) run(() => orderAudience(ids), 'audience:order');
}

function remove(q) {
  const warn = q.id === onAirId.value ? ' Elle est à l’antenne et sera masquée.' : '';
  if (confirm(`Supprimer la question de ${who(q)} « ${short(q)} » ?${warn}`)) run(() => deleteAudience(q.id), `audience:${q.id}:del`);
}
</script>

<template>
  <article v-if="asset" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: !!onAir }"></span>
      <h2>Questions du public</h2>
      <span v-if="onAir" class="onair-pill">EN DIRECT</span>
    </div>
    <div class="actions">
      <span class="muted onair-label challenge-status" :class="{ stale: off }" aria-live="polite">
        {{ onAir ? `À l’antenne : ${who(onAir)} — ${short(onAir)}` : 'Rien à l’antenne' }}
      </span>
      <button :disabled="busy('audience:next') || off || !live.audience.length" @click="act('next')">Suivante <Icon name="next" /></button>
      <button class="live" :disabled="busy('audience:hide') || off || !onAir" @click="act('hide')">Masquer</button>
    </div>

    <ul class="list">
      <li v-for="(q, i) in live.audience" :key="q.id" class="challenge-row" :class="{ onair: q.id === onAirId }">
        <span class="challenge-main">
          <button :class="{ live: q.id === onAirId }"
            :aria-label="q.id === onAirId ? `À l’antenne : masquer la question de ${who(q)}` : `Afficher la question de ${who(q)} : ${short(q)}`"
            :disabled="busy(`audience:${q.id}:show`) || busy('audience:hide') || off" @click="toggle(q)">
            {{ q.id === onAirId ? 'À l’antenne' : 'Afficher' }}
          </button>
          <template v-if="props.edit">
            <input class="audience-author" :value="q.author" :maxlength="MAX_AUTHOR" placeholder="Auteur" :aria-label="`Auteur de la question ${i + 1}`" @change="setAuthor(q, $event)">
            <input class="grow audience-text" :value="q.text" :maxlength="MAX_TEXT" :aria-label="`Question ${i + 1}`" @change="setText(q, $event)">
          </template>
          <span v-else class="grow text">
            <strong>{{ who(q) }}</strong>
            <span>{{ q.text }}</span>
          </span>
          <span class="tag" title="Companion : /api/control/&lt;clé&gt;/audience/&lt;n°&gt;/show (onglet Pilotage)">n° {{ q.id }}</span>
          <template v-if="props.edit">
            <button class="ghost icon" :disabled="i === 0 || busy('audience:order')" :aria-label="`Monter la question ${i + 1}`" title="Monter" @click="move(i, -1)"><Icon name="up" /></button>
            <button class="ghost icon" :disabled="i === live.audience.length - 1 || busy('audience:order')" :aria-label="`Descendre la question ${i + 1}`" title="Descendre" @click="move(i, 1)"><Icon name="down" /></button>
            <button class="ghost icon danger" :disabled="busy(`audience:${q.id}:del`)" :aria-label="`Supprimer la question ${i + 1}`" title="Supprimer" @click="remove(q)"><Icon name="close" /></button>
          </template>
        </span>
      </li>
      <li v-if="!live.audience.length" class="muted">Aucune question{{ props.edit ? '.' : ' — Habillage › Plateau pour en préparer.' }}</li>
    </ul>

    <form v-if="props.edit" class="row wrap" @submit.prevent="add">
      <label class="field">Auteur<input v-model="form.author" :maxlength="MAX_AUTHOR" placeholder="ex. Marie, de Saint-Pierre" autocomplete="off"></label>
      <label class="field grow audience-text">Nouvelle question<input v-model="form.text" :maxlength="MAX_TEXT" autocomplete="off"></label>
      <button type="submit" class="push" :disabled="busy('audience:add') || !canAdd">Ajouter</button>
    </form>
  </article>
</template>
