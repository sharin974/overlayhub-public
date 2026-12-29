// F-06 : masquage automatique du lower third restauré après un redémarrage de l'api
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 26, 8) });
const app = await makeApp();
after(() => { mock.timers.reset(); return app.close(); });
const token = await loginToken(app);
const admin = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const project = await createProject(app, token);
const P = `/api/projects/${project.id}`;
const lower = async () => (await app.inject(`/api/state/${project.publicKey}`)).json().assets.lower;
const { cancelAutoHide, restoreAutoHide } = await import('../src/lower.js');

const id = (await admin('POST', `${P}/lowerthirds`, { kind: 'text', title: 'Invité' })).json()[0].id;
await admin('PATCH', `${P}/assets/lower/config`, { duration: 10 });

test('l\'heure d\'affichage est mémorisée et non modifiable par PATCH', async () => {
  await admin('POST', `${P}/lowerthirds/${id}/show`);
  const l = await lower();
  assert.equal(l.visible, true);
  assert.equal(l.config.shownAt, Date.now());
  await admin('PATCH', `${P}/assets/lower/config`, { shownAt: 1 });
  assert.equal((await lower()).config.shownAt, Date.now());
});

test('redémarrage après la fin du délai : masqué tout de suite', async () => {
  await admin('POST', `${P}/lowerthirds/${id}/show`);
  cancelAutoHide(project.id); // le minuteur en mémoire est perdu au redémarrage
  mock.timers.tick(30000);
  restoreAutoHide();
  assert.equal((await lower()).visible, false);
});

test('redémarrage pendant le délai : minuteur réarmé pour le temps restant', async () => {
  await admin('POST', `${P}/lowerthirds/${id}/show`);
  cancelAutoHide(project.id);
  mock.timers.tick(4000);
  restoreAutoHide();
  assert.equal((await lower()).visible, true);
  mock.timers.tick(6001);
  assert.equal((await lower()).visible, false);
});

test('sans durée : rien n\'est masqué', async () => {
  await admin('PATCH', `${P}/assets/lower/config`, { duration: 0 });
  await admin('POST', `${P}/lowerthirds/${id}/show`);
  mock.timers.tick(600000);
  restoreAutoHide();
  assert.equal((await lower()).visible, true);
});
