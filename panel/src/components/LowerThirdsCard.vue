<script setup>
// Lower thirds : dans Régie (edit=false) la liste avec « Afficher » seulement ;
// dans Habillage › Lower thirds, pilotage + édition, ordre et suppression.
import { computed, onMounted, reactive, ref } from 'vue';
import {
  live, run, busy, assetAction, setAssetConfig, lowerTemplates,
  addLowerthird, updateLowerthird, deleteLowerthird, orderLowerthirds, showLowerthird, moved,
} from '../api.js';
import Icon from './Icon.vue';

const props = defineProps({ edit: { type: Boolean, default: true } });

const NETWORKS = [
  ['', '—'], ['twitch', 'Twitch'], ['youtube', 'YouTube'], ['x', 'X'], ['instagram', 'Instagram'],
  ['tiktok', 'TikTok'], ['facebook', 'Facebook'], ['discord', 'Discord'], ['kick', 'Kick'], ['web', 'Site web'],
];
const blank = () => ({
  kind: 'person', template: 'default',
  firstName: '', lastName: '', pseudo: '', role: '', socialNetwork: '', socialHandle: '',
  title: '', subtitle: '',
});

const lower = computed(() => live.assets.lower);
const onAirId = computed(() => live.lowerthird?.id ?? null);
const off = computed(() => !live.connected);
const templates = ref(['default']);
const form = reactive(blank());
const editingId = ref(null);

onMounted(() => { if (props.edit) run(async () => { templates.value = await lowerTemplates(); }, 'lower:templates'); });

const act = (a) => run(() => assetAction('lower', a), `lower:${a}`);
const canSave = computed(() => (form.kind === 'person'
  ? !!(form.firstName.trim() || form.lastName.trim() || form.pseudo.trim())
  : !!form.title.trim()));

function edit(lt) {
  Object.assign(form, blank(), lt);
  editingId.value = lt.id;
}

function reset() {
  Object.assign(form, blank());
  editingId.value = null;
}

function save() {
  const data = { ...form };
  run(async () => {
    if (editingId.value) await updateLowerthird(editingId.value, data);
    else await addLowerthird(data);
    reset();
  }, 'lower:save');
}

function move(i, dir) {
  const ids = moved(live.lowerthirds, i, dir);
  if (ids) run(() => orderLowerthirds(ids), 'lower:order');
}

function remove(lt) {
  if (confirm(`Supprimer « ${lt.title} » ?`)) run(() => deleteLowerthird(lt.id), `lower:del:${lt.id}`);
}

const line = (lt) => (lt.kind === 'person'
  ? [lt.pseudo && `« ${lt.pseudo} »`, lt.role, lt.social].filter(Boolean).join(' · ')
  : lt.subtitle);
</script>

<template>
  <article v-if="lower" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: !!onAirId }"></span>
      <h2>Lower thirds</h2>
      <span v-if="onAirId" class="onair-pill">EN DIRECT</span>
      <span class="muted onair-label" :class="{ stale: off }">{{ live.lowerthird ? `À l’antenne : ${live.lowerthird.title}` : 'Rien à l’antenne' }}</span>
    </div>

    <div v-if="props.edit" class="actions">
      <button class="ghost" :disabled="busy('lower:prev') || off || !live.lowerthirds.length" @click="act('prev')"><Icon name="prev" /> Précédent</button>
      <button class="live" :disabled="busy('lower:hide') || off || !onAirId" @click="act('hide')">Masquer</button>
      <button :disabled="busy('lower:next') || off || !live.lowerthirds.length" @click="act('next')">Suivant <Icon name="next" /></button>
      <label class="push">Masquer après (s, 0 = jamais)
        <input type="number" min="0" max="600" :value="lower.config.duration" @change="setAssetConfig('lower', { duration: Number($event.target.value) }, 'Durée des lower thirds')">
      </label>
    </div>

    <ul class="list">
      <li v-for="(lt, i) in live.lowerthirds" :key="lt.id" :class="{ onair: lt.id === onAirId, editing: lt.id === editingId }">
        <button :class="{ live: lt.id === onAirId }" :disabled="busy(`lower:show:${lt.id}`) || off" @click="run(() => showLowerthird(lt.id), `lower:show:${lt.id}`)">
          {{ lt.id === onAirId ? 'À l’antenne' : 'Afficher' }}
        </button>
        <div class="grow text">
          <strong>{{ lt.title }}</strong>
          <span class="muted">{{ line(lt) }}</span>
        </div>
        <span class="tag" title="Numéro pour Companion : /api/control/&lt;clé&gt;/lowerthird/&lt;n°&gt;/show (onglet Pilotage)">n° {{ lt.id }}</span>
        <template v-if="props.edit">
          <span class="tag">{{ lt.template }}</span>
          <button class="ghost icon" :aria-label="`Modifier ${lt.title}`" title="Modifier" @click="edit(lt)"><Icon name="edit" /></button>
          <button class="ghost icon" :disabled="i === 0" :aria-label="`Monter ${lt.title}`" title="Monter" @click="move(i, -1)"><Icon name="up" /></button>
          <button class="ghost icon" :disabled="i === live.lowerthirds.length - 1" :aria-label="`Descendre ${lt.title}`" title="Descendre" @click="move(i, 1)"><Icon name="down" /></button>
          <button class="ghost icon danger" :aria-label="`Supprimer ${lt.title}`" title="Supprimer" @click="remove(lt)"><Icon name="close" /></button>
        </template>
      </li>
      <li v-if="!live.lowerthirds.length" class="muted">Bibliothèque vide{{ props.edit ? '.' : ' — Habillage › Lower thirds pour en préparer.' }}</li>
    </ul>

    <form v-if="props.edit" class="editor" @submit.prevent="save">
      <div class="row wrap">
        <strong>{{ editingId ? `Modifier n° ${editingId}` : 'Nouveau' }}</strong>
        <label><input v-model="form.kind" type="radio" value="person"> Personne</label>
        <label><input v-model="form.kind" type="radio" value="text"> Texte libre</label>
        <label class="push">Gabarit
          <select v-model="form.template">
            <option v-for="t in templates" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
      </div>
      <div v-if="form.kind === 'person'" class="grid3">
        <label class="field">Prénom<input v-model="form.firstName" maxlength="60" autocomplete="off"></label>
        <label class="field">Nom<input v-model="form.lastName" maxlength="60" autocomplete="off"></label>
        <label class="field">Pseudo<input v-model="form.pseudo" maxlength="60" autocomplete="off"></label>
        <label class="field">Rôle<input v-model="form.role" placeholder="caster, joueur, invité…" maxlength="120"></label>
        <label class="field">Réseau social
          <select v-model="form.socialNetwork">
            <option v-for="[v, l] in NETWORKS" :key="v" :value="v">{{ l }}</option>
          </select>
        </label>
        <label class="field">Identifiant<input v-model="form.socialHandle" placeholder="@identifiant" maxlength="80"></label>
      </div>
      <div v-else class="grid2">
        <label class="field">Titre<input v-model="form.title" maxlength="120"></label>
        <label class="field">Sous-titre<input v-model="form.subtitle" maxlength="160"></label>
      </div>
      <div class="actions">
        <button type="submit" :disabled="busy('lower:save') || !canSave">{{ editingId ? 'Enregistrer' : 'Ajouter' }}</button>
        <button v-if="editingId" type="button" class="ghost" @click="reset">Annuler</button>
      </div>
    </form>
  </article>
</template>
