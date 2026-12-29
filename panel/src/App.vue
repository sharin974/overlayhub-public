<script setup>
// Aiguillage des vues : pilotage par téléphone (sans compte), connexion, ou coquille + vue désignée par l'adresse (router.js)
import { computed, onMounted, onUnmounted, watch } from 'vue';
import {
  session, ui, currentProject, enterProject, leaveProject, restoreSession, refreshProject,
  enterPilot, leavePilot, PILOT_STORAGE_KEY,
} from './api.js';
import { route, go } from './router.js';
import { isSolo, adminSections } from './edition.js';
import AppShell from './components/AppShell.vue';
import LoginView from './views/LoginView.vue';
import HomeView from './views/HomeView.vue';
import NewProjectView from './views/NewProjectView.vue';
import ProjectView from './views/ProjectView.vue';
import AccountView from './views/AccountView.vue';
import OrgView from './views/OrgView.vue';
import AdminView from './views/AdminView.vue';
import PilotView from './views/PilotView.vue';

const projectId = computed(() => (route.name === 'project' ? route.id : null));

// Clé à piloter : null hors de la page de pilotage ; vide s'il n'y en a aucune à essayer (lien hors format,
// ou #/pilote sans clé mémorisée)
function storedPilotKey() {
  try { return localStorage.getItem(PILOT_STORAGE_KEY) || ''; } catch { return ''; }
}
const pilotKey = computed(() => {
  if (route.name !== 'pilot') return null;
  return route.invalid ? '' : route.key || storedPilotKey();
});
// Entrée et sortie du mode pilote ; le compte du panel n'est lu que hors de la page de pilotage
watch(pilotKey, (key) => {
  if (key) {
    enterPilot(key);
    return;
  }
  leavePilot();
  if (key === null) restoreSession();
}, { immediate: true });

// L'adresse décide du projet ouvert : on l'ouvre en y arrivant, on le quitte en partant
watch([() => session.token, projectId], ([token, id]) => {
  if (!token) return; // déconnexion : api.js a déjà fermé le projet
  if (id !== null) enterProject(id);
  else leaveProject();
}, { immediate: true });
// Projet perdu (supprimé, accès retiré) pendant qu'on est sur sa page : retour à l'accueil, message conservé
watch(() => currentProject.id, (id, before) => {
  if (!id && before && session.token && projectId.value === before) go({ name: 'home' }, { replace: true });
});

// Message de l'accueil (projet perdu, organisation refusée) : il ne suit pas sur les autres pages
watch(() => route.name, (name, before) => {
  if (before !== 'home') return;
  ui.notice = '';
  ui.report = null;
});

// Administration réservée, et en version solo ni organisations ni sections des comptes (le serveur le vérifie
// aussi) ; attend que le compte soit lu
watch([() => route.name, () => route.section, () => session.user], ([name, section, user]) => {
  if (!user) return;
  const refused = (name === 'admin' && (!user.isAdmin || !adminSections(user).includes(section)))
    || (name === 'org' && isSolo(user));
  if (refused) go({ name: 'home' }, { replace: true });
}, { immediate: true });

// Changement de vue : focus sur son titre (pas pour un simple changement d'onglet, qui garde le focus sur l'onglet)
watch([() => !!session.token, () => route.name, () => route.id], ([logged]) => {
  if (logged) document.querySelector('main h1')?.focus();
}, { flush: 'post' });

// Changement d'onglet ou retour sur la page : projet relu (supprimé ou accès retiré entre-temps ?)
watch([() => route.tab, () => route.section], refreshProject);
onMounted(() => window.addEventListener('focus', refreshProject));
onUnmounted(() => window.removeEventListener('focus', refreshProject));
</script>

<template>
  <PilotView v-if="route.name === 'pilot'" />
  <LoginView v-else-if="!session.token" />
  <AppShell v-else>
    <HomeView v-if="route.name === 'home'" />
    <NewProjectView v-else-if="route.name === 'new'" />
    <ProjectView v-else-if="route.name === 'project'" />
    <AccountView v-else-if="route.name === 'account'" />
    <OrgView v-else-if="route.name === 'org' && session.user && !isSolo(session.user)" :id="route.id" :key="route.id" />
    <AdminView v-else-if="route.name === 'admin' && session.user?.isAdmin && adminSections(session.user).includes(route.section)" />
  </AppShell>
</template>
