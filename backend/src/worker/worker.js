// Worker de conversion (conteneur ffmpeg-worker) : lit la file « jobs » dans la base de l'api, convertit
// une vidéo à la fois et dépose le WebM dans les médias du projet.
// Ne pas importer db/index.js (ni media.js, jobs.js…) : il migrerait la base en même temps que l'api.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import Database from 'better-sqlite3';
import { config } from '../config.js';
import { ffmpegArgs, parseProgress } from './ffmpeg-args.js';

const SCHEMA = 5; // première migration qui crée jobs et worker_heartbeat
const PART = '.conv.part'; // distinct des « .part » des envois reçus par l'api
const QUEUE_MS = 2000;
const CANCEL_MS = 1000;
const HEARTBEAT_MS = 5000;

// Attend que l'api ait créé et migré la base
export async function openDb() {
  for (;;) {
    let db;
    try {
      db = new Database(config.dbFile, { fileMustExist: true });
      if (db.pragma('user_version', { simple: true }) >= SCHEMA) {
        db.pragma('journal_mode = WAL');
        db.pragma('busy_timeout = 5000');
        db.pragma('foreign_keys = ON');
        return db;
      }
      db.close();
    } catch {
      db?.close();
    }
    await sleep(QUEUE_MS);
  }
}

// Redémarrage du worker : les tâches interrompues reprennent leur place
export function requeueRunning(db) {
  return db.prepare(`UPDATE jobs SET status = 'queued', progress = 0, updated_at = datetime('now')
    WHERE status = 'running'`).run().changes;
}

export function cleanParts() {
  if (!fs.existsSync(config.mediaDir)) return;
  for (const f of fs.readdirSync(config.mediaDir, { recursive: true })) {
    if (f.endsWith(PART)) fs.rmSync(path.join(config.mediaDir, f), { force: true });
  }
}

// Binaire (FFMPEG_BIN / FFPROBE_BIN) ; un script .js / .mjs (tests) est lancé par Node
function command(name, fallback) {
  const bin = process.env[name] || fallback;
  return /\.m?js$/.test(bin) ? [process.execPath, bin] : [bin];
}

// Durée (s) et cadence de la source
async function probe(input) {
  const [bin, ...pre] = command('FFPROBE_BIN', 'ffprobe');
  const { stdout } = await promisify(execFile)(bin, [...pre, '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=duration,avg_frame_rate:format=duration', '-of', 'json', input], { timeout: 60_000 });
  const { streams: [video], format } = JSON.parse(stdout);
  const [num, den] = String(video.avg_frame_rate).split('/').map(Number);
  const fps = num / den;
  return {
    durationS: Number(video.duration) || Number(format?.duration) || 0,
    fps: fps >= 1 && fps <= 120 ? video.avg_frame_rate : 30,
  };
}

let child = null; // ffmpeg en cours

