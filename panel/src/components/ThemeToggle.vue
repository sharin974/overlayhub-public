<script setup>
// Bascule jour / nuit (barre du haut et page de connexion) : l'icône et le libellé disent l'action
import { computed } from 'vue';
import { theme, setThemePref } from '../api.js';
import { nextTheme } from '../theme.js';
import Icon from './Icon.vue';

const night = computed(() => theme.effective === 'night');
const label = computed(() => (night.value ? 'Passer en mode jour' : 'Passer en mode nuit'));
</script>

<template>
  <button type="button" class="ghost icon" :aria-label="label" :title="label" @click="setThemePref(nextTheme(theme.effective))">
    <Icon :name="night ? 'sun' : 'moon'" />
  </button>
</template>
