// Message du chat : réception depuis Social Stream Ninja
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
const { db } = await import('../src/db/index.js');
const { cleanChatText } = await import('../src/chat.js');
const { serializeProject } = await import('../src/ohub/project.js');
after(() => app.close());
const token = await loginToken(app);

const state = async (p) => (await app.inject(`/api/state/${p.publicKey}`)).json();
const url = (key) => `/api/control/${key}/chat/ssn`;
const send = (p, payload) => app.inject({ method: 'POST', url: url(p.controlKey), payload });
const msg = (i) => ({ chatname: 'A', chatmessage: `m${i}`, type: 'twitch' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('nettoyage du texte', () => {
  assert.equal(cleanChatText('Salut <b>toi</b>  <img alt=":)"> &amp; &#233;t&#xE9;'), 'Salut toi & été');
  assert.ok(!cleanChatText('<script>x</script>').includes('<'));
  assert.equal(cleanChatText('<img alt=">" src="x">ok<br>ici'), 'ok ici');
  assert.equal(cleanChatText('1 < 2 &#9999999999; &toto;'), '1 < 2 &#9999999999; &toto;');
  assert.equal(cleanChatText('a'.repeat(400)).length, 280);
});

test('réception : état, diffusion au panel, rien à l\'antenne', async () => {
  const p = await createProject(app, token);
  const received = [];
  const ws = await app.injectWS(`/ws?p=${p.publicKey}&panel=1`, {}, { onInit: (w) => w.on('message', (d) => received.push(JSON.parse(d.toString()))) });
  await sleep(100);

  const res = await send(p, { chatname: 'Marie', chatmessage: 'Bonjour <b>!</b>', type: 'youtube' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  await sleep(100);
  ws.terminate();

  const s = await state(p);
  const { id, receivedAt, ...first } = s.chat[0];
  assert.deepEqual(first, { platform: 'youtube', author: 'Marie', text: 'Bonjour !' });
  assert.ok(id > 0 && receivedAt > 0);
  const update = received.find((m) => m.type === 'chat:update');
  assert.ok(update, `chat:update absent : ${received.map((m) => m.type)}`);
  assert.ok(JSON.stringify(update).includes('Bonjour !'));
  assert.ok(Object.values(s.assets).every((a) => !a.visible));
  assert.equal(s.assets.chat.config.current, null);
});

test('corps enveloppé, plateforme, auteur, message vide', async () => {
  const p = await createProject(app, token);
  for (const wrap of ['message', 'content']) {
    const res = await send(p, { [wrap]: { chatname: 'a'.repeat(80), chatmessage: wrap, type: 'You Tube!' } });
    assert.equal(res.statusCode, 200);
  }
  const { chat } = await state(p);
  assert.deepEqual(chat.map((m) => [m.text, m.platform, m.author.length]), [['content', 'youtube', 60], ['message', 'youtube', 60]]);
  for (const body of [{ chatmessage: ' <img src="x"> ' }, {}]) {
    const res = await send(p, body);
    assert.equal(res.statusCode, 400);
    assert.equal(res.headers['access-control-allow-origin'], '*');
  }
});

test('préparation CORS du navigateur, clé fausse', async () => {
  const res = await app.inject({ method: 'OPTIONS', url: url('nimporte'), headers: { origin: 'null', 'access-control-request-method': 'POST' } });
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  assert.equal(res.headers['access-control-allow-methods'], 'POST, OPTIONS');
  assert.equal(res.headers['access-control-allow-headers'], 'Content-Type');
  assert.equal(res.headers['access-control-allow-private-network'], 'true');
  assert.equal((await send({ controlKey: 'fausse' }, msg(0))).statusCode, 401);
});

test('50 messages gardés, celui à l\'antenne aussi ; 10 par seconde', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const p = await createProject(app, token);
  await send(p, msg(1));
  const first = (await state(p)).chat[0].id;
  db.prepare("UPDATE assets SET config = json_set(config, '$.current', ?) WHERE event_id = ? AND key = 'chat'").run(first, p.id);
  for (let i = 2; i <= 55; i++) {
    t.mock.timers.tick(200);
    assert.equal((await send(p, msg(i))).statusCode, 200);
  }
  const { chat } = await state(p);
  assert.equal(chat.length, 50);
  assert.equal(chat[0].text, 'm55');
  assert.equal(chat.at(-1).id, first);
  assert.equal(chat.at(-2).text, 'm7');

  t.mock.timers.tick(2000);
  for (let i = 0; i < 10; i++) assert.equal((await send(p, msg(i))).statusCode, 200);
  const res = await send(p, msg(11));
  assert.equal(res.statusCode, 429);
  assert.equal(res.json().error, 'Trop de messages du chat : 10 par seconde au plus');
  t.mock.timers.tick(1000);
  assert.equal((await send(p, msg(12))).statusCode, 200);
});

test('élément chat désactivé', async () => {
  const p = await createProject(app, token);
  db.prepare('UPDATE events SET layers = ? WHERE id = ?').run('["lower"]', p.id);
  const res = await send(p, msg(1));
  assert.equal(res.statusCode, 404);
  assert.deepEqual(res.json(), { error: 'Chat désactivé' });
});

test('message tronqué à 10 000 caractères : aucune balise inachevée', () => {
  const emote = `<img src="https://yt3.ggpht.com/${'x'.repeat(200)}" alt=":)">`;
  assert.equal(cleanChatText(`gg ${emote.repeat(60)}`), 'gg');
  // Coupure juste après « < », puis au milieu d'un attribut contenant « < »
  assert.equal(cleanChatText(`gg${' '.repeat(9997)}<img src="x">`), 'gg');
  assert.equal(cleanChatText(`gg <img alt="<b" src="${'x'.repeat(10000)}">`), 'gg');
  assert.equal(cleanChatText('a <b'), 'a <b'); // non tronqué : le texte tapé reste
});

test('entités : rien du prototype', () => {
  assert.equal(cleanChatText('&constructor; &toString; &valueOf;'), '&constructor; &toString; &valueOf;');
});

test('corps text/plain contenant du JSON', async () => {
  const p = await createProject(app, token);
  const plain = (payload) => app.inject({ method: 'POST', url: url(p.controlKey), payload, headers: { 'content-type': 'text/plain;charset=UTF-8' } });
  assert.equal((await plain(JSON.stringify(msg(1)))).statusCode, 200);
  assert.equal((await state(p)).chat[0].text, 'm1');
  const bad = await plain('pas du JSON');
  assert.equal(bad.statusCode, 400);
  assert.deepEqual(bad.json(), { error: 'JSON invalide' });
});

const call = (method, path, payload) => app.inject({ method, url: path, payload, headers: { authorization: `Bearer ${token}` } });
const control = (p, path) => app.inject({ method: 'POST', url: `/api/control/${p.controlKey}${path}` });

async function projectWithMessages(...texts) {
  const p = await createProject(app, token);
  for (const chatmessage of texts) await send(p, { chatname: 'A', chatmessage, type: 'twitch' });
  const ids = (await state(p)).chat.map((m) => m.id).reverse(); // ordre d'arrivée
  return { p, ids, P: `/api/projects/${p.id}` };
}
const chatOf = async (p) => (await state(p)).assets.chat;

test('afficher un message : asset visible, diffusion ; inconnu : 404', async () => {
  const { p, ids, P } = await projectWithMessages('un', 'deux');
  const other = await projectWithMessages('ailleurs');
  const received = [];
  const ws = await app.injectWS(`/ws?p=${p.publicKey}&panel=1`, {}, { onInit: (w) => w.on('message', (d) => received.push(JSON.parse(d.toString()))) });
  await sleep(100);
  const res = await call('POST', `${P}/chat/${ids[0]}/show`);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().visible, true);
  assert.equal(res.json().config.current, ids[0]);
  await sleep(100);
  ws.terminate();
  assert.ok(received.some((m) => m.type === 'asset:update' && JSON.stringify(m).includes('"chat"')));
  for (const res404 of [await call('POST', `${P}/chat/${other.ids[0]}/show`), await call('DELETE', `${P}/chat/999999`)]) {
    assert.equal(res404.statusCode, 404);
    assert.deepEqual(res404.json(), { error: 'Message introuvable' });
  }
  assert.equal((await call('POST', `${P}/assets/chat/show`)).statusCode, 400);
});

test('chat et question du public : un seul à l\'antenne', async () => {
  const { p, ids, P } = await projectWithMessages('un');
  const q = (await call('POST', `${P}/audience`, { text: 'Pourquoi ?' })).json()[0].id;
  const visible = async () => {
    const { assets } = await state(p);
    return [assets.chat.visible, assets.audience.visible];
  };
  await call('POST', `${P}/audience/${q}/show`);
  await call('POST', `${P}/chat/${ids[0]}/show`);
  assert.deepEqual(await visible(), [true, false]);
  for (const action of ['toggle', 'next']) {
    await control(p, '/chat/latest/show');
    await control(p, `/audience/${action}`);
    assert.deepEqual(await visible(), [false, true], action);
    await control(p, '/audience/hide');
  }
  await call('POST', `${P}/audience/${q}/show`);
  await control(p, '/chat/toggle');
  assert.deepEqual(await visible(), [true, false]);
});

test('supprimer le message à l\'antenne ; vider la file', async () => {
  const { p, ids, P } = await projectWithMessages('un', 'deux', 'trois');
  await call('POST', `${P}/chat/${ids[1]}/show`);
  await call('DELETE', `${P}/chat/${ids[0]}`);
  assert.equal((await chatOf(p)).visible, true);
  let res = await call('DELETE', `${P}/chat/${ids[1]}`);
  assert.deepEqual(res.json().map((m) => m.text), ['trois']);
  let chat = await chatOf(p);
  assert.deepEqual([chat.visible, chat.config.current], [false, null]);

  await call('POST', `${P}/chat/${ids[2]}/show`);
  res = await call('DELETE', `${P}/chat`);
  assert.deepEqual(res.json(), []);
  assert.deepEqual((await state(p)).chat, []);
  chat = await chatOf(p);
  assert.deepEqual([chat.visible, chat.config.current], [false, null]);
});

test('Companion : latest, hide, toggle', async () => {
  const empty = await createProject(app, token);
  for (const path of ['/chat/latest/show', '/chat/toggle']) {
    const res = await control(empty, path);
    assert.equal(res.statusCode, 404, path);
    assert.deepEqual(res.json(), { error: 'Aucun message' });
  }
  assert.equal((await chatOf(empty)).visible, false);

  const { p, ids, P } = await projectWithMessages('un', 'deux');
  assert.equal((await control(p, '/chat/latest/show')).json().config.current, ids[1]);
  await call('POST', `${P}/chat/${ids[0]}/show`);
  assert.equal((await control(p, '/chat/toggle')).json().visible, false);
  const again = (await control(p, '/chat/toggle')).json();
  assert.deepEqual([again.visible, again.config.current], [true, ids[0]]);
  assert.equal((await control(p, '/chat/hide')).json().visible, false);

  // Le téléphone ouvre sa session puis lit l'état de la clé publique
  const { project } = (await control(p, '/session')).json();
  assert.equal((await state(project)).chat.length, 2);
});

test('export .ohub : ni message ni message à l\'antenne', async () => {
  const { p, ids, P } = await projectWithMessages('secret du chat');
  await call('POST', `${P}/chat/${ids[0]}/show`);
  const { project } = serializeProject(p.id);
  assert.ok(!JSON.stringify(project).includes('secret du chat'));
  assert.equal(project.assets.find((a) => a.key === 'chat').config.current, null);
});

test('téléphone : un message précis à l\'antenne par la clé de pilotage', async () => {
  const { p, ids } = await projectWithMessages('premier', 'second');
  const res = await control(p, `/chat/${ids.at(-1)}/show`);
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().config.current, ids.at(-1));
  assert.equal((await control(p, '/chat/999999/show')).statusCode, 404);
});

// En dernier : bloque les clés inconnues de cette adresse
test('CORS aussi sur les erreurs émises avant le traitement', async () => {
  const cors = (res, status) => {
    assert.equal(res.statusCode, status);
    assert.equal(res.headers['access-control-allow-origin'], '*');
  };
  const p = await createProject(app, token);
  cors(await app.inject({ method: 'POST', url: url(p.controlKey), payload: '{', headers: { 'content-type': 'application/json' } }), 400);
  const wrong = () => app.inject({ method: 'POST', url: url('fausse'), payload: msg(1), remoteAddress: '10.9.9.9' });
  for (let i = 0; i < 20; i++) cors(await wrong(), 401);
  cors(await wrong(), 429);
});
