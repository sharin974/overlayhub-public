// Génération des fonds avec Magnific : images -> vidéo -> conversion -> prête -> appliquée (table ai_runs).
// Une chaîne asynchrone par génération, dans l'api ; la conversion est suivie par un relevé (reprise comprise).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { sniffSource, saveGeneratedImage, readHead } from '../media.js';
import { enqueueJob, cancelJob, sourcesDir } from '../jobs.js';
import { requireSpace } from '../ohub/store.js';
import { getJob } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { getKey } from './keys.js';
import { createImage, createVideo, waitTask, download, MagnificError } from './magnific.js';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const DEFAULT_MOTION = 'Mouvement lent et bouclable, caméra fixe';
const KINDS = ['intro', 'pause', 'end'];
const ACTIVE = "step IN ('images', 'video', 'convert')";
const RELAY_MS = 2000;

// Suivi des tâches Magnific (réduit par les tests)
export const timing = { intervalMs: 5000, timeoutMs: 900_000 };

const byId = db.prepare('SELECT * FROM ai_runs WHERE event_id = ? AND id = ?');
const latest = db.prepare('SELECT * FROM ai_runs WHERE event_id = ? ORDER BY id DESC LIMIT 1');

// Médias retenus par leur nom de fichier (UUID) : un numéro de média supprimé peut resservir
const urlOf = (filename) => (filename ? `/media/${filename}` : null);

function format(row) {
  if (!row) return null;
  const { images = {}, video } = JSON.parse(row.result);
  return {
    id: row.id,
    userId: row.user_id,
    step: row.step,
    error: row.error,
    input: JSON.parse(row.input),
    images: Object.fromEntries(Object.entries(images).map(([k, filename]) => [k, urlOf(filename)])),
    video: urlOf(video),
    createdAt: `${row.created_at.replace(' ', 'T')}Z`,
  };
}

export const currentRun = (eventId) => format(latest.get(eventId));

// Tous les clients du projet reçoivent la diffusion (overlays, téléphones) : numéro et étape seulement,
// le panel relit le reste sur GET …/ai/runs/current
const announce = (eventId, { id, step }) => broadcast(eventId, 'ai:progress', { run: { id, step } });

// N'écrit que sur une génération encore en cours : faux si abandonnée, interrompue ou projet supprimé
function update(run, step, { error = null, result } = {}) {
  const status = ['images', 'video', 'convert'].includes(step) ? 'running' : step;
  const { changes } = db.prepare(`UPDATE ai_runs SET step = ?, status = ?, error = ?, result = COALESCE(?, result),
    updated_at = datetime('now') WHERE id = ? AND ${ACTIVE}`)
    .run(step, status, error, result ? JSON.stringify(result) : null, run.id);
  if (changes) announce(run.eventId, { id: run.id, step });
  return changes > 0;
}

const isActive = (run) => !!db.prepare(`SELECT 1 FROM ai_runs WHERE id = ? AND ${ACTIVE}`).get(run.id);

async function generate(run, userId, { backgrounds, videoPrompt }) {
  // Relue avant chaque création payante : une clé supprimée n'engage plus de crédit
  let key;
  const freshKey = () => {
    key = getKey(userId, 'magnific');
    if (!key) throw new MagnificError('Clé Magnific supprimée pendant la génération');
    return key;
  };
  const result = { images: {} };
  let introUrl;
  const wait = (extra) => waitTask({ key, ...timing, cancelled: () => !isActive(run), ...extra });
  // Une image à la fois : un échec n'engage pas les crédits des suivantes
  for (const kind of KINDS) {
    if (!isActive(run)) return;
    // Descriptions bornées à 1000 caractères par parseAiAnswer (limite Magnific : 2500)
    const taskId = await createImage({ key: freshKey(), prompt: backgrounds[kind] });
    const { url } = await wait({ kind: 'image', taskId });
    const image = await download(url, MAX_IMAGE_BYTES);
    if (!isActive(run)) return;
    requireSpace(image.length, 'enregistrer l\'image générée');
    result.images[kind] = saveGeneratedImage(run.eventId, image, `fond-ia-${kind}`);
    if (kind === 'intro') introUrl = url;
    update(run, 'images', { result });
  }
  if (!update(run, 'video')) return;
  const model = config.magnificVideoModel;
  const taskId = await createVideo({ key: freshKey(), firstFrame: introUrl, prompt: videoPrompt, model, seconds: config.magnificVideoSeconds });
  const { url } = await wait({ kind: 'video', model, taskId });
  if (!isActive(run)) return;
  fs.mkdirSync(sourcesDir, { recursive: true });
  const tmp = path.join(sourcesDir, `${crypto.randomUUID()}.part`);
  const maxBytes = Math.min(config.maxVideoSourceBytes, MAX_VIDEO_BYTES);
  requireSpace(maxBytes, 'télécharger la vidéo générée');
  try {
    await download(url, maxBytes, tmp);
    const type = sniffSource(readHead(tmp, 64));
    if (!type) throw new MagnificError('La vidéo générée n\'est pas un MP4');
    // Abandonnée pendant le téléchargement : rien n'est mis en file (tout est synchrone à partir d'ici)
    if (!isActive(run)) return;
    const job = enqueueJob(run.eventId, { tmp, ext: type.ext, name: `fond-ia${type.ext}` }, { profile: '720p', loop: true });
    update(run, 'convert', { result: { ...result, jobId: job.id } });
  } finally {
    fs.rmSync(tmp, { force: true }); // déjà renommé en cas de succès
  }
}

