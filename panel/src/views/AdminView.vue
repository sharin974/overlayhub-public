<script setup>
// Administration du serveur (administrateur seulement, voir App.vue) : état, comptes, organisations,
// projets et archives (sans accès à leur contenu), flux du serveur
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import {
  session, ui, run, busy, listUsers, createUser, updateUser, listOrgs, createOrg, listAllProjects, adminDeleteProject,
  listArchives, deleteArchive,
} from '../api.js';
import { route, routeHash } from '../router.js';
import { adminSections } from '../edition.js';
import { formatSize } from '../format.js';
import { scrollCurrentIntoView } from '../scrollCurrent.js';
import Icon from '../components/Icon.vue';
import { removeArchiveText } from '../archives.js';
import ArchiveList from '../components/ArchiveList.vue';
import StreamsCard from '../components/StreamsCard.vue';
import ServerHealth from '../components/ServerHealth.vue';

const LABELS = { etat: 'État du serveur', comptes: 'Comptes', orgs: 'Organisations', projets: 'Projets', serveur: 'Serveur' };
const sections = computed(() => adminSections(session.user).map((s) => [s, LABELS[s]]));
const section = computed(() => route.section);
const href = (s) => routeHash({ name: 'admin', section: s });

// Listes : null tant que pas lues
const lists = reactive({ users: null, orgs: null, projects: null, archives: null });
const READ = { users: listUsers, orgs: listOrgs, projects: listAllProjects, archives: listArchives };
const NEEDS = { etat: [], comptes: ['users'], orgs: ['orgs', 'users'], projets: ['projects', 'archives'], serveur: [] };
const fetchList = async (key) => { lists[key] = await READ[key](); };
const load = () => {
  const keys = NEEDS[section.value] || [];
  return run(() => Promise.all(keys.map(fetchList)), 'admin:load');
};
watch(section, () => {
  ui.error = '';
  load();
}, { immediate: true });
onMounted(() => nextTick(scrollCurrentIntoView));
watch(section, scrollCurrentIntoView, { flush: 'post' });
const missing = computed(() => (NEEDS[section.value] || []).some((k) => !lists[k]));

// Action puis relecture de la liste, même après un refus. La relecture ne passe pas par run(), qui
// effacerait le message de l'action.
async function act(key, list, fn, report) {
  if (busy(key)) return false;
  const ok = await run(async () => { await fn(); return true; }, key, report);
  try {
    await fetchList(list);
  } catch (e) {
    if (ok) ui.error = `C’est fait, mais la liste n’a pas été relue (${e.message})`;
  }
  return !!ok;
}

// ---------- Comptes ----------

const emptyUser = () => ({ username: '', displayName: '', password: '' });
const newUser = reactive(emptyUser());
const userError = ref('');
const userDone = ref('');
async function addUser() {
  userError.value = '';
  userDone.value = '';
  const body = { username: newUser.username.trim(), displayName: newUser.displayName.trim(), password: newUser.password };
  if (await act('admin:user:add', 'users', () => createUser(body), (m) => { userError.value = m; })) {
    Object.assign(newUser, emptyUser());
    userDone.value = `Compte « ${body.username.toLowerCase()} » créé.`;
  }
}

const isMe = (u) => u.id === session.user?.id;
const patchUser = (u, patch) => act(`admin:user:${u.id}`, 'users', () => updateUser(u.id, patch));
// Sur son propre compte, pas de question : le serveur refuse et son message s'affiche
function toggleDisabled(u) {
  if (busy(`admin:user:${u.id}`)) return;
  if (!u.disabled && !isMe(u) && !confirm(`Désactiver « ${u.username} » ? Ses sessions sont coupées.`)) return;
  patchUser(u, { disabled: !u.disabled });
}
function toggleAdmin(u) {
  if (busy(`admin:user:${u.id}`)) return;
  const question = u.isAdmin
    ? `Retirer l’administration du serveur à « ${u.username} » ?`
    : `Donner l’administration du serveur à « ${u.username} » ? Il pourra gérer tous les comptes et supprimer tous les projets.`;
  if (!isMe(u) && !confirm(question)) return;
  patchUser(u, { isAdmin: !u.isAdmin });
}

