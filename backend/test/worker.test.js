// Worker de conversion, avec un faux ffmpeg (fake-ffmpeg.mjs) : déroulement, échec, annulation, reprise
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareEnv, makeApp, loginToken, bearer, createProject } from './helpers.js';

const fake = path.join(import.meta.dirname, 'fake-ffmpeg.mjs');
const dataDir = prepareEnv({ MAX_VIDEO_MB: '1', FFMPEG_BIN: fake, FFPROBE_BIN: fake });
const log = path.join(dataDir, 'fake.json');
process.env.FAKE_LOG = log;
const app = await makeApp();
const { openDb, requeueRunning, cleanParts, runNext } = await import('../src/worker/worker.js');
const db = await openDb();
after(async () => {
  db.close();
  await app.close();
});

const token = await loginToken(app);
const project = await createProject(app, token);
const P = `/api/projects/${project.id}`;
const call = (method, url) => app.inject({ method, url, headers: bearer(token) });

async function enqueue(mode = '', base = P) {
  const head = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
  const form = new FormData();
  form.append('file', new Blob([head, mode], { type: 'video/mp4' }), 'mon fond.mp4');
  form.append('profile', '720p');
  const res = await app.inject({ method: 'POST', url: `${base}/media/convert`, payload: form, headers: bearer(token) });
  assert.equal(res.statusCode, 201, res.body);
  return res.json();
}
const row = (id) => db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
const source = (id) => path.join(dataDir, 'sources', `${id}.mp4`);
const mediaFiles = () => {
  const dir = path.join(dataDir, 'media', String(project.id));
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
};
async function started() {
  for (let i = 0; i < 100 && !fs.existsSync(log); i++) await sleep(50);
  return JSON.parse(fs.readFileSync(log, 'utf8'));
}
const alive = (pid) => {
  try { return process.kill(pid, 0); } catch { return false; }
};

test('réussite : .part puis renommage, média du projet, source supprimée', async () => {
  const { id } = await enqueue();
  assert.equal(await runNext(db), true);
  const job = row(id);
  assert.deepEqual([job.status, job.progress, job.error], ['done', 100, null]);
  const media = db.prepare('SELECT * FROM media WHERE id = ?').get(job.result_media_id);
  assert.deepEqual([media.event_id, media.kind, media.mime, media.original_name, media.size],
    [project.id, 'video', 'video/webm', 'mon fond.webm', 4]);
  assert.match(media.filename, new RegExp(`^${project.id}/[0-9a-f-]+\\.webm$`));
  assert.ok((await started()).output.endsWith('.conv.part'));
  assert.deepEqual(mediaFiles(), [path.basename(media.filename)]);
  assert.ok(!fs.existsSync(source(id)));
  assert.equal(await runNext(db), false);
});

test('échec : message français sans chemin, rien ne reste', async () => {
  const before = mediaFiles();
  for (const [mode, message] of [
    ['MODE:fail', 'La conversion a échoué (FFmpeg, code 1)'],
    ['MODE:illisible', 'Vidéo illisible'],
    ['MODE:gros', 'WebM trop lourd (1 Mo max) : raccourcissez la vidéo ou choisissez 720p'],
  ]) {
    const { id } = await enqueue(mode);
    await runNext(db);
    assert.deepEqual([row(id).status, row(id).error], ['failed', message]);
    assert.ok(!fs.existsSync(source(id)));
    assert.deepEqual(mediaFiles(), before);
  }
});

for (const [label, stop, status] of [
  ['annulation', (id) => call('DELETE', `${P}/jobs/${id}`), 'cancelled'],
  ['projet supprimé', (id, other) => call('DELETE', `/api/projects/${other}`), undefined],
]) {
  test(`${label} pendant la conversion : ffmpeg tué, .part supprimé`, async () => {
    fs.rmSync(log, { force: true });
    const target = status ? project.id : (await createProject(app, token, { name: 'Jetable' })).id;
    const { id } = await enqueue('MODE:slow', `/api/projects/${target}`);
    const running = runNext(db);
    const { pid, output } = await started();
    assert.equal(row(id).status, 'running');
    await sleep(200);
    assert.equal(row(id).progress, 50);
    assert.equal((await stop(id, target)).statusCode, 200);
    await running;
    assert.equal(row(id)?.status, status);
    assert.equal(alive(pid), false);
    assert.ok(!fs.existsSync(output));
    assert.ok(!fs.existsSync(source(id)));
  });
}

test('démarrage : tâches interrompues remises en attente, seuls les .part du worker sont effacés', async () => {
  const { id } = await enqueue();
  db.prepare("UPDATE jobs SET status = 'running', progress = 40 WHERE id = ?").run(id);
  const dir = path.join(dataDir, 'media', String(project.id));
  fs.writeFileSync(path.join(dir, 'x.conv.part'), 'x');
  fs.writeFileSync(path.join(dir, 'envoi-en-cours.part'), 'x');
  assert.equal(requeueRunning(db), 1);
  cleanParts();
  assert.deepEqual([row(id).status, row(id).progress], ['queued', 0]);
  assert.ok(!mediaFiles().includes('x.conv.part'));
  assert.ok(mediaFiles().includes('envoi-en-cours.part'));
});

test('processus worker : traite la file et écrit son battement', async () => {
  const { id } = await enqueue();
  const worker = spawn(process.execPath, [path.join(import.meta.dirname, '../src/worker/worker.js')], { stdio: 'inherit' });
  try {
    for (let i = 0; i < 200 && row(id).status !== 'done'; i++) await sleep(50);
    assert.equal(row(id).status, 'done');
    assert.ok(Date.now() - db.prepare('SELECT at FROM worker_heartbeat WHERE id = 1').pluck().get() < 10_000);
  } finally {
    worker.kill();
  }
});
