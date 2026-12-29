<script setup>
// Onglets Sorties (sources navigateur, clé publique) et Pilotage (Companion, SSN, téléphone : clé de contrôle)
import { computed, ref } from 'vue';
import { busy, currentProject, regenerateControlKey, run, session } from '../api.js';
import { qrSvg } from '../qr.js';
import { routeHash } from '../router.js';
import CopyButton from './CopyButton.vue';

defineProps({ part: { type: String, required: true } }); // 'sorties' | 'pilotage'

const origin = location.origin;
const dozzleUrl = `${location.protocol}//${location.hostname}:8888`;
// [page, paramètres, description]
const PAGES = [
  ['live', '', 'Écran principal du live (tous les calques)'],
  ['intro', '', 'Intro : compte à rebours de début'],
  ['pause', '', 'Pause'],
  ['end', '', 'Fin de stream'],
  ['lower', '', 'Lower thirds seuls'],
  ['bug', '', 'Cadre logo + partenaires seul'],
  ['live', '?layers=score,quiz', 'Calques au choix : bug, clock, score, quiz, lower, sponsors, cta, chat'],
  ['live', '?debug=1', 'Copie de contrôle (preview) : voyant rouge si le serveur ne répond plus'],
];
const overlays = computed(() => PAGES.map(([page, query, label]) => ({
  url: `${origin}${currentProject.urls[page] || ''}${query}`, label,
})));

const controls = [
  ['logo | clock | sponsors | scoreboard /show|hide|toggle', 'afficher / masquer'],
  ['cta/play | stop | toggle', '« Suivez-nous » (Twitch, TikTok…)'],
  ['lower/next | prev | show | hide | toggle', 'lower thirds'],
  ['lowerthird/<n°>/show', 'un lower third précis'],
  ['quiz/next | prev | show | hide | toggle | cash | duo | carre | reveal', 'quiz'],
  ['question/<n°>/show', 'une question précise'],
  ['chat/latest/show | hide | toggle', 'message du chat'],
  ['team/<n°>/win | lose | undo | plus | minus', 'score d’une équipe'],
  ['teams/reset', 'scores à zéro'],
  ['screen/<intro|pause|end>/countdown/<minutes|clear>', 'compte à rebours'],
];
// La clé pilote l'antenne : masquée à l'écran par défaut (écran de régie visible de tous), copiée en entier
const showKey = ref(false);
const controlBase = computed(() => `${origin}/api/control/${currentProject.controlKey}/`);
const shownBase = computed(() => (showKey.value ? controlBase.value : `${origin}/api/control/••••••••/`));
// Paramètre du dock Social Stream Ninja : porte la même clé, masquée avec elle
const ssnParam = (base) => `&postserver=${base}chat/ssn`;

// Page de pilotage par téléphone : même clé, donc masquée elle aussi tant que le QR code n'est pas affiché
const showQr = ref(false);
const pilotUrl = computed(() => `${origin}/${routeHash({ name: 'pilot', key: currentProject.controlKey })}`);
const shownPilotUrl = computed(() => (showQr.value ? pilotUrl.value : `${origin}/#/pilote/••••••••`));
const pilotQr = computed(() => (showQr.value ? qrSvg(pilotUrl.value) : ''));

function regenerate() {
  if (!confirm(`Régénérer la clé de contrôle de « ${currentProject.name} » ? L’ancienne clé cesse aussitôt de fonctionner : il faudra mettre à jour l’adresse de chaque bouton Companion de ce projet. Le dock Social Stream Ninja devra recevoir la nouvelle adresse. Les téléphones de pilotage seront aussi déconnectés et devront rescanner le QR code.`)) return;
  run(regenerateControlKey, 'projects:control-key');
}
</script>

<template>
  <div class="addresses">
    <article v-if="part === 'sorties'" class="card">
      <div class="card-head"><h2>Sources navigateur (1920×1080)</h2></div>
      <p class="muted">À ajouter comme « source navigateur » dans votre logiciel de stream (vMix, OBS…).</p>
      <ul class="address-list">
        <li v-for="o in overlays" :key="o.url">
          <span class="address-label">{{ o.label }}</span>
          <code class="mono">{{ o.url }}</code>
          <CopyButton :text="o.url" :label="o.label" />
        </li>
      </ul>
    </article>

    <template v-else>
    <article class="card">
      <div class="card-head"><h2>Companion / Stream Deck</h2></div>
      <div class="address">
        <code class="mono">{{ shownBase }}</code>
        <button type="button" class="ghost small" :aria-pressed="showKey" @click="showKey = !showKey">Afficher la clé</button>
        <CopyButton :text="controlBase" label="adresse de pilotage Companion" />
        <button type="button" class="ghost small" :disabled="busy('projects:control-key')" @click="regenerate">Régénérer la clé</button>
      </div>
      <p class="muted">Ajouter l’une des actions ci-dessous à la fin de cette adresse, propre à ce projet. Requêtes POST (GET seulement si <code>CONTROL_ALLOW_GET=true</code> dans le <code>.env</code> du serveur).</p>
      <ul class="command-list">
        <li v-for="[p, l] in controls" :key="p"><code class="mono">{{ p }}</code> <span class="muted">{{ l }}</span></li>
      </ul>
    </article>

    <article class="card">
      <div class="card-head"><h2>Social Stream Ninja</h2></div>
      <div class="address">
        <code class="mono">{{ ssnParam(shownBase) }}</code>
        <CopyButton :text="ssnParam(controlBase)" label="paramètre Social Stream Ninja" />
      </div>
      <p class="muted">À ajouter à la fin de l'adresse du dock SSN. Ce paramètre contient la clé de contrôle : bouton « Afficher la clé » de la carte « Companion / Stream Deck » pour le lire en entier.</p>
    </article>

    <article class="card">
      <div class="card-head"><h2>Pilotage par téléphone</h2></div>
      <div class="address">
        <code class="mono">{{ shownPilotUrl }}</code>
        <CopyButton :text="pilotUrl" label="lien de pilotage par téléphone" />
        <button type="button" class="ghost small" @click="showQr = !showQr">{{ showQr ? 'Masquer le QR code' : 'Afficher le QR code' }}</button>
      </div>
      <!-- SVG produit localement par qr.js, à partir de la seule adresse du pilotage -->
      <div v-if="showQr" class="qr-code" role="img" aria-label="QR code du lien de pilotage par téléphone" v-html="pilotQr"></div>
      <p class="muted">Toute personne qui a ce lien peut piloter l'antenne. Après l'événement, régénérez la clé de contrôle : bouton « Régénérer la clé » de la carte « Companion / Stream Deck » ci-dessus.</p>
    </article>

    <article v-if="session.user?.isAdmin" class="card">
      <div class="card-head"><h2>Serveur</h2></div>
      <p>Conteneurs et journaux : <a class="mono" :href="dozzleUrl" target="_blank" rel="noopener">{{ dozzleUrl }}</a></p>
    </article>
    </template>
  </div>
</template>
