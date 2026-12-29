<script setup>
// Quiz : pilotage en direct + préparation des questions
import { computed, reactive, ref } from 'vue';
import {
  live, run, busy, assetAction, addQuestion, updateQuestion, deleteQuestion, orderQuestions, showQuestion, moved,
} from '../api.js';
import Icon from './Icon.vue';

const props = defineProps({ edit: { type: Boolean, default: true } });

const LETTERS = 'ABCD';
const blank = () => ({ question: '', correct: '', wrong: ['', '', ''] });
const form = reactive(blank());
const editingId = ref(null);

const quiz = computed(() => live.quiz);
const asset = computed(() => live.assets.quiz);
const current = computed(() => live.questions.find((q) => q.id === asset.value?.config.current) || null);
const off = computed(() => !live.connected);
const act = (a) => run(() => assetAction('quiz', a), `quiz:${a}`);
const lock = (a) => busy(`quiz:${a}`) || off.value;
const MODES = [['cash', 'Cash (0)'], ['duo', 'Duo (2)'], ['carre', 'Carré (4)']];
// En pilotage par téléphone, les questions arrivent sans leurs réponses : rien à compter ni à afficher
const modeDisabled = (m) => lock(m) || !current.value || (m === 'carre' && current.value.answers?.length < 3);
const canSave = computed(() => form.question.trim() && form.correct.trim() && form.wrong.some((w) => w.trim()));

function edit(q) {
  // La mauvaise réponse gardée en duo passe en premier
  const wrong = q.answers.map((a, i) => ({ a, i })).filter((x) => x.i !== q.correct)
    .sort((x, y) => (x.i === q.duo ? -1 : y.i === q.duo ? 1 : 0)).map((x) => x.a);
  Object.assign(form, { question: q.question, correct: q.answers[q.correct], wrong: [...wrong, '', '', ''].slice(0, 3) });
  editingId.value = q.id;
}

function reset() {
  Object.assign(form, blank());
  editingId.value = null;
}

function save() {
  const data = { question: form.question, correct: form.correct, wrong: form.wrong.filter((w) => w.trim()) };
  run(async () => {
    if (editingId.value) await updateQuestion(editingId.value, data);
    else await addQuestion(data);
    reset();
  }, 'quiz:save');
}

function move(i, dir) {
  const ids = moved(live.questions, i, dir);
  if (ids) run(() => orderQuestions(ids), 'quiz:order');
}

function remove(q) {
  if (confirm(`Supprimer « ${q.question} » ?`)) run(() => deleteQuestion(q.id), `quiz:del:${q.id}`);
}
</script>

<template>
  <article v-if="asset" class="card wide">
    <div class="card-head">
      <span class="dot" :class="{ on: quiz.visible }"></span>
      <h2>Quiz</h2>
      <span v-if="quiz.visible" class="onair-pill">EN DIRECT</span>
      <span class="muted onair-label" :class="{ stale: off }">{{ current ? `Question : ${current.question}` : 'Aucune question choisie' }}</span>
    </div>

    <div class="actions">
      <template v-if="props.edit">
        <button class="ghost" :disabled="lock('prev') || !live.questions.length" @click="act('prev')"><Icon name="prev" /> Précédente</button>
        <button :class="{ live: quiz.visible }" :disabled="lock('toggle') || (!quiz.visible && !live.questions.length)" @click="act('toggle')">
          {{ quiz.visible ? 'Masquer' : 'Afficher' }}
        </button>
        <button :disabled="lock('next') || !live.questions.length" @click="act('next')">Suivante <Icon name="next" /></button>
        <span class="sep-v"></span>
      </template>
      <span class="muted" id="quiz-modes">Mode :</span>
      <span class="row" role="group" aria-labelledby="quiz-modes">
        <button v-for="[m, l] in MODES" :key="m" :class="quiz.mode === m ? '' : 'ghost'" :aria-pressed="quiz.mode === m"
          :disabled="modeDisabled(m)" @click="act(m)">
          <Icon v-if="quiz.mode === m" name="check" />{{ l }}
        </button>
      </span>
      <button v-if="props.edit" class="ok" :disabled="lock('reveal') || !current || quiz.reveal" @click="act('reveal')">Révéler</button>
    </div>

    <ul class="list">
      <li v-for="(q, i) in live.questions" :key="q.id" :class="{ onair: q.id === current?.id && quiz.visible, editing: q.id === editingId }">
        <button :class="{ live: q.id === current?.id && quiz.visible }" :disabled="busy(`quiz:show:${q.id}`) || off" @click="run(() => showQuestion(q.id), `quiz:show:${q.id}`)">
          {{ q.id === current?.id && quiz.visible ? 'À l’écran' : 'Afficher' }}
        </button>
        <div class="grow text">
          <strong>{{ q.question }}</strong>
          <span v-if="q.answers" class="answers">
            <span v-for="(a, n) in q.answers" :key="n" :class="{ good: n === q.correct, duo: n === q.duo }">{{ LETTERS[n] }}. {{ a }}<span v-if="n === q.correct" class="sr-only"> (bonne réponse)</span></span>
          </span>
        </div>
        <span class="tag" title="Companion : /api/control/&lt;clé&gt;/question/&lt;n°&gt;/show (onglet Pilotage)">n° {{ q.id }}</span>
        <template v-if="props.edit">
          <button class="ghost icon" :aria-label="`Modifier la question ${q.id}`" title="Modifier" @click="edit(q)"><Icon name="edit" /></button>
          <button class="ghost icon" :disabled="i === 0" :aria-label="`Monter la question ${q.id}`" title="Monter" @click="move(i, -1)"><Icon name="up" /></button>
          <button class="ghost icon" :disabled="i === live.questions.length - 1" :aria-label="`Descendre la question ${q.id}`" title="Descendre" @click="move(i, 1)"><Icon name="down" /></button>
          <button class="ghost icon danger" :aria-label="`Supprimer la question ${q.id}`" title="Supprimer" @click="remove(q)"><Icon name="close" /></button>
        </template>
      </li>
      <li v-if="!live.questions.length" class="muted">Aucune question préparée{{ props.edit ? '.' : ' — Habillage › Quiz pour en ajouter.' }}</li>
    </ul>

    <form v-if="props.edit" class="editor" @submit.prevent="save">
      <strong>{{ editingId ? `Modifier la question n° ${editingId}` : 'Nouvelle question' }}</strong>
      <label class="field">Question<input v-model="form.question" maxlength="300"></label>
      <div class="grid2">
        <label class="field">Bonne réponse<input v-model="form.correct" class="good-input" maxlength="120"></label>
        <label class="field">Mauvaise réponse 1 (gardée en duo)<input v-model="form.wrong[0]" maxlength="120"></label>
        <label class="field">Mauvaise réponse 2 (carré)<input v-model="form.wrong[1]" maxlength="120"></label>
        <label class="field">Mauvaise réponse 3 (carré)<input v-model="form.wrong[2]" maxlength="120"></label>
      </div>
      <p class="muted">L’ordre des réponses est tiré au sort à l’enregistrement. En duo : la bonne + la mauvaise n° 1.</p>
      <div class="actions">
        <button type="submit" :disabled="busy('quiz:save') || !canSave">{{ editingId ? 'Enregistrer' : 'Ajouter' }}</button>
        <button v-if="editingId" type="button" class="ghost" @click="reset">Annuler</button>
      </div>
    </form>
  </article>
</template>
