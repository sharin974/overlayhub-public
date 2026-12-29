// Épreuves (Jeux IRL) : liste, ordre, carton, annonce et points
import { db } from '../db/index.js';
import { listChallenges } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { controlRoute } from '../control.js';
import { HttpError } from '../errors.js';
import { orderIds } from '../validate.js';
import { showChallenge, announceChallenge, nextChallenge, awardChallenge, dropChallenge } from '../challenges.js';

function publish(projectId) {
  const list = listChallenges(projectId);
  broadcast(projectId, 'challenges:update', list);
  return list;
}

function challengeRow(eventId, id) {
  const row = db.prepare('SELECT * FROM challenges WHERE id = ? AND event_id = ?').get(Number(id), eventId);
  if (!row) throw new HttpError(404, 'Épreuve introuvable');
  return row;
}

export function fields(body) {
  const out = {};
  if (typeof body?.name === 'string') out.name = body.name.trim().slice(0, 60);
  if (body?.points !== undefined) {
    if (!Number.isInteger(body.points) || body.points < 0 || body.points > 1000) throw new HttpError(400, 'Points invalides');
    out.points = body.points;
  }
  return out;
}

const found = (result, message = 'Épreuve introuvable') => {
  if (!result) throw new HttpError(404, message);
  return result;
};

const show = async (req) => found(showChallenge(req.project.id, req.params.id));
const announce = async (req) => found(announceChallenge(req.project.id, req.params.id));
const award = async (req) => found(awardChallenge(req.project.id, req.params.id, req.params.teamId));

export async function challengeRoutes(app) {
  const project = { preHandler: loadProject };

  // Companion (req.project posé par la clé de pilotage)
  controlRoute(app, '/challenge/next/show', async (req) => found(nextChallenge(req.project.id, 'show'), 'Aucune épreuve'));
  controlRoute(app, '/challenge/next/announce', async (req) => found(nextChallenge(req.project.id, 'announce'), 'Aucune épreuve'));
  controlRoute(app, '/challenge/:id/show', show);
  controlRoute(app, '/challenge/:id/announce', announce);
  controlRoute(app, '/challenge/:id/award/:teamId', award);

  // Panel
  app.post('/api/projects/:pid/challenges', project, async (req) => {
    const pid = req.project.id;
    const f = fields(req.body);
    if (!f.name) throw new HttpError(400, 'Nom obligatoire');
    const { pos } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM challenges WHERE event_id = ?').get(pid);
    db.prepare('INSERT INTO challenges (event_id, name, points, position) VALUES (?, ?, ?, ?)')
      .run(pid, f.name, f.points ?? 1, pos);
    return publish(pid);
  });

  app.patch('/api/projects/:pid/challenges/:id', project, async (req) => {
    const pid = req.project.id;
    const row = challengeRow(pid, req.params.id);
    const f = fields(req.body);
    if (f.name === '') throw new HttpError(400, 'Nom obligatoire');
    for (const [k, v] of Object.entries(f)) db.prepare(`UPDATE challenges SET ${k} = ? WHERE id = ?`).run(v, row.id);
    return publish(pid);
  });

  app.delete('/api/projects/:pid/challenges/:id', project, async (req) => {
    const pid = req.project.id;
    const row = challengeRow(pid, req.params.id);
    db.prepare('DELETE FROM challenges WHERE id = ?').run(row.id);
    dropChallenge(pid, row.id);
    return publish(pid);
  });

  app.put('/api/projects/:pid/challenges/order', project, async (req) => {
    const pid = req.project.id;
    const upd = db.prepare('UPDATE challenges SET position = ? WHERE id = ? AND event_id = ?');
    db.transaction(() => orderIds(req.body).forEach((id, i) => upd.run(i, id, pid)))();
    return publish(pid);
  });

  app.post('/api/projects/:pid/challenges/:id/show', project, show);
  app.post('/api/projects/:pid/challenges/:id/announce', project, announce);
  app.post('/api/projects/:pid/challenges/:id/award/:teamId', project, award);
}
