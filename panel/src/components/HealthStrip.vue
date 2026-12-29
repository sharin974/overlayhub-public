<script setup>
// Voyants d'état en tête de la Régie : sorties, Companion, téléphones, serveur. Chaque voyant a une icône
// et un texte (jamais la couleur seule). Le bandeau des sorties perdues part en haut de la barre collante.
import { computed } from 'vue';
import { live, currentProject, getProjectHealth } from '../api.js';
import { useHealth, healthTime, sortOutputs, companionText, LEVELS } from '../health.js';
import LostBanner from './LostBanner.vue';
import Icon from './Icon.vue';

const pid = currentProject.id; // le composant est recréé à chaque changement de projet
const { health } = useHealth(() => getProjectHealth(pid));

const data = computed(() => health.data);
const now = computed(() => healthTime(health));
// Relevé absent ou périmé : rien n'est affiché en vert
const stale = computed(() => !data.value || health.failed || !live.connected);

const UNKNOWN = { tone: 'idle', icon: 'minus', word: 'inconnu' };

const chips = computed(() => {
  const server = live.connected
    ? { key: 'server', tone: 'ok', icon: 'check', text: 'Serveur joignable' }
    : { key: 'server', tone: 'down', icon: 'wifiOff', text: 'Serveur injoignable' };
  const level = (key, name) => {
    const l = (!stale.value && LEVELS[data.value.server[key]]) || UNKNOWN;
    return { key, tone: l.tone, icon: l.icon, text: `${name} : ${l.word}` };
  };
  const machine = [server, level('disk', 'Disque'), level('temperature', 'Température')];
  if (health.expired) {
    return [{ key: 'expired', tone: 'warn', icon: 'alert', text: 'Session expirée : état non relevé' }, ...machine];
  }
  if (stale.value) return [{ key: 'unknown', tone: 'idle', icon: 'minus', text: 'Sorties, Companion et téléphones : état inconnu' }, ...machine];

  const { outputs, companion } = data.value;
  const connected = sortOutputs(outputs.connected).map((o, i) => ({
    key: `output-${i}`, tone: 'ok', icon: 'check', text: o.label, label: 'Sortie', title: `Page ${o.page}, ${o.ip}`,
  }));
  return [
    ...(connected.length ? connected : [{ key: 'no-output', tone: 'idle', icon: 'minus', text: 'Aucune sortie connectée' }]),
    {
      key: 'companion', tone: companion.lastCall ? 'ok' : 'idle', icon: companion.lastCall ? 'check' : 'minus',
      text: `Companion : ${companionText(companion.lastCall, now.value)}`,
    },
    {
      key: 'pilots', tone: outputs.pilots ? 'ok' : 'idle', icon: outputs.pilots ? 'check' : 'minus',
      text: outputs.pilots ? `${outputs.pilots} téléphone${outputs.pilots > 1 ? 's' : ''}` : 'Aucun téléphone',
    },
    ...machine,
  ];
});
</script>

<template>
  <Teleport defer to="#topalerts">
    <LostBanner :lost="data?.outputs.lost" :now="now" :expired="health.expired" />
  </Teleport>
  <ul class="health-strip" aria-label="État de l’antenne">
    <li v-for="c in chips" :key="c.key" class="health-chip" :class="c.tone" :title="c.title">
      <Icon :name="c.icon" />
      <span><span v-if="c.label" class="sr-only">{{ c.label }} connectée : </span>{{ c.text }}</span>
    </li>
  </ul>
</template>
