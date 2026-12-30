<script setup>
// Page d'un projet : onglets (Régie, Habillage, Médias, Sorties, Pilotage, Beta si AI_BETA) suivant l'adresse #/p/<id>/<onglet>
import { computed, nextTick, onMounted, watch } from 'vue';
import { currentProject, session } from '../api.js';
import { projectTabs } from '../beta.js';
import BetaAiCard from '../components/BetaAiCard.vue';
import { route, go, routeHash } from '../router.js';
import DirectConsole from '../components/DirectConsole.vue';
import HealthStrip from '../components/HealthStrip.vue';
import LogoCard from '../components/LogoCard.vue';
import ClockCard from '../components/ClockCard.vue';
import CtaCard from '../components/CtaCard.vue';
import SponsorsCard from '../components/SponsorsCard.vue';
import LowerThirdsCard from '../components/LowerThirdsCard.vue';
import QuizCard from '../components/QuizCard.vue';
import TeamsCard from '../components/TeamsCard.vue';
import ChallengesCard from '../components/ChallengesCard.vue';
import TimerCard from '../components/TimerCard.vue';
import TopicCard from '../components/TopicCard.vue';
import AudienceCard from '../components/AudienceCard.vue';
import ChatCard from '../components/ChatCard.vue';
import SettingsCard from '../components/SettingsCard.vue';
import ScreenCard from '../components/ScreenCard.vue';
import PositionsCard from '../components/PositionsCard.vue';
import ThemeCard from '../components/ThemeCard.vue';
import AddressesCard from '../components/AddressesCard.vue';
import MediaTab from './MediaTab.vue';
import { scrollCurrentIntoView } from '../scrollCurrent.js';
import { hasLayer, sectionsFor } from '../kits.js';

const tabs = computed(() => projectTabs(session.user));
// Onglet Beta demandé sans AI_BETA : Régie, comme toute adresse d'onglet inconnue
const tab = computed(() => (tabs.value.some(([t]) => t === route.tab) ? route.tab : 'regie'));
// Sections de l'onglet Habillage selon les calques du type de projet (kits.js)
const sections = computed(() => sectionsFor(currentProject.layers));
// Cartes de la Régie et de l'Habillage : seulement pour les éléments du projet (page Paramètres)
const has = (key) => hasLayer(currentProject.layers, key);
const hasChallenges = computed(() => has('challenge') || has('announce'));
const SCREENS = [['intro', 'Intro'], ['pause', 'Pause'], ['end', 'Fin de stream']];

// Section absente du type de projet (ou adresse inconnue) : première section
const section = computed(() => (sections.value.some(([s]) => s === route.section) ? route.section : sections.value[0][0]));
const sectionHref = (s) => routeHash({ name: 'project', id: route.id, tab: 'habillage', section: s });
const select = ([tab]) => go({ name: 'project', id: route.id, tab });
const ready = computed(() => currentProject.id === route.id);

// Onglets au clavier (motif WAI-ARIA) : flèches gauche / droite, Début, Fin
function onTabKey(e, i) {
  const n = tabs.value.length;
  const to = { ArrowRight: (i + 1) % n, ArrowLeft: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  select(tabs.value[to]);
  nextTick(() => document.getElementById(`tab-${tabs.value[to][0]}`)?.focus());
}

// Au chargement direct aussi (les onglets téléportés arrivent après le montage : d'où nextTick)
watch([tab, section, ready], scrollCurrentIntoView, { flush: 'post' });
onMounted(() => nextTick(scrollCurrentIntoView));
</script>

<template>
  <h1 class="project-title" tabindex="-1">{{ ready ? currentProject.name : 'Projet' }}</h1>
  <p v-if="!ready" class="muted" role="status">Chargement du projet…</p>
  <template v-else>
    <Teleport defer to="#subnav">
      <nav class="tabs" role="tablist" aria-label="Sections du projet">
        <button v-for="(t, i) in tabs" :id="`tab-${t[0]}`" :key="t[0]" type="button" role="tab"
          :aria-selected="tab === t[0]" :aria-controls="tab === t[0] ? `panel-${t[0]}` : undefined"
          :tabindex="tab === t[0] ? 0 : -1"
          @click="select(t)" @keydown="onTabKey($event, i)">{{ t[1] }}</button>
      </nav>
    </Teleport>

    <section :id="`panel-${tab}`" :key="currentProject.id" role="tabpanel" :aria-labelledby="`tab-${tab}`">
      <div v-if="tab === 'regie'" class="regie">
        <HealthStrip />
        <DirectConsole />
        <div class="regie-side">
          <LowerThirdsCard v-if="has('lower')" :edit="false" />
          <AudienceCard v-if="has('audience')" :edit="false" />
          <ChatCard v-if="has('chat')" />
          <QuizCard v-if="has('quiz')" :edit="false" />
          <TeamsCard v-if="has('scoreboard')" :edit="false" />
          <ChallengesCard v-if="hasChallenges" :edit="false" />
          <TimerCard v-if="has('timer')" :edit="false" />
        </div>
      </div>

      <div v-else-if="tab === 'habillage'" class="habillage">
        <nav class="subsections" aria-label="Sections de l’habillage">
          <a v-for="[s, l] in sections" :key="s" :href="sectionHref(s)" :aria-current="section === s ? 'page' : undefined">{{ l }}</a>
        </nav>
        <div class="cards">
          <template v-if="section === 'elements'">
            <LogoCard />
            <ClockCard />
            <CtaCard />
          </template>
          <SponsorsCard v-else-if="section === 'partenaires'" />
          <LowerThirdsCard v-else-if="section === 'lower-thirds'" />
          <template v-else-if="section === 'plateau'">
            <TopicCard v-if="has('topic')" />
            <AudienceCard v-if="has('audience')" />
          </template>
          <QuizCard v-else-if="section === 'quiz'" />
          <TeamsCard v-else-if="section === 'equipes'" />
          <template v-else-if="section === 'epreuves'">
            <ChallengesCard v-if="hasChallenges" />
            <TimerCard v-if="has('timer')" />
          </template>
          <template v-else-if="section === 'ecrans'">
            <ScreenCard v-for="[kind, label] in SCREENS" :key="kind" :kind="kind" :label="label" />
          </template>
          <PositionsCard v-else-if="section === 'positions'" />
          <SettingsCard v-else-if="section === 'parametres'" />
          <ThemeCard v-else />
        </div>
      </div>

      <MediaTab v-else-if="tab === 'medias'" />
      <BetaAiCard v-else-if="tab === 'beta'" />
      <AddressesCard v-else :part="tab" />
    </section>
  </template>
</template>
