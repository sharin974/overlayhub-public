// Chrono des Jeux IRL : départ, pause, remise à zéro et réglages
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const project = await createProject(app, token);
const P = `/api/projects/${project.id}`;
const action = async (name) => (await call('POST', `${P}/assets/timer/${name}`)).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('start, pause, reset', async () => {
  let t = await action('start');
  assert.equal(t.config.running, true);
  assert.ok(t.config.startedAt > 0);
  assert.equal(t.visible, true);
  await sleep(60);
  t = await action('pause');
  assert.equal(t.config.running, false);
  assert.ok(t.config.elapsed >= 50);
  assert.equal((await action('pause')).config.elapsed, t.config.elapsed);
  t = await action('reset');
  assert.equal(t.config.elapsed, 0);
  assert.equal(t.config.startedAt, 0);
  assert.equal(t.config.running, false);
});

test('start deux fois ne remet pas le départ à zéro', async () => {
  const first = await action('start');
  await sleep(20);
  assert.equal((await action('start')).config.startedAt, first.config.startedAt);
  await action('reset');
});

test('show, hide, toggle', async () => {
  assert.equal((await action('hide')).visible, false);
  assert.equal((await action('toggle')).visible, true);
  assert.equal((await action('toggle')).visible, false);
  assert.equal((await action('show')).visible, true);
  assert.equal((await call('POST', `${P}/assets/timer/inconnu`)).statusCode, 400);
});

test('durée bornée', async () => {
  const patch = async (duration) => (await call('PATCH', `${P}/assets/timer/config`, { duration })).json().config.duration;
  assert.equal(await patch(0), 1);
  assert.equal(await patch(10000), 5999);
  assert.equal(await patch(90), 90);
  assert.equal((await call('PATCH', `${P}/assets/timer/config`, { mode: 'x' })).statusCode, 400);
});

test('réglages en lecture seule', async () => {
  const t = (await call('PATCH', `${P}/assets/timer/config`, { running: true, elapsed: 5, startedAt: 9 })).json();
  assert.equal(t.config.running, false);
  assert.equal(t.config.elapsed, 0);
  assert.equal(t.config.startedAt, 0);
});
