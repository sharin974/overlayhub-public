// Pilotage par téléphone : session par clé de pilotage et WebSocket des téléphones (« &pilot=1 »)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv(); // CONTROL_ALLOW_GET absent => GET refusé
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);

const panel = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const session = (key, opts = {}) => app.inject({ method: 'POST', url: `/api/control/${key}/session`, ...opts });
const pause = () => new Promise((r) => setTimeout(r, 30));

// Ouvre un WebSocket injecté ; collecte les messages et le code de fermeture
async function listen(query) {
  const c = { messages: [], code: null };
  c.ws = await app.injectWS(`/ws?p=${query}`, {}, {
    onInit: (w) => {
      w.on('message', (d) => c.messages.push(JSON.parse(d.toString())));
      w.on('close', (code, reason) => { c.code = code; c.reason = reason.toString(); });
    },
  });
  await pause();
  return c;
}

test('session : projet, clé publique et questions sans réponses', async () => {
  const p = await createProject(app, token, { name: 'Session' });
  for (const question of ['Première ?', 'Seconde ?']) {
    await panel('POST', `/api/projects/${p.id}/quiz/questions`, { question, correct: 'oui', wrong: ['non'] });
  }
  const res = await session(p.controlKey);
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.deepEqual(Object.keys(body).sort(), ['project', 'questions']);
  assert.deepEqual(Object.keys(body.project).sort(), ['layers', 'name', 'publicKey', 'style', 'type']);
  assert.equal(body.project.name, 'Session');
  assert.equal(body.project.publicKey, p.publicKey);
  assert.equal(body.project.type, p.type);
  assert.equal(body.project.style, p.style);
  assert.deepEqual(body.project.layers, p.layers);
  assert.deepEqual(Object.keys(body.questions[0]).sort(), ['id', 'question']);
  assert.deepEqual(body.questions.map((q) => q.question), ['Première ?', 'Seconde ?']);
  assert.ok(!res.body.includes(p.controlKey));
});

test('session : clé inconnue => 401 « Clé de contrôle invalide »', async () => {
  const res = await session('inconnue', { remoteAddress: '10.0.2.1' });
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.json(), { error: 'Clé de contrôle invalide' });
});

test('session : GET refusé (405) sans CONTROL_ALLOW_GET', async () => {
  const p = await createProject(app, token, { name: 'Sans GET' });
  const res = await app.inject({ method: 'GET', url: `/api/control/${p.controlKey}/session` });
  assert.equal(res.statusCode, 405);
  assert.match(res.json().error, /POST/);
});

test('WebSocket pilot=1 : non compté dans les sorties', async () => {
  const p = await createProject(app, token, { name: 'Compteur' });
  const watcher = await listen(`${p.publicKey}&panel=1`);
  const counts = () => watcher.messages.filter((m) => m.type === 'clients:update').map((m) => m.data.count);
  const output = await listen(p.publicKey);
  const pilot = await listen(`${p.publicKey}&pilot=1`);
  assert.equal(pilot.messages[0]?.type, 'state:full');
  assert.equal(pilot.messages[0].data.clients, 1);
  assert.deepEqual(counts(), [1]);
  assert.equal((await panel('GET', `/api/projects/${p.id}`)).json().live, 1);
  // Un téléphone qui se déconnecte ne change pas non plus le compte
  pilot.ws.terminate();
  await pause();
  assert.deepEqual(counts(), [1]);
  for (const c of [watcher, output]) c.ws.terminate();
});

test('régénérer la clé ferme les pilotes (4401), pas les sorties ni les panels', async () => {
  const p = await createProject(app, token, { name: 'Régénération' });
  const watcher = await listen(`${p.publicKey}&panel=1`);
  const output = await listen(p.publicKey);
  const pilot = await listen(`${p.publicKey}&pilot=1`);
  const res = await panel('POST', `/api/projects/${p.id}/control-key`);
  assert.equal(res.statusCode, 200);
  await pause();
  assert.equal(pilot.code, 4401);
  assert.equal(pilot.reason, 'Clé de pilotage régénérée');
  assert.equal(output.code, null);
  assert.equal(watcher.code, null);
  assert.equal(res.json().live, 1);
  for (const c of [watcher, output]) c.ws.terminate();
});

test('les pilotes d\'un autre projet restent ouverts', async () => {
  const a = await createProject(app, token, { name: 'Pilote A' });
  const b = await createProject(app, token, { name: 'Pilote B' });
  const pilotA = await listen(`${a.publicKey}&pilot=1`);
  const pilotB = await listen(`${b.publicKey}&pilot=1`);
  await panel('POST', `/api/projects/${a.id}/control-key`);
  await pause();
  assert.equal(pilotA.code, 4401);
  assert.equal(pilotB.code, null);
  pilotB.ws.terminate();
});
