// Génération des fonds : Magnific simulé en local, conversion jouée en base (sans ffmpeg)
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareEnv, makeApp, loginToken, createUser, createProject, bearer } from './helpers.js';

const KEY = 'cle-secrete-magnific-1234';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64)]);

let videoFails = false;
let hold = false; // tâches gardées « en cours »
let badImage = false;
let polls = 0;
let videoDownloads = 0;
const posted = [];
let base;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const json = (data) => res.end(JSON.stringify({ data }));
    if (req.url === '/img.png') return res.end(badImage ? 'GIF89a pas une image attendue' : PNG);
    if (req.url === '/v.mp4') { videoDownloads += 1; return res.end(MP4); }
    if (req.method === 'POST') {
      posted.push({ url: req.url, body: JSON.parse(body) });
      return json({ task_id: 't' });
    }
    polls += 1;
    if (hold) return json({ status: 'IN_PROGRESS' });
    const video = req.url.includes('image-to-video');
    if (video && videoFails) return json({ status: 'FAILED' });
    return json({ status: 'COMPLETED', generated: [`${base}${video ? '/v.mp4' : '/img.png'}`] });
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
base = `http://127.0.0.1:${server.address().port}`;

const dataDir = prepareEnv({ AI_BETA: 'true', AI_SECRET: 'ab'.repeat(32) });
const app = await makeApp();
after(async () => { await app.close(); server.close(); });

const { db } = await import('../src/db/index.js');
const { getProject } = await import('../src/state.js');
const magnific = await import('../src/ai/magnific.js');
const { timing, checkRuns, startRunRelay } = await import('../src/ai/run.js');
magnific.configure({ baseUrl: base, retryMs: 1 });
Object.assign(timing, { intervalMs: 5, timeoutMs: 5000 });
beforeEach(() => { videoFails = false; hold = false; badImage = false; posted.length = 0; });

const admin = await loginToken(app);
const call = (method, url, payload, token = admin) => app.inject({ method, url, payload, headers: bearer(token) });
const saveKey = (token) => call('PUT', '/api/me/ai-keys/magnific', { key: KEY }, token);

const INPUT = {
  theme: { primary: '#112233' },
  backgrounds: { intro: 'Vagues', pause: 'Calme', end: 'Confettis' },
  videoPrompt: 'Les vagues avancent lentement',
};
async function newProject(token = admin) {
  const p = await createProject(app, token);
  return { ...p, url: `/api/projects/${p.id}`, runs: `/api/projects/${p.id}/ai/runs` };
}
const current = async (p) => (await call('GET', `${p.runs}/current`)).json().run;
async function until(p, step) {
  for (let i = 0; i < 600; i++) {
    const run = await current(p);
    if (run?.step === step) return run;
    await sleep(5);
  }
  assert.fail(`étape ${step} jamais atteinte : ${JSON.stringify(await current(p))}`);
}
// Ce que ferait le worker
function finishJob(p) {
  const job = db.prepare('SELECT id FROM jobs WHERE event_id = ?').get(p.id);
  const rel = `${p.id}/ia-${job.id}.webm`;
  fs.writeFileSync(path.join(dataDir, 'media', rel), 'webm');
  const media = db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
    VALUES (?, 'video', ?, 'fond.webm', 'video/webm', 4)`).run(p.id, rel);
  db.prepare("UPDATE jobs SET status = 'done', result_media_id = ? WHERE id = ?").run(media.lastInsertRowid, job.id);
  checkRuns();
}
async function readyRun(p) {
  await call('POST', p.runs, INPUT);
  await until(p, 'convert');
  finishJob(p);
  return until(p, 'ready');
}
const screens = (p) => db.prepare('SELECT kind, media_id FROM screens WHERE event_id = ? ORDER BY kind').all(p.id);
const medias = (p) => db.prepare('SELECT id, filename, mime FROM media WHERE event_id = ? ORDER BY id').all(p.id);
const theme = async (p) => getProject(p.id).theme;
// Fond d'avant la génération sur les 3 écrans
function oldBackground(p) {
  const id = Number(db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
    VALUES (?, 'image', ?, 'ancien.png', 'image/png', 4)`).run(p.id, `${p.id}/ancien.png`).lastInsertRowid);
  db.prepare('UPDATE screens SET media_id = ? WHERE event_id = ?').run(id, p.id);
  return id;
}

