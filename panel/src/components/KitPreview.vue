<script setup>
// Aperçu d'un overlay en mode démo (/o/<page>?preview=…), réduit à la largeur de son conteneur.
// `message` est envoyé à l'iframe (postMessage, même origine) à chaque changement, au plus une fois par image,
// et de nouveau quand la page signale qu'elle écoute (preview:ready). L'adresse de l'iframe ne change
// qu'avec page / style / type / scène : jamais pendant un glissement.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  page: { type: String, default: 'main' }, // main | intro | pause | end
  style: { type: String, required: true },
  type: { type: String, default: 'libre' },
  scene: { type: String, default: 'live' },
  message: { type: Object, default: null },
  label: { type: String, required: true },
});

const STAGE_W = 1920;
const box = ref(null);
const frame = ref(null);
const scale = ref(0);

const src = computed(() => {
  const q = new URLSearchParams({ preview: props.style || 'classique', type: props.type || 'libre', scene: props.scene || 'live' });
  return `/o/${props.page}?${q}`;
});

// Copie simple (les objets réactifs de Vue ne passent pas par postMessage)
function send() {
  const win = frame.value?.contentWindow;
  if (!win || !props.message) return;
  win.postMessage(JSON.parse(JSON.stringify(props.message)), location.origin);
}

let raf = 0;
function schedule() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; send(); });
}
watch(() => props.message, schedule, { deep: true });

function onMessage(e) {
  if (e.origin !== location.origin || e.source !== frame.value?.contentWindow) return;
  if (e.data?.type === 'preview:ready') send();
}

let observer = null;
onMounted(() => {
  window.addEventListener('message', onMessage);
  observer = new ResizeObserver(([entry]) => { scale.value = entry.contentRect.width / STAGE_W; });
  observer.observe(box.value);
});
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage);
  observer?.disconnect();
  if (raf) cancelAnimationFrame(raf);
});
</script>

<template>
  <!-- Image pour les lecteurs d'écran : ils n'entrent pas dans les contenus d'exemple de l'iframe -->
  <div ref="box" class="kit-preview" role="img" :aria-label="label">
    <iframe ref="frame" :src="src" :title="label" aria-hidden="true" loading="lazy" tabindex="-1" width="1920" height="1080"
      :style="{ transform: `scale(${scale})` }" />
  </div>
</template>

<style scoped>
.kit-preview {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 8px;
  /* Damier discret : les zones transparentes de l'overlay restent lisibles */
  background: repeating-conic-gradient(var(--surface-2) 0 25%, var(--surface) 0 50%) 0 0 / 24px 24px;
}
.kit-preview iframe {
  position: absolute;
  top: 0; left: 0;
  width: 1920px; height: 1080px;
  border: 0;
  transform-origin: 0 0;
  pointer-events: none;
  /* Même schéma que la page de l'overlay : sinon, en mode nuit, Chrome peint un fond opaque derrière l'iframe */
  color-scheme: light;
}
</style>
