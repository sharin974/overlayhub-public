// Équipes : nom, logo, couleur, points et manches gagnées / perdues
import { db } from '../db/index.js';
import { listTeams } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { controlRoute } from '../control.js';
import { saveImageFromRequest, deleteMediaIfUnused, HttpError } from '../media.js';
import { orderIds, isColor } from '../validate.js';

export const MAX_ROUNDS = 30;

function publish(projectId) {
  const list = listTeams(projectId);
  broadcast(projectId, 'teams:update', list);
  return list;
}

function teamRow(eventId, id) {
  const row = db.prepare('SELECT * FROM teams WHERE id = ? AND event_id = ?').get(Number(id), eventId);
  if (!row) throw new HttpError(404, 'Équipe introuvable');
  return row;
}

export function fields(body) {
  const out = {};
  if (typeof body?.name === 'string') out.name = body.name.trim().slice(0, 60);
  if (typeof body?.short === 'string') out.short = body.short.trim().slice(0, 6).toUpperCase();
  if (body?.color !== undefined) {
    if (!isColor(body.color)) throw new HttpError(400, 'Couleur invalide');
    out.color = body.color;
  }
  if (body?.points !== undefined) {
    if (!Number.isInteger(body.points)) throw new HttpError(400, 'Points invalides');
    out.points = body.points;
  }
  return out;
}

// Ajoute (ou retire) des points à une équipe du projet
export function addPoints(projectId, id, delta) {
  const row = teamRow(projectId, id);
  db.prepare('UPDATE teams SET points = points + ? WHERE id = ?').run(delta, row.id);
  return publish(projectId);
}

// Ajustement libre : entier non nul entre -1000 et 1000
function adjust(projectId, id, delta) {
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 1000) throw new HttpError(400, 'Ajustement invalide');
  return addPoints(projectId, id, delta);
}

// Actions de score : plus / minus (1 point), win / lose (ajoute une manche), undo (retire la dernière manche)
function score(projectId, id, action) {
  const row = teamRow(projectId, id);
  const rounds = JSON.parse(row.rounds || '[]');
  let { points } = row;
  switch (action) {
    case 'plus': points += 1; break;
    case 'minus': points -= 1; break;
    case 'win':
    case 'lose':
      if (rounds.length >= MAX_ROUNDS) throw new HttpError(400, 'Trop de manches');
      rounds.push(action);
      break;
    case 'undo': rounds.pop(); break;
    default: throw new HttpError(400, 'Action inconnue');
  }
  db.prepare('UPDATE teams SET points = ?, rounds = ? WHERE id = ?').run(points, JSON.stringify(rounds), row.id);
  return publish(projectId);
}

function reset(projectId) {
  db.prepare("UPDATE teams SET points = 0, rounds = '[]' WHERE event_id = ?").run(projectId);
  return publish(projectId);
}

export async function teamRoutes(app) {
  // Companion (req.project posé par la clé de pilotage)
  controlRoute(app, '/team/:id/:action', async (req) => score(req.project.id, req.params.id, req.params.action));
  controlRoute(app, '/team/:id/add/:delta', async (req) => adjust(req.project.id, req.params.id, Number(req.params.delta)));
  controlRoute(app, '/teams/reset', async (req) => reset(req.project.id));

  // Panel
  app.register(async (admin) => {
    const project = { preHandler: loadProject };

    admin.post('/api/projects/:pid/teams', project, async (req) => {
      const pid = req.project.id;
      const f = fields(req.body);
      if (!f.name) throw new HttpError(400, 'Nom obligatoire');
      const { pos } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM teams WHERE event_id = ?').get(pid);
      db.prepare('INSERT INTO teams (event_id, name, short, color, position) VALUES (?, ?, ?, ?, ?)')
        .run(pid, f.name, f.short ?? f.name.slice(0, 3).toUpperCase(), f.color ?? '#3b82f6', pos);
      return publish(pid);
    });

    admin.patch('/api/projects/:pid/teams/:id', project, async (req) => {
      const pid = req.project.id;
      const row = teamRow(pid, req.params.id);
      const f = fields(req.body);
      if (f.name === '') throw new HttpError(400, 'Nom obligatoire');
      for (const [k, v] of Object.entries(f)) db.prepare(`UPDATE teams SET ${k} = ? WHERE id = ?`).run(v, row.id);
      return publish(pid);
    });

    admin.delete('/api/projects/:pid/teams/:id', project, async (req) => {
      const pid = req.project.id;
      const row = teamRow(pid, req.params.id);
      db.prepare('DELETE FROM teams WHERE id = ?').run(row.id);
      deleteMediaIfUnused(row.media_id);
      return publish(pid);
    });

    admin.put('/api/projects/:pid/teams/order', project, async (req) => {
      const pid = req.project.id;
      const upd = db.prepare('UPDATE teams SET position = ? WHERE id = ? AND event_id = ?');
      db.transaction(() => orderIds(req.body).forEach((id, i) => upd.run(i, id, pid)))();
      return publish(pid);
    });

    admin.put('/api/projects/:pid/teams/:id/logo', project, async (req) => {
      const pid = req.project.id;
      const row = teamRow(pid, req.params.id);
      const { mediaId } = await saveImageFromRequest(req, pid);
      db.prepare('UPDATE teams SET media_id = ? WHERE id = ?').run(mediaId, row.id);
      deleteMediaIfUnused(row.media_id);
      return publish(pid);
    });

    admin.post('/api/projects/:pid/teams/:id/score/:action', project, async (req) => score(req.project.id, req.params.id, req.params.action));
    admin.post('/api/projects/:pid/teams/:id/points', project, async (req) => adjust(req.project.id, req.params.id, req.body?.delta));
    admin.post('/api/projects/:pid/teams/reset', project, async (req) => reset(req.project.id));
  });
}
