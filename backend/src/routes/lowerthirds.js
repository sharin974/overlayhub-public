// Lower thirds : bibliothèque de l'événement + gabarits disponibles
import fs from 'node:fs';
import path from 'node:path';
import { db, SOCIAL_NETWORKS } from '../db/index.js';
import { config } from '../config.js';
import { getAsset, getLowerthird, listLowerthirds } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { showLowerthird, hideLowerthird } from '../lower.js';
import { orderIds } from '../validate.js';

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;

// Gabarits = fichiers overlays/templates/lower/<nom>.html
export function lowerTemplates() {
  const dir = path.join(config.overlaysDir, 'templates', 'lower');
  try {
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.html'))
      .map((f) => f.slice(0, -5))
      .filter((n) => NAME_RE.test(n))
      .sort();
  } catch {
    return ['default'];
  }
}

function publish(projectId) {
  const list = listLowerthirds(projectId);
  broadcast(projectId, 'lowerthirds:update', list);
  return list;
}

const PERSON_FIELDS = { firstName: 60, lastName: 60, pseudo: 60, role: 120, socialHandle: 80 };
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined);

// Deux sortes : « person » (prénom, nom, pseudo, rôle, réseau) ou « text » (titre, sous-titre)
// Pour une personne, titre = « Prénom Nom » (ou le pseudo) et sous-titre = rôle
export function clean(body, existing = {}) {
  const kind = body?.kind === 'person' || body?.kind === 'text' ? body.kind : (existing.kind || 'text');
  const out = { kind };
  const template = str(body?.template, 41);
  if (template && NAME_RE.test(template)) out.template = template;

  if (kind === 'person') {
    const data = {};
    for (const [k, max] of Object.entries(PERSON_FIELDS)) data[k] = str(body?.[k], max) ?? existing[k] ?? '';
    const net = body?.socialNetwork ?? existing.socialNetwork ?? '';
    data.socialNetwork = SOCIAL_NETWORKS.includes(net) ? net : '';
    data.socialHandle = data.socialHandle.replace(/^@/, '');
    out.data = JSON.stringify(data);
    out.title = `${data.firstName} ${data.lastName}`.trim() || data.pseudo;
    out.subtitle = data.role;
  } else {
    const title = str(body?.title, 120);
    const subtitle = str(body?.subtitle, 160);
    if (title !== undefined) out.title = title;
    if (subtitle !== undefined) out.subtitle = subtitle;
    out.data = '{}';
  }
  return out;
}

export async function lowerthirdRoutes(app) {
  const project = { preHandler: loadProject };

  app.get('/api/projects/:pid/lowerthirds/templates', project, async () => lowerTemplates());

  app.post('/api/projects/:pid/lowerthirds', project, async (req, reply) => {
    const pid = req.project.id;
    const data = clean(req.body);
    if (!data.title) return reply.code(400).send({ error: data.kind === 'person' ? 'Nom ou pseudo obligatoire' : 'Titre obligatoire' });
    const { pos } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM lowerthirds WHERE event_id = ?').get(pid);
    db.prepare('INSERT INTO lowerthirds (event_id, kind, title, subtitle, template, data, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(pid, data.kind, data.title, data.subtitle ?? '', data.template ?? 'default', data.data, pos);
    return publish(pid);
  });

  app.patch('/api/projects/:pid/lowerthirds/:id', project, async (req, reply) => {
    const pid = req.project.id;
    const id = Number(req.params.id);
    const existing = getLowerthird(pid, id);
    if (!existing) return reply.code(404).send({ error: 'Lower third introuvable' });
    const data = clean(req.body, existing);
    if (data.title === '') return reply.code(400).send({ error: 'Titre obligatoire' });
    for (const [k, v] of Object.entries(data)) {
      db.prepare(`UPDATE lowerthirds SET ${k} = ? WHERE id = ?`).run(v, id);
    }
    const list = publish(pid);
    // Modifié pendant qu'il est à l'antenne : mise à jour immédiate
    const lower = getAsset(pid, 'lower');
    if (lower.visible && lower.config.current === id) showLowerthird(pid, id);
    return list;
  });

  app.delete('/api/projects/:pid/lowerthirds/:id', project, async (req, reply) => {
    const pid = req.project.id;
    const id = Number(req.params.id);
    const row = db.prepare('SELECT id FROM lowerthirds WHERE id = ? AND event_id = ?').get(id, pid);
    if (!row) return reply.code(404).send({ error: 'Lower third introuvable' });
    const lower = getAsset(pid, 'lower');
    if (lower.config.current === id) hideLowerthird(pid);
    db.prepare('DELETE FROM lowerthirds WHERE id = ?').run(id);
    return publish(pid);
  });

  app.put('/api/projects/:pid/lowerthirds/order', project, async (req, reply) => {
    const pid = req.project.id;
    const ids = orderIds(req.body);
    const upd = db.prepare('UPDATE lowerthirds SET position = ? WHERE id = ? AND event_id = ?');
    db.transaction(() => ids.forEach((id, i) => upd.run(i, id, pid)))();
    return publish(pid);
  });

  app.post('/api/projects/:pid/lowerthirds/:id/show', project, async (req, reply) =>
    showLowerthird(req.project.id, Number(req.params.id)) ?? reply.code(404).send({ error: 'Lower third introuvable' }));
}
