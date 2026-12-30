// File de conversion vidéo : dépôt de la source, ordre, annulation, reprise (sans ffmpeg)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

const dataDir = prepareEnv({ MAX_VIDEO_SOURCE_MB: '1' });
// Envoi interrompu par un arrêt de l'api : ramassé au démarrage
fs.mkdirSync(path.join(dataDir, 'sources'));
fs.writeFileSync(path.join(dataDir, 'sources', 'reste.part'), 'x');
fs.writeFileSync(path.join(dataDir, 'sources', '999.mp4'), 'x');
const app = await makeApp();
const atStart = fs.readdirSync(path.join(dataDir, 'sources'));
fs.rmSync(path.join(dataDir, 'sources', '999.mp4'));
after(() => app.close());
const { db } = await import('../src/db/index.js');
const store = await import('../src/ohub/store.js');
const { checkJobs } = await import('../src/jobs.js');
const { serializeProject } = await import('../src/ohub/project.js');

const token = await loginToken(app);
const project = await createProject(app, token);
const P = `/api/projects/${project.id}`;
const sourcesDir = path.join(dataDir, 'sources');
const sources = () => (fs.existsSync(sourcesDir) ? fs.readdirSync(sourcesDir).sort() : []);

const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`), Buffer.alloc(64)]);
const MP4 = ftyp('isom');
const MKV = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x88]), Buffer.from('matroska'), Buffer.alloc(64)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x42, 0x82, 0x84]), Buffer.from('webm'), Buffer.alloc(64)]);

// Champs après le fichier : l'ordre du formulaire ne doit pas compter
function convert(buf = MP4, fields = { profile: '720p', loop: '1' }, name = 'fond.mp4', base = P) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: 'video/mp4' }), name);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return app.inject({ method: 'POST', url: `${base}/media/convert`, payload: form, headers: bearer(token) });
}
const call = (method, url) => app.inject({ method, url, headers: bearer(token) });
const jobs = async () => (await call('GET', `${P}/jobs`)).json();

test('démarrage : les .part abandonnés sont supprimés, les sources gardées', () => {
  assert.deepEqual(atStart, ['999.mp4']);
});

test('profil inconnu → 400 « Profil inconnu », rien d\'écrit', async () => {
  for (const fields of [{ profile: '4k' }, {}]) {
    const res = await convert(MP4, fields);
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(res.json().error, 'Profil inconnu');
  }
  assert.deepEqual(sources(), []);
  assert.deepEqual(await jobs(), []);
});

test('fichier texte renommé .mp4, WebM, photo ou audio « ftyp » → 400, jamais écrit', async (t) => {
  const write = t.mock.method(fs, 'createWriteStream');
  const images = ['avif', 'avis', 'heic', 'heix', 'mif1', 'msf1', 'M4A ', 'M4B '].map(ftyp);
  // Le dernier dépasse un morceau de flux : le reste de l'envoi est lu avant la réponse
  for (const buf of [Buffer.from('bonjour, je ne suis pas une vidéo'), WEBM, Buffer.alloc(500 * 1024), Buffer.alloc(0), ...images]) {
    const res = await convert(buf);
    assert.equal(res.statusCode, 400, res.body);
  }
  assert.equal(write.mock.callCount(), 0);
  assert.deepEqual(sources(), []);
  assert.deepEqual(await jobs(), []);
});

test('source trop lourde → 413, rien d\'écrit', async () => {
  const res = await convert(Buffer.concat([MP4, Buffer.alloc(1024 * 1024)]));
  assert.equal(res.statusCode, 413, res.body);
  assert.deepEqual(sources(), []);
});

test('espace disque insuffisant → 409, rien d\'écrit', async () => {
  store.disk.free = () => 100;
  try {
    const res = await convert();
    assert.equal(res.statusCode, 409, res.body);
    assert.match(res.json().error, /Espace disque insuffisant : il manque .* pour convertir cette vidéo/);
    assert.deepEqual(sources(), []);
  } finally {
    store.disk.free = store.realFree;
  }
});

test('deux conversions : la seconde reste queued ; source rangée selon son contenu', async () => {
  const first = await convert();
  assert.equal(first.statusCode, 201, first.body);
  const second = await convert(MKV, { profile: 'alpha' }, 'autre.mp4');
  assert.equal(second.statusCode, 201, second.body);
  const [a, b] = [first.json(), second.json()];
  assert.deepEqual([a.status, a.progress, a.profile, a.loop, a.sourceName], ['queued', 0, '720p', true, 'fond.mp4']);
  assert.deepEqual([b.status, b.profile, b.loop], ['queued', 'alpha', false]);
  assert.deepEqual(sources(), [`${a.id}.mp4`, `${b.id}.mkv`]);
  assert.deepEqual((await jobs()).map((j) => j.id), [a.id, b.id]);
});

test('annuler une tâche queued → cancelled, source supprimée ; ensuite 409 ; inconnue 404', async () => {
  const job = (await convert()).json();
  const res = await call('DELETE', `${P}/jobs/${job.id}`);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().status, 'cancelled');
  assert.ok(!sources().includes(`${job.id}.mp4`));
  assert.equal((await call('DELETE', `${P}/jobs/${job.id}`)).statusCode, 409);
  const unknown = await call('DELETE', `${P}/jobs/9999`);
  assert.equal(unknown.statusCode, 404);
  assert.equal(unknown.json().error, 'Tâche introuvable');
  // La tâche d'un autre projet n'est pas annulable depuis le sien
  const other = await createProject(app, token, { name: 'Autre' });
  const mine = (await jobs()).find((j) => j.status === 'queued');
  assert.equal((await call('DELETE', `/api/projects/${other.id}/jobs/${mine.id}`)).statusCode, 404);
});

test('.ohub : ni tâches ni sources ; suppression du projet : elles partent avec lui', async () => {
  const p = await createProject(app, token, { name: 'À supprimer' });
  const job = (await convert(MP4, { profile: '1080p' }, 'secret-source.mp4', `/api/projects/${p.id}`)).json();
  db.prepare("UPDATE jobs SET status = 'running' WHERE id = ?").run(job.id);
  const out = JSON.stringify(serializeProject(p.id));
  assert.ok(!out.includes('secret-source') && !out.includes('sources/'), out);
  assert.equal((await call('DELETE', `/api/projects/${p.id}`)).statusCode, 200);
  assert.equal(db.prepare('SELECT COUNT(*) FROM jobs WHERE event_id = ?').pluck().get(p.id), 0);
  assert.ok(!sources().includes(`${job.id}.mp4`));
  // Identifiant jamais réutilisé : le worker ne confond pas une tâche supprimée avec une nouvelle
  assert.ok((await convert()).json().id > job.id);
});

// Sortie connectée au projet : renvoie les messages job:progress reçus
async function listen(p) {
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${p.publicKey}&panel=1`, {}, {
    onInit: (socket) => socket.on('message', (data) => {
      const msg = JSON.parse(data);
      if (msg.type === 'job:progress') messages.push(msg.data.job);
    }),
  });
  return { ws, messages, take: async () => { await sleep(50); return messages.splice(0).map((j) => [j.id, j.status, j.progress, j.error]); } };
}