test('sans clé Magnific → 400 « Ajoutez votre clé Magnific dans Mon compte »', async () => {
  const p = await newProject();
  const res = await call('POST', p.runs, INPUT);
  assert.equal(res.statusCode, 400, res.body);
  assert.equal(res.json().error, 'Ajoutez votre clé Magnific dans Mon compte');
  assert.equal(await current(p), null);
  await saveKey(admin);
});

test('descriptions manquantes → 400, rien envoyé', async () => {
  const p = await newProject();
  const res = await call('POST', p.runs, { ...INPUT, backgrounds: { intro: 'x' } });
  assert.equal(res.statusCode, 400, res.body);
  assert.deepEqual(posted, []);
});

test('déroulé simulé → 3 images en médias, conversion lancée 720p boucle douce', async () => {
  const p = await newProject();
  const before = screens(p);
  const res = await call('POST', p.runs, INPUT);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().run.step, 'images');
  await until(p, 'convert');
  assert.deepEqual(medias(p).map((m) => m.mime), ['image/png', 'image/png', 'image/png']);
  const job = db.prepare('SELECT profile, loop, source_file FROM jobs WHERE event_id = ?').get(p.id);
  assert.equal(job.profile, '720p');
  assert.equal(job.loop, 1);
  assert.ok(fs.existsSync(path.join(dataDir, job.source_file)));
  assert.deepEqual(posted.map((c) => c.body.prompt), ['Vagues', 'Calme', 'Confettis', 'Les vagues avancent lentement']);
  assert.equal(posted[3].body.first_frame, `${base}/img.png`);
  finishJob(p);
  const run = await until(p, 'ready');
  assert.match(run.video, /\.webm$/);
  assert.deepEqual(Object.keys(run.images), ['intro', 'pause', 'end']);
  assert.deepEqual(screens(p), before); // rien n'est appliqué tout seul
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM ai_runs').all()).includes(KEY));
});

test('apply theme seul → fonds inchangés', async () => {
  const p = await newProject();
  oldBackground(p);
  const run = await readyRun(p);
  const before = screens(p);
  const res = await call('POST', `${p.runs}/${run.id}/apply`, { theme: true, backgrounds: false });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().run.step, 'applied');
  assert.equal((await theme(p)).primary, '#112233');
  assert.deepEqual(screens(p), before);
});

test('apply → anciens fonds toujours dans médias', async () => {
  const p = await newProject();
  const old = oldBackground(p);
  const run = await readyRun(p);
  const before = await theme(p);
  const res = await call('POST', `${p.runs}/${run.id}/apply`, { theme: false, backgrounds: true });
  assert.equal(res.statusCode, 200, res.body);
  const url = (kind) => {
    const id = screens(p).find((s) => s.kind === kind).media_id;
    return `/media/${medias(p).find((m) => m.id === id).filename}`;
  };
  assert.equal(url('intro'), run.video);
  assert.equal(url('pause'), run.images.pause);
  assert.equal(url('end'), run.images.end);
  assert.ok(medias(p).some((m) => m.id === old));
  assert.deepEqual(await theme(p), before);
});

test('échec à l\'étape vidéo → images gardées, run failed, projet inchangé', async () => {
  videoFails = true;
  const p = await newProject();
  const before = [screens(p), await theme(p)];
  await call('POST', p.runs, INPUT);
  const run = await until(p, 'failed');
  assert.match(run.error, /^Magnific : /);
  assert.equal(medias(p).length, 3);
  assert.deepEqual([screens(p), await theme(p)], before);
  const res = await call('POST', `${p.runs}/${run.id}/apply`, { theme: true });
  assert.equal(res.statusCode, 409, res.body);
});

test('conversion en échec → run failed', async () => {
  const p = await newProject();
  await call('POST', p.runs, INPUT);
  await until(p, 'convert');
  db.prepare("UPDATE jobs SET status = 'failed', error = 'FFmpeg' WHERE event_id = ?").run(p.id);
  checkRuns();
  assert.equal((await current(p)).error, 'FFmpeg');
});

test('second run → 409 ; abandon → plus de suivi ni d\'appel Magnific', async () => {
  hold = true;
  const p = await newProject();
  const run = (await call('POST', p.runs, INPUT)).json().run;
  assert.equal((await call('POST', p.runs, INPUT)).json().error, 'Une génération est déjà en cours sur ce projet');
  await sleep(30);
  const res = await call('DELETE', `${p.runs}/${run.id}`);
  assert.equal(res.statusCode, 200, res.body);
  await sleep(30);
  const seen = polls;
  await sleep(60);
  assert.equal(polls, seen);
  assert.equal(posted.length, 1);
  assert.equal(await current(p), null);
  assert.deepEqual(medias(p), []);
});

