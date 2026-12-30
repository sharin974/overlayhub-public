import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import * as magnific from '../src/ai/magnific.js';

const KEY = 'cle-secrete-magnific-1234';
let server;
let base;
let replies; // [statut, corps] servis dans l'ordre, le dernier se répète
let seen;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, key: req.headers['x-magnific-api-key'], body: body && JSON.parse(body) });
      const [status, reply] = replies.length > 1 ? replies.shift() : replies[0];
      if (status === 'coupe') {
        res.writeHead(200, { 'content-length': 100 });
        res.write(reply, () => res.destroy());
        return;
      }
      res.writeHead(status);
      res.end(typeof reply === 'string' ? reply : JSON.stringify(reply));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => {
  seen = [];
  magnific.configure({ baseUrl: base, retryMs: 1 });
});

const wait = (extra) => magnific.waitTask({ key: KEY, kind: 'image', taskId: 't1', intervalMs: 1, timeoutMs: 2000, ...extra });
const fails = (promise, message, status) => assert.rejects(promise, (e) => {
  assert.ok(e instanceof magnific.MagnificError);
  assert.match(e.message, message);
  assert.equal(e.status, status);
  assert.ok(!`${e.message} ${e.stack} ${JSON.stringify(e)}`.includes(KEY), 'clé dans l\'erreur');
  return true;
});

test('création image et vidéo : chemins, corps et en-tête', async () => {
  replies = [[200, { data: { task_id: 'a' } }], [200, { task_id: 'b' }]];
  assert.equal(await magnific.createImage({ key: KEY, prompt: 'scène' }), 'a');
  assert.equal(await magnific.createVideo({ key: KEY, firstFrame: 'QUJD', prompt: 'lent', model: 'kling-o1-std', seconds: 5 }), 'b');
  assert.deepEqual(seen, [
    { method: 'POST', url: '/v1/ai/mystic', key: KEY, body: { prompt: 'scène', aspect_ratio: 'widescreen_16_9', resolution: '2k' } },
    { method: 'POST', url: '/v1/ai/image-to-video/kling-o1-std', key: KEY, body: { first_frame: 'QUJD', prompt: 'lent', duration: '5', aspect_ratio: '16:9' } },
  ]);
});

test('IN_PROGRESS puis COMPLETED → url', async () => {
  replies = [[200, { data: { status: 'IN_PROGRESS', generated: [] } }], [200, { data: { status: 'COMPLETED', generated: ['https://cdn/x.jpg'] } }]];
  assert.deepEqual(await wait(), { url: 'https://cdn/x.jpg' });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, '/v1/ai/mystic/t1');
});

test('video_url accepté à la place de generated', async () => {
  replies = [[200, { data: { status: 'COMPLETED', video_url: 'https://cdn/v.mp4' } }]];
  assert.deepEqual(await wait({ kind: 'video', model: 'kling-o1-std' }), { url: 'https://cdn/v.mp4' });
  assert.equal(seen[0].url, '/v1/ai/image-to-video/kling-o1/t1');
});

test('FAILED → erreur avec le message Magnific', async () => {
  replies = [[200, { data: { status: 'FAILED' }, message: `Contenu refusé ${KEY}` }]];
  await fails(wait(), /Contenu refusé \*\*\*/, 200);
});

test('message objet → texte générique, jamais « [object Object] »', async () => {
  replies = [[400, { message: { detail: KEY } }]];
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), /^Magnific : erreur sans détail \(HTTP 400\)$/, 400);
});

test('401 → « Clé Magnific refusée »', async () => {
  replies = [[401, { request_id: 'r', message: 'Invalid API key' }]];
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), /^Clé Magnific refusée$/, 401);
});

test('la clé n\'apparaît jamais dans un message d\'erreur', async () => {
  replies = [[400, { message: `mauvaise requête ${KEY}` }]];
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), /mauvaise requête \*\*\*/, 400);
  await fails(magnific.createImage({ key: `${KEY}\n x`, prompt: 'p' }), /pas d'accès à Internet/, undefined);
});

