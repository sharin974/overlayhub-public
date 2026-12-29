<script setup>
// Écran plein cadre (intro / pause / fin) : textes, options, fond (image ou vidéo WebM), compte à rebours
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  live, ui, currentProject, run, busy, setScreen, screenCountdown, uploadScreenBg, deleteScreenBg, screenBgToAll, BG_ACCEPT,
} from '../api.js';
import Icon from './Icon.vue';
import FilePick from './FilePick.vue';

const props = defineProps({ kind: { type: String, required: true }, label: { type: String, required: true } });

const screen = computed(() => live.screens[props.kind]);
const TEAMS_HINT = {
  intro: 'Équipe A VS Équipe B sous le titre',
  pause: 'Noms et scores des équipes sous le titre',
  end: 'Vainqueur (ou égalité) et score final, à la place du titre',
};
const set = (patch, what) => setScreen(props.kind, patch, `${props.label} : ${what}`);
const k = (a) => `screen:${props.kind}:${a}`;
const id = (f) => `scr-${props.kind}-${f}`;
const minutes = ref(props.kind === 'pause' ? 10 : 30);
const at = ref('');
const now = ref(Date.now());
let timer;
onMounted(() => { timer = setInterval(() => { now.value = Date.now() + live.clockOffset; }, 500); });
onUnmounted(() => clearInterval(timer));

