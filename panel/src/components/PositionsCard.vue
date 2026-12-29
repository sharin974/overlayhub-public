<script setup>
// Habillage › Positions : décalage et taille de chaque élément par rapport à la position du style.
// Pendant le glissement, seul l'aperçu bouge (brouillon) ; l'enregistrement part au relâchement (change),
// puis le serveur prévient les vrais overlays (event:update).
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { live, run, busy, currentProject, setPosition, resetPosition, resetAllPositions } from '../api.js';
import { POSITION_LABELS, positionKeysFor, snapPosition } from '../kits.js';
import { createSaveQueue } from '../saveQueue.js';
import KitPreview from './KitPreview.vue';

const DEFAULT = { x: 0, y: 0, scale: 1 };
// [champ, libellé, min, max, pas, unité] ; la taille se règle en pourcentage (scale × 100)
const SLIDERS = [
  ['x', 'Horizontal', -960, 960, 2, 'px'],
  ['y', 'Vertical', -540, 540, 2, 'px'],
  ['pct', 'Taille', 50, 200, 5, '%'],
];

const keys = computed(() => positionKeysFor(currentProject.layers));
const picked = ref(null);
const selected = computed(() => (keys.value.includes(picked.value) ? picked.value : keys.value[0]));

const layout = computed(() => live.event?.layout ?? {});
const saved = computed(() => ({ ...DEFAULT, ...layout.value[selected.value] }));
const isMoved = (key) => !!layout.value[key];

// Brouillon de l'élément choisi : x, y en px, taille en %
const draft = reactive({ x: 0, y: 0, pct: 100 });
const editing = ref(false); // glissement ou saisie en cours : le serveur ne réécrit pas le brouillon
// Enregistrements : une requête à la fois par élément, puis seulement la dernière valeur demandée
// (flèche du clavier maintenue : pas de requêtes qui se chevauchent, pas de curseur qui saute).
// Chaque demande garde le projet du réglage ; la file est abandonnée si le projet change ou si la carte se ferme.
const queue = createSaveQueue((key, { pid, position, reset }) => {
  if (pid !== currentProject.id) return undefined;
  return run(() => (reset ? resetPosition(key, pid) : setPosition(key, position, pid)), `layout:${key}`);
}, { onIdle: () => syncDraft() });
watch(() => currentProject.id, () => queue.drop());
onBeforeUnmount(() => queue.drop());
function syncDraft() {
  if (editing.value || queue.busy(selected.value)) return;
  Object.assign(draft, { x: saved.value.x, y: saved.value.y, pct: Math.round(saved.value.scale * 100) });
}
watch([selected, saved], syncDraft, { immediate: true, deep: true });

const draftPosition = () => ({ x: draft.x, y: draft.y, scale: draft.pct / 100 });
const dirty = computed(() => {
  const p = draftPosition();
  return p.x !== saved.value.x || p.y !== saved.value.y || p.scale !== saved.value.scale;
});

// Message de l'aperçu : layout COMPLET (il remplace celui de l'aperçu), brouillon de l'élément choisi compris ;
// focus : l'élément choisi est forcé visible dans l'aperçu, même s'il n'est pas dans la démo du type
const previewMessage = computed(() => ({
  type: 'preview',
  theme: live.event?.theme ?? {},
  layout: dirty.value ? { ...layout.value, [selected.value]: draftPosition() } : layout.value,
  logo: live.assets?.logo?.url || null,
  focus: selected.value,
}));
const previewPage = computed(() => (selected.value === 'screen' ? 'intro' : 'main'));

const bounds = (field) => SLIDERS.find(([f]) => f === field);
// Valeur ramenée dans les bornes et sur le pas du curseur (2 px, 5 %) ; null si vide ou illisible
function snap(field, value) {
  const [, , min, max, step] = bounds(field);
  return snapPosition(value, min, max, step);
}
const savedValue = (field) => (field === 'pct' ? Math.round(saved.value.scale * 100) : saved.value[field]);

// Curseur ou champ nombre : l'aperçu suit. Dans le champ nombre, une saisie en cours hors bornes
// (« 1 » avant « 120 ») ou vide est ignorée au lieu d'être corrigée sous les doigts : la correction vient au change.
function onInput(field, e) {
  const [, , min, max] = bounds(field);
  const n = snapPosition(e.target.value, -Infinity, Infinity, 1); // nombre entier lisible, ou null
  if (n === null || n < min || n > max) return;
  editing.value = true;
  draft[field] = n;
}

// Saisie abandonnée sans change (valeur remise comme avant) : le brouillon se resynchronise de nouveau
function onBlur() {
  editing.value = false;
  syncDraft();
}

function save(field, e) {
  const v = snap(field, e.target.value);
  const key = selected.value;
  // Champ vidé ou illisible : rien n'est envoyé, la valeur enregistrée revient
  draft[field] = v ?? (queue.busy(key) ? draft[field] : savedValue(field));
  e.target.value = draft[field];
  editing.value = false;
  if (v === null || (!dirty.value && !queue.busy(key))) return;
  queue.push(key, { pid: currentProject.id, position: draftPosition() });
}

