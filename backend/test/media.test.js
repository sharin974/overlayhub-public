// Liste des médias d'un projet (panel)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createUser, createProject, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
const { db } = await import('../src/db/index.js');
after(() => app.close());

const PASSWORD = 'mot-de-passe-solide';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const token = await loginToken(app);
await createUser(app, token, { username: 'autre', password: PASSWORD });
const other = await loginToken(app, 'autre', PASSWORD, '10.5.0.1');
const project = await createProject(app, token);
const url = `/api/projects/${project.id}/media`;
const list = (t) => app.inject({ method: 'GET', url, headers: bearer(t) });

test('médias d\'un projet : liste, taille totale, projet d\'un autre introuvable', async () => {
  assert.deepEqual((await list(token)).json(), { files: [], bytes: 0 });

  const form = new FormData();
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png');
  const up = await app.inject({ method: 'PUT', url: `/api/projects/${project.id}/assets/logo/media`, payload: form, headers: bearer(token) });
  assert.equal(up.statusCode, 200, up.body);

  const res = await list(token);
  assert.equal(res.statusCode, 200, res.body);
  const { files, bytes } = res.json();
  assert.equal(files.length, 1);
  assert.deepEqual(Object.keys(files[0]).sort(), ['createdAt', 'id', 'kind', 'mime', 'name', 'size', 'url']);
  assert.equal(files[0].kind, 'image');
  assert.equal(files[0].name, 'logo.png');
  assert.equal(files[0].mime, 'image/png');
  assert.equal(files[0].url, up.json().url);
  assert.ok(files[0].url.startsWith('/media/'));
  assert.equal(bytes, files[0].size);
  assert.equal(bytes, PNG.length);

  const denied = await list(other);
  assert.equal(denied.statusCode, 404);
  assert.equal(denied.json().error, 'Projet introuvable');
});

test('médias : du plus récent au plus ancien, nom du fichier à défaut de nom d\'origine', async () => {
  db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size, created_at)
    VALUES (?, 'audio', ?, '', 'audio/mpeg', 10, '2000-01-01 00:00:00')`).run(project.id, `${project.id}/ancien.mp3`);
  const { files, bytes } = (await list(token)).json();
  assert.deepEqual(files.map((f) => f.name), ['logo.png', 'ancien.mp3']);
  assert.equal(files[1].url, `/media/${project.id}/ancien.mp3`);
  assert.equal(bytes, PNG.length + 10);
});
