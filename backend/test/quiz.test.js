// M-03 : la bonne réponse du quiz ne doit jamais sortir sur les canaux publics avant la révélation
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const SECRET = 'Réponse-Secrète-42';

const admin = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const project = await createProject(app, token);
const P = `/api/projects/${project.id}`;
const STATE = `/api/state/${project.publicKey}`;

const created = await admin('POST', `${P}/quiz/questions`, { question: 'Capitale ?', correct: SECRET, wrong: ['Faux A', 'Faux B', 'Faux C'] });
const qid = created.json().questions[0].id;

test('la réponse HTTP admin contient bien la liste complète', () => {
  assert.equal(created.statusCode, 200);
  assert.ok(JSON.stringify(created.json()).includes(SECRET));
});

test('GET …/quiz/questions réservé au panel', async () => {
  assert.equal((await app.inject(`${P}/quiz/questions`)).statusCode, 401);
  const res = await admin('GET', `${P}/quiz/questions`);
  assert.equal(res.statusCode, 200);
  const q = res.json()[0];
  assert.equal(q.answers[q.correct], SECRET);
});

test('/api/state/:publicKey ne contient ni la liste des questions ni la bonne réponse', async () => {
  await admin('POST', `${P}/quiz/questions/${qid}/show`);
  const body = (await app.inject(STATE)).body;
  assert.ok(!JSON.parse(body).questions, 'questions ne doit pas être public');
  assert.ok(!body.includes(SECRET), 'bonne réponse visible en mode cash avant révélation');
});

test('mode carré : 4 réponses visibles mais aucune marquée correcte avant révélation', async () => {
  await admin('POST', `${P}/assets/quiz/carre`);
  const state = (await app.inject(STATE)).json();
  assert.equal(state.quiz.question.answers.length, 4);
  assert.ok(state.quiz.question.answers.every((a) => !('correct' in a)));
});

test('WebSocket : state:full et quiz:update sans les réponses', async () => {
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${project.publicKey}`, {}, { onInit: (w) => w.on('message', (d) => messages.push(d.toString())) });
  await new Promise((r) => setTimeout(r, 50));
  await admin('POST', `${P}/assets/quiz/cash`);
  await admin('PUT', `${P}/quiz/questions/${qid}`, { question: 'Capitale ?', correct: SECRET, wrong: ['Faux A'] });
  await new Promise((r) => setTimeout(r, 50));
  ws.terminate();
  const full = messages.find((m) => m.includes('"state:full"'));
  assert.ok(full);
  assert.ok(!JSON.parse(full).data.questions);
  const updates = messages.filter((m) => m.includes('"quiz:update"'));
  assert.ok(updates.length >= 2);
  for (const m of updates) assert.ok(!m.includes(SECRET), `fuite : ${m}`);
  // Le panel est prévenu quand la liste change (pour la recharger en HTTP)
  assert.ok(updates.some((m) => JSON.parse(m).data.changed === true));
});

test('à la révélation, la bonne réponse est publique (voulu)', async () => {
  await admin('POST', `${P}/assets/quiz/reveal`);
  const state = (await app.inject(STATE)).json();
  assert.ok(state.quiz.question.answers.some((a) => a.correct === true && a.text === SECRET));
});
