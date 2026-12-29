<script setup>
// Mon compte : nom affiché, mot de passe, thème du panel
import { reactive, ref, watch } from 'vue';
import { session, theme, setThemePref, updateMe, run, busy } from '../api.js';

const THEME_CHOICES = [['system', 'Système'], ['day', 'Jour'], ['night', 'Nuit']];

// Le compte peut arriver après la page (rechargement)
const displayName = ref('');
watch(() => session.user?.displayName, (name) => { displayName.value = name || ''; }, { immediate: true });
const nameError = ref('');
const nameDone = ref('');
async function saveName() {
  const name = displayName.value.trim();
  if (!name || busy('me:name')) return;
  nameError.value = '';
  nameDone.value = '';
  const done = await run(() => updateMe({ displayName: name }), 'me:name', (m) => { nameError.value = m; });
  if (done) {
    displayName.value = done.displayName;
    nameDone.value = 'Nom enregistré.';
  }
}

const emptyPwd = () => ({ current: '', next: '', confirm: '' });
const pwd = reactive(emptyPwd());
const pwdError = ref('');
const pwdDone = ref('');
async function savePassword() {
  if (busy('me:password')) return;
  pwdError.value = '';
  pwdDone.value = '';
  if (pwd.next !== pwd.confirm) {
    pwdError.value = 'La confirmation ne correspond pas au nouveau mot de passe.';
    return;
  }
  const done = await run(() => updateMe({ password: pwd.next, currentPassword: pwd.current }), 'me:password', (m) => { pwdError.value = m; });
  if (done) {
    Object.assign(pwd, emptyPwd());
    pwdDone.value = 'Mot de passe changé. Les autres sessions ont été déconnectées.';
  }
}
</script>

<template>
  <div class="page narrow">
    <h1 tabindex="-1">Mon compte</h1>

    <form class="card" aria-labelledby="account-name-title" @submit.prevent="saveName">
      <h2 id="account-name-title">Profil</h2>
      <p v-if="session.user" class="muted">Identifiant : <span class="mono">{{ session.user.username }}</span></p>
      <div class="form-row">
        <label class="field">Nom affiché
          <input v-model="displayName" required maxlength="100" autocomplete="name">
        </label>
        <button type="submit" :disabled="!session.user || !displayName.trim() || busy('me:name')">Enregistrer</button>
      </div>
      <p v-if="nameError" class="error" role="alert">{{ nameError }}</p>
      <p class="success" role="status">{{ nameDone }}</p>
    </form>

    <form class="card" aria-labelledby="account-password-title" @submit.prevent="savePassword">
      <h2 id="account-password-title">Mot de passe</h2>
      <!-- Pour les gestionnaires de mots de passe : compte concerné -->
      <input class="sr-only" type="text" autocomplete="username" :value="session.user?.username" readonly tabindex="-1" aria-hidden="true">
      <label class="field">Mot de passe actuel
        <input v-model="pwd.current" type="password" required autocomplete="current-password">
      </label>
      <label class="field">Nouveau mot de passe (10 caractères minimum)
        <input v-model="pwd.next" type="password" required autocomplete="new-password">
      </label>
      <label class="field">Confirmation du nouveau mot de passe
        <input v-model="pwd.confirm" type="password" required autocomplete="new-password">
      </label>
      <p v-if="pwdError" class="error" role="alert">{{ pwdError }}</p>
      <p class="success" role="status">{{ pwdDone }}</p>
      <div class="actions">
        <button type="submit" :disabled="busy('me:password')">Changer le mot de passe</button>
      </div>
    </form>

    <article class="card">
      <h2 id="account-theme-title">Thème du panel</h2>
      <fieldset class="radios" aria-labelledby="account-theme-title">
        <label v-for="[value, label] in THEME_CHOICES" :key="value">
          <input type="radio" name="theme" :value="value" :checked="theme.pref === value" @change="setThemePref(value)">
          {{ label }}
        </label>
      </fieldset>
      <p class="muted small-note">« Système » suit le réglage de l’appareil. Les overlays ne changent pas.</p>
    </article>
  </div>
</template>
