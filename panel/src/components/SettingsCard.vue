<script setup>
// Paramètres : les éléments de l'overlay de ce projet, enregistrés à chaque case cochée
import { busy, currentProject, run, setProjectLayers } from '../api.js';
import { LAYER_LABELS, hasLayer } from '../kits.js';

const KEYS = Object.keys(LAYER_LABELS);
const save = (layers) => run(() => setProjectLayers(layers), 'projects:layers');

async function toggle(key, e) {
  const box = e.target;
  await save(KEYS.filter((k) => (k === key ? box.checked : hasLayer(currentProject.layers, k))));
  box.checked = hasLayer(currentProject.layers, key); // en échec, la case revient à l'état enregistré
}
</script>

<template>
  <article class="card wide">
    <div class="card-head"><h2>Éléments de l’overlay</h2></div>
    <p class="muted">Un élément décoché disparaît de la Régie, du téléphone, des Positions et de l’antenne. Son contenu est gardé. Dans l’Habillage, Plateau, Épreuves (carton, annonce, chrono), Quiz et Équipes (scores, classement) suivent les cases ; Éléments, Partenaires et Lower thirds restent toujours.</p>
    <fieldset class="settings-layers" :disabled="busy('projects:layers')">
      <legend class="muted">Éléments utilisés par ce projet</legend>
      <label v-for="k in KEYS" :key="k">
        <input type="checkbox" :checked="hasLayer(currentProject.layers, k)" @change="toggle(k, $event)"> {{ LAYER_LABELS[k] }}
      </label>
    </fieldset>
    <div class="actions">
      <button type="button" class="ghost" :disabled="busy('projects:layers')" @click="save(null)">Revenir aux éléments du type</button>
    </div>
  </article>
</template>
