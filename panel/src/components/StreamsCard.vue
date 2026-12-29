<script setup>
// Flux caméras reçus par MediaMTX : état en direct (toutes les 2 s) et adresses à copier pour vMix
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { ui, run, busy, listStreams, kickStream } from '../api.js';
import Icon from './Icon.vue';
import { copyText } from '../clipboard.js';

const data = ref({ mediamtx: true, ports: { rtmp: 1935, srt: 8890, rtsp: 8554 }, publishUser: 'camera', publishPass: '', streams: [] });
const host = location.hostname;
let timer;
let loading = false; // pas d'empilement si le serveur tarde (délai max 10 s, sondage toutes les 2 s)
const load = async () => {
  if (loading) return;
  loading = true;
  try { data.value = await listStreams(); } catch (e) { ui.error = e.message; } finally { loading = false; }
};
onMounted(() => { load(); timer = setInterval(load, 2000); });
onUnmounted(() => clearInterval(timer));

const now = ref(Date.now());
const tick = setInterval(() => { now.value = Date.now(); }, 1000);
onUnmounted(() => clearInterval(tick));

const p = computed(() => data.value.ports);
const srtUrl = (name) => `srt://${host}:${p.value.srt}?streamid=read:${name}`;
const rtspUrl = (name) => `rtsp://${host}:${p.value.rtsp}/${name}`;
// Envoi : identifiant + mot de passe obligatoires. Le mot de passe vient de /api/streams (session admin
// seulement) ; masqué à l'écran par défaut (écran de régie souvent visible de tous), copié en entier.
const showPass = ref(false);
const user = computed(() => data.value.publishUser || 'camera');
const pass = computed(() => data.value.publishPass || '');
const MASK = '••••••••';
const enc = encodeURIComponent;
const sendUrls = (shown) => {
  const pw = shown ? pass.value : MASK;
  const q = `?user=${enc(user.value)}&pass=${shown ? enc(pw) : pw}`;
  return [
    { id: 'rtmp-lan', label: 'Réseau local (RTMP, Osmo / OBS)', url: `rtmp://${host}:${p.value.rtmp}/live/osmo1${q}` },
    { id: 'srt-lan', label: 'Réseau local (SRT, OBS)', url: `srt://${host}:${p.value.srt}?streamid=publish:live/osmo1:${user.value}:${pw}` },
    { id: 'rtmp-wan', label: `Depuis Internet (port ${p.value.rtmp} ouvert sur pfSense)`, url: `rtmp://<ip-publique>:${p.value.rtmp}/live/osmo1${q}` },
  ];
};
const shownUrls = computed(() => sendUrls(showPass.value));
const fullUrls = computed(() => Object.fromEntries(sendUrls(true).map((u) => [u.id, u.url])));

