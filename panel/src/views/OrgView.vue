<script setup>
// Gestion d'une organisation (admins de l'org et administrateur du serveur) : nom et membres
import { ref, watch } from 'vue';
import { session, ui, run, busy, listOrgs, listMembers, renameOrg } from '../api.js';
import { route, go } from '../router.js';
import OrgMembers from '../components/OrgMembers.vue';

const props = defineProps({ id: { type: Number, required: true } });

const org = ref(null);
const name = ref('');
const loadError = ref('');
const stillHere = () => route.name === 'org' && route.id === props.id && !!session.token;

// Simple membre ou organisation inconnue : accueil, avec le message du serveur
function leave(message) {
  if (!stillHere()) return;
  go({ name: 'home' }, { replace: true });
  ui.notice = message;
}

// Lit l'organisation et vérifie le droit de la gérer (relu après chaque action sur les membres)
async function load(left = false) {
  loadError.value = '';
  try {
    const found = (await listOrgs()).find((o) => o.id === props.id);
    if (!found) {
      if (left) return leave(`Vous avez quitté « ${org.value.name} ».`);
      await listMembers(props.id); // répond 404 « Organisation introuvable »
      return leave('Organisation introuvable');
    }
    if (found.role !== 'admin' && !session.user?.isAdmin) return leave('Réservé aux admins de l’organisation');
    if (!org.value || org.value.name !== found.name) name.value = found.name;
    org.value = found;
  } catch (e) {
    if (e.status === 404 || e.status === 403) leave(e.message);
    else loadError.value = e.message;
  }
}

// Il faut savoir si le compte est administrateur du serveur (il arrive après la page au rechargement)
watch(() => !!session.user, (known) => { if (known) load(); }, { immediate: true });

const renameError = ref('');
const renamed = ref('');
async function rename() {
  const value = name.value.trim();
  if (!value || busy('org:rename')) return;
  renameError.value = '';
  renamed.value = '';
  const done = await run(() => renameOrg(props.id, value), 'org:rename', (m) => { renameError.value = m; });
  if (!done) return;
  org.value = { ...org.value, name: done.name };
  name.value = done.name;
  renamed.value = 'Organisation renommée.';
}
</script>

<template>
  <div class="page">
    <h1 tabindex="-1">{{ org ? org.name : 'Organisation' }}</h1>

    <p v-if="!org && loadError" class="muted" role="alert">
      Organisation non chargée ({{ loadError }}) <button type="button" class="ghost small" @click="load()">Réessayer</button>
    </p>
    <p v-else-if="!org" class="muted" role="status">Chargement de l’organisation…</p>
    <template v-else>
      <p v-if="loadError" class="error" role="alert">
        Organisation non relue ({{ loadError }}) <button type="button" class="ghost small" @click="load()">Réessayer</button>
      </p>
      <form class="card" aria-labelledby="org-rename-title" @submit.prevent="rename">
        <h2 id="org-rename-title">Nom de l’organisation</h2>
        <div class="form-row">
          <label class="field">Nom
            <input v-model="name" required maxlength="100" autocomplete="off">
          </label>
          <button type="submit" :disabled="!name.trim() || name.trim() === org.name || busy('org:rename')">Renommer</button>
        </div>
        <p v-if="renameError" class="error" role="alert">{{ renameError }}</p>
        <p class="success" role="status">{{ renamed }}</p>
      </form>

      <OrgMembers :oid="id" :org-name="org.name" @changed="load" />
    </template>
  </div>
</template>
