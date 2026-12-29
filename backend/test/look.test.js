// Positions des éléments et polices de DA d'un projet
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareEnv, makeApp, loginToken, bearer, createProject, createUser } from './helpers.js';

const dataDir = prepareEnv();
const app = await makeApp();
after(() => app.close());
const token = await loginToken(app);

const newProject = () => createProject(app, token);
const call = (method, url, payload, t = token) => app.inject({ method, url, payload, headers: bearer(t) });
const state = async (p) => (await app.inject({ method: 'GET', url: `/api/state/${p.publicKey}` })).json();
const put = (p, key, body, t) => call('PUT', `/api/projects/${p.id}/layout/${key}`, body, t);
const patch = (p, body) => call('PATCH', `/api/projects/${p.id}`, body);
const fileOf = (url) => path.join(dataDir, 'media', url.slice('/media/'.length));
const filesOf = (p) => fs.readdirSync(path.join(dataDir, 'media', String(p.id)));

const font = (signature) => Buffer.concat([Buffer.from(signature), Buffer.alloc(100)]);
const WOFF2 = font('wOF2');
const PNG = font([0x89, 0x50, 0x4e, 0x47]);

function upload(p, slot, buf, filename = 'police.woff2') {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'application/octet-stream' }), filename);
  return app.inject({ method: 'PUT', url: `/api/projects/${p.id}/theme/font/${slot}`, payload: form, headers: bearer(token) });
}

test('position enregistrée et diffusée', async () => {
  const p = await newProject();
  assert.deepEqual((await state(p)).event.layout, {});
  const res = await put(p, 'logo', { x: 40, y: -20, scale: 1.25 });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json(), { layout: { logo: { x: 40, y: -20, scale: 1.25 } } });
  assert.deepEqual((await state(p)).event.layout, res.json().layout);
});

test('bornes', async () => {
  const p = await newProject();
  const ok = { x: 0, y: 0, scale: 1 };
  assert.equal((await put(p, 'screen', { x: -960, y: 540, scale: 2 })).statusCode, 200);
  assert.deepEqual((await put(p, 'lower', { x: 960, y: -540, scale: 0.514 })).json().layout.lower, { x: 960, y: -540, scale: 0.51 });
  for (const [key, body] of [
    ['logo', { ...ok, x: 961 }], ['logo', { ...ok, y: -541 }], ['logo', { ...ok, scale: 0.4 }],
    ['logo', { ...ok, scale: 2.1 }], ['logo', { ...ok, x: 1.5 }], ['logo', { x: 0, y: 0 }],
    ['logo', { ...ok, x: '10' }], ['announce', ok], ['inconnue', ok],
  ]) {
    const res = await put(p, key, body);
    assert.equal(res.statusCode, 400, `${key} ${JSON.stringify(body)}`);
    assert.equal(res.json().error, 'Position invalide');
  }
});

test('revenir à la position du style', async () => {
  const p = await newProject();
  await put(p, 'logo', { x: 1, y: 2, scale: 1 });
  await put(p, 'clock', { x: 3, y: 4, scale: 1 });
  const one = await call('DELETE', `/api/projects/${p.id}/layout/logo`);
  assert.deepEqual(one.json(), { layout: { clock: { x: 3, y: 4, scale: 1 } } });
  const all = await call('DELETE', `/api/projects/${p.id}/layout`);
  assert.deepEqual(all.json(), { layout: {} });
  assert.deepEqual((await state(p)).event.layout, {});
});

test('police WOFF2 acceptée', async () => {
  const p = await newProject();
  const res = await upload(p, 'font', WOFF2);
  assert.equal(res.statusCode, 200, res.body);
  const url = res.json().theme.fontUrl;
  assert.match(url, new RegExp(`^/media/${p.id}/.+\\.woff2$`));
  assert.ok(fs.existsSync(fileOf(url)));
  assert.equal((await state(p)).event.theme.fontUrl, url);
  const media = (await call('GET', `/api/projects/${p.id}/media`)).json();
  assert.equal(media.files[0].kind, 'font');
});

test('TTF et OTF acceptées, ancienne police supprimée au remplacement', async () => {
  const p = await newProject();
  const urls = [];
  for (const [sig, ext] of [[[0, 1, 0, 0], '.ttf'], ['true', '.ttf'], ['OTTO', '.otf']]) {
    const res = await upload(p, 'fontBody', font(sig));
    assert.equal(res.statusCode, 200, res.body);
    urls.push(res.json().theme.fontBodyUrl);
    assert.ok(urls.at(-1).endsWith(ext), urls.at(-1));
  }
  assert.deepEqual(filesOf(p), [path.basename(urls.at(-1))]);
});

