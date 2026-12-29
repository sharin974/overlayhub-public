// Jeux IRL : épreuves, carton, annonce plein écran (masquage auto), points et duplication
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });
const { saveAssetConfig } = await import('../src/state.js');
const { restoreAnnounce } = await import('../src/challenges.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = async (p) => (await app.inject(`/api/state/${p.publicKey}`)).json();
const assetsOf = async (p) => (await state(p)).assets;

// Projet neuf avec ses épreuves ; renvoie { p, P, ids }
async function setup(names = ['Sac', 'Corde', 'Tir']) {
  const p = await createProject(app, token);
  const P = `/api/projects/${p.id}`;
  let list = [];
  for (const [i, name] of names.entries()) list = (await call('POST', `${P}/challenges`, { name, points: i + 1 })).json();
  return { p, P, ids: list.map((c) => c.id) };
}
const addTeam = async (P, name = 'Rouges') => (await call('POST', `${P}/teams`, { name })).json().at(-1).id;

test('création, modification, ordre et suppression des épreuves', async () => {
  const { P, ids } = await setup();
  let list = (await call('PATCH', `${P}/challenges/${ids[0]}`, { name: 'Sac à dos', points: 5 })).json();
  assert.deepEqual(list.map((c) => c.number), [1, 2, 3]);
  assert.deepEqual(list[0], { id: ids[0], name: 'Sac à dos', points: 5, number: 1 });
  list = (await call('PUT', `${P}/challenges/order`, { ids: [...ids].reverse() })).json();
  assert.equal(list[0].id, ids[2]);
  assert.equal(list[0].number, 1);
  list = (await call('DELETE', `${P}/challenges/${ids[2]}`)).json();
  assert.deepEqual(list.map((c) => [c.id, c.number]), [[ids[1], 1], [ids[0], 2]]);
});

test('points invalides refusés', async () => {
  const { P, ids } = await setup(['Sac']);
  for (const points of [-1, 1.5, 1001, '3']) {
    assert.equal((await call('POST', `${P}/challenges`, { name: 'X', points })).statusCode, 400, `points ${points}`);
    assert.equal((await call('PATCH', `${P}/challenges/${ids[0]}`, { points })).statusCode, 400, `points ${points}`);
  }
  for (const res of [await call('POST', `${P}/challenges`, { name: '  ', points: 1 }), await call('PATCH', `${P}/challenges/${ids[0]}`, { name: '' })]) {
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error, 'Nom obligatoire');
  }
});

test('carton : show puis next', async () => {
  const { p, P, ids } = await setup();
  const shown = (await call('POST', `${P}/challenges/${ids[0]}/show`)).json();
  assert.equal(shown.visible, true);
  assert.equal(shown.config.current, ids[0]);
  assert.equal((await call('POST', `${P}/assets/challenge/next`)).json().config.current, ids[1]);
  await call('POST', `${P}/assets/challenge/next`);
  assert.equal((await call('POST', `${P}/assets/challenge/next`)).json().config.current, ids[0]);
  assert.equal((await call('POST', `${P}/assets/challenge/hide`)).json().visible, false);
  assert.equal((await call('POST', `${P}/assets/challenge/toggle`)).json().visible, true);
  await call('PATCH', `${P}/assets/challenge/config`, { current: ids[2] });
  assert.equal((await assetsOf(p)).challenge.config.current, ids[0]);
});

test('actions sans épreuve : 404', async () => {
  const { p, P } = await setup([]);
  for (const action of ['challenge/show', 'challenge/next', 'announce/show']) {
    assert.equal((await call('POST', `${P}/assets/${action}`)).statusCode, 404, action);
  }
  assert.equal((await app.inject({ method: 'POST', url: `/api/control/${p.controlKey}/challenge/next/show` })).statusCode, 404);
  assert.equal((await call('POST', `${P}/challenges/999/show`)).json().error, 'Épreuve introuvable');
});

test('donner les points de l\'épreuve', async () => {
  const { P, ids } = await setup();
  const team = await addTeam(P);
  await call('POST', `${P}/challenges/${ids[2]}/award/${team}`);
  const list = (await call('POST', `${P}/challenges/${ids[2]}/award/${team}`)).json();
  assert.equal(list[0].points, 6);

  const other = await setup(['Autre']);
  const otherTeam = await addTeam(other.P);
  const res = await call('POST', `${P}/challenges/${ids[2]}/award/${otherTeam}`);
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'Équipe introuvable');
  assert.equal((await call('POST', `${P}/challenges/${other.ids[0]}/award/${team}`)).statusCode, 404);
});

test('ajustement libre', async () => {
  const { P } = await setup([]);
  const team = await addTeam(P);
  assert.equal((await call('POST', `${P}/teams/${team}/points`, { delta: -2 })).json()[0].points, -2);
  for (const delta of [0, 1001, -1001, 'a', '5', 1.5]) {
    const res = await call('POST', `${P}/teams/${team}/points`, { delta });
    assert.equal(res.statusCode, 400, `delta ${delta}`);
    assert.equal(res.json().error, 'Ajustement invalide');
  }
});

