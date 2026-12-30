<script setup>
// Coquille du panel connecté : barre du haut (marque, fil d'Ariane, état, thème, compte), messages, contenu
import { computed, watch } from 'vue';
import { session, live, ui, currentProject, logout, undoLastChange, busy } from '../api.js';
import { route, go, routeHash } from '../router.js';
import { isSolo, adminSections } from '../edition.js';
import { isLive } from '../live.js';
import { useMenuButton } from '../menuButton.js';
import Icon from './Icon.vue';
import ThemeToggle from './ThemeToggle.vue';

// Fil d'Ariane : seulement sur la page du projet ouvert. L'espace ramène toujours à l'accueil : la page
// organisation est réservée à ses admins, un membre y serait refoulé et le projet ouvert fermé en plein direct.
const crumb = computed(() => {
  if (route.name !== 'project' || currentProject.id !== route.id) return null;
  const { space, name } = currentProject;
  return space?.kind === 'org' && !isSolo(session.user)
    ? { space: space.name, href: '#/', name }
    : { space: 'Mes projets', href: '#/', name };
});

const initials = computed(() => String(session.user?.displayName || session.user?.username || '')
  .trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] || '').join('').toUpperCase());

// Menu du compte ; l'administration ouvre sa première section (solo : « Serveur »)
const adminHref = computed(() => routeHash({ name: 'admin', section: adminSections(session.user)[0] }));
const { open, wrap, button, openMenu, closeMenu, onButtonKey, onMenuKey, onEscape, onFocusOut } = useMenuButton();
watch(() => route.name, () => closeMenu());
// Entrée de la page déjà affichée : la vue ne change pas, le focus revient sur le bouton (sinon il se perd)
const pick = (name) => closeMenu(route.name === name);

async function signOut() {
  closeMenu();
  await logout();
  go({ name: 'home' }, { replace: true });
}
</script>

<template>
  <header class="topbar">
    <!-- Alertes d'antenne de la vue (sortie déconnectée), au-dessus de tout -->
    <div id="topalerts"></div>

    <div v-if="isLive(session.user)" class="live-banner" role="status">
      <Icon name="alert" />
      Session d’essai : tout sera effacé à l’extinction. Pensez à Exporter.
    </div>

    <div class="topbar-row">
      <a class="brand" href="#/" aria-label="OverlayHub, accueil">Overlay<span>Hub</span></a>
      <nav class="crumbs" aria-label="Fil d’Ariane">
        <ol v-if="crumb">
          <li><a :href="crumb.href">{{ crumb.space }}</a></li>
          <li aria-current="page">{{ crumb.name }}</li>
        </ol>
      </nav>
      <span v-if="currentProject.id" class="link" :class="{ on: live.connected }" role="status" aria-live="polite">{{ live.connected ? 'Connecté' : 'Hors ligne' }}</span>
      <span v-if="currentProject.id && live.connected" class="pill mono" title="Sorties (vMix, pages d’overlay ouvertes) connectées à ce projet, panels non comptés">
        {{ live.clients }} sortie{{ live.clients > 1 ? 's' : '' }} vMix
      </span>
      <ThemeToggle />
      <div ref="wrap" class="account" @keydown.esc="onEscape" @focusout="onFocusOut">
        <button ref="button" type="button" class="avatar" aria-haspopup="menu" :aria-expanded="open" aria-controls="account-menu"
          :aria-label="session.user ? `Menu du compte de ${session.user.displayName}` : 'Menu du compte'"
          @click="open ? closeMenu() : openMenu()" @keydown="onButtonKey">
          <template v-if="initials">{{ initials }}</template>
          <Icon v-else name="user" />
        </button>
        <ul v-show="open" id="account-menu" class="menu" role="menu" aria-label="Compte" @keydown="onMenuKey">
          <li v-if="session.user" class="who" role="none">{{ session.user.displayName }}</li>
          <li role="none"><a role="menuitem" tabindex="-1" href="#/compte" @click="pick('account')"><Icon name="user" /> Mon compte</a></li>
          <li v-if="session.user?.isAdmin" role="none"><a role="menuitem" tabindex="-1" :href="adminHref" @click="pick('admin')"><Icon name="settings" /> Administration</a></li>
          <li class="sep" role="separator"></li>
          <li role="none"><button type="button" role="menuitem" tabindex="-1" @click="signOut"><Icon name="logout" /> Déconnexion</button></li>
        </ul>
      </div>
    </div>

    <div v-if="currentProject.id && !live.connected" class="offline-banner" role="alert">
      <Icon name="wifiOff" />
      Connexion perdue avec le serveur : l’état affiché peut être faux. Les boutons d’antenne sont bloqués jusqu’au retour.
    </div>

    <div class="messages">
      <div v-if="ui.error" class="alert" role="alert">
        <Icon name="alert" />
        <span class="grow">{{ ui.error }}</span>
        <button class="ghost icon" aria-label="Fermer le message d’erreur" @click="ui.error = ''"><Icon name="close" /></button>
      </div>

      <div v-if="ui.notice" class="alert" role="alert">
        <Icon name="alert" />
        <span class="grow">{{ ui.notice }}</span>
        <button class="ghost icon" aria-label="Fermer ce message" @click="ui.notice = ''"><Icon name="close" /></button>
      </div>

      <div v-if="ui.lastChange" class="undo-bar" role="status">
        <span>Réglage appliqué en direct : <strong>{{ ui.lastChange.label }}</strong></span>
        <button class="ghost" :disabled="busy('undo') || !live.connected" @click="undoLastChange"><Icon name="undo" /> Annuler</button>
        <button class="ghost icon" aria-label="Masquer ce rappel" @click="ui.lastChange = null"><Icon name="close" /></button>
      </div>
    </div>

    <!-- Sous-navigation de la vue (téléportée ici pour rester dans la barre collante) -->
    <div id="subnav"></div>
  </header>

  <main>
    <slot />
  </main>
</template>
