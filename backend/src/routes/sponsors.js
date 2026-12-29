// Partenaires : logos du bandeau (ordre, actif / inactif)
import { db } from '../db/index.js';
import { listSponsors } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { saveImageFromRequest, deleteMediaIfUnused } from '../media.js';
import { orderIds } from '../validate.js';

function publish(projectId) {
  const list = listSponsors(projectId);
  broadcast(projectId, 'sponsors:update', list);
  return list;
}

export async function sponsorRoutes(app) {
  const project = { preHandler: loadProject };

  // Ajout : multipart, champ « name » avant le fichier (sinon nom du fichier)
  app.post('/api/projects/:pid/sponsors', project, async (req) => {
    const pid = req.project.id;
    const { mediaId, fields, originalName } = await saveImageFromRequest(req, pid);
    const base = (fields.name?.trim() || originalName || '').replace(/\.[a-z0-9]+$/i, '');
    const name = base.trim().slice(0, 80) || 'Partenaire';
    const { pos } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM sponsors WHERE event_id = ?').get(pid);
    db.prepare('INSERT INTO sponsors (event_id, name, media_id, position) VALUES (?, ?, ?, ?)')
      .run(pid, name, mediaId, pos);
    return publish(pid);
  });

  app.patch('/api/projects/:pid/sponsors/:id', project, async (req, reply) => {
    const pid = req.project.id;
    const { name, active } = req.body || {};
    const row = db.prepare('SELECT id FROM sponsors WHERE id = ? AND event_id = ?').get(req.params.id, pid);
    if (!row) return reply.code(404).send({ error: 'Partenaire introuvable' });
    if (typeof name === 'string' && name.trim()) {
      db.prepare('UPDATE sponsors SET name = ? WHERE id = ?').run(name.trim().slice(0, 80), row.id);
    }
    if (typeof active === 'boolean') {
      db.prepare('UPDATE sponsors SET active = ? WHERE id = ?').run(active ? 1 : 0, row.id);
    }
    return publish(pid);
  });

  // Remplacer le logo d'un partenaire
  app.put('/api/projects/:pid/sponsors/:id/logo', project, async (req, reply) => {
    const pid = req.project.id;
    const row = db.prepare('SELECT id, media_id FROM sponsors WHERE id = ? AND event_id = ?').get(req.params.id, pid);
    if (!row) return reply.code(404).send({ error: 'Partenaire introuvable' });
    const { mediaId } = await saveImageFromRequest(req, pid);
    db.prepare('UPDATE sponsors SET media_id = ? WHERE id = ?').run(mediaId, row.id);
    deleteMediaIfUnused(row.media_id);
    return publish(pid);
  });

  app.delete('/api/projects/:pid/sponsors/:id', project, async (req, reply) => {
    const pid = req.project.id;
    const row = db.prepare('SELECT id, media_id FROM sponsors WHERE id = ? AND event_id = ?').get(req.params.id, pid);
    if (!row) return reply.code(404).send({ error: 'Partenaire introuvable' });
    db.prepare('DELETE FROM sponsors WHERE id = ?').run(row.id);
    deleteMediaIfUnused(row.media_id);
    return publish(pid);
  });

  // Nouvel ordre : { ids: [3, 1, 2] }
  app.put('/api/projects/:pid/sponsors/order', project, async (req) => {
    const pid = req.project.id;
    const ids = orderIds(req.body);
    const upd = db.prepare('UPDATE sponsors SET position = ? WHERE id = ? AND event_id = ?');
    db.transaction(() => ids.forEach((id, i) => upd.run(i, id, pid)))();
    return publish(pid);
  });
}
