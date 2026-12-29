<script setup>
// Boîte de dialogue d'un projet : dupliquer, renommer, transférer vers une organisation.
// (La création passe par l'assistant « Nouvel overlay complet », #/nouveau.)
// <dialog> natif : focus piégé, Échap, focus rendu à la fermeture.
import { computed, onMounted, reactive, ref } from 'vue';
import { busy, createProject, renameProject, transferProject } from '../api.js';
import { hasLayer } from '../kits.js';
import Icon from './Icon.vue';

const props = defineProps({
  mode: { type: String, required: true }, // duplicate | rename | transfer
  project: { type: Object, required: true },
  orgs: { type: Array, required: true },
  act: { type: Function, required: true }, // exécute l'action (true si réussie, erreur passée à `report`)
});
const emit = defineEmits(['close']);

// Parties reprises à la duplication ; « Épreuves » et « Questions du public » seulement pour un type de projet qui en a
const PARTS = [
  ['look', 'Apparence', 'couleurs, police, logo, fonds, styles et réglages'],
  ['sponsors', 'Partenaires', ''],
  ['lowerthirds', 'Lower thirds', ''],
  ['questions', 'Questions du quiz', ''],
  ['teams', 'Équipes', 'scores remis à zéro'],
  ...(hasLayer(props.project.layers, 'challenge') ? [['challenges', 'Épreuves', '']] : []),
  ...(hasLayer(props.project.layers, 'audience') ? [['audience', 'Questions du public', '']] : []),
];

const sourceOrg = props.project.space.kind === 'org' ? props.project.space.id : null;
// Duplication : dans le même espace, ou de « Mes projets » vers une organisation. Transfert : vers une organisation.
const targets = computed(() => {
  const orgs = props.orgs.map((o) => ({ orgId: o.id, title: o.name }));
  if (props.mode === 'transfer') return orgs;
  const all = [{ orgId: null, title: 'Mes projets' }, ...orgs];
  return sourceOrg === null ? all : all.filter((s) => s.orgId === sourceOrg);
});

const form = reactive({
  name: { duplicate: `${props.project.name} (copie)`.slice(0, 80), rename: props.project.name, transfer: '' }[props.mode],
  orgId: props.mode === 'transfer' ? null : sourceOrg, // transfert (définitif) : organisation à choisir
  copy: PARTS.map(([k]) => k),
});

const title = {
  duplicate: `Dupliquer « ${props.project.name} »`,
  rename: `Renommer « ${props.project.name} »`,
  transfer: `Transférer « ${props.project.name} »`,
}[props.mode];
const action = { duplicate: 'Dupliquer', rename: 'Renommer', transfer: 'Transférer' }[props.mode];
const key = computed(() => (props.mode === 'duplicate' ? 'projects:duplicate' : `projects:${props.mode}:${props.project.id}`));
const ready = computed(() => (props.mode === 'transfer' ? form.orgId !== null : !!form.name.trim()));

const dialog = ref(null);
onMounted(() => dialog.value.showModal());
// Erreur propre à la boîte : celles du reste du panel restent dans l'en-tête
const error = ref('');
const report = (message) => { error.value = message; };
const close = () => dialog.value?.close();

function send() {
  const p = props.project;
  if (props.mode === 'rename') return renameProject(p.id, form.name);
  if (props.mode === 'transfer') return transferProject(p.id, form.orgId);
  return createProject({
    name: form.name,
    ...(form.orgId !== null ? { orgId: form.orgId } : {}),
    from: p.id,
    copy: form.copy,
  });
}

// En échec, la boîte reste ouverte avec le message
async function submit() {
  if (!ready.value || busy(key.value)) return;
  if (props.mode === 'rename' && form.name === props.project.name) return close();
  error.value = '';
  if (await props.act(key.value, send, report)) close();
}
</script>

<template>
  <dialog ref="dialog" class="dialog" aria-labelledby="project-dialog-title" @close="emit('close')">
    <form @submit.prevent="submit">
      <div class="dialog-head">
        <h2 id="project-dialog-title">{{ title }}</h2>
        <button type="button" class="ghost icon" aria-label="Fermer" @click="close"><Icon name="close" /></button>
      </div>

      <label v-if="mode !== 'transfer'" class="field">Nom
        <input v-model="form.name" autofocus required maxlength="80" placeholder="ex. Talk-show du 20 décembre">
      </label>

      <label v-if="mode === 'transfer' || (mode !== 'rename' && orgs.length)" class="field">
        {{ mode === 'transfer' ? 'Vers l’organisation' : 'Espace' }}
        <select v-model="form.orgId" :autofocus="mode === 'transfer'">
          <option v-if="mode === 'transfer'" :value="null" disabled>Choisir…</option>
          <option v-for="s in targets" :key="s.orgId ?? 'perso'" :value="s.orgId">{{ s.title }}</option>
        </select>
      </label>
      <p v-if="mode === 'transfer'" class="warn-note">C’est définitif : le projet ne pourra plus revenir dans « Mes projets ».</p>

      <fieldset v-if="mode === 'duplicate'" class="parts">
        <legend>Reprendre</legend>
        <label v-for="[k, l, hint] in PARTS" :key="k">
          <input v-model="form.copy" type="checkbox" :value="k">
          <span>{{ l }}<small v-if="hint" class="muted"> ({{ hint }})</small></span>
        </label>
        <p class="muted small-note">Les fichiers dupliqués ne prennent pas de place en plus sur le disque.</p>
      </fieldset>

      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <div class="dialog-actions">
        <button type="button" class="ghost" @click="close">Annuler</button>
        <button type="submit" :disabled="!ready || busy(key)">{{ action }}</button>
      </div>
    </form>
  </dialog>
</template>