test('génération prête non appliquée → 409 ; abandonnée ou appliquée → nouvelle génération possible', async () => {
  const p = await newProject();
  const run = await readyRun(p);
  const res = await call('POST', p.runs, INPUT);
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error, 'Une génération attend d\'être appliquée ou abandonnée');
  assert.equal((await current(p)).id, run.id);
  await call('POST', `${p.runs}/${run.id}/apply`, { theme: true });
  hold = true;
  const next = await call('POST', p.runs, INPUT);
  assert.equal(next.statusCode, 200, next.body);
  await call('DELETE', `${p.runs}/${next.json().run.id}`);
  assert.equal((await current(p)).id, run.id);
});

test('vidéo générée supprimée puis numéro de média réutilisé → apply 409', async () => {
  const p = await newProject();
  const run = await readyRun(p);
  const before = screens(p);
  const video = db.prepare('SELECT id FROM media WHERE filename = ?').get(run.video.slice('/media/'.length));
  assert.equal((await call('DELETE', `${p.url}/media/${video.id}`)).statusCode, 200);
  const other = db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
    VALUES (?, 'video', ?, 'autre.webm', 'video/webm', 4)`).run(p.id, `${p.id}/autre.webm`);
  assert.equal(Number(other.lastInsertRowid), video.id);
  const res = await call('POST', `${p.runs}/${run.id}/apply`, { backgrounds: true });
  assert.equal(res.statusCode, 409, res.body);
  assert.deepEqual(screens(p), before);
});

test('ai:progress : numéro et étape seulement', async () => {
  const p = await newProject();
  const got = [];
  const ws = await app.injectWS(`/ws?p=${p.publicKey}`);
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'ai:progress') got.push(m.data); });
  const run = await readyRun(p);
  await call('POST', `${p.runs}/${run.id}/apply`, { theme: true });
  await call('DELETE', `${p.runs}/${run.id}`);
  await sleep(30);
  ws.terminate();
  assert.deepEqual([...new Set(got.map((d) => d.run.step))], ['images', 'video', 'convert', 'ready', 'applied', 'abandoned']);
  for (const d of got) assert.deepEqual(d, { run: { id: run.id, step: d.run.step } });
});

const importFont = (p) => db.prepare('UPDATE events SET config = ? WHERE id = ?')
  .run(JSON.stringify({ theme: { font: 'Marque', fontUrl: '/media/marque.woff2' } }), p.id);
const FONTS = { ...INPUT, theme: { font: 'Orbitron', fontBody: 'Nunito' } };

test('police importée avant le lancement → retirée de la demande', async () => {
  const p = await newProject();
  importFont(p);
  const { run } = (await call('POST', p.runs, FONTS)).json();
  assert.deepEqual(run.input.theme, { fontBody: 'Nunito' });
  await until(p, 'convert');
});

test('police importée entre le lancement et apply → gardée', async () => {
  const p = await newProject();
  await call('POST', p.runs, FONTS);
  await until(p, 'convert');
  finishJob(p);
  const run = await until(p, 'ready');
  importFont(p);
  const res = await call('POST', `${p.runs}/${run.id}/apply`, { theme: true });
  assert.equal(res.statusCode, 200, res.body);
  const t = await theme(p);
  assert.deepEqual([t.font, t.fontUrl, t.fontBody], ['Marque', '/media/marque.woff2', 'Nunito']);
});

test('image ni PNG ni JPEG → run failed, rien dans les médias', async () => {
  badImage = true;
  const p = await newProject();
  await call('POST', p.runs, INPUT);
  const run = await until(p, 'failed');
  assert.equal(run.error, 'Image générée illisible (PNG ou JPEG attendu)');
  assert.deepEqual(medias(p), []);
  assert.equal(posted.length, 1);
});

test('abandon pendant la conversion → tâche annulée', async () => {
  const p = await newProject();
  await call('POST', p.runs, INPUT);
  const run = await until(p, 'convert');
  await call('DELETE', `${p.runs}/${run.id}`);
  assert.equal(db.prepare('SELECT status FROM jobs WHERE event_id = ?').get(p.id).status, 'cancelled');
});

// Projet d'org d'un autre membre ; l'admin y devient le second membre
let member;
async function memberProject() {
  if (!member) {
    await createUser(app, admin, { username: 'membre', password: 'mot-de-passe-solide' });
    member = await loginToken(app, 'membre', 'mot-de-passe-solide', '10.5.0.1');
    await saveKey(member);
  }
  return newProject(member);
}
function shareWithAdmin(p) {
  const userId = db.prepare("SELECT id FROM users WHERE username = 'admin'").get().id;
  const orgId = db.prepare('INSERT INTO orgs (name) VALUES (?)').run(`Org ${p.id}`).lastInsertRowid;
  db.prepare("INSERT INTO org_members (org_id, user_id, role) VALUES (?, ?, 'member')").run(orgId, userId);
  db.prepare('UPDATE events SET org_id = ?, owner_user_id = NULL WHERE id = ?').run(orgId, p.id);
}

test('autre membre → apply 403, abandon 403 tant que la génération est en cours', async () => {
  hold = true;
  const p = await memberProject();
  await call('POST', p.runs, INPUT, member);
  shareWithAdmin(p);
  const run = await current(p);
  for (const [method, url] of [['POST', `${p.runs}/${run.id}/apply`], ['DELETE', `${p.runs}/${run.id}`]]) {
    const res = await call(method, url, { theme: true });
    assert.equal(res.statusCode, 403, res.body);
    assert.equal(res.json().error, 'Seul l\'auteur peut poursuivre cette génération');
  }
  await call('DELETE', `${p.runs}/${run.id}`, undefined, member);
});

test('autre membre abandonne une génération prête → 200, médias gardés, nouvelle génération possible', async () => {
  const p = await memberProject();
  await call('POST', p.runs, INPUT, member);
  shareWithAdmin(p);
  await until(p, 'convert');
  finishJob(p);
  const run = await until(p, 'ready');
  assert.equal((await call('POST', `${p.runs}/${run.id}/apply`, { theme: true })).statusCode, 403);
  const res = await call('DELETE', `${p.runs}/${run.id}`);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(medias(p).length, 4);
  hold = true;
  const next = await call('POST', p.runs, INPUT);
  assert.equal(next.statusCode, 200, next.body);
  await call('DELETE', `${p.runs}/${next.json().run.id}`);
});

test('autre membre abandonne une génération en conversion (worker arrêté) → 200, tâche annulée', async () => {
  const p = await memberProject();
  await call('POST', p.runs, INPUT, member);
  shareWithAdmin(p);
  const run = await until(p, 'convert');
  const res = await call('DELETE', `${p.runs}/${run.id}`);
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(db.prepare('SELECT status FROM jobs WHERE event_id = ?').get(p.id).status, 'cancelled');
  assert.equal(await current(p), null);
});

test('disque trop plein pour la vidéo → run failed avant le téléchargement', async () => {
  const { disk } = await import('../src/ohub/store.js');
  const { free } = disk;
  disk.free = () => 1024 * 1024; // assez pour les images, pas pour la vidéo
  try {
    videoDownloads = 0;
    const p = await newProject();
    await call('POST', p.runs, INPUT);
    const run = await until(p, 'failed');
    assert.match(run.error, /^Espace disque insuffisant .* télécharger la vidéo générée$/);
    assert.equal(videoDownloads, 0);
    assert.equal(medias(p).length, 3);
  } finally {
    disk.free = free;
  }
});

test('clé supprimée pendant la génération → plus aucune création payante', async () => {
  hold = true;
  const p = await newProject();
  await call('POST', p.runs, INPUT);
  await sleep(30);
  assert.equal((await call('DELETE', '/api/me/ai-keys/magnific')).statusCode, 200);
  hold = false;
  const run = await until(p, 'failed');
  assert.equal(run.error, 'Clé Magnific supprimée pendant la génération');
  assert.equal(posted.length, 1);
  await saveKey(admin);
});

test('redémarrage → images / vidéo « Génération interrompue », conversion toujours suivie', async () => {
  const p = await newProject();
  await call('POST', p.runs, INPUT);
  await until(p, 'convert');
  startRunRelay()();
  assert.equal((await current(p)).step, 'convert');
  db.prepare("UPDATE ai_runs SET step = 'video' WHERE event_id = ?").run(p.id);
  startRunRelay()();
  assert.equal((await current(p)).error, 'Génération interrompue');
});
