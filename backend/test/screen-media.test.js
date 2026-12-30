// Fond d'écran pris dans les fichiers du projet (WebM converti) et suppression d'une vidéo inutilisée
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

const dataDir = prepareEnv();
const app = await makeApp();
after(() => app.close());
const { db } = await import('../src/db/index.js');

const token = await loginToken(app);
const project = await createProject(app, token);
const other = await createProject(app, token, { name: 'Autre' });
const P = `/api/projects/${project.id}`;
const call = (method, url) => app.inject({ method, url, headers: bearer(token) });

let n = 0;
function addMedia(eventId, kind = 'video') {
  const rel = `${eventId}/m${++n}.webm`;
  const file = path.join(dataDir, 'media', rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'webm');
  const id = Number(db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
    VALUES (?, ?, ?, 'v.webm', 'video/webm', 4)`).run(eventId, kind, rel).lastInsertRowid);
  return { id, url: `/media/${rel}`, exists: () => fs.existsSync(file) && !!db.prepare('SELECT 1 FROM media WHERE id = ?').get(id) };
}

test('un média du projet devient le fond d\'un écran ; l\'ancien fond inutilisé est supprimé', async () => {
  const first = addMedia(project.id);
  const second = addMedia(project.id);
  const res = await call('PUT', `${P}/screens/intro/media/${first.id}`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual([res.json().background, res.json().backgroundType], [first.url, 'video']);
  // Même média reposé : il n'est pas supprimé
  await call('PUT', `${P}/screens/intro/media/${first.id}`);
  assert.ok(first.exists());
  await call('PUT', `${P}/screens/intro/media/${second.id}`);
  assert.ok(!first.exists());
  assert.ok(second.exists());
});

test('404 : média d\'un autre projet, inconnu, ou qui n\'est pas une vidéo ; écran inconnu', async () => {
  const foreign = addMedia(other.id);
  for (const id of [foreign.id, 999999, addMedia(project.id, 'image').id]) {
    const res = await call('PUT', `${P}/screens/pause/media/${id}`);
    assert.equal(res.statusCode, 404, String(id));
    assert.equal(res.json().error, 'Média introuvable');
    assert.equal((await call('DELETE', `${P}/media/${id}`)).statusCode, 404, String(id));
  }
  assert.ok(foreign.exists());
  assert.equal((await call('PUT', `${P}/screens/nimporte/media/${addMedia(project.id).id}`)).statusCode, 404);
});

test('suppression : refusée (409) si la vidéo est un fond, acceptée sinon', async () => {
  const used = addMedia(project.id);
  await call('PUT', `${P}/screens/end/media/${used.id}`);
  const refused = await call('DELETE', `${P}/media/${used.id}`);
  assert.deepEqual([refused.statusCode, refused.json().error], [409, 'Média utilisé']);
  assert.ok(used.exists());
  const free = addMedia(project.id);
  assert.equal((await call('DELETE', `${P}/media/${free.id}`)).statusCode, 200);
  assert.ok(!free.exists());
});