const copied = ref('');
let copiedTimer;
async function copy(text, what) {
  if (await copyText(text)) {
    copied.value = `${what} copié`;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copied.value = ''; }, 3000);
  } else {
    ui.error = 'Copie impossible : affichez le mot de passe puis sélectionnez-le à la main.';
  }
}
onUnmounted(() => clearTimeout(copiedTimer));
const since = (iso) => {
  if (!iso) return '';
  const s = Math.max(0, Math.round((now.value - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
};
const rate = (kbps) => (kbps == null ? '…' : kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mb/s` : `${kbps} kb/s`);
const audio = (a) => (a ? `${a.codec === 'MPEG-4 Audio' ? 'AAC' : a.codec}${a.sampleRate ? ` ${a.sampleRate / 1000} kHz` : ''}` : 'pas de son');
const select = (e) => e.target.select();

function kick(s) {
  if (confirm(`Couper l’envoi de « ${s.name} » ? La source pourra se reconnecter.`)) {
    run(async () => { await kickStream(s.sourceType, s.sourceId); await load(); }, `stream:kick:${s.name}`);
  }
}
</script>

<template>
  <article class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ ok: data.streams.some((s) => s.online) }"></span>
      <h2>Flux caméras</h2>
      <span class="muted">{{ data.streams.length }} flux · mis à jour toutes les 2 s</span>
    </div>

    <p v-if="!data.mediamtx" class="error">MediaMTX ne répond pas ({{ data.error }}). Voir Dozzle, conteneur mediamtx.</p>

    <ul class="list">
      <li v-for="s in data.streams" :key="s.name" class="stream-row">
        <div class="stream-main">
          <div class="row wrap">
            <span class="dot" :class="{ ok: s.online }"></span>
            <strong class="stream-name">{{ s.name }}</strong>
            <span class="muted">depuis {{ since(s.since) }}</span>
            <span class="tag" :class="{ warn: s.video?.codec === 'H265' }" :title="s.video?.codec === 'H265' ? 'H.265 : à lire en SRT (ou RTSP par l’input VLC)' : ''">
              {{ s.video ? `${s.video.codec}${s.video.width ? ` ${s.video.width}×${s.video.height}` : ''}` : 'pas de vidéo' }}
            </span>
            <span class="tag">{{ audio(s.audio) }}</span>
            <span class="tag">{{ rate(s.kbps) }}</span>
            <span v-if="s.errors" class="tag bad">{{ s.errors }} images en erreur</span>
          </div>
          <div class="muted small-note">
            {{ s.source }} depuis {{ s.ip || '?' }} ({{ s.local ? 'réseau local' : s.local === false ? 'Internet' : '—' }})
            · lu par {{ s.readers }} lecteur{{ s.readers > 1 ? 's' : '' }}
            <span v-if="s.userAgent"> · {{ s.userAgent }}</span>
          </div>
          <div class="copy-row">
            <label>vMix (SRT, Caller) <input readonly :value="srtUrl(s.name)" @focus="select"></label>
            <label>Secours (RTSP TCP, input VLC) <input readonly :value="rtspUrl(s.name)" @focus="select"></label>
          </div>
        </div>
        <button v-if="s.sourceId" class="ghost icon danger" :aria-label="`Couper l’envoi de ${s.name}`" title="Couper l’envoi" :disabled="busy(`stream:kick:${s.name}`)" @click="kick(s)"><Icon name="close" /></button>
      </li>
      <li v-if="!data.streams.length" class="muted">Aucun flux reçu pour l’instant.</li>
    </ul>

    <div class="editor">
      <h3>Envoyer un flux</h3>
      <p class="muted small-note">
        Noms acceptés : <code>cam1</code> à <code>cam99</code>, <code>live/osmo1</code> à <code>live/osmo99</code>,
        <code>live/cam1</code> à <code>live/cam99</code> ; vMix lit le même nom.
        Appli DJI : adresse en deux parties obligatoire (<code>…/live/osmo1</code>).
        Changer <code>osmo1</code> pour chaque caméra.
        Une caméra déjà en ligne ne peut pas être remplacée par une autre source du même nom.
      </p>
      <div class="pass-row">
        <label class="pass-field">Identifiant d’envoi
          <input readonly :value="user" @focus="select">
        </label>
        <label class="pass-field">Mot de passe d’envoi
          <input readonly :type="showPass ? 'text' : 'password'" :value="pass" autocomplete="off" @focus="select">
        </label>
        <button type="button" class="ghost" :aria-pressed="showPass" @click="showPass = !showPass">{{ showPass ? 'Masquer' : 'Afficher' }}</button>
        <button type="button" class="ghost" :disabled="!pass" @click="copy(pass, 'Mot de passe')">Copier le mot de passe</button>
      </div>
      <p v-if="!pass" class="error">Mot de passe d’envoi inconnu du serveur : relancer <code>./scripts/update.sh</code> sur le serveur.</p>
      <div class="copy-row send-urls">
        <div v-for="u in shownUrls" :key="u.id" class="send-url">
          <label>{{ u.label }} <input readonly :value="u.url" @focus="select"></label>
          <button type="button" class="ghost" :disabled="!pass" :aria-label="`Copier l’adresse complète : ${u.label}`" @click="copy(fullUrls[u.id], 'Adresse')">Copier</button>
        </div>
      </div>
      <p class="muted small-note" role="status" aria-live="polite">{{ copied || (showPass ? '' : 'Mot de passe masqué dans les adresses : « Copier » copie toujours l’adresse complète.') }}</p>
    </div>
  </article>
</template>
