// Questions du public (Talkshow) : liste, ordre et affichage
import { db } from '../db/index.js';
import { listAudience } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { controlRoute } from '../control.js';
import { HttpError } from '../errors.js';
import { orderIds } from '../validate.js';
import { showAudienceQuestion, nextAudienceQuestion, dropAudienceQuestion } from '../audience.js';

function publish(projectId) {
  const list = listAudience(projectId);
  broadcast(projectId, 'audience:update', list);
  return list;
}

function questionRow(eventId, id) {
  const row = db.prepare('SELECT * FROM audience_questions WHERE id = ? AND event_id = ?').get(Number(id), eventId);
  if (!row) throw new HttpError(404, 'Question introuvable');
  return row;
}

export function fields(body) {
  const out = {};
  if (typeof body?.author === 'string') out.author = body.author.trim().slice(0, 60);
  if (typeof body?.text === 'string') out.text = body.text.trim().slice(0, 280);
  return out;
}

const found = (result, message = 'Question introuvable') => {
  if (!result) throw new HttpError(404, message);
  return result;
};

const show = async (req) => found(showAudienceQuestion(req.project.id, req.params.id));

export async function audienceRoutes(app) {
  const project = { preHandler: loadProject };

  // Companion (req.project posé par la clé de pilotage)
  controlRoute(app, '/audience/next/show', async (req) => found(nextAudienceQuestion(req.project.id), 'Aucune question'));
  controlRoute(app, '/audience/:id/show', show);

  // Panel
  app.post('/api/projects/:pid/audience', project, async (req) => {
    const pid = req.project.id;
    const f = fields(req.body);
    if (!f.text) throw new HttpError(400, 'Question obligatoire');
    const { pos } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM audience_questions WHERE event_id = ?').get(pid);
    db.prepare('INSERT INTO audience_questions (event_id, author, text, position) VALUES (?, ?, ?, ?)')
      .run(pid, f.author ?? '', f.text, pos);
    return publish(pid);
  });

  app.patch('/api/projects/:pid/audience/:id', project, async (req) => {
    const pid = req.project.id;
    const row = questionRow(pid, req.params.id);
    const f = fields(req.body);
    if (f.text === '') throw new HttpError(400, 'Question obligatoire');
    for (const [k, v] of Object.entries(f)) db.prepare(`UPDATE audience_questions SET ${k} = ? WHERE id = ?`).run(v, row.id);
    return publish(pid);
  });

  app.delete('/api/projects/:pid/audience/:id', project, async (req) => {
    const pid = req.project.id;
    const row = questionRow(pid, req.params.id);
    db.prepare('DELETE FROM audience_questions WHERE id = ?').run(row.id);
    dropAudienceQuestion(pid, row.id);
    return publish(pid);
  });

  app.put('/api/projects/:pid/audience/order', project, async (req) => {
    const pid = req.project.id;
    const upd = db.prepare('UPDATE audience_questions SET position = ? WHERE id = ? AND event_id = ?');
    db.transaction(() => orderIds(req.body).forEach((id, i) => upd.run(i, id, pid)))();
    return publish(pid);
  });

  app.post('/api/projects/:pid/audience/:id/show', project, show);
}