function pick(key) {
  editing.value = false;
  picked.value = key;
}

// Passe par la file : remplace la valeur en attente et part après l'enregistrement en cours, donc gagne
function resetOne() {
  editing.value = false;
  queue.push(selected.value, { pid: currentProject.id, reset: true });
}

function resetAll() {
  if (!confirm('Remettre tous les éléments à la position du style ?\n\nLes positions réglées aux curseurs sont abandonnées.')) return;
  editing.value = false;
  queue.drop();
  run(resetAllPositions, 'layout:all').finally(syncDraft);
}

const shown = (field) => (field === 'pct' ? `${draft.pct} %` : `${draft[field] > 0 ? '+' : ''}${draft[field]} px`);
</script>

<template>
  <article class="card wide positions">
    <div class="card-head"><h2>Positions</h2></div>
    <div class="positions-body">
      <!-- Aperçu et curseurs dans la même colonne : visibles ensemble pendant le glissement -->
      <div class="positions-main">
        <div class="positions-preview">
          <KitPreview :page="previewPage" :style="currentProject.style || 'classique'" :type="currentProject.type || 'libre'"
            :message="previewMessage" label="Aperçu des positions" />
        </div>
        <p class="muted note">L’aperçu montre des contenus d’exemple avec ton thème et ton logo.</p>

        <h3>{{ POSITION_LABELS[selected] }}</h3>
        <div v-for="[field, label, min, max, step, unit] in SLIDERS" :key="field" class="slider-row">
          <label :for="`pos-${field}`">{{ label }}</label>
          <input :id="`pos-${field}`" type="range" :min="min" :max="max" :step="step" :value="draft[field]"
            :aria-valuetext="shown(field)" @input="onInput(field, $event)" @change="save(field, $event)" @blur="onBlur">
          <span class="slider-value">
            <input :id="`pos-${field}-n`" type="number" :min="min" :max="max" :step="step" :value="draft[field]"
              :aria-label="`${label} (${unit})`" class="mono" @input="onInput(field, $event)" @change="save(field, $event)"
              @blur="onBlur">
            <span class="mono" aria-hidden="true">{{ unit }}</span>
          </span>
        </div>
        <div class="actions">
          <button type="button" class="ghost" :disabled="!isMoved(selected) || busy(`layout:${selected}`)" @click="resetOne">
            Revenir à la position du style
          </button>
        </div>
      </div>

      <fieldset class="positions-list">
        <legend>Élément</legend>
        <label v-for="k in keys" :key="k" class="position-item" :class="{ current: k === selected }">
          <input type="radio" name="position-key" :value="k" :checked="k === selected" @change="pick(k)">
          <span>{{ POSITION_LABELS[k] }}</span>
          <span v-if="isMoved(k)" class="moved">réglé</span>
        </label>
      </fieldset>
    </div>

    <div class="actions positions-footer">
      <button type="button" class="ghost" :disabled="!Object.keys(layout).length || busy('layout:all')" @click="resetAll">
        Tout remettre à la position du style
      </button>
    </div>
  </article>
</template>

<style scoped>
.positions-body { display: grid; grid-template-columns: 1fr minmax(180px, 220px); gap: 24px; align-items: start; }
.positions-main { display: grid; gap: 12px; min-width: 0; }
/* Hauteur de l'aperçu plafonnée : les curseurs restent à l'écran en dessous */
.positions-preview { width: 100%; max-width: calc(38vh * 16 / 9); }
.note { margin: 0; font-size: 13px; }
.positions-main h3 { margin-top: 4px; }
.positions-list { border: 0; margin: 0; padding: 0; display: grid; gap: 4px; }
.positions-list legend { font-size: 13px; color: var(--muted); margin-bottom: 4px; padding: 0; }
.position-item {
  display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 4px 10px;
  border: 1px solid transparent; border-radius: 8px; cursor: pointer; color: var(--text);
}
.position-item:hover { background: var(--surface-2); }
.position-item.current { background: var(--accent-soft); border-color: var(--accent); font-weight: 600; }
.position-item:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
.moved { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--muted); }
.slider-row { display: grid; grid-template-columns: 90px 1fr auto; align-items: center; gap: 12px; }
.slider-row label { color: var(--text); font-size: 14px; }
.slider-row input[type="range"] { width: 100%; min-height: 32px; }
.slider-value { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 13px; }
.slider-value input { width: 84px; text-align: right; }
.slider-value > span { min-width: 2ch; }
.positions-footer { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--line); }
@media (max-width: 720px) {
  /* Écran étroit : aperçu puis curseurs, la liste des éléments après */
  .positions-body { grid-template-columns: 1fr; }
  .positions-preview { max-width: none; }
  .slider-row { grid-template-columns: 1fr auto; }
  .slider-row input[type="range"] { grid-column: 1 / -1; grid-row: 2; }
}
@media (max-width: 600px), (pointer: coarse) { .position-item, .slider-row input[type="range"] { min-height: 44px; } }
</style>
