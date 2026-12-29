<script setup>
// Pilotage par téléphone (#/pilote/<clé>) : sans compte ni barre du panel, les tuiles de la Régie sur une colonne
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { live, ui, currentProject, pilot, forgetPilot, getPilotHealth } from '../api.js';
import { useHealth, healthTime } from '../health.js';
import { route, go } from '../router.js';
import { hasLayer } from '../kits.js';
import DirectConsole from '../components/DirectConsole.vue';
import LowerThirdsCard from '../components/LowerThirdsCard.vue';
import AudienceCard from '../components/AudienceCard.vue';
import ChatCard from '../components/ChatCard.vue';
import QuizCard from '../components/QuizCard.vue';
import TeamsCard from '../components/TeamsCard.vue';
import ChallengesCard from '../components/ChallengesCard.vue';
import TimerCard from '../components/TimerCard.vue';
import ThemeToggle from '../components/ThemeToggle.vue';
import LostBanner from '../components/LostBanner.vue';
import Icon from '../components/Icon.vue';

// Une clé hors format dans l'adresse n'est jamais envoyée au serveur ; « idle » : aucune clé à essayer
const state = computed(() => (route.invalid ? 'invalid' : pilot.state));
const ready = computed(() => state.value === 'ready');
const MESSAGES = {
  idle: 'Scannez le QR code de l’onglet Pilotage du projet.',
  loading: 'Chargement…',
  invalid: 'Lien invalide : scannez à nouveau le QR code (onglet Pilotage du projet).',
  expired: 'Lien expiré ou clé régénérée. Demandez un nouveau QR code.',
  deleted: 'Projet supprimé.',
};

// Sorties perdues seulement (le bandeau) ; rien sans session de pilotage ouverte
const { health, refresh, clear } = useHealth(() => (ready.value ? getPilotHealth() : null));
watch(() => [ready.value, pilot.key], () => { clear(); refresh(); });

// Mêmes cartes que la Régie (ProjectView.vue)
const has = (key) => hasLayer(currentProject.layers, key);
const hasChallenges = computed(() => has('challenge') || has('announce'));

function forget() {
  if (!confirm('Oublier ce lien ? Il faudra scanner à nouveau le QR code.')) return;
  forgetPilot();
  go({ name: 'pilot', key: null }, { replace: true }); // la clé quitte aussi l'adresse
}

// Écran allumé pendant le direct. Le navigateur relâche le verrou quand la page passe en arrière-plan :
// redemandé au retour. L'API n'existe qu'en HTTPS (ou localhost).
const WAKE_NOTE_KEY = 'overlayhub-pilot-wake-note';
const wakeSupported = 'wakeLock' in navigator;
let wakeLock = null;
let left = false;
async function keepAwake() {
  if (!wakeSupported || document.visibilityState !== 'visible' || (wakeLock && !wakeLock.released)) return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (left) lock.release();
    else wakeLock = lock;
  } catch { /* refusé (batterie faible…) : nouvel essai au retour au premier plan */ }
}

function noteSeen() {
  try { return localStorage.getItem(WAKE_NOTE_KEY) === '1'; } catch { return false; }
}
const wakeNote = ref(!wakeSupported && !noteSeen());
function hideWakeNote() {
  wakeNote.value = false;
  try { localStorage.setItem(WAKE_NOTE_KEY, '1'); } catch { /* reviendra au prochain chargement */ }
}

// Écran d'accueil : le manifeste n'est annoncé que sur cette page
let manifest = null;
onMounted(() => {
  manifest = Object.assign(document.createElement('link'), { rel: 'manifest', href: '/pilote.webmanifest' });
  document.head.append(manifest);
  document.addEventListener('visibilitychange', keepAwake);
  keepAwake();
});
onUnmounted(() => {
  left = true;
  manifest?.remove();
  document.removeEventListener('visibilitychange', keepAwake);
  wakeLock?.release();
});
</script>

<template>
  <div class="pilot">
    <header class="topbar">
      <LostBanner v-if="ready" :lost="health.data?.lost" :now="healthTime(health)" />
      <div class="topbar-row">
        <h1 tabindex="-1">{{ ready ? currentProject.name : 'Pilotage' }}</h1>
        <ThemeToggle />
        <p v-if="ready" class="pilot-status">
          <span class="link" :class="{ on: live.connected }" role="status" aria-live="polite">{{ live.connected ? 'Connecté' : 'Hors ligne' }}</span>
          <span v-if="live.connected" class="pill mono" title="Sorties (vMix, pages d’overlay ouvertes) connectées à ce projet">
            {{ live.clients }} sortie{{ live.clients > 1 ? 's' : '' }} vMix
          </span>
        </p>
      </div>
      <div v-if="ready && !live.connected" class="offline-banner" role="alert">
        <Icon name="wifiOff" />
        Connexion perdue avec le serveur : l’état affiché peut être faux. Les boutons d’antenne sont bloqués jusqu’au retour.
      </div>
      <div class="messages">
        <div v-if="ui.error" class="alert" role="alert">
          <Icon name="alert" />
          <span class="grow">{{ ui.error }}</span>
          <button class="ghost icon" aria-label="Fermer le message d’erreur" @click="ui.error = ''"><Icon name="close" /></button>
        </div>
      </div>
    </header>

    <main>
      <div v-if="wakeNote" class="alert" role="note">
        <Icon name="alert" />
        <span class="grow">Sans HTTPS, le navigateur ne peut pas garder l’écran allumé : désactivez la mise en veille du téléphone pendant le direct.</span>
        <button class="ghost icon" aria-label="Masquer cette note" @click="hideWakeNote"><Icon name="close" /></button>
      </div>

      <template v-if="ready">
        <DirectConsole />
        <LowerThirdsCard v-if="has('lower')" :edit="false" />
        <AudienceCard v-if="has('audience')" :edit="false" />
        <ChatCard v-if="has('chat')" :edit="false" />
        <QuizCard v-if="has('quiz')" :edit="false" />
        <TeamsCard v-if="has('scoreboard')" :edit="false" />
        <ChallengesCard v-if="hasChallenges" :edit="false" />
        <TimerCard v-if="has('timer')" :edit="false" />
      </template>
      <p v-else class="pilot-message" role="status">{{ MESSAGES[state] }}</p>

      <button v-if="state === 'ready' || state === 'loading'" type="button" class="ghost pilot-forget" @click="forget">Oublier ce lien</button>
    </main>
  </div>
</template>
