// Talkshow : carton de sujet et questions du public
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });

const state = async (p) => (await app.inject(`/api/state/${p.publicKey}`)).json();
const assetsOf = async (p) => (await state(p)).assets;

// Projet neuf avec ses questions ; renvoie { p, P, ids }
async function setup(texts = ['Un ?', 'Deux ?', 'Trois ?']) {
  const p = await createProject(app, token);
  const P = `/api/projects/${p.id}`;
  let list = [];
  for (const text of texts) list = (await call('POST', `${P}/audience`, { author: 'Léa', text })).json();
  return { p, P, ids: list.map((q) => q.id) };
}

test('ajout, modification, ordre, suppression', async () => {
  const { P, ids } = await setup();
  let list = (await call('PATCH', `${P}/audience/${ids[0]}`, { author: 'Marc', text: 'Pourquoi ?' })).json();
  assert.deepEqual(list[0], { id: ids[0], author: 'Marc', text: 'Pourquoi ?' });
  list = (await call('PUT', `${P}/audience/order`, { ids: [...ids].reverse() })).json();
  assert.deepEqual(list.map((q) => q.id), [...ids].reverse());
  list = (await call('DELETE', `${P}/audience/${ids[1]}`)).json();
  assert.deepEqual(list.map((q) => q.id), [ids[2], ids[0]]);

  for (const res of [await call('POST', `${P}/audience`, { text: '  ' }), await call('PATCH', `${P}/audience/${ids[0]}`, { text: '' })]) {
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error, 'Question obligatoire');
  }
  list = (await call('POST', `${P}/audience`, { author: 'a'.repeat(80), text: 'b'.repeat(300) })).json();
  assert.equal(list.at(-1).author.length, 60);
  assert.equal(list.at(-1).text.length, 280);
  list = (await call('POST', `${P}/audience`, { text: 'Anonyme ?' })).json();
  assert.equal(list.at(-1).author, '');
});

test('question d\'un autre projet : introuvable', async () => {
  const { P } = await setup(['Ici ?']);
  const other = await setup(['Ailleurs ?']);
  const id = other.ids[0];
  for (const res of [
    await call('PATCH', `${P}/audience/${id}`, { text: 'X' }),
    await call('DELETE', `${P}/audience/${id}`),
    await call('POST', `${P}/audience/${id}/show`),
  ]) {
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error, 'Question introuvable');
  }
});

test('show puis next', async () => {
  const { p, P, ids } = await setup();
  const shown = (await call('POST', `${P}/audience/${ids[0]}/show`)).json();
  assert.equal(shown.key, 'audience');
  assert.equal(shown.visible, true);
  assert.equal(shown.config.current, ids[0]);
  assert.equal((await call('POST', `${P}/assets/audience/next`)).json().config.current, ids[1]);
  await call('POST', `${P}/assets/audience/next`);
  assert.equal((await call('POST', `${P}/assets/audience/next`)).json().config.current, ids[0]);
  assert.equal((await call('POST', `${P}/assets/audience/hide`)).json().visible, false);
  const again = (await call('POST', `${P}/assets/audience/toggle`)).json();
  assert.equal(again.visible, true);
  assert.equal(again.config.current, ids[0]);
  assert.equal((await call('POST', `${P}/assets/audience/toggle`)).json().visible, false);
  await call('PATCH', `${P}/assets/audience/config`, { current: ids[2] });
  assert.equal((await assetsOf(p)).audience.config.current, ids[0]);
});

test('actions sans question : 404', async () => {
  const { p, P } = await setup([]);
  for (const action of ['next', 'toggle']) {
    assert.equal((await call('POST', `${P}/assets/audience/${action}`)).statusCode, 404, action);
  }
  assert.equal((await app.inject({ method: 'POST', url: `/api/control/${p.controlKey}/audience/next/show` })).statusCode, 404);
});

test('supprimer la question affichée la masque', async () => {
  const { p, P, ids } = await setup();
  await call('POST', `${P}/audience/${ids[0]}/show`);
  await call('DELETE', `${P}/audience/${ids[1]}`);
  assert.equal((await assetsOf(p)).audience.visible, true);
  await call('DELETE', `${P}/audience/${ids[0]}`);
  const { audience } = await assetsOf(p);
  assert.equal(audience.visible, false);
  assert.equal(audience.config.current, null);
});

test('carton de sujet', async () => {
  const { p, P } = await setup([]);
  assert.deepEqual((await assetsOf(p)).topic.config, { label: 'Sujet', text: '' });
  await call('PATCH', `${P}/assets/topic/config`, { text: 'x'.repeat(200) });
  assert.equal((await assetsOf(p)).topic.config.text.length, 120);
  await call('PATCH', `${P}/assets/topic/config`, { text: 'Les circuits courts' });
  assert.equal((await call('POST', `${P}/assets/topic/show`)).statusCode, 200);
  const { topic } = await assetsOf(p);
  assert.equal(topic.visible, true);
  assert.equal(topic.config.text, 'Les circuits courts');
});

test('Companion', async () => {
  const { p, ids } = await setup();
  const control = (suffix) => app.inject({ method: 'POST', url: `/api/control/${p.controlKey}${suffix}` });
  const res = await control('/audience/next/show');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().visible, true);
  assert.equal(res.json().config.current, ids[0]);
  assert.equal((await control(`/audience/${ids[2]}/show`)).json().config.current, ids[2]);
  assert.equal((await control('/audience/hide')).json().visible, false);
});

test('duplication', async () => {
  const { p, P, ids } = await setup();
  await call('PUT', `${P}/audience/order`, { ids: [ids[2], ids[0], ids[1]] });
  await call('POST', `${P}/audience/${ids[0]}/show`);
  const copy = await createProject(app, token, { name: 'Copie', from: p.id, copy: ['look', 'audience'] });
  const s = await state(copy);
  assert.deepEqual(s.audience.map((q) => q.text), ['Trois ?', 'Un ?', 'Deux ?']);
  assert.equal(s.assets.audience.visible, false);
  assert.equal(s.assets.audience.config.current, null);
});

test('état public', async () => {
  const { p, ids } = await setup();
  assert.deepEqual((await state(p)).audience[1], { id: ids[1], author: 'Léa', text: 'Deux ?' });
});
