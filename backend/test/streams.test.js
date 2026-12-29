// Flux caméras : le panel (session admin) reçoit l'identifiant ET le mot de passe d'envoi pour afficher
// des adresses prêtes à copier dans l'Osmo / OBS ; jamais sans session, ni dans /api/state, ni sur le WebSocket
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

const PASS = 'mot-de-passe-envoi-secret';
prepareEnv({ MTX_PUBLISH_USER: 'osmo', MTX_PUBLISH_PASS: PASS, MEDIAMTX_API: 'http://127.0.0.1:9' });
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const project = await createProject(app, token);

test('GET /api/streams (admin) donne identifiant et mot de passe d’envoi même si MediaMTX est absent', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/streams', headers: bearer(token) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().mediamtx, false);
  assert.equal(res.json().publishUser, 'osmo');
  assert.equal(res.json().publishPass, PASS);
});

test('GET /api/streams refusé sans session, sans fuite du mot de passe', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/streams' });
  assert.equal(res.statusCode, 401);
  assert.ok(!res.body.includes(PASS));
  const bad = await app.inject({ method: 'GET', url: '/api/streams', headers: bearer('jeton-invente') });
  assert.equal(bad.statusCode, 401);
  assert.ok(!bad.body.includes(PASS));
});

test('le mot de passe d’envoi n’est jamais dans /api/state/:publicKey', async () => {
  const res = await app.inject({ method: 'GET', url: `/api/state/${project.publicKey}` });
  assert.equal(res.statusCode, 200);
  assert.ok(!res.body.includes(PASS));
});

test('le mot de passe d’envoi n’est jamais sur le WebSocket public', async () => {
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${project.publicKey}`, {}, { onInit: (w) => w.on('message', (d) => messages.push(d.toString())) });
  await new Promise((r) => setTimeout(r, 30));
  ws.terminate();
  assert.ok(messages.length > 0);
  assert.ok(messages.every((m) => !m.includes(PASS)));
});
