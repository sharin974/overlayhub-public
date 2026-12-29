// Deux projets à l'antenne en même temps : WebSocket et état séparés (Review Focus 2), masquages
// automatiques réarmés pour chaque projet après un redémarrage (Review Focus 3), adresse d'overlay
// sans clé ou inconnue refusée et projet supprimé (Review Focus 4, côté serveur).
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.UTC(2026, 11, 28, 8) });
let app = await makeApp();
after(() => { mock.timers.reset(); return app.close(); });

let token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const state = async (key) => (await app.inject(`/api/state/${key}`)).json();

const A = await createProject(app, token, { name: 'Projet A' });
const B = await createProject(app, token, { name: 'Projet B' });

// Les sockets ne doivent pas dépendre des minuteurs simulés : attente par setImmediate
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

async function open(key) {
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${key}`, {}, { onInit: (w) => w.on('message', (d) => messages.push(JSON.parse(d.toString()))) });
  await flush();
  return { ws, messages };
}

test('action sur A : seul le socket de A la reçoit, l\'état de B ne bouge pas', async () => {
  const a = await open(A.publicKey);
  const b = await open(B.publicKey);
  assert.equal(a.messages[0].type, 'state:full');
  assert.equal(a.messages[0].data.event.id, A.id);
  assert.equal(b.messages[0].data.event.id, B.id);
  a.messages.length = 0;
  b.messages.length = 0;

  const res = await call('POST', `/api/projects/${A.id}/assets/logo/show`);
  assert.equal(res.statusCode, 200);
  await flush(20);
  const update = a.messages.find((m) => m.type === 'asset:update');
  assert.ok(update, JSON.stringify(a.messages));
  assert.equal(update.data.key, 'logo');
  assert.equal(update.data.visible, true);
  assert.deepEqual(b.messages.filter((m) => m.type !== 'ping'), []);

  assert.equal((await state(A.publicKey)).assets.logo.visible, true);
  assert.equal((await state(B.publicKey)).assets.logo.visible, false);

  // live : nombre de sorties connectées par projet
  const list = (await call('GET', '/api/projects')).json();
  assert.equal(list.perso.find((p) => p.id === A.id).live, 1);
  assert.equal(list.perso.find((p) => p.id === B.id).live, 1);
  a.ws.terminate();
  b.ws.terminate();
});

test('/ws sans clé ou avec une clé inconnue : 404 avant la mise à niveau', async () => {
  await assert.rejects(app.injectWS('/ws'), /404/);
  await assert.rejects(app.injectWS('/ws?p=inconnue'), /404/);
  assert.equal((await app.inject('/api/state/inconnue')).statusCode, 404);
  assert.equal((await app.inject('/api/state')).statusCode, 404);
});

test('projet supprimé avec un socket ouvert : project:deleted puis fermeture 4404', async () => {
  const C = await createProject(app, token, { name: 'Projet C' });
  const c = await open(C.publicKey);
  const closed = new Promise((r) => c.ws.on('close', (code) => r(code)));
  assert.equal((await call('DELETE', `/api/projects/${C.id}`)).statusCode, 200);
  // Fin de la poignée de fermeture : la bibliothèque ws attend un délai (setTimeout simulé ici)
  await flush();
  mock.timers.tick(30000);
  assert.equal(await closed, 4404);
  assert.ok(c.messages.some((m) => m.type === 'project:deleted'), JSON.stringify(c.messages.map((m) => m.type)));
});

test('redémarrage avec un lower third affiché dans A et dans B : chaque masquage est réarmé', async () => {
  for (const p of [A, B]) {
    const lt = (await call('POST', `/api/projects/${p.id}/lowerthirds`, { kind: 'text', title: `Invité ${p.name}` })).json()[0];
    await call('PATCH', `/api/projects/${p.id}/assets/lower/config`, { duration: 10 });
    assert.equal((await call('POST', `/api/projects/${p.id}/lowerthirds/${lt.id}/show`)).statusCode, 200);
  }
  await app.close(); // les minuteurs en mémoire tombent avec l'application
  mock.timers.tick(5000);
  app = await makeApp(); // même base
  token = await loginToken(app);
  assert.equal((await state(A.publicKey)).assets.lower.visible, true);
  assert.equal((await state(B.publicKey)).assets.lower.visible, true);
  mock.timers.tick(6000);
  assert.equal((await state(A.publicKey)).assets.lower.visible, false);
  assert.equal((await state(B.publicKey)).assets.lower.visible, false);
});