test('police invalide refusée', async () => {
  const p = await newProject();
  for (const buf of [PNG, Buffer.alloc(0)]) {
    const res = await upload(p, 'font', buf, 'police.ttf');
    assert.equal(res.statusCode, 415, res.body);
    assert.equal(res.json().error, 'Format de police accepté : WOFF2, TTF, OTF');
  }
  const big = await upload(p, 'font', Buffer.concat([WOFF2, Buffer.alloc(5 * 1024 * 1024)]));
  assert.equal(big.statusCode, 413, big.body);
  assert.equal(big.json().error, 'Police trop lourde (5 Mo max)');
  assert.deepEqual(filesOf(p), []);
  assert.equal((await upload(p, 'titre', WOFF2)).statusCode, 400);
});

test('fontUrl en lecture seule', async () => {
  const p = await newProject();
  const url = (await upload(p, 'font', WOFF2)).json().theme.fontUrl;
  const res = await patch(p, { theme: { fontUrl: '/media/x', fontBodyUrl: '/media/y', primary: '#123456' } });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().theme.fontUrl, url);
  assert.equal(res.json().theme.fontBodyUrl, '');
});

test('retrait de la police', async () => {
  const p = await newProject();
  const url = (await upload(p, 'font', WOFF2)).json().theme.fontUrl;
  const res = await call('DELETE', `/api/projects/${p.id}/theme/font/font`);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().theme.fontUrl, '');
  assert.equal(fs.existsSync(fileOf(url)), false);
});

test('theme: null retire les polices et leurs fichiers', async () => {
  const p = await newProject();
  await upload(p, 'font', WOFF2);
  await upload(p, 'fontBody', WOFF2);
  const { theme } = (await patch(p, { theme: null })).json();
  assert.equal(theme.fontUrl, '');
  assert.equal(theme.fontBodyUrl, '');
  assert.deepEqual(filesOf(p), []);
});

test('duplication : positions et fichiers de police copiés', async () => {
  const src = await newProject();
  const url = (await upload(src, 'font', WOFF2)).json().theme.fontUrl;
  await put(src, 'logo', { x: 40, y: -20, scale: 1.25 });
  const copy = await createProject(app, token, { name: 'Copie', from: src.id, copy: ['look'] });
  const { event } = await state(copy);
  assert.deepEqual(event.layout, { logo: { x: 40, y: -20, scale: 1.25 } });
  assert.match(event.theme.fontUrl, new RegExp(`^/media/${copy.id}/.+\\.woff2$`));
  await call('DELETE', `/api/projects/${src.id}/theme/font/font`);
  assert.equal(fs.existsSync(fileOf(url)), false);
  assert.ok(fs.existsSync(fileOf(event.theme.fontUrl)));
});

test('duplication : positions reprises seulement avec le même style', async () => {
  const src = await createProject(app, token, { name: 'Source', type: 'libre', style: 'gaming' });
  await put(src, 'logo', { x: 40, y: -20, scale: 1.25 });
  const copyWith = async (style) => {
    const copy = await createProject(app, token, { name: 'Copie', from: src.id, copy: ['look'], style });
    return (await state(copy)).event.layout;
  };
  assert.deepEqual(await copyWith('gaming'), { logo: { x: 40, y: -20, scale: 1.25 } });
  assert.deepEqual(await copyWith('mignon'), {});
});

test('positions et polices : event:update diffusé aux overlays du projet', async () => {
  const p = await newProject();
  const events = [];
  const ws = await app.injectWS(`/ws?p=${p.publicKey}`, {}, {
    onInit: (w) => w.on('message', (d) => {
      const m = JSON.parse(d.toString());
      if (m.type === 'event:update') events.push(m.data);
    }),
  });
  const received = async (n) => {
    for (let i = 0; i < 100 && events.length < n; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(events.length, n);
    return events.at(-1);
  };
  await put(p, 'logo', { x: 1, y: 2, scale: 1 });
  assert.deepEqual((await received(1)).layout, { logo: { x: 1, y: 2, scale: 1 } });
  await call('DELETE', `/api/projects/${p.id}/layout/logo`);
  assert.deepEqual((await received(2)).layout, {});
  await call('DELETE', `/api/projects/${p.id}/layout`);
  await received(3);
  const url = (await upload(p, 'font', WOFF2)).json().theme.fontUrl;
  assert.equal((await received(4)).theme.fontUrl, url);
  await call('DELETE', `/api/projects/${p.id}/theme/font/font`);
  assert.equal((await received(5)).theme.fontUrl, '');
  ws.terminate();
});

test('isolation', async () => {
  const p = await newProject();
  await createUser(app, token, { username: 'bob', password: 'mot-de-passe-de-bob-tres-long' });
  const bob = await loginToken(app, 'bob', 'mot-de-passe-de-bob-tres-long', '10.0.0.2');
  const res = await put(p, 'logo', { x: 0, y: 0, scale: 1 }, bob);
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'Projet introuvable');
});
