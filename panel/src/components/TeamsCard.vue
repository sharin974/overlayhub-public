<script setup>
// Équipes (ou joueurs) et scores : boutons rapides et ajustement libre des points en direct, préparation
// (nom, code, couleur, logo), réglages du tableau (mode de score, participants) et titre du classement
import { computed, reactive } from 'vue';
import {
  live, run, busy, assetAction, setAssetConfig, uploadAssetImage, deleteAssetImage, IMAGE_ACCEPT,
  addTeam, updateTeam, deleteTeam, orderTeams, uploadTeamLogo, teamScore, resetScores, adjustTeamPoints, moved,
} from '../api.js';
import { tooDark, textOn } from '../color.js';
import { participantWords } from '../kits.js';
import Icon from './Icon.vue';
import FilePick from './FilePick.vue';

const props = defineProps({ edit: { type: Boolean, default: true } });

const asset = computed(() => live.assets.scoreboard);
const off = computed(() => !live.connected);
const set = (patch, label) => setAssetConfig('scoreboard', patch, label);
const form = reactive({ name: '', short: '', color: '#3b82f6' });
const score = (t, action) => run(() => teamScore(t.id, action), `team:${t.id}:${action}`);
const lockScore = (t, action) => busy(`team:${t.id}:${action}`) || off.value;
const words = computed(() => participantWords(asset.value?.config.participants));
const ranking = computed(() => live.assets.ranking);

// Mode de score : ce que montre le tableau (points, manches ou les deux) ; les boutons suivent
const MODES = { points: { showPoints: true, showRounds: false }, rounds: { showPoints: false, showRounds: true }, both: { showPoints: true, showRounds: true } };
const mode = computed(() => {
  const c = asset.value?.config || {};
  if (c.showPoints && c.showRounds) return 'both';
  return c.showRounds ? 'rounds' : 'points';
});
const showPoints = computed(() => mode.value !== 'rounds');
const showRounds = computed(() => mode.value !== 'points');

// Ajustement libre (Régie) : nombre de points à ajouter ou retirer, par équipe
const amounts = reactive({});
const amount = (t) => amounts[t.id] ?? 5;
const validAmount = (n) => Number.isInteger(n) && n >= 1 && n <= 1000;
function adjust(t, sign) {
  const n = amount(t);
  if (validAmount(n)) run(() => adjustTeamPoints(t.id, sign * n), `team:${t.id}:adjust`);
}

function add() {
  run(async () => {
    await addTeam({ ...form });
    Object.assign(form, { name: '', short: '', color: '#3b82f6' });
  }, 'team:add');
}

function onLogo(t, e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) run(() => uploadTeamLogo(t.id, file), `team:${t.id}:logo`);
}

function onMarker(slot, file) {
  run(() => uploadAssetImage('scoreboard', file, slot), `score:${slot}`);
}

function move(i, dir) {
  const ids = moved(live.teams, i, dir);
  if (ids) run(() => orderTeams(ids), 'team:order');
}

function remove(t) {
  if (confirm(`Supprimer ${words.value.the} « ${t.name} » ?`)) run(() => deleteTeam(t.id), `team:${t.id}:del`);
}

function reset() {
  if (confirm('Remettre tous les scores à zéro ?')) run(resetScores, 'teams:reset');
}
</script>

