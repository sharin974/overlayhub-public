<script setup>
// Console du direct : une tuile par calque (nom, ce qui est à l'antenne, Afficher / À L'ANTENNE, Précédent / Suivant).
// L'édition se fait dans l'onglet Habillage.
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { live, run, busy, assetAction, currentProject, useTimerView, pilot, showChat } from '../api.js';
import { hasLayer, consoleTile, TILE_LABELS, participantWords } from '../kits.js';
import Icon from './Icon.vue';

const A = computed(() => live.assets);
const off = computed(() => !live.connected);
const act = (key, action) => run(() => assetAction(key, action), `${key}:${action}`);
// Bouton d'antenne : bloqué pendant son propre appel ou hors ligne
const lock = (key, action) => busy(`${key}:${action}`) || off.value;

const quizCurrent = computed(() => live.questions.find((q) => q.id === A.value.quiz?.config.current) || null);
const activeSponsors = computed(() => live.sponsors.filter((s) => s.active).length);
const ctaFilled = computed(() => ['twitch', 'tiktok', 'youtube', 'instagram', 'x', 'kick']
  .filter((k) => String(A.value.cta?.config[k] || '').trim()).length);
const scoreLine = computed(() => live.teams.map((t) => `${t.short || t.name} ${t.points}`).join(' – '));
// Ce que « Afficher » mettra à l'antenne : même règle que le serveur (lower.js, action « show »)
const nextLower = computed(() => live.lowerthirds.find((l) => l.id === A.value.lower?.config.current) || live.lowerthirds[0] || null);
// Épreuve du carton et de l'annonce : la courante, sinon la première (même règle que le serveur, challenges.js)
const nextChallenge = computed(() =>
  live.challenges.find((c) => c.id === A.value.challenge?.config.current) || live.challenges[0] || null);
const announced = computed(() => live.challenges.find((c) => c.id === A.value.announce?.config.current) || null);
const challengeLabel = (c) => `${c.number}. ${c.name}`;
const timer = useTimerView();
const words = computed(() => participantWords(A.value.scoreboard?.config.participants));
// Talkshow : question du public à l'antenne, sinon celle que « Afficher » mettra (la courante, sinon la première,
// même règle que le serveur, audience.js)
const audienceOn = computed(() => (A.value.audience?.visible
  ? live.audience.find((q) => q.id === A.value.audience.config.current) || null : null));
const audienceNext = computed(() =>
  live.audience.find((q) => q.id === A.value.audience?.config.current) || live.audience[0] || null);
const excerpt = (text, n = 48) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);
// Chat : message à l'antenne, sinon celui que « Afficher » mettra (le courant, sinon le plus récent : chat.js)
const chatCurrent = computed(() => live.chat.find((m) => m.id === A.value.chat?.config.current) || null);
const chatNext = computed(() => chatCurrent.value || live.chat[0] || null);
// Style de kit : sans image, le nom du projet tient lieu de logo
const kitStyle = computed(() => !!currentProject.style && currentProject.style !== 'classique');
const SPONSOR_MODES = { bug: 'dans le cadre du logo', carousel: 'carrousel', ticker: 'bandeau défilant' };
const MODES = { cash: 'Cash', duo: 'Duo', carre: 'Carré' };

