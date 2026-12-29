import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const project = await createProject(app, await loginToken(app));

test('santé et état public répondent', async () => {
  const health = await app.inject('/api/health');
  assert.equal(health.statusCode, 200);
  assert.equal(health.json().ok, true);
  const state = await app.inject(`/api/state/${project.publicKey}`);
  assert.equal(state.statusCode, 200);
  assert.equal(state.json().event.id, project.id);
  assert.equal((await app.inject('/api/state')).statusCode, 404);
});

test('connexion au panel puis route admin', async () => {
  const token = await loginToken(app);
  assert.ok(token);
  const res = await app.inject({ method: 'GET', url: '/api/projects', headers: bearer(token) });
  assert.equal(res.statusCode, 200);
});

test('route admin refusée sans jeton', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/projects' });
  assert.equal(res.statusCode, 401);
});