// Lance ffmpeg en priorité basse ; résout avec son code de sortie (null s'il a été tué)
function runFfmpeg(args, onLine) {
  const cmd = [...command('FFMPEG_BIN', 'ffmpeg'), ...args];
  if (process.platform !== 'win32') cmd.unshift('nice', '-n', '19');
  return new Promise((resolve, reject) => {
    child = spawn(cmd[0], cmd.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    let errors = '';
    child.stderr.on('data', (d) => { errors = (errors + d).slice(-2000); });
    createInterface({ input: child.stdout }).on('line', onLine);
    child.on('error', reject);
    child.on('close', (code) => {
      child = null;
      if (code && errors) console.error(errors);
      resolve(code);
    });
  });
}

// Message montré au panel : court, en français, sans chemin du serveur
class JobError extends Error {}

async function convert(db, job) {
  const input = path.join(config.dataDir, job.source_file);
  const dir = path.join(config.mediaDir, String(job.event_id));
  const id = crypto.randomUUID();
  const part = path.join(dir, `${id}${PART}`);
  // Ligne absente : projet supprimé
  const running = () => db.prepare('SELECT status FROM jobs WHERE id = ?').pluck().get(job.id) === 'running';
  const setProgress = db.prepare("UPDATE jobs SET progress = ?, updated_at = datetime('now') WHERE id = ? AND status = 'running'");
  let watch;
  try {
    if (!fs.existsSync(input)) throw new JobError('Fichier source introuvable');
    const { durationS, fps } = await probe(input).catch(() => { throw new JobError('Vidéo illisible'); });
    if (job.loop && durationS < 2) throw new JobError('Vidéo trop courte pour la boucle douce (2 secondes minimum)');
    if (!running()) return;

    fs.mkdirSync(dir, { recursive: true });
    const args = ffmpegArgs({ input, output: part, profile: job.profile, loop: !!job.loop, durationS, fps });
    let progress = 0;
    const done = runFfmpeg(args, (line) => {
      const pct = parseProgress(line, job.loop ? durationS - 1 : durationS);
      if (pct === null || Math.min(pct, 99) === progress) return;
      progress = Math.min(pct, 99);
      try { setProgress.run(progress, job.id); } catch (err) { console.error(err.message); }
    });
    watch = setInterval(() => {
      try { if (!running()) child?.kill('SIGKILL'); } catch (err) { console.error(err.message); }
    }, CANCEL_MS);
    const code = await done;
    if (!running()) return;
    if (code !== 0) throw new JobError(`La conversion a échoué (FFmpeg, ${code === null ? 'interrompu' : `code ${code}`})`);

    // Même limite que les WebM déposés à la main : au-delà, l'archive .ohub ne pourrait plus être réimportée
    const { size } = fs.statSync(part);
    if (size > config.maxVideoBytes) {
      throw new JobError(`WebM trop lourd (${Math.round(config.maxVideoBytes / 1024 / 1024)} Mo max) : raccourcissez la vidéo ou choisissez 720p`);
    }

    // Même rangement que les envois (media.js) ; « immediate » : l'annulation ne peut pas se glisser au milieu
    db.transaction(() => {
      if (!running()) return;
      const rel = path.posix.join(String(job.event_id), `${id}.webm`);
      const name = `${path.parse(job.source_name).name || 'video'}.webm`;
      const media = db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
        VALUES (?, 'video', ?, ?, 'video/webm', ?)`).run(job.event_id, rel, name, size);
      db.prepare(`UPDATE jobs SET status = 'done', progress = 100, result_media_id = ?, updated_at = datetime('now')
        WHERE id = ?`).run(media.lastInsertRowid, job.id);
      fs.renameSync(part, path.join(config.mediaDir, rel));
    }).immediate();
  } catch (err) {
    console.error(`Conversion ${job.id} : ${err.message}`);
    db.prepare(`UPDATE jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ? AND status = 'running'`)
      .run(err instanceof JobError ? err.message : 'Conversion impossible (erreur du serveur)', job.id);
  } finally {
    clearInterval(watch);
    fs.rmSync(part, { force: true });
    fs.rmSync(input, { force: true });
  }
}

// Prend la plus ancienne tâche en attente et la convertit ; false si la file est vide
export async function runNext(db) {
  const job = db.prepare(`UPDATE jobs SET status = 'running', progress = 0, updated_at = datetime('now')
    WHERE id = (SELECT id FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1) RETURNING *`).get();
  if (!job) return false;
  await convert(db, job);
  return true;
}

async function main() {
  // Arrêt du conteneur : la tâche reste « running », elle sera reprise au prochain démarrage
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      child?.kill('SIGKILL');
      process.exit(0);
    });
  }
  const db = await openDb();
  const beat = db.prepare('INSERT INTO worker_heartbeat (id, at) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at');
  const heartbeat = () => {
    try { beat.run(Date.now()); } catch (err) { console.error(err.message); }
  };
  heartbeat();
  setInterval(heartbeat, HEARTBEAT_MS);
  requeueRunning(db);
  cleanParts();
  console.log('Worker de conversion prêt');
  for (;;) {
    let worked = false;
    try { worked = await runNext(db); } catch (err) { console.error(err); }
    if (!worked) await sleep(QUEUE_MS);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await main();