// Une tuile : on (à l'antenne), detail, action envoyée par son bouton, empty (rien à montrer : mise à l'antenne bloquée,
// jamais le retrait),
// verb (ce que fait le bouton quand le calque est à l'antenne), idle (texte du bouton hors antenne ; idleLabel : son nom
// accessible s'il diffère),
// wide (pleine largeur, avec boutons en plus). Seuls les calques du type de projet ont une tuile, sauf un calque
// hors kit mis à l'antenne (par Companion) : sa tuile reste, marquée « hors kit », pour pouvoir le masquer.
const tiles = computed(() => {
  const a = A.value;
  const layer = (key, name, on, detail, empty = false, extra = {}) => {
    const tile = consoleTile(currentProject.layers, key, on);
    return a[key] && tile.shown
      && { key, name, on: !!on, outside: tile.outside, detail, empty, action: 'toggle', verb: 'masquer', idle: 'Afficher', ...extra };
  };
  return [
    layer('lower', 'Lower third', live.lowerthird,
      live.lowerthird ? live.lowerthird.title
        : nextLower.value ? `Prêt : ${nextLower.value.title} · ${live.lowerthirds.length} au total` : 'Aucun lower third prêt',
      !live.lowerthird && !live.lowerthirds.length, { action: live.lowerthird ? 'hide' : 'show', target: nextLower.value?.title, wide: true }),
    layer('quiz', 'Quiz', live.quiz.visible,
      quizCurrent.value
        ? `${quizCurrent.value.question} · ${MODES[live.quiz.mode]}${live.quiz.reveal ? ' · révélée' : ''}`
        : 'Aucune question choisie',
      !live.questions.length, { wide: true }),
    layer('scoreboard', 'Scores', a.scoreboard?.visible, live.teams.length ? scoreLine.value : words.value.none,
      !live.teams.length, { wide: true }),
    layer('challenge', TILE_LABELS.challenge, a.challenge?.visible,
      nextChallenge.value ? challengeLabel(nextChallenge.value) : 'Aucune épreuve',
      !live.challenges.length, { target: nextChallenge.value?.name }),
    layer('announce', TILE_LABELS.announce, a.announce?.visible,
      a.announce?.visible && announced.value ? challengeLabel(announced.value)
        : nextChallenge.value ? `Prête : ${challengeLabel(nextChallenge.value)}` : 'Aucune épreuve',
      !live.challenges.length,
      { action: a.announce?.visible ? 'hide' : 'show', idle: 'Annoncer', idleLabel: 'Annoncer en plein écran', target: nextChallenge.value?.name }),
    layer('timer', TILE_LABELS.timer, a.timer?.visible,
      `${timer.text.value} · ${timer.running.value ? 'en marche' : 'en pause'}`),
    layer('ranking', TILE_LABELS.ranking, a.ranking?.visible,
      live.teams.length ? `${a.ranking?.config.title || 'Classement'} · ${live.teams.length} ${words.value.many}`
        : words.value.none,
      !live.teams.length),
    layer('topic', TILE_LABELS.topic, a.topic?.visible,
      a.topic?.config.text?.trim() || 'Aucun sujet (Habillage)', !a.topic?.config.text?.trim()),
    layer('audience', TILE_LABELS.audience, a.audience?.visible,
      audienceOn.value ? audienceOn.value.text
        : audienceNext.value ? `Prête : ${excerpt(audienceNext.value.text)}` : 'Aucune question',
      !live.audience.length, { target: audienceNext.value && excerpt(audienceNext.value.text) }),
    layer('chat', TILE_LABELS.chat, a.chat?.visible,
      a.chat?.visible && chatCurrent.value ? chatCurrent.value.text
        : chatNext.value ? `Prêt : ${excerpt(chatNext.value.text)}` : 'Aucun message',
      !live.chat.length, {
        target: chatNext.value && excerpt(chatNext.value.text),
        // « Afficher » envoie le message annoncé, pas « le dernier au moment du clic »
        run: a.chat?.visible ? null : () => run(() => showChat(chatNext.value.id), 'chat:toggle'),
        steady: !a.chat?.visible,
      }),
    layer('logo', 'Logo / cadre', a.logo?.visible,
      a.logo?.url ? (a.logo.config.position === 'top-left' ? 'Haut gauche' : 'Haut droite')
        : kitStyle.value ? 'Nom du projet (sans logo)' : 'Aucune image (Habillage)',
      !a.logo?.url && !kitStyle.value),
    layer('sponsors', 'Partenaires', a.sponsors?.visible,
      `${activeSponsors.value} actif(s) · ${SPONSOR_MODES[a.sponsors?.config.mode]}`, !activeSponsors.value),
    layer('clock', 'Horloge', a.clock?.visible,
      a.clock?.config.live ? `Pastille « ${a.clock.config.liveLabel} »` : 'Heure seule'),
    layer('cta', 'Appel à l’action', a.cta?.visible,
      ctaFilled.value ? `${ctaFilled.value} chaîne(s)` : 'Aucune chaîne (Habillage)',
      !ctaFilled.value, { action: a.cta?.visible ? 'stop' : 'play', verb: 'arrêter' }),
  ].filter(Boolean);
});
// Le nom accessible reprend le texte visible puis dit ce que fera le bouton
const buttonLabel = (t) => (t.on ? `À l’antenne : ${t.verb} ${t.name}`
  : `${t.idleLabel || `${t.idle} ${t.name}`}${t.target ? ` : ${t.target}` : ''}`);

