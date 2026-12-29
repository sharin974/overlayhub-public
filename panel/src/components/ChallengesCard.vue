<script setup>
// Épreuves (Jeux IRL) : dans Régie (edit=false) carton, annonce et points donnés à chaque équipe ou joueur,
// avec ajout rapide ; dans Habillage › Épreuves, nom, points, ordre, suppression et réglages du carton et de l'annonce.
import { computed, reactive } from 'vue';
import {
  live, run, busy, assetAction, setAssetConfig, moved,
  addChallenge, updateChallenge, deleteChallenge, orderChallenges, showChallenge, announceChallenge, awardChallenge,
  pilot,
} from '../api.js';
import { participantWords } from '../kits.js';
import Icon from './Icon.vue';

const props = defineProps({ edit: { type: Boolean, default: true } });

const card = computed(() => live.assets.challenge);
const announce = computed(() => live.assets.announce);
const off = computed(() => !live.connected);
// Points donnés seulement si le tableau compte des points : en mode « manches seules », pas de « +N à … »
// (même règle que TeamsCard : ni points ni manches = points)
const awardsPoints = computed(() => {
  const c = live.assets.scoreboard?.config || {};
  return !!c.showPoints || !c.showRounds;
});
const words = computed(() => participantWords(live.assets.scoreboard?.config.participants));

// À l'antenne : épreuve du carton, épreuve annoncée
const cardId = computed(() => (card.value?.visible ? card.value.config.current : null));
const announceId = computed(() => (announce.value?.visible ? announce.value.config.current : null));
const label = (c) => `${c.number}. ${c.name}`;
const byId = (id) => live.challenges.find((c) => c.id === id) || null;
const onAirText = computed(() => {
  const parts = [];
  if (byId(cardId.value)) parts.push(`Carton : ${label(byId(cardId.value))}`);
  if (byId(announceId.value)) parts.push(`Annonce : ${label(byId(announceId.value))}`);
  return parts.length ? `À l’antenne · ${parts.join(' · ')}` : 'Rien à l’antenne';
});

const points = (n) => `${n} point${Math.abs(n) > 1 ? 's' : ''}`;
const form = reactive({ name: '', points: 1 });
const validPoints = (n) => Number.isInteger(n) && n >= 0 && n <= 1000;
const canAdd = computed(() => !!form.name.trim() && validPoints(form.points));

function add() {
  if (!canAdd.value) return;
  run(async () => {
    await addChallenge({ name: form.name.trim(), points: form.points });
    Object.assign(form, { name: '', points: 1 });
  }, 'challenge:add');
}

function rename(c, e) {
  const name = e.target.value.trim();
  if (!name) { e.target.value = c.name; return; }
  if (name !== c.name) run(() => updateChallenge(c.id, { name }), `challenge:${c.id}:name`);
}

function setPoints(c, e) {
  const n = Number(e.target.value);
  if (!validPoints(n)) { e.target.value = c.points; return; }
  if (n !== c.points) run(() => updateChallenge(c.id, { points: n }), `challenge:${c.id}:points`);
}

function move(i, dir) {
  const ids = moved(live.challenges, i, dir);
  if (ids) run(() => orderChallenges(ids), 'challenge:order');
}

// Confirmation seulement si l'épreuve est à l'antenne (carton ou annonce masqués avec elle)
function remove(c) {
  if ((c.id === cardId.value || c.id === announceId.value)
    && !confirm(`« ${c.name} » est à l’antenne. La supprimer quand même ?`)) return;
  run(() => deleteChallenge(c.id), `challenge:${c.id}:del`);
}

// Bouton rouge « à l'antenne » : un clic masque l'élément au lieu de le relancer
function toggleCard(c) {
  const key = `challenge:${c.id}:show`;
  if (c.id === cardId.value) run(() => assetAction('challenge', 'hide'), key);
  else run(() => showChallenge(c.id), key);
}
function toggleAnnounce(c) {
  const key = `challenge:${c.id}:announce`;
  if (c.id === announceId.value) run(() => assetAction('announce', 'hide'), key);
  else run(() => announceChallenge(c.id), key);
}

const setCard = (patch, text) => setAssetConfig('challenge', patch, text);
const setAnnounce = (patch, text) => setAssetConfig('announce', patch, text);
</script>