test('progression change → un seul job:progress diffusé au bon projet ; fin annoncée une fois', async () => {
  const p = await createProject(app, token, { name: 'Suivi' });
  const mine = await listen(p);
  const other = await listen(await createProject(app, token, { name: 'Voisin' }));
  const { id } = (await convert(MP4, { profile: '720p' }, 'fond.mp4', `/api/projects/${p.id}`)).json();
  assert.deepEqual(await mine.take(), [[id, 'queued', 0, null]]);
  checkJobs();
  assert.deepEqual(await mine.take(), [], 'rien de changé, rien de diffusé');

  const set = (status, progress, error = null) => db.prepare('UPDATE jobs SET status = ?, progress = ?, error = ? WHERE id = ?').run(status, progress, error, id);
  set('running', 42);
  checkJobs();
  checkJobs();
  assert.deepEqual(await mine.take(), [[id, 'running', 42, null]]);
  set('failed', 42, 'Vidéo illisible');
  checkJobs();
  checkJobs();
  assert.deepEqual(await mine.take(), [[id, 'failed', 42, 'Vidéo illisible']]);
  assert.deepEqual(await other.take(), []);
  mine.ws.terminate();
  other.ws.terminate();
});

test('le relevé tourne avec l\'application : terminée avant d\'avoir été vue « running », la tâche est annoncée', async () => {
  const p = await createProject(app, token, { name: 'Rapide' });
  const mine = await listen(p);
  const { id } = (await convert(MP4, { profile: '720p' }, 'fond.mp4', `/api/projects/${p.id}`)).json();
  await mine.take();
  db.prepare("UPDATE jobs SET status = 'done', progress = 100 WHERE id = ?").run(id);
  await sleep(2200);
  assert.deepEqual(await mine.take(), [[id, 'done', 100, null]]);
  // Annulation : annoncée par la route, pas une seconde fois par le relevé
  const second = (await convert(MP4, { profile: '720p' }, 'fond.mp4', `/api/projects/${p.id}`)).json();
  await call('DELETE', `/api/projects/${p.id}/jobs/${second.id}`);
  checkJobs();
  assert.deepEqual((await mine.take()).map((m) => m[1]), ['queued', 'cancelled']);
  mine.ws.terminate();
});
