// File de conversion vidéo (une tâche à la fois, dans l'ordre d'arrivée) : l'api dépose, le worker convertit.
// La source vit dans <dataDir>/sources/<id><ext> et disparaît quand la tâche se termine.
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db/index.js';
import { config } from './config.js';
import { HttpError } from './errors.js';
import { getJob } from './state.js';
import { broadcast } from './ws/hub.js';

export { listJobs } from './state.js';

export const PROFILES = ['1080p', '720p', 'alpha'];
export const sourcesDir = path.join(config.dataDir, 'sources');

const RELAY_MS = 2000;

// Dernier état diffusé des tâches en attente ou en cours : id -> { eventId, state }
const seen = new Map();
const stateOf = (j) => `${j.status} ${j.progress} ${j.error}`;
const isActive = (status) => status === 'queued' || status === 'running';

function announce(eventId, job) {
  if (isActive(job.status)) seen.set(job.id, { eventId, state: stateOf(job) });
  else seen.delete(job.id);
  broadcast(eventId, 'job:progress', { job });
}

// Le worker n'écrit que dans la base : diffuse les tâches qu'il a changées, fin comprise (une fois)
export function checkJobs() {
  const rows = db.prepare(`SELECT id, event_id, status, progress, error FROM jobs
    WHERE status IN ('queued', 'running') OR id IN (SELECT value FROM json_each(?))`).all(JSON.stringify([...seen.keys()]));
  const gone = new Set(seen.keys()); // sans ligne : projet supprimé
  for (const row of rows) {
    gone.delete(row.id);
    if (seen.get(row.id)?.state !== stateOf(row)) announce(row.event_id, getJob(row.event_id, row.id));
  }
  for (const id of gone) seen.delete(id);
}

// Relevé toutes les 2 s ; renvoie la fonction d'arrêt
export function startJobRelay() {
  seen.clear();
  const interval = setInterval(() => {
    try { checkJobs(); } catch (err) { console.error(err.message); } // base occupée : au tour suivant
  }, RELAY_MS);
  interval.unref();
  return () => clearInterval(interval);
}

// tmp : fichier déjà reçu et vérifié dans sourcesDir ; il prend le numéro de la tâche
export function enqueueJob(eventId, { tmp, ext, name }, { profile, loop }) {
  const id = db.transaction(() => {
    const jobId = Number(db.prepare(`INSERT INTO jobs (event_id, source_file, source_name, profile, loop)
      VALUES (?, '', ?, ?, ?)`).run(eventId, String(name || '').slice(0, 200), profile, loop ? 1 : 0).lastInsertRowid);
    const rel = `sources/${jobId}${ext}`;
    db.prepare('UPDATE jobs SET source_file = ? WHERE id = ?').run(rel, jobId);
    fs.renameSync(tmp, path.join(config.dataDir, rel));
    return jobId;
  })();
  const job = getJob(eventId, id);
  announce(eventId, job);
  return job;
}

// Au démarrage de l'api : envois interrompus par un arrêt (jamais appelé par le worker)
export function removePartialSources() {
  if (!fs.existsSync(sourcesDir)) return;
  for (const f of fs.readdirSync(sourcesDir)) {
    if (f.endsWith('.part')) fs.rmSync(path.join(sourcesDir, f), { force: true });
  }
}

export function removeSource(sourceFile) {
  fs.rmSync(path.join(config.dataDir, sourceFile), { force: true });
}

// Une tâche running passe seulement en cancelled : au worker de le voir et d'arrêter ffmpeg
export function cancelJob(eventId, jobId) {
  const row = db.prepare('SELECT source_file FROM jobs WHERE event_id = ? AND id = ?').get(eventId, jobId);
  if (!row) throw new HttpError(404, 'Tâche introuvable');
  const { changes } = db.prepare(`UPDATE jobs SET status = 'cancelled', updated_at = datetime('now')
    WHERE id = ? AND status IN ('queued', 'running')`).run(jobId);
  if (!changes) throw new HttpError(409, 'Tâche déjà terminée');
  removeSource(row.source_file);
  const job = getJob(eventId, jobId);
  announce(eventId, job);
  return job;
}