// Raccourcis clavier (désactivés par défaut : une touche = une action à l'antenne)
const hasLower = computed(() => hasLayer(currentProject.layers, 'lower'));
const hasQuiz = computed(() => hasLayer(currentProject.layers, 'quiz'));
const keys = ref(localStorage.getItem('overlayhub-shortcuts') === '1');
watch(keys, (v) => localStorage.setItem('overlayhub-shortcuts', v ? '1' : '0'));
function onKey(e) {
  if (!keys.value || pilot.key || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  const t = e.target;
  if (t.closest?.('input, select, textarea, [contenteditable="true"]')) return;
  const map = {
    // Lower third et quiz : seulement si le projet les propose
    n: () => hasLower.value && live.lowerthirds.length && act('lower', 'next'),
    p: () => hasLower.value && live.lowerthirds.length && act('lower', 'prev'),
    h: () => hasLower.value && live.lowerthird && act('lower', 'hide'),
    q: () => hasQuiz.value && (live.quiz.visible || live.questions.length) && act('quiz', 'toggle'),
    r: () => hasQuiz.value && quizCurrent.value && !live.quiz.reveal && act('quiz', 'reveal'),
  };
  const f = map[e.key.toLowerCase()];
  if (!f || off.value) return;
  e.preventDefault();
  f();
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));
</script>

<template>
  <article class="card console" aria-label="Console du direct">
    <div class="card-head">
      <h2>Éléments</h2>
      <label v-if="!pilot.key" class="console-keys push"><input v-model="keys" type="checkbox"> Raccourcis clavier</label>
    </div>
    <p v-if="keys && !pilot.key && (hasLower || hasQuiz)" class="shortcuts">
      <template v-if="hasLower"><kbd>N</kbd> lower suivant · <kbd>P</kbd> précédent · <kbd>H</kbd> masquer le lower</template><template v-if="hasLower && hasQuiz"> · </template><template v-if="hasQuiz"><kbd>Q</kbd> quiz · <kbd>R</kbd> révéler</template>
    </p>

    <ul class="console-tiles">
      <li v-for="t in tiles" :key="t.key" class="console-tile" :class="{ onair: t.on, wide: t.wide }">
        <span class="console-name">
          <strong>{{ t.name }} <span v-if="t.outside" class="tag" title="Élément non activé pour ce projet, mis à l’antenne autrement (Companion) : masquez-le ici">hors kit</span></strong>
          <span class="console-detail" :class="{ stale: off, steady: t.steady }">{{ t.detail }}</span>
        </span>
        <button type="button" class="console-toggle" :class="t.on ? 'live' : 'ghost'" :aria-label="buttonLabel(t)"
          :disabled="lock(t.key, t.action) || (!t.on && t.empty)" @click="t.run ? t.run() : act(t.key, t.action)">
          {{ t.on ? 'À l’antenne' : t.idle }}
        </button>

        <span v-if="t.key === 'lower'" class="console-acts">
          <button type="button" class="ghost" aria-label="Précédent : lower third" :disabled="lock('lower', 'prev') || !live.lowerthirds.length" @click="act('lower', 'prev')"><Icon name="prev" /> Précédent</button>
          <button type="button" aria-label="Suivant : lower third" :disabled="lock('lower', 'next') || !live.lowerthirds.length" @click="act('lower', 'next')">Suivant <Icon name="next" /></button>
        </span>
        <span v-else-if="t.key === 'quiz'" class="console-acts">
          <button type="button" class="ghost icon" aria-label="Question précédente" :disabled="lock('quiz', 'prev') || !live.questions.length" @click="act('quiz', 'prev')"><Icon name="prev" /></button>
          <button type="button" class="ghost icon" aria-label="Question suivante" :disabled="lock('quiz', 'next') || !live.questions.length" @click="act('quiz', 'next')"><Icon name="next" /></button>
          <button type="button" class="ok" :disabled="lock('quiz', 'reveal') || !quizCurrent || live.quiz.reveal" @click="act('quiz', 'reveal')">Révéler</button>
        </span>
      </li>
    </ul>
  </article>
</template>