const remaining = computed(() => {
  if (!screen.value?.countdownTo) return null;
  const left = Math.max(0, new Date(screen.value.countdownTo).getTime() - now.value);
  const h = Math.floor(left / 3600000);
  const m = Math.floor((left % 3600000) / 60000);
  const s = Math.floor((left % 60000) / 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return left ? `${h ? `${h}:` : ''}${pad(m)}:${pad(s)}` : 'terminé';
});
const target = computed(() => (screen.value?.countdownTo
  ? new Date(screen.value.countdownTo).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ''));

// Heure « HH:MM » → prochaine occurrence (aujourd'hui ou demain)
function setAt() {
  const [h, m] = at.value.split(':').map(Number);
  if (Number.isNaN(h)) return;
  const d = new Date();
  d.setHours(h, m || 0, 0, 0);
  if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
  run(() => screenCountdown(props.kind, { at: d.toISOString() }), k('at'));
}

// Fond déjà identique sur les 3 écrans : bouton inutile
const sameEverywhere = computed(() => Object.values(live.screens).every((s) => s.background === screen.value?.background));
function toAll() {
  if (confirm('Remplacer le fond des 3 écrans par celui-ci ?')) run(() => screenBgToAll(props.kind), k('all'));
}

// Envoi du fond : hors de run(), il a sa propre barre de progression et ne bloque aucun autre bouton
const sending = ref(false);
async function onBg(file) {
  sending.value = true;
  try {
    await uploadScreenBg(props.kind, file);
  } catch (e) {
    ui.error = `Fond ${props.label} : ${e.message}`;
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <article v-if="screen" class="card">
    <div class="card-head">
      <h2>{{ label }}</h2>
      <a class="muted push" :href="trialUrl(currentProject.urls[kind])" target="_blank" rel="noopener">Voir l’écran</a>
    </div>
    <span class="live-note" style="justify-self: start">Appliqué en direct sur l’input vMix « {{ label }} » (adresse dans l’onglet Sorties)</span>
    <label class="field">Surtitre<input :value="screen.eyebrow" placeholder="ex. Le direct commence bientôt" maxlength="300" @change="set({ eyebrow: $event.target.value }, 'surtitre')"></label>
    <label class="field">Titre<input :value="screen.title" placeholder="« QUIZ|BATTLE » : deux lignes, deux couleurs" maxlength="300" @change="set({ title: $event.target.value }, 'titre')"></label>
    <label class="field">Sous-titre<input :value="screen.subtitle" maxlength="300" @change="set({ subtitle: $event.target.value }, 'sous-titre')"></label>

    <div class="row wrap">
      <label><input type="checkbox" :checked="screen.showLogo" @change="set({ showLogo: $event.target.checked }, 'logo')"> Logo</label>
      <label><input type="checkbox" :checked="screen.showSponsors" @change="set({ showSponsors: $event.target.checked }, 'partenaires')"> Partenaires</label>
      <label><input type="checkbox" :checked="screen.showCountdown" @change="set({ showCountdown: $event.target.checked }, 'compte à rebours')"> Compte à rebours</label>
      <label :title="TEAMS_HINT[kind]"><input type="checkbox" :checked="screen.showTeams" @change="set({ showTeams: $event.target.checked }, 'équipes')"> Équipes</label>
    </div>
    <label v-if="screen.showSponsors" class="field">Style des logos partenaires
      <select :value="screen.sponsorStyle" @change="set({ sponsorStyle: $event.target.value }, 'style des partenaires')">
        <option value="frame">Sur un cadre (conseillé : tous les logos)</option>
        <option value="color">Couleurs d’origine</option>
        <option value="white">En blanc (PNG / SVG détourés seulement)</option>
      </select>
    </label>
    <p v-if="screen.showSponsors && screen.sponsorStyle === 'white'" class="team-warn small-note">En blanc, un logo sur fond plein (JPEG, PNG non détouré) devient un pavé blanc.</p>

    <template v-if="screen.showCountdown">
      <div v-if="remaining" class="countdown-box" role="timer" aria-live="off">
        <strong>{{ remaining }}</strong>
        <span v-if="target" class="muted">jusqu’à {{ target }}</span>
      </div>
      <div class="row wrap">
        <label class="sr-only" :for="id('min')">Durée du compte à rebours, en minutes</label>
        <input :id="id('min')" v-model.number="minutes" type="number" min="1" max="1440">
        <button :disabled="busy(k('min'))" @click="run(() => screenCountdown(kind, { minutes }), k('min'))">min à partir de maintenant</button>
      </div>
      <div class="row wrap">
        <label class="sr-only" :for="id('at')">Heure de fin du compte à rebours</label>
        <input :id="id('at')" v-model="at" type="time">
        <button :disabled="busy(k('at')) || !at" @click="setAt">Jusqu’à cette heure</button>
        <button class="ghost" :disabled="busy(k('clear')) || !screen.countdownTo" @click="run(() => screenCountdown(kind, { clear: true }), k('clear'))">Effacer</button>
      </div>
      <label class="field">Texte à la fin du décompte<input :value="screen.doneText" maxlength="300" @change="set({ doneText: $event.target.value }, 'texte de fin')"></label>
    </template>

    <div class="row wrap">
      <span class="muted">Fond :</span>
      <video v-if="screen.backgroundType === 'video'" class="thumb" :src="screen.background" muted loop autoplay playsinline></video>
      <img v-else-if="screen.background" class="thumb" :src="screen.background" alt="">
      <span v-else class="muted grow">couleurs du thème</span>
      <FilePick small :accept="BG_ACCEPT" :disabled="!!ui.upload" @pick="onBg">Image / WebM<span class="sr-only"> : fond {{ label }}</span></FilePick>
      <button v-if="screen.background" class="ghost icon danger" :aria-label="`Retirer le fond ${label}`" title="Retirer le fond" @click="run(() => deleteScreenBg(kind), k('del'))"><Icon name="close" /></button>
    </div>
    <button v-if="screen.background && !sameEverywhere" class="ghost small" :disabled="busy(k('all'))" @click="toAll">Mettre ce fond sur les 3 écrans</button>
    <div v-if="ui.upload && sending" class="upload-progress" role="status">
      <progress max="100" :value="ui.upload.pct" :aria-label="`Envoi du fond ${label}`"></progress>
      <span class="muted">{{ ui.upload.pct }} % — {{ ui.upload.name }}</span>
    </div>
    <p class="muted small-note">Vidéo : WebM (VP9) en boucle, sans son, à exporter avant l’envoi. Pendant l’envoi, le reste du panel reste utilisable.</p>
  </article>
</template>