// input : valeurs déjà validées. Renvoie la génération tout de suite, la suite se fait en tâche de fond
export function startRun(eventId, userId, input) {
  // Une génération payée et prête ne doit pas disparaître derrière une nouvelle
  const pending = db.prepare(`SELECT step FROM ai_runs WHERE event_id = ? AND (${ACTIVE} OR step = 'ready')`).get(eventId);
  if (pending) {
    throw new HttpError(409, pending.step === 'ready'
      ? 'Une génération attend d\'être appliquée ou abandonnée'
      : 'Une génération est déjà en cours sur ce projet');
  }
  const clean = { ...input, videoPrompt: input.videoPrompt.trim() || DEFAULT_MOTION };
  const id = Number(db.prepare(`INSERT INTO ai_runs (event_id, user_id, status, step, input)
    VALUES (?, ?, 'running', 'images', ?)`).run(eventId, userId, JSON.stringify(clean)).lastInsertRowid);
  const run = { id, eventId };
  generate(run, userId, clean).catch((err) => {
    const readable = err instanceof MagnificError || err instanceof HttpError;
    if (!readable) console.error(`Génération ${id} : ${err.message}`);
    update(run, 'failed', { error: readable ? err.message : 'Génération impossible (erreur du serveur)' });
  }).catch((err) => console.error(`Génération ${id} : ${err.message}`)); // base occupée : ne pas arrêter l'api
  announce(eventId, { id, step: 'images' });
  return format(byId.get(eventId, id));
}

// Génération du projet, réservée à son auteur ; « anyoneIf » : étapes ouvertes à tout membre du projet
export function ownRun(eventId, runId, userId, anyoneIf = []) {
  const row = byId.get(eventId, runId);
  if (!row) throw new HttpError(404, 'Génération introuvable');
  if (row.user_id !== userId && !anyoneIf.includes(row.step)) throw new HttpError(403, 'Seul l\'auteur peut poursuivre cette génération');
  return { ...row, input: JSON.parse(row.input), result: JSON.parse(row.result) };
}

export function markApplied(eventId, runId) {
  db.prepare("UPDATE ai_runs SET step = 'applied', status = 'applied', updated_at = datetime('now') WHERE id = ?").run(runId);
  announce(eventId, { id: runId, step: 'applied' });
  return format(byId.get(eventId, runId));
}

// Abandon : la chaîne s'arrête d'elle-même ; les images déjà reçues restent dans les médias
export function removeRun(eventId, row) {
  db.prepare('DELETE FROM ai_runs WHERE id = ?').run(row.id);
  if (row.step === 'convert') {
    try { cancelJob(eventId, row.result.jobId); } catch (err) {
      if (!(err instanceof HttpError)) throw err; // déjà terminée ou disparue
    }
  }
  announce(eventId, { id: row.id, step: 'abandoned' });
  return currentRun(eventId);
}

// Générations en conversion : prêtes quand la tâche est terminée
export function checkRuns() {
  for (const row of db.prepare("SELECT id, event_id, result FROM ai_runs WHERE step = 'convert'").all()) {
    const result = JSON.parse(row.result);
    const job = getJob(row.event_id, result.jobId);
    if (job?.status === 'queued' || job?.status === 'running') continue;
    const video = db.prepare('SELECT m.filename FROM jobs j JOIN media m ON m.id = j.result_media_id WHERE j.id = ?')
      .get(result.jobId)?.filename;
    const run = { id: row.id, eventId: row.event_id };
    if (job?.status === 'done' && video) update(run, 'ready', { result: { ...result, video } });
    else update(run, 'failed', { error: job?.error || 'La conversion de la vidéo n\'a pas abouti' });
  }
}

// Au démarrage de l'api : les chaînes d'images / vidéo sont perdues ; renvoie la fonction d'arrêt du relevé
export function startRunRelay() {
  db.prepare(`UPDATE ai_runs SET step = 'failed', status = 'failed', error = 'Génération interrompue'
    WHERE step IN ('images', 'video')`).run();
  const interval = setInterval(() => {
    try { checkRuns(); } catch (err) { console.error(err.message); } // base occupée : au tour suivant
  }, RELAY_MS);
  interval.unref();
  return () => clearInterval(interval);
}
