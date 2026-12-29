<script setup>
import { onUnmounted, ref } from 'vue';
import { ui } from '../api.js';
import { copyText } from '../clipboard.js';

const props = defineProps({ text: { type: String, required: true }, label: { type: String, required: true } });
const done = ref(false);
let timer;
async function copy() {
  if (!(await copyText(props.text))) {
    ui.error = 'Copie impossible : sélectionnez l’adresse à la main.';
    return;
  }
  done.value = true;
  clearTimeout(timer);
  timer = setTimeout(() => { done.value = false; }, 3000);
}
onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <button type="button" class="ghost small" :aria-label="`Copier : ${label}`" @click="copy">
    <span aria-live="polite">{{ done ? 'Copié' : 'Copier' }}</span>
  </button>
</template>