<template>
  <article v-if="card && announce" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: cardId !== null || announceId !== null }"></span>
      <h2>Épreuves</h2>
      <span v-if="cardId !== null || announceId !== null" class="onair-pill">EN DIRECT</span>
    </div>
    <div class="actions">
      <span class="muted onair-label challenge-status" :class="{ stale: off }" aria-live="polite">{{ onAirText }}</span>
      <button v-if="card.visible" class="live" :disabled="busy('challenge:hide') || off" @click="run(() => assetAction('challenge', 'hide'), 'challenge:hide')">Masquer le carton</button>
      <button v-if="announce.visible" class="live" :disabled="busy('announce:hide') || off" @click="run(() => assetAction('announce', 'hide'), 'announce:hide')">Masquer l’annonce</button>
    </div>

    <ul class="list">
      <li v-for="(c, i) in live.challenges" :key="c.id" class="challenge-row" :class="{ onair: c.id === cardId || c.id === announceId }">
        <span class="challenge-main">
          <button :class="{ live: c.id === cardId }" :aria-label="`${c.id === cardId ? 'Carton à l’antenne' : 'Carton'} : ${c.name}`"
            :title="c.id === cardId ? 'Cliquer pour masquer le carton' : undefined"
            :disabled="busy(`challenge:${c.id}:show`) || off" @click="toggleCard(c)">
            {{ c.id === cardId ? 'Carton à l’antenne' : 'Carton' }}
          </button>
          <button :class="c.id === announceId ? 'live' : 'ghost'" :aria-label="`${c.id === announceId ? 'Annonce à l’antenne' : 'Annoncer'} : ${c.name}`"
            :title="c.id === announceId ? 'Cliquer pour masquer l’annonce' : undefined"
            :disabled="busy(`challenge:${c.id}:announce`) || off" @click="toggleAnnounce(c)">
            {{ c.id === announceId ? 'Annonce à l’antenne' : 'Annoncer' }}
          </button>
          <template v-if="props.edit">
            <span class="challenge-num" aria-hidden="true">{{ c.number }}.</span>
            <input class="grow" :value="c.name" maxlength="60" :aria-label="`Nom de l’épreuve ${c.number}`" @change="rename(c, $event)">
            <label class="challenge-points">Points
              <input type="number" min="0" max="1000" step="1" :value="c.points" @change="setPoints(c, $event)">
            </label>
          </template>
          <span v-else class="grow text">
            <strong>{{ label(c) }}</strong>
            <span class="muted">{{ points(c.points) }}</span>
          </span>
          <span class="tag" title="Companion : /api/control/&lt;clé&gt;/challenge/&lt;n°&gt;/show (onglet Adresses)">n° {{ c.id }}</span>
          <template v-if="props.edit">
            <button class="ghost icon" :disabled="i === 0 || busy('challenge:order')" :aria-label="`Monter ${c.name}`" title="Monter" @click="move(i, -1)"><Icon name="up" /></button>
            <button class="ghost icon" :disabled="i === live.challenges.length - 1 || busy('challenge:order')" :aria-label="`Descendre ${c.name}`" title="Descendre" @click="move(i, 1)"><Icon name="down" /></button>
            <button class="ghost icon danger" :disabled="busy(`challenge:${c.id}:del`)" :aria-label="`Supprimer ${c.name}`" title="Supprimer" @click="remove(c)"><Icon name="close" /></button>
          </template>
        </span>
        <span v-if="!props.edit && awardsPoints && live.teams.length" class="challenge-award">
          <button v-for="t in live.teams" :key="t.id" class="ghost" :disabled="busy(`challenge:${c.id}:award:${t.id}`) || off"
            :title="`Donner ${points(c.points)} de « ${c.name} » à ${t.name}`"
            @click="run(() => awardChallenge(c.id, t.id), `challenge:${c.id}:award:${t.id}`)">
            +{{ c.points }} à {{ t.name }}
          </button>
        </span>
      </li>
      <li v-if="!live.challenges.length" class="muted">Aucune épreuve{{ props.edit ? '.' : pilot.key ? ' — Habillage › Épreuves (panel) pour en ajouter.' : ' — en ajouter ci-dessous ou dans Habillage › Épreuves.' }}</li>
      <li v-else-if="!props.edit && awardsPoints && !live.teams.length" class="muted">{{ words.none }} pour recevoir les points — Habillage › Équipes.</li>
    </ul>

    <!-- Pas de route de pilotage pour créer une épreuve -->
    <form v-if="!pilot.key" class="row wrap" @submit.prevent="add">
      <label class="field grow">{{ props.edit ? 'Nouvelle épreuve' : 'Ajout rapide' }}<input v-model="form.name" maxlength="60" autocomplete="off"></label>
      <label class="field">Points<input v-model.number="form.points" type="number" min="0" max="1000" step="1"></label>
      <button type="submit" class="push" :disabled="busy('challenge:add') || !canAdd">Ajouter</button>
    </form>

    <template v-if="props.edit">
      <fieldset class="settings">
        <legend>Annonce plein écran <span class="live-note">Appliqué en direct</span></legend>
        <div class="row wrap">
          <label>Tenue (s)
            <input type="number" min="1" max="30" :value="announce.config.hold" @change="setAnnounce({ hold: Number($event.target.value) }, 'Tenue de l’annonce')">
          </label>
          <label><input type="checkbox" :checked="announce.config.showNumber" @change="setAnnounce({ showNumber: $event.target.checked }, 'Numéro de l’annonce')"> Numéro</label>
          <label><input type="checkbox" :checked="announce.config.showPoints" @change="setAnnounce({ showPoints: $event.target.checked }, 'Points de l’annonce')"> Points</label>
          <label><input type="checkbox" :checked="announce.config.seeThrough" @change="setAnnounce({ seeThrough: $event.target.checked }, 'Annonce transparente')"> Laisser voir l’image</label>
        </div>
      </fieldset>
      <fieldset class="settings">
        <legend>Carton d’épreuve <span class="live-note">Appliqué en direct</span></legend>
        <div class="row wrap">
          <label><input type="checkbox" :checked="card.config.showNumber" @change="setCard({ showNumber: $event.target.checked }, 'Numéro du carton')"> Numéro</label>
          <label><input type="checkbox" :checked="card.config.showPoints" @change="setCard({ showPoints: $event.target.checked }, 'Points du carton')"> Points</label>
        </div>
      </fieldset>
    </template>
  </article>
</template>
