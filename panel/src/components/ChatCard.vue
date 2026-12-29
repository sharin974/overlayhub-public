<script setup>
// Messages du chat reçus de Social Stream Ninja, plus récent d'abord : « Afficher » par message, « Masquer » ;
// « Vider » dans la Régie seulement (edit), pas au téléphone. Texte venu d'Internet : jamais de v-html.
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { live, run, busy, assetAction, showChat, clearChat } from '../api.js';
import { chatThaw, chatView } from '../kits.js';

const props = defineProps({ edit: { type: Boolean, default: true } });

const asset = computed(() => live.assets.chat);
const off = computed(() => !live.connected);
const onAirId = computed(() => (asset.value?.visible ? asset.value.config.current : null));
const onAir = computed(() => live.chat.find((m) => m.id === onAirId.value) || null);
const short = (m) => (m.text.length > 60 ? `${m.text.slice(0, 59).trimEnd()}…` : m.text);
const who = (m) => m.author || 'Anonyme';

// Liste figée tant que le pointeur (ou le doigt) est dessus
const frozen = ref(null);
const view = computed(() => chatView(frozen.value, live.chat));
const freeze = () => { if (!frozen.value && live.chat.length) frozen.value = live.chat; };
const thaw = (e) => { frozen.value = chatThaw(frozen.value, e.pointerType); };
// Au doigt, la liste reprend au toucher suivant en dehors : « click », une fois la cible choisie, rien ne dévie
const box = ref(null);
const outside = (e) => { if (!box.value?.contains(e.target)) frozen.value = null; };
onMounted(() => document.addEventListener('click', outside, true));
onUnmounted(() => document.removeEventListener('click', outside, true));
const refresh = () => { frozen.value = live.chat; };

const hide = () => run(() => assetAction('chat', 'hide'), 'chat:hide');
// Le bouton du message à l'antenne le retire ; sinon il le met à l'antenne
function toggle(m) {
  if (m.id === onAirId.value) hide();
  else run(() => showChat(m.id), `chat:${m.id}:show`);
}
function clear() {
  const warn = onAir.value ? ' Celui à l’antenne sera masqué.' : '';
  if (confirm(`Vider la liste des messages du chat ?${warn}`)) run(clearChat, 'chat:clear');
}
</script>

<template>
  <article v-if="asset" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: !!onAir }"></span>
      <h2>Messages du chat</h2>
      <span v-if="onAir" class="onair-pill">EN DIRECT</span>
    </div>
    <div class="actions">
      <span class="muted onair-label challenge-status" :class="{ stale: off }" aria-live="polite">
        {{ onAir ? `À l’antenne : ${who(onAir)} — ${short(onAir)}` : 'Rien à l’antenne' }}
      </span>
      <button class="live" :disabled="busy('chat:hide') || off || !onAir" @click="hide">Masquer</button>
      <button v-if="props.edit" type="button" class="ghost danger" :disabled="busy('chat:clear') || off || !live.chat.length" @click="clear">Vider</button>
    </div>

    <div ref="box" @pointerenter="freeze" @pointerdown="freeze" @pointerleave="thaw" @pointercancel="thaw">
    <!-- Place toujours réservée : son apparition ne doit pas décaler la liste -->
    <button type="button" class="ghost chat-waiting" :class="{ none: !view.waiting }" @click="refresh">
      {{ view.waiting }} {{ view.waiting > 1 ? 'nouveaux messages' : 'nouveau message' }}
    </button>
    <ul class="list chat-list">
      <li v-for="m in view.list" :key="m.id" class="challenge-row" :class="{ onair: m.id === onAirId }">
        <span class="challenge-main">
          <button :class="{ live: m.id === onAirId }"
            :aria-label="m.id === onAirId ? `À l’antenne : masquer le message de ${who(m)}` : `Afficher le message de ${who(m)} : ${short(m)}`"
            :disabled="busy(`chat:${m.id}:show`) || busy('chat:hide') || off" @click="toggle(m)">
            {{ m.id === onAirId ? 'À l’antenne' : 'Afficher' }}
          </button>
          <span class="grow text">
            <strong>{{ who(m) }}</strong>
            <span>{{ m.text }}</span>
          </span>
          <span v-if="m.platform" class="tag">{{ m.platform }}</span>
        </span>
      </li>
      <li v-if="!live.chat.length" class="muted">Aucun message reçu : réglez Social Stream Ninja (onglet Pilotage).</li>
    </ul>
    </div>
  </article>
</template>
