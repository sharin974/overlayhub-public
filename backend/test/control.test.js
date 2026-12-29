// Routes Companion (/api/control/<clé de contrôle>/…) et validations diverses
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv(); // CONTROL_ALLOW_GET absent => GET refusé
mock.timers.enable({ apis: ['Date'], now: Date.now() }); // pour sortir du blocage sans attendre
const app = await makeApp();
after(() => app.close());
const { db } = await import('../src/db/index.js');
const token = await loginToken(app);
const A = await createProject(app, token, { name: 'Projet A' });
const B = await createProject(app, token, { name: 'Projet B' });

const panel = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const control = (key, path, opts = {}) => app.inject({ method: 'POST', url: `/api/control/${key}${path}`, ...opts });
const state = async (p) => (await app.inject(`/api/state/${p.publicKey}`)).json();

// Un lower third, une question et une équipe dans chaque projet ; renvoie leurs identifiants
async function fill(p) {
  const base = `/api/projects/${p.id}`;
  await panel('POST', `${base}/lowerthirds`, { kind: 'text', title: `Invité ${p.name}` });
  await panel('POST', `${base}/quiz/questions`, { question: 'Question ?', correct: 'oui', wrong: ['non'] });
  await panel('POST', `${base}/teams`, { name: `Équipe ${p.name}` });
  const last = (table) => db.prepare(`SELECT MAX(id) FROM ${table} WHERE event_id = ?`).pluck().get(p.id);
  return { lower: last('lowerthirds'), question: last('quiz_questions'), team: last('teams') };
}
const idsA = await fill(A);
const idsB = await fill(B);

test('POST avec la clé du projet : toutes les actions Companion', async () => {
  const logo = await control(A.controlKey, '/logo/toggle');
  assert.equal(logo.statusCode, 200);
  assert.equal(logo.json().visible, true);
  for (const path of [
    `/lowerthird/${idsA.lower}/show`,
    `/question/${idsA.question}/show`,
    '/screen/pause/countdown/5',
    '/screen/pause/countdown/clear',
    `/team/${idsA.team}/plus`,
    '/teams/reset',
  ]) {
    const res = await control(A.controlKey, path);
    assert.equal(res.statusCode, 200, `${path} : ${res.body}`);
  }
  const a = await state(A);
  assert.equal(a.assets.logo.visible, true);
  assert.equal(a.assets.lower.visible, true);
  assert.equal(a.assets.quiz.visible, true);
});

test('Content-Type JSON sans corps accepté (Companion)', async () => {
  const res = await control(A.controlKey, '/logo/show', { headers: { 'content-type': 'application/json' } });
  assert.equal(res.statusCode, 200);
});

test('la clé du projet A ne touche pas le projet B', async () => {
  // B a un point au score : une remise à zéro qui toucherait tous les projets se verrait
  assert.equal((await control(B.controlKey, `/team/${idsB.team}/plus`)).statusCode, 200);
  const before = await state(B);
  await control(A.controlKey, '/logo/show');
  await control(A.controlKey, '/screen/pause/countdown/5');
  await control(A.controlKey, '/teams/reset');
  // Les identifiants de B sont introuvables avec la clé de A
  for (const path of [`/lowerthird/${idsB.lower}/show`, `/question/${idsB.question}/show`, `/team/${idsB.team}/plus`]) {
    assert.equal((await control(A.controlKey, path)).statusCode, 404, path);
  }
  assert.deepEqual(await state(B), before);
});

test('clé inconnue, clé publique ou ancien en-tête X-Api-Key : refusés', async () => {
  for (const key of ['inconnue', A.publicKey]) {
    const res = await control(key, '/logo/show', { remoteAddress: '10.0.1.1' });
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.json(), { error: 'Clé de contrôle invalide' });
  }
  const old = await app.inject({ method: 'POST', url: '/api/control/logo/show', headers: { 'x-api-key': A.controlKey } });
  assert.equal(old.statusCode, 404);
});

test('20 clés inconnues par IP puis 429 ; la bonne clé passe pendant le blocage', async () => {
  const from = { remoteAddress: '10.0.1.2' };
  for (let i = 0; i < 20; i++) assert.equal((await control(`mauvaise-${i}`, '/logo/show', from)).statusCode, 401);
  const blocked = await control('encore', '/logo/show', from);
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  assert.equal((await control(A.controlKey, '/logo/show', from)).statusCode, 200);
  // Une autre IP n'est pas bloquée
  assert.equal((await control('encore', '/logo/show', { remoteAddress: '10.0.1.3' })).statusCode, 401);
  // Débloquée après 5 min
  mock.timers.tick(5 * 60000 + 1000);
  assert.equal((await control('encore', '/logo/show', from)).statusCode, 401);
});

test('GET refusé (405) et sans effet quand CONTROL_ALLOW_GET est faux (F-03)', async () => {
  await control(A.controlKey, '/logo/hide');
  for (const path of ['/logo/show', '/teams/reset', '/screen/pause/countdown/5',
    '/lowerthird/1/show', '/question/1/show', '/team/1/plus']) {
    const res = await app.inject({ method: 'GET', url: `/api/control/${A.controlKey}${path}` });
    assert.equal(res.statusCode, 405, path);
    assert.match(res.json().error, /POST/);
  }
  assert.equal((await state(A)).assets.logo.visible, false);
});

test('clé régénérée : l\'ancienne est refusée, la nouvelle marche', async () => {
  const p = await createProject(app, token, { name: 'Projet C' });
  const res = await panel('POST', `/api/projects/${p.id}/control-key`);
  assert.equal(res.statusCode, 200);
  const { controlKey } = res.json();
  assert.notEqual(controlKey, p.controlKey);
  assert.equal((await control(p.controlKey, '/logo/show', { remoteAddress: '10.0.1.4' })).statusCode, 401);
  assert.equal((await control(controlKey, '/logo/show')).statusCode, 200);
});

test('ordre des partenaires : ids invalides => 400, pas 500 (F-07)', async () => {
  for (const ids of [{ a: 1 }, ['x'], [1.5], 'abc']) {
    const res = await panel('PUT', `/api/projects/${A.id}/sponsors/order`, { ids });
    assert.equal(res.statusCode, 400, JSON.stringify(ids));
  }
  const ok = await panel('PUT', `/api/projects/${A.id}/sponsors/order`, { ids: [] });
  assert.equal(ok.statusCode, 200);
});

test('dernier appel Companion noté, sauf ceux du téléphone de pilotage', async () => {
  const { lastCompanionCall } = await import('../src/control.js');
  const p = await createProject(app, token, { name: 'Projet C' });
  assert.equal(lastCompanionCall(p.id), null);
  await control(p.controlKey, '/logo/show', { headers: { 'x-overlayhub-pilote': '1' } });
  assert.equal(lastCompanionCall(p.id), null);
  await control('inconnue', '/logo/show', { remoteAddress: '10.0.1.2' });
  await control(p.controlKey, '/logo/show');
  assert.equal(lastCompanionCall(p.id), Date.now());
});
