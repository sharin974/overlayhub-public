import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject } from './helpers.js';

prepareEnv({ CONTROL_ALLOW_GET: 'true' });
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const project = await createProject(app, token);
const url = (path, key = project.controlKey) => `/api/control/${key}${path}`;
const logoVisible = async () => (await app.inject(`/api/state/${project.publicKey}`)).json().assets.logo.visible;

test('GET /api/control accepté si CONTROL_ALLOW_GET=true (compatibilité Companion)', async () => {
  const res = await app.inject({ method: 'GET', url: url('/logo/show') });
  assert.equal(res.statusCode, 200);
  assert.equal(await logoVisible(), true);
  const reset = await app.inject({ method: 'GET', url: url('/teams/reset') });
  assert.equal(reset.statusCode, 200);
});

test('GET reste protégé par la clé', async () => {
  await app.inject({ method: 'POST', url: url('/logo/hide') });
  const res = await app.inject({ method: 'GET', url: url('/logo/show', 'inconnue') });
  assert.equal(res.statusCode, 401);
  assert.equal(await logoVisible(), false);
});

test('HEAD n’exécute jamais l’action, même avec CONTROL_ALLOW_GET=true', async () => {
  await app.inject({ method: 'POST', url: url('/logo/hide') });
  const res = await app.inject({ method: 'HEAD', url: url('/logo/show') });
  assert.notEqual(res.statusCode, 200);
  assert.equal(await logoVisible(), false);
});