<template>
  <article v-if="asset" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: asset.visible }"></span>
      <h2>Scores</h2>
      <span v-if="asset.visible" class="onair-pill">EN DIRECT</span>
      <button class="ghost push" :disabled="busy('teams:reset') || off || !live.teams.length" @click="reset">Remise à zéro</button>
      <button :class="{ live: asset.visible }" :disabled="busy('scoreboard:toggle') || off || (!asset.visible && !live.teams.length)" @click="run(() => assetAction('scoreboard', 'toggle'), 'scoreboard:toggle')">
        {{ asset.visible ? 'Masquer' : 'Afficher' }}
      </button>
    </div>

    <ul class="list">
      <li v-for="(t, i) in live.teams" :key="t.id" class="team-row" :style="{ '--team': t.color, '--team-text': textOn(t.color) }">
        <label v-if="props.edit" class="team-logo-pick" title="Changer le logo">
          <img v-if="t.logo" :src="t.logo" alt="">
          <span v-else aria-hidden="true">{{ t.short }}</span>
          <input class="sr-only" type="file" :accept="IMAGE_ACCEPT" :aria-label="`Changer le logo de ${t.name}`" @change="onLogo(t, $event)">
        </label>
        <span v-else class="team-logo-pick" aria-hidden="true">
          <img v-if="t.logo" :src="t.logo" alt="">
          <span v-else>{{ t.short }}</span>
        </span>
        <template v-if="props.edit">
          <span class="grow team-edit">
            <span class="row">
              <input class="grow" :value="t.name" maxlength="60" :aria-label="`Nom ${words.of} ${t.id}`" @change="run(() => updateTeam(t.id, { name: $event.target.value }), `team:${t.id}:name`)">
              <input class="short" :value="t.short" maxlength="6" :aria-label="`Code court de ${t.name}`" title="Code court" @change="run(() => updateTeam(t.id, { short: $event.target.value }), `team:${t.id}:short`)">
              <input type="color" :value="t.color" :aria-label="`Couleur de ${t.name}`" @change="run(() => updateTeam(t.id, { color: $event.target.value }), `team:${t.id}:color`)">
            </span>
            <span v-if="tooDark(t.color)" class="team-warn">Couleur très sombre : peu visible sur le fond sombre des scores.</span>
          </span>
        </template>
        <strong v-else class="grow">{{ t.name }}</strong>
        <span v-if="showRounds" class="rounds" :aria-label="`Manches de ${t.name} : ${t.rounds.filter((r) => r === 'win').length} gagnée(s), ${t.rounds.filter((r) => r === 'lose').length} perdue(s)`">
          <span v-for="(r, n) in t.rounds" :key="n" :class="r" aria-hidden="true"><Icon :name="r === 'win' ? 'check' : 'close'" /></span>
        </span>
        <span v-if="showRounds" class="score-btns">
          <button class="ok icon" :disabled="lockScore(t, 'win')" :aria-label="`Manche gagnée pour ${t.name}`" title="Manche gagnée" @click="score(t, 'win')"><Icon name="check" /></button>
          <button class="lose icon" :disabled="lockScore(t, 'lose')" :aria-label="`Manche perdue pour ${t.name}`" title="Manche perdue" @click="score(t, 'lose')"><Icon name="close" /></button>
          <button class="ghost icon" :disabled="lockScore(t, 'undo') || !t.rounds.length" :aria-label="`Annuler la dernière manche de ${t.name}`" title="Annuler la dernière manche" @click="score(t, 'undo')"><Icon name="undo" /></button>
        </span>
        <span v-if="showPoints" class="points">
          <button class="ghost icon" :disabled="lockScore(t, 'minus')" :aria-label="`Retirer un point à ${t.name}`" title="−1 point" @click="score(t, 'minus')"><Icon name="minus" /></button>
          <strong aria-live="polite" :aria-label="`${t.points} point(s) pour ${t.name}`">{{ t.points }}</strong>
          <button class="ghost icon" :disabled="lockScore(t, 'plus')" :aria-label="`Ajouter un point à ${t.name}`" title="+1 point" @click="score(t, 'plus')"><Icon name="plus" /></button>
        </span>
        <span v-if="showPoints && !props.edit" class="adjust">
          <label>Points <input type="number" min="1" max="1000" step="1" :value="amount(t)" :aria-label="`Points à ajouter ou retirer : ${t.name}`" @input="amounts[t.id] = Number($event.target.value)"></label>
          <button class="ghost" :disabled="busy(`team:${t.id}:adjust`) || off || !validAmount(amount(t))" @click="adjust(t, 1)">Ajouter<span class="sr-only"> à {{ t.name }}</span></button>
          <button class="ghost" :disabled="busy(`team:${t.id}:adjust`) || off || !validAmount(amount(t))" @click="adjust(t, -1)">Retirer<span class="sr-only"> à {{ t.name }}</span></button>
        </span>
        <span class="tag" title="Companion : /api/control/&lt;clé&gt;/team/&lt;n°&gt;/win (onglet Pilotage)">n° {{ t.id }}</span>
        <template v-if="props.edit">
          <button class="ghost icon" :disabled="i === 0" :aria-label="`Monter ${t.name}`" title="Monter" @click="move(i, -1)"><Icon name="up" /></button>
          <button class="ghost icon" :disabled="i === live.teams.length - 1" :aria-label="`Descendre ${t.name}`" title="Descendre" @click="move(i, 1)"><Icon name="down" /></button>
          <button class="ghost icon danger" :aria-label="`Supprimer ${t.name}`" title="Supprimer" @click="remove(t)"><Icon name="close" /></button>
        </template>
      </li>
      <li v-if="!live.teams.length" class="muted">{{ words.none }}{{ props.edit ? '.' : ' — Habillage › Équipes pour en ajouter.' }}</li>
    </ul>

    <template v-if="props.edit">
      <form class="row wrap" @submit.prevent="add">
        <label class="field grow">Nom {{ words.of }}<input v-model="form.name" maxlength="60"></label>
        <label class="field">Code<input v-model="form.short" class="short" maxlength="6"></label>
        <label class="field">Couleur<input v-model="form.color" type="color"></label>
        <button type="submit" class="push" :disabled="busy('team:add') || !form.name.trim()">Ajouter</button>
      </form>
      <p v-if="tooDark(form.color)" class="team-warn">Couleur très sombre : peu visible sur le fond sombre des scores.</p>

      <div class="row wrap">
        <span class="live-note">Appliqué en direct</span>
        <label>Titre <input :value="asset.config.label" placeholder="ex. Manche 2" maxlength="40" @change="set({ label: $event.target.value }, 'Titre des scores')"></label>
        <label>Mode de score
          <select :value="mode" @change="set(MODES[$event.target.value], 'Mode de score')">
            <option value="points">Points</option>
            <option value="rounds">Manches (BO)</option>
            <option value="both">Points et manches</option>
          </select>
        </label>
        <label v-if="showRounds">Manches affichées <input type="number" min="0" max="15" :value="asset.config.rounds" @change="set({ rounds: Number($event.target.value) }, 'Manches affichées')"></label>
        <label>Participants
          <select :value="asset.config.participants" @change="set({ participants: $event.target.value }, 'Participants')">
            <option value="teams">Équipes</option>
            <option value="players">Joueurs</option>
          </select>
        </label>
        <label>Noms
          <select :value="asset.config.names" @change="set({ names: $event.target.value }, 'Noms affichés')">
            <option value="short">Code court</option>
            <option value="full">Nom complet</option>
          </select>
        </label>
        <label v-if="ranking">Titre du classement <input :value="ranking.config.title" maxlength="40" @change="setAssetConfig('ranking', { title: $event.target.value }, 'Titre du classement')"></label>
      </div>

      <div v-if="showRounds" class="row wrap">
        <div v-for="[slot, label] in [['winImage', 'Image manche gagnée'], ['loseImage', 'Image manche perdue']]" :key="slot" class="marker">
          <span class="muted">{{ label }}</span>
          <img v-if="asset.config[slot]" :src="asset.config[slot]" alt="">
          <span v-else class="muted">(croix par défaut)</span>
          <FilePick small :accept="IMAGE_ACCEPT" :disabled="busy(`score:${slot}`)" @pick="onMarker(slot, $event)">Choisir<span class="sr-only"> : {{ label }}</span></FilePick>
          <button v-if="asset.config[slot]" class="ghost icon danger" :aria-label="`${label} : revenir à la croix`" title="Revenir à la croix" @click="run(() => deleteAssetImage('scoreboard', slot), `score:${slot}:del`)"><Icon name="close" /></button>
        </div>
      </div>
    </template>
  </article>
</template>