// Réinitialisation du mot de passe, dans une boîte de dialogue
const reset = reactive({ user: null, password: '', shown: false, error: '' });
const resetDialog = ref(null);
watch(resetDialog, (el) => el?.showModal(), { flush: 'post' });
function openReset(u) {
  userDone.value = '';
  Object.assign(reset, { user: u, password: '', shown: false, error: '' });
}
const closeReset = () => resetDialog.value?.close();
async function sendReset() {
  const u = reset.user;
  const key = `admin:user:${u.id}`;
  if (busy(key)) return;
  reset.error = '';
  // Boîte fermée (ou rouverte pour un autre compte) pendant l'envoi : le refus s'affiche en haut de page
  const ok = await run(async () => { await updateUser(u.id, { password: reset.password }); return true; }, key, (m) => {
    if (reset.user?.id === u.id) reset.error = m;
    else ui.error = `Mot de passe de « ${u.username} » non changé : ${m}`;
  });
  if (!ok) return;
  userDone.value = `Mot de passe de « ${u.username} » changé, ses sessions sont coupées.`;
  if (reset.user?.id === u.id) closeReset();
  // Son propre mot de passe : la session est coupée, on le constate tout de suite (retour à la connexion)
  if (isMe(u)) run(() => fetchList('users'));
}

// ---------- Organisations ----------

const newOrg = reactive({ name: '', adminId: null });
const orgError = ref('');
const orgDone = ref('');
const candidates = computed(() => (lists.users || []).filter((u) => !u.disabled));
async function addOrg() {
  const name = newOrg.name.trim();
  if (!name || newOrg.adminId === null) return;
  orgError.value = '';
  orgDone.value = '';
  if (await act('admin:org:add', 'orgs', () => createOrg(name, newOrg.adminId), (m) => { orgError.value = m; })) {
    Object.assign(newOrg, { name: '', adminId: null });
    orgDone.value = `Organisation « ${name} » créée.`;
  }
}

// ---------- Projets ----------

const projectsTitle = ref(null);
async function removeProject(p) {
  if (busy(`admin:project:${p.id}`)) return;
  if (!confirm(`Supprimer « ${p.name} » et tous ses fichiers ? C’est définitif.`)) return;
  // La ligne disparaît avec son bouton : focus sur le titre du tableau
  if (await act(`admin:project:${p.id}`, 'projects', () => adminDeleteProject(p.id))) projectsTitle.value?.focus();
}
async function removeArchive(a) {
  if (busy(`archives:del:${a.id}`)) return;
  if (!confirm(removeArchiveText(a.name))) return;
  if (await act(`archives:del:${a.id}`, 'archives', () => deleteArchive(a.id))) projectsTitle.value?.focus();
}
</script>