test('réseau injoignable → message « pas d\'accès à Internet »', async () => {
  magnific.configure({ baseUrl: 'http://127.0.0.1:1' });
  const message = /^Génération impossible : pas d'accès à Internet depuis le serveur$/;
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), message, undefined);
  await fails(magnific.download('http://127.0.0.1:1/x', 10), message, undefined);
});

test('délai dépassé → « Magnific n\'a pas répondu à temps »', async () => {
  replies = [[200, { data: { status: 'IN_PROGRESS' } }]];
  await fails(wait({ timeoutMs: 20 }), /^Magnific n'a pas répondu à temps$/, undefined);
});

test('429 puis 502, corps illisible puis COMPLETED → url', async () => {
  replies = [[429, {}], [502, 'Bad Gateway'], [200, 'pas du JSON'], [200, { data: { status: 'COMPLETED', generated: ['https://cdn/x.jpg'] } }]];
  assert.deepEqual(await wait(), { url: 'https://cdn/x.jpg' });
  assert.equal(seen.length, 4);
});

test('suivi : 401, 403 et 404 arrêtent aussitôt', async () => {
  for (const status of [401, 403, 404]) {
    seen = [];
    replies = [[status, { message: 'non' }]];
    await fails(wait(), status === 401 ? /Clé Magnific refusée/ : /non/, status);
    assert.equal(seen.length, 1);
  }
});

test('pannes passagères jusqu\'au délai → « Magnific n\'a pas répondu à temps »', async () => {
  replies = [[500, {}]];
  await fails(wait({ timeoutMs: 30 }), /^Magnific n'a pas répondu à temps$/, undefined);
  assert.ok(seen.length > 1);
  magnific.configure({ baseUrl: 'http://127.0.0.1:1' });
  await fails(wait({ timeoutMs: 30 }), /^Magnific n'a pas répondu à temps$/, undefined);
});

test('délai d\'une requête → « Magnific n\'a pas répondu à temps »', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw new DOMException(KEY, 'TimeoutError'); });
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), /^Magnific n'a pas répondu à temps$/, undefined);
  await fails(magnific.download(`${base}/f`, 10), /^Magnific n'a pas répondu à temps$/, undefined);
});

test('download : coupure en cours de route, maxBytes obligatoire', async () => {
  replies = [['coupe', 'début']];
  await fails(magnific.download(`${base}/f`, 1000), /^Téléchargement interrompu depuis Magnific$/, undefined);
  seen = [];
  for (const max of [undefined, 0, -1, NaN, Infinity, '10']) {
    await fails(magnific.download(`${base}/f`, max), /Taille maximale/, undefined);
  }
  assert.equal(seen.length, 0);
});

test('503 → une nouvelle tentative avec attente', async () => {
  replies = [[503, {}], [200, { data: { task_id: 'a' } }]];
  assert.equal(await magnific.createImage({ key: KEY, prompt: 'p' }), 'a');
  assert.equal(seen.length, 2);
  seen = [];
  replies = [[503, {}]];
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), /HTTP 503/, 503);
  assert.equal(seen.length, 2);
});

test('réponses inattendues → erreur en français', async () => {
  replies = [[200, 'pas du JSON']];
  await fails(magnific.createImage({ key: KEY, prompt: 'p' }), /Réponse Magnific inattendue/, 200);
  replies = [[200, { data: { status: 'COMPLETED', generated: [] } }]];
  await fails(wait(), /Réponse Magnific inattendue/, 200);
});

test('download : contenu, limite de taille, http(s) seulement', async () => {
  replies = [[200, '0123456789']];
  assert.equal((await magnific.download(`${base}/f`, 10)).toString(), '0123456789');
  const file = path.join(os.tmpdir(), `overlayhub-dl-${process.pid}`);
  assert.equal(await magnific.download(`${base}/f`, 10, file), undefined);
  assert.equal(fs.readFileSync(file, 'utf8'), '0123456789');
  fs.rmSync(file);
  await fails(magnific.download(`${base}/f`, 9), /trop volumineux/, undefined);
  replies = [[404, '']];
  await fails(magnific.download(`${base}/f`, 9), /HTTP 404/, 404);
  await fails(magnific.download('file:///etc/passwd', 9), /Lien de résultat invalide/, undefined);
  await fails(magnific.download('n\'importe quoi', 9), /Lien de résultat invalide/, undefined);
});
