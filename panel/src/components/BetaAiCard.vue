<script setup>
// Thème par IA, sans clé : prompt à coller dans son IA (ou envoyé à l'IA locale), réponse, aperçu, puis « Appliquer le thème »
import { computed, ref, watch } from 'vue';
import { currentProject, live, run, busy, setTheme, aiPrompt, aiParse, aiLocal, aiLocalGenerate } from '../api.js';
import { BACKGROUNDS, previewColors, previewFonts, betaState, applicableTheme, draftFrom } from '../beta.js';
import CopyButton from './CopyButton.vue';
import BetaGenerateCard from './BetaGenerateCard.vue';

// Gardé par projet en changeant d'onglet (la vue est recréée à chaque projet)
const s = betaState(currentProject.id);
// Réponse modifiée : l'aperçu ne correspond plus
watch(() => s.answer, () => { s.preview = null; s.error = ''; s.applied = false; });
// Pitch ou ambiance modifiés : le prompt affiché non plus
watch([() => s.pitch, () => s.mood], () => { s.prompt = ''; });

const colors = computed(() => previewColors(s.preview?.theme || {}));
const fonts = computed(() => previewFonts(s.preview?.theme || {}));
const backgrounds = computed(() => BACKGROUNDS.filter(([k]) => s.preview?.backgrounds[k]));

const makePrompt = () => run(async () => {
  const [p, m] = [s.pitch, s.mood];
  const result = await aiPrompt(p, m);
  if (s.pitch === p && s.mood === m) s.prompt = result.prompt;
}, 'ai:prompt');
function read() {
  const text = s.answer;
  s.error = '';
  run(async () => {
    const result = await aiParse(text);
    if (s.answer !== text) return;
    s.preview = result;
    s.draft = draftFrom(result);
  }, 'ai:parse', (message) => { s.error = message; });
}
// IA locale : bouton seulement si le serveur l'annonce ; sinon le copier-coller reste seul
const local = ref(false);
aiLocal().then((r) => { local.value = r.disponible; }).catch(() => {});
const generating = `ai:local:${currentProject.id}`;
function generate() {
  const [id, prompt, before] = [currentProject.id, s.prompt, s.answer];
  s.error = '';
  run(async () => {
    const { reponse } = await aiLocalGenerate(prompt);
    // Projet, prompt ou réponse changés pendant l'attente : la saisie de l'opérateur n'est pas écrasée
    if (currentProject.id !== id || s.prompt !== prompt || s.answer !== before) return;
    s.answer = reponse;
    read();
  }, generating, (message) => { s.error = message; });
}
// Seule écriture de l'onglet : la route du thème, annulable. Une fois par réponse : un second envoi
// remplacerait « Annuler » par un retour au thème déjà appliqué
async function apply() {
  const text = s.answer;
  const patch = applicableTheme(s.preview.theme, live.event.theme);
  if (!Object.keys(patch).length) return;
  if (await setTheme(patch, 'Thème par IA') && s.answer === text) s.applied = true;
}
</script>

<template>
  <div class="cards">
    <article class="card wide">
      <div class="card-head"><h2>1. Le prompt</h2></div>
      <p class="muted">Le type et le style du projet sont ajoutés au prompt. Un pitch en PDF se joint directement dans votre IA.</p>
      <label class="field">Pitch
        <textarea v-model="s.pitch" rows="4" maxlength="5000" placeholder="L’événement, son public, le client…"></textarea>
      </label>
      <label class="field">Ambiance
        <input v-model="s.mood" maxlength="300" placeholder="ex. rétro, chaleureux, tropical">
      </label>
      <div class="row wrap">
        <button type="button" :disabled="busy('ai:prompt')" @click="makePrompt">Fabriquer le prompt</button>
      </div>
      <template v-if="s.prompt">
        <label class="field">Prompt à coller dans votre IA
          <textarea :value="s.prompt" rows="8" readonly></textarea>
        </label>
        <div class="row wrap">
          <CopyButton :text="s.prompt" label="le prompt" />
          <button v-if="local" type="button" :disabled="busy(generating)" @click="generate">Générer avec l’IA locale</button>
        </div>
        <p v-if="local" class="muted" role="status">{{ busy(generating) ? 'L’IA locale génère la réponse (jusqu’à 5 minutes)…' : 'IA locale : à éviter pendant un direct, la carte graphique travaille.' }}</p>
      </template>
    </article>

    <article class="card wide">
      <div class="card-head"><h2>2. La réponse</h2></div>
      <label class="field">Coller la réponse
        <textarea v-model="s.answer" rows="6" maxlength="20000"></textarea>
      </label>
      <div class="row wrap">
        <button type="button" :disabled="busy('ai:parse') || !s.answer.trim()" @click="read">Voir l’aperçu</button>
      </div>
      <p v-if="s.error" class="error" role="alert">{{ s.error }}</p>
      <p class="sr-only" role="status">{{ s.preview ? 'Aperçu prêt, affiché ci-dessous.' : '' }}</p>
    </article>

    <article v-if="s.preview" class="card wide" aria-labelledby="ai-preview">
      <div class="card-head"><h2 id="ai-preview">3. Aperçu</h2></div>
      <div v-if="s.preview.rejected.length || s.preview.warnings.length" role="alert">
        <ul class="error">
          <li v-for="r in s.preview.rejected" :key="r">{{ r }}</li>
          <li v-for="w in s.preview.warnings" :key="w">Avertissement : {{ w }} (appliqué tel quel)</li>
        </ul>
      </div>
      <ul v-if="colors.length" class="swatches">
        <li v-for="[k, label, value] in colors" :key="k">
          <span class="swatch" :style="{ background: value }" aria-hidden="true"></span>
          <span>{{ label }}<br><span class="muted">{{ value }}</span></span>
        </li>
      </ul>
      <p v-for="[k, label, value] in fonts" :key="k">{{ label }} : <strong>{{ value }}</strong></p>
      <div class="row wrap">
        <button type="button" :disabled="s.applied || !live.event || !(colors.length || fonts.length) || busy('set:Thème par IA')" @click="apply">Appliquer le thème</button>
        <span class="live-note">Appliqué en direct sur toutes les sorties vMix (bouton « Annuler » en haut de page)</span>
      </div>
      <template v-if="backgrounds.length">
        <h3>Descriptions des fonds</h3>
        <p class="muted">Pour un générateur d’images ou un graphiste, ou pour la génération Magnific ci-dessous.</p>
        <div v-for="[k, label] in backgrounds" :key="k" class="row">
          <p class="grow"><strong>{{ label }}</strong> : {{ s.preview.backgrounds[k] }}</p>
          <CopyButton :text="s.preview.backgrounds[k]" :label="label.toLowerCase()" />
        </div>
      </template>
    </article>

    <BetaGenerateCard />
  </div>
</template>