<template>
  <div class="page">
    <h1 tabindex="-1">Administration</h1>
    <Teleport defer to="#subnav">
      <nav class="tabs" aria-label="Sections de l’administration">
        <a v-for="[s, l] in sections" :key="s" :href="href(s)" :aria-current="section === s ? 'page' : undefined">{{ l }}</a>
      </nav>
    </Teleport>

    <p v-if="missing && busy('admin:load')" class="muted" role="status">Chargement…</p>
    <p v-else-if="missing" class="muted">Liste non chargée. <button type="button" class="ghost small" @click="load">Réessayer</button></p>

    <ServerHealth v-else-if="section === 'etat'" />

    <template v-else-if="section === 'comptes'">
      <article class="card">
        <h2>Comptes</h2>
        <p class="success" role="status">{{ userDone }}</p>
        <div class="table-scroll">
          <table class="data-table">
            <caption class="sr-only">Comptes du serveur</caption>
            <thead>
              <tr><th scope="col">Identifiant</th><th scope="col">Nom</th><th scope="col">État</th><th scope="col"><span class="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              <tr v-for="u in lists.users" :key="u.id">
                <th scope="row" class="mono">{{ u.username }}</th>
                <td>{{ u.displayName }}</td>
                <td>
                  <span v-if="u.disabled" class="tag warn">Désactivé</span>
                  <span v-else class="tag">Actif</span>
                  <span v-if="u.isAdmin" class="tag">Administrateur</span>
                </td>
                <td>
                  <div class="row-actions">
                    <button type="button" class="ghost small" aria-haspopup="dialog" :aria-label="`Réinitialiser le mot de passe de ${u.username}`"
                      @click="openReset(u)">Mot de passe</button>
                    <button type="button" class="ghost small" :aria-label="`${u.disabled ? 'Réactiver' : 'Désactiver'} ${u.username}`"
                      :aria-disabled="busy(`admin:user:${u.id}`)" @click="toggleDisabled(u)">{{ u.disabled ? 'Réactiver' : 'Désactiver' }}</button>
                    <button type="button" class="ghost small" :aria-label="`${u.isAdmin ? 'Retirer l’administration à' : 'Donner l’administration à'} ${u.username}`"
                      :aria-disabled="busy(`admin:user:${u.id}`)" @click="toggleAdmin(u)">{{ u.isAdmin ? 'Retirer l’admin' : 'Rendre admin' }}</button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </article>

      <form class="card" aria-labelledby="user-add-title" @submit.prevent="addUser">
        <h2 id="user-add-title">Créer un compte</h2>
        <div class="form-row">
          <label class="field">Identifiant
            <input v-model="newUser.username" required maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false">
          </label>
          <label class="field">Nom affiché
            <input v-model="newUser.displayName" required maxlength="100" autocomplete="off">
          </label>
          <label class="field">Mot de passe (10 caractères minimum)
            <input v-model="newUser.password" type="password" required autocomplete="new-password">
          </label>
          <button type="submit" :disabled="busy('admin:user:add')">Créer</button>
        </div>
        <p v-if="userError" class="error" role="alert">{{ userError }}</p>
      </form>
    </template>

    <template v-else-if="section === 'orgs'">
      <article class="card">
        <h2>Organisations</h2>
        <p v-if="!lists.orgs.length" class="muted">Aucune organisation.</p>
        <ul v-else class="list">
          <li v-for="o in lists.orgs" :key="o.id">
            <span class="grow">{{ o.name }}</span>
            <a :href="routeHash({ name: 'org', id: o.id })" :aria-label="`Gérer ${o.name}`">Gérer</a>
          </li>
        </ul>
      </article>

      <form class="card" aria-labelledby="org-add-title" @submit.prevent="addOrg">
        <h2 id="org-add-title">Créer une organisation</h2>
        <div class="form-row">
          <label class="field">Nom
            <input v-model="newOrg.name" required maxlength="100" autocomplete="off">
          </label>
          <label class="field">Admin de l’organisation
            <select v-model="newOrg.adminId" required>
              <option :value="null" disabled>Choisir…</option>
              <option v-for="u in candidates" :key="u.id" :value="u.id">{{ u.displayName }} ({{ u.username }})</option>
            </select>
          </label>
          <button type="submit" :disabled="!newOrg.name.trim() || newOrg.adminId === null || busy('admin:org:add')">Créer</button>
        </div>
        <p v-if="orgError" class="error" role="alert">{{ orgError }}</p>
        <p class="success" role="status">{{ orgDone }}</p>
      </form>
    </template>

    <template v-else-if="section === 'projets'">
    <article class="card">
      <h2 ref="projectsTitle" tabindex="-1">Tous les projets</h2>
      <p v-if="!lists.projects.length" class="muted">Aucun projet sur le serveur.</p>
      <div v-else class="table-scroll">
        <table class="data-table">
          <caption class="sr-only">Projets du serveur</caption>
          <thead>
            <tr>
              <th scope="col">Nom</th><th scope="col">Espace</th><th scope="col">Propriétaire</th>
              <th scope="col" class="num">Fichiers</th><th scope="col" class="num">Taille</th><th scope="col"><span class="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            <!-- Pas de lien vers le projet : l'administrateur n'accède pas au contenu des autres -->
            <tr v-for="p in lists.projects" :key="p.id">
              <th scope="row">{{ p.name }}</th>
              <td>{{ p.space.kind === 'org' ? p.space.name : 'Personnel' }}</td>
              <td class="mono">{{ p.ownerUsername || '—' }}</td>
              <td class="num mono">{{ p.files }}</td>
              <td class="num mono">{{ formatSize(p.bytes) }}</td>
              <td>
                <div class="row-actions">
                  <button type="button" class="ghost small danger" :aria-label="`Supprimer ${p.name}`"
                    :aria-disabled="busy(`admin:project:${p.id}`)" @click="removeProject(p)">Supprimer</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </article>

    <!-- Toutes les archives : suppression seulement (ni téléchargement ni restauration ici) -->
    <ArchiveList v-if="lists.archives.length" :archives="lists.archives" :user="session.user" delete-only @remove="removeArchive" />
    </template>

    <div v-else class="cards">
      <StreamsCard />
    </div>

    <dialog v-if="reset.user" ref="resetDialog" class="dialog" aria-labelledby="reset-title" @close="reset.user = null">
      <form @submit.prevent="sendReset">
        <div class="dialog-head">
          <h2 id="reset-title">Nouveau mot de passe de « {{ reset.user.username }} »</h2>
          <button type="button" class="ghost icon" aria-label="Fermer" @click="closeReset"><Icon name="close" /></button>
        </div>
        <label class="field">Mot de passe (10 caractères minimum)
          <input v-model="reset.password" :type="reset.shown ? 'text' : 'password'" autofocus required autocomplete="new-password"
            autocapitalize="none" spellcheck="false">
        </label>
        <button type="button" class="ghost small" :aria-pressed="reset.shown" @click="reset.shown = !reset.shown">Afficher le mot de passe</button>
        <p v-if="isMe(reset.user)" class="warn-note">C’est votre compte : vous serez déconnecté.</p>
        <p v-if="reset.error" class="error" role="alert">{{ reset.error }}</p>
        <div class="dialog-actions">
          <button type="button" class="ghost" @click="closeReset">Annuler</button>
          <button type="submit" :disabled="busy(`admin:user:${reset.user.id}`)">Changer</button>
        </div>
      </form>
    </dialog>
  </div>
</template>