test('annonce : masquée seule après la tenue', async () => {
  const { p, P, ids } = await setup();
  assert.equal((await call('PATCH', `${P}/assets/announce/config`, { hold: 0 })).json().config.hold, 1);
  assert.equal((await call('PATCH', `${P}/assets/announce/config`, { hold: 99 })).json().config.hold, 30);
  await call('PATCH', `${P}/assets/announce/config`, { hold: 1 });
  const res = (await call('POST', `${P}/challenges/${ids[1]}/announce`)).json();
  assert.equal(res.visible, true);
  assert.equal(res.config.current, ids[1]);
  assert.ok(res.config.shownAt > 0);
  await sleep(1100);
  assert.equal((await assetsOf(p)).announce.visible, false);
});

test('annonce : show prend l\'épreuve du carton, hide la retire', async () => {
  const { P, ids } = await setup();
  assert.equal((await call('POST', `${P}/assets/announce/show`)).json().config.current, ids[0]);
  await call('POST', `${P}/challenges/${ids[2]}/show`);
  assert.equal((await call('POST', `${P}/assets/announce/show`)).json().config.current, ids[2]);
  assert.equal((await call('POST', `${P}/assets/announce/hide`)).json().visible, false);
});

test('supprimer l\'épreuve affichée masque carton et annonce', async () => {
  const { p, P, ids } = await setup();
  await call('POST', `${P}/challenges/${ids[0]}/show`);
  await call('POST', `${P}/challenges/${ids[0]}/announce`);
  await call('DELETE', `${P}/challenges/${ids[0]}`);
  const a = await assetsOf(p);
  for (const key of ['challenge', 'announce']) {
    assert.equal(a[key].visible, false, key);
    assert.equal(a[key].config.current, null, key);
  }
});

test('restauration de l\'annonce après redémarrage', async () => {
  const { p, ids } = await setup();
  saveAssetConfig(p.id, 'announce', { hold: 4, current: ids[0], shownAt: Date.now() - 10000 }, true);
  restoreAnnounce();
  assert.equal((await assetsOf(p)).announce.visible, false);

  saveAssetConfig(p.id, 'announce', { hold: 1, current: ids[0], shownAt: Date.now() }, true);
  restoreAnnounce();
  assert.equal((await assetsOf(p)).announce.visible, true);
  await sleep(1100);
  assert.equal((await assetsOf(p)).announce.visible, false);
});

test('projet supprimé pendant une annonce', async () => {
  const { P, ids } = await setup();
  let failure = null;
  const onError = (err) => { failure = err; };
  process.once('uncaughtException', onError);
  await call('PATCH', `${P}/assets/announce/config`, { hold: 1 });
  await call('POST', `${P}/challenges/${ids[0]}/announce`);
  assert.equal((await call('DELETE', P)).statusCode, 200);
  await sleep(1100);
  process.off('uncaughtException', onError);
  assert.equal(failure, null);
});

test('Companion', async () => {
  const { p, P, ids } = await setup();
  const team = await addTeam(P);
  const control = (suffix) => app.inject({ method: 'POST', url: `/api/control/${p.controlKey}${suffix}` });

  let res = await control('/challenge/next/announce');
  assert.equal(res.statusCode, 200);
  let a = await assetsOf(p);
  assert.equal(a.announce.visible, true);
  assert.equal(a.announce.config.current, ids[0]);
  assert.equal(a.challenge.config.current, ids[0]);
  await control('/challenge/next/show');
  a = await assetsOf(p);
  assert.equal(a.challenge.visible, true);
  assert.equal(a.challenge.config.current, ids[1]);

  assert.equal((await control(`/challenge/${ids[2]}/show`)).json().config.current, ids[2]);
  assert.equal((await control(`/challenge/${ids[2]}/announce`)).json().config.current, ids[2]);
  assert.equal((await control(`/challenge/${ids[2]}/award/${team}`)).json()[0].points, 3);
  res = await control(`/team/${team}/add/5`);
  assert.equal(res.json()[0].points, 8);
  assert.equal((await control(`/team/${team}/add/-2`)).json()[0].points, 6);
  assert.equal((await control(`/team/${team}/add/abc`)).statusCode, 400);
  assert.equal((await control('/ranking/show')).json().visible, true);
});

test('duplication', async () => {
  const { p, P, ids } = await setup();
  await call('PUT', `${P}/challenges/order`, { ids: [ids[2], ids[0], ids[1]] });
  await call('POST', `${P}/assets/timer/start`);
  await call('POST', `${P}/challenges/${ids[0]}/announce`);
  const copy = await createProject(app, token, { name: 'Copie', from: p.id, copy: ['look', 'challenges'] });
  const s = await state(copy);
  assert.deepEqual(s.challenges.map((c) => [c.name, c.points]), [['Tir', 3], ['Sac', 1], ['Corde', 2]]);
  assert.equal(s.assets.announce.visible, false);
  assert.equal(s.assets.announce.config.shownAt, 0);
  assert.equal(s.assets.timer.config.running, false);
  assert.equal(s.assets.timer.config.startedAt, 0);
});

test('état public', async () => {
  const { p, ids } = await setup();
  const s = await state(p);
  assert.deepEqual(s.challenges[1], { id: ids[1], name: 'Corde', points: 2, number: 2 });
  assert.equal(s.assets.scoreboard.config.participants, 'teams');
  assert.equal(s.assets.ranking.config.title, 'Classement');
});
