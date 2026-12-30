// Écrans plein cadre intro / pause / fin : textes, fond (image ou vidéo WebM en boucle), compte à rebours
import { db, SCREEN_DEFAULTS, SCREEN_ENUMS, SCREEN_KINDS } from '../db/index.js';
import { listScreens } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { controlRoute } from '../control.js';
import { saveImageFromRequest, deleteMediaIfUnused, HttpError } from '../media.js';
import { mergeSettings } from '../validate.js';

function publish(projectId) {
  const screens = listScreens(projectId);
  broadcast(projectId, 'screens:update', { screens, serverTime: Date.now() });
  return screens;
}

// Vidéo du projet : seuls les écrans y font référence (jamais une adresse dans un réglage), donc
// deleteMediaIfUnused suffit à savoir si elle sert
function videoMedia(eventId, id) {
  const m = db.prepare("SELECT id FROM media WHERE id = ? AND event_id = ? AND kind = 'video'").get(id, eventId);
  if (!m) throw new HttpError(404, 'Média introuvable');
  return m.id;
}

function screenRow(eventId, kind) {
  if (!SCREEN_KINDS.includes(kind)) throw new HttpError(404, 'Écran inconnu');
  return db.prepare('SELECT id, config, media_id FROM screens WHERE event_id = ? AND kind = ?').get(eventId, kind);
}

// Compte à rebours : { minutes } (à partir de maintenant), { at } (date ISO) ou { clear: true }
function setCountdown(projectId, kind, { minutes, at, clear }) {
  const row = screenRow(projectId, kind);
  let to = null;
  if (!clear) {
    if (minutes !== undefined) {
      const m = Number(minutes);
      if (!Number.isFinite(m) || m <= 0 || m > 24 * 60) throw new HttpError(400, 'Minutes invalides');
      to = new Date(Date.now() + m * 60000).toISOString();
    } else if (at !== undefined) {
      const d = new Date(at);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Date invalide');
      to = d.toISOString();
    } else {
      throw new HttpError(400, 'minutes, at ou clear attendu');
    }
  }
  db.prepare('UPDATE screens SET countdown_to = ? WHERE id = ?').run(to, row.id);
  return publish(projectId)[kind];
}

// Fonds de plusieurs écrans d'un coup ({ intro: mediaId… }) ; les anciens médias sont gardés
export function setBackgrounds(projectId, media) {
  const upd = db.prepare('UPDATE screens SET media_id = ? WHERE id = ?');
  db.transaction(() => Object.entries(media).forEach(([kind, id]) => upd.run(id, screenRow(projectId, kind).id)))();
  publish(projectId);
}

export async function screenRoutes(app) {
  const project = { preHandler: loadProject };

  // Textes et options
  app.patch('/api/projects/:pid/screens/:kind', project, async (req) => {
    const pid = req.project.id;
    const { kind } = req.params;
    const row = screenRow(pid, kind);
    const current = { ...SCREEN_DEFAULTS[kind], ...JSON.parse(row.config || '{}') };
    const cfg = mergeSettings(SCREEN_DEFAULTS[kind], current, req.body, { maxText: 300, enums: SCREEN_ENUMS });
    db.prepare('UPDATE screens SET config = ? WHERE id = ?').run(JSON.stringify(cfg), row.id);
    return publish(pid)[kind];
  });

  app.post('/api/projects/:pid/screens/:kind/countdown', project, async (req) =>
    setCountdown(req.project.id, req.params.kind, req.body || {}));

  // Fond : image ou vidéo WebM (lue en boucle, sans son)
  app.put('/api/projects/:pid/screens/:kind/media', project, async (req) => {
    const pid = req.project.id;
    const row = screenRow(pid, req.params.kind);
    const { mediaId } = await saveImageFromRequest(req, pid, { video: true });
    db.prepare('UPDATE screens SET media_id = ? WHERE id = ?').run(mediaId, row.id);
    deleteMediaIfUnused(row.media_id);
    return publish(pid)[req.params.kind];
  });

  // Fond pris dans les fichiers du projet (WebM converti)
  app.put('/api/projects/:pid/screens/:kind/media/:mediaId', project, async (req) => {
    const pid = req.project.id;
    const row = screenRow(pid, req.params.kind);
    db.prepare('UPDATE screens SET media_id = ? WHERE id = ?').run(videoMedia(pid, req.params.mediaId), row.id);
    deleteMediaIfUnused(row.media_id);
    return publish(pid)[req.params.kind];
  });

  app.delete('/api/projects/:pid/media/:mediaId', project, async (req) => {
    const id = videoMedia(req.project.id, req.params.mediaId);
    deleteMediaIfUnused(id);
    if (db.prepare('SELECT 1 FROM media WHERE id = ?').get(id)) throw new HttpError(409, 'Média utilisé');
    return { ok: true };
  });

  // Même fond sur les 3 écrans (le fichier est partagé, pas copié)
  app.post('/api/projects/:pid/screens/:kind/media/all', project, async (req) => {
    const pid = req.project.id;
    const row = screenRow(pid, req.params.kind);
    if (!row.media_id) throw new HttpError(400, 'Cet écran n’a pas de fond');
    const others = db.prepare('SELECT id, media_id FROM screens WHERE event_id = ? AND id != ?').all(pid, row.id);
    const upd = db.prepare('UPDATE screens SET media_id = ? WHERE id = ?');
    db.transaction(() => others.forEach((o) => upd.run(row.media_id, o.id)))();
    for (const o of others) if (o.media_id !== row.media_id) deleteMediaIfUnused(o.media_id);
    return publish(pid)[req.params.kind];
  });

  app.delete('/api/projects/:pid/screens/:kind/media', project, async (req) => {
    const pid = req.project.id;
    const row = screenRow(pid, req.params.kind);
    db.prepare('UPDATE screens SET media_id = NULL WHERE id = ?').run(row.id);
    deleteMediaIfUnused(row.media_id);
    return publish(pid)[req.params.kind];
  });

  // Companion : /api/control/<clé>/screen/pause/countdown/10 ou …/countdown/clear (req.project posé par la clé de pilotage)
  controlRoute(app, '/screen/:kind/countdown/:value', async (req) => {
    const { kind, value } = req.params;
    return setCountdown(req.project.id, kind, value === 'clear' ? { clear: true } : { minutes: value });
  });
}
