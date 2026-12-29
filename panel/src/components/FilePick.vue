<script setup>
// Bouton « choisir un fichier » atteignable au clavier : l'input reste focalisable (masqué visuellement),
// le label affiche l'anneau de focus (:focus-within).
import Icon from './Icon.vue';

const props = defineProps({
  accept: { type: String, default: '' },
  disabled: { type: Boolean, default: false },
  variant: { type: String, default: 'ghost' }, // ghost | primary
  small: { type: Boolean, default: false },
  title: { type: String, default: '' },
});
const emit = defineEmits(['pick']);

function onChange(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) emit('pick', file);
}
</script>

<template>
  <label class="upload" :class="[props.variant === 'ghost' ? 'ghost' : '', { small: props.small, disabled: props.disabled }]" :title="props.title || undefined">
    <Icon name="upload" />
    <span><slot /></span>
    <input class="sr-only" type="file" :accept="props.accept" :disabled="props.disabled" @change="onChange">
  </label>
</template>
