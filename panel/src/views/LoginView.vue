<script setup>
// Page de connexion
import { onMounted, ref } from 'vue';
import { session, login } from '../api.js';
import ThemeToggle from '../components/ThemeToggle.vue';

const username = ref('');
const password = ref('');
const shown = ref(false);
const error = ref('');
const pending = ref(false);
const userInput = ref(null);
onMounted(() => userInput.value?.focus());

async function submit() {
  if (pending.value) return;
  error.value = '';
  pending.value = true;
  try {
    await login(username.value.trim(), password.value);
    password.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <main class="login">
    <ThemeToggle class="theme-corner" />
    <form @submit.prevent="submit">
      <h1 class="brand">Overlay<span>Hub</span></h1>
      <p v-if="session.expired && !error" class="muted" role="status">Session expirée : connecte-toi à nouveau.</p>
      <label for="user">Identifiant</label>
      <input id="user" ref="userInput" v-model="username" autocomplete="username" autocapitalize="none" spellcheck="false" required
        :aria-invalid="!!error" :aria-describedby="error ? 'login-err' : undefined">
      <label for="pwd">Mot de passe</label>
      <div class="password">
        <input id="pwd" v-model="password" :type="shown ? 'text' : 'password'" autocomplete="current-password" autocapitalize="none"
          spellcheck="false" required :aria-invalid="!!error" :aria-describedby="error ? 'login-err' : undefined">
        <button type="button" class="ghost" aria-controls="pwd"
          :aria-label="shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe'" @click="shown = !shown">{{ shown ? 'Masquer' : 'Afficher' }}</button>
      </div>
      <button type="submit" :disabled="pending">Entrer</button>
      <p v-if="error" id="login-err" class="error" role="alert">{{ error }}</p>
      <!-- Livret servi par nginx (hors application monopage) : lien classique, ouvert sans compte -->
      <a class="guide-btn ghost" href="/guide/">Guide d'installation</a>
    </form>
  </main>
</template>
