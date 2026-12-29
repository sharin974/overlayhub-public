// Contrôle d'accès aux projets. Un projet appartient à un compte (espace perso) ou à une org.
// L'administrateur du serveur n'a ici aucun droit de plus : il ne peut ouvrir que ses projets et
// ceux de ses orgs (la liste et la suppression de tous les projets passent par /api/admin/projects).
// Projet inaccessible : 404 « Projet introuvable », jamais 403 (son existence n'est pas révélée).
import { db } from './db/index.js';
import { HttpError } from './errors.js';
import { requireUser } from './auth.js';

const projectById = db.prepare(`
  SELECT id, name, type, style, org_id, owner_user_id, public_key, control_key FROM events WHERE id = ?`);
const memberRole = db.prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?').pluck();

const projectByKey = db.prepare(`
  SELECT id, name, type, style, org_id, owner_user_id, public_key, control_key FROM events WHERE control_key = ?`);

// Forme de req.project
const toProject = (row) => ({
  id: row.id,
  name: row.name,
  type: row.type,
  style: row.style,
  orgId: row.org_id,
  ownerUserId: row.owner_user_id,
  publicKey: row.public_key,
  controlKey: row.control_key,
});

// Projet désigné par sa clé de contrôle (Companion), sinon undefined
export function projectByControlKey(key) {
  const row = projectByKey.get(String(key ?? ''));
  return row && toProject(row);
}

function roleFor(user, row) {
  if (!row || !user) return null;
  if (row.org_id == null) return row.owner_user_id === user.id ? 'owner' : null;
  const role = memberRole.get(row.org_id, user.id);
  if (role === 'admin') return 'org-admin';
  if (role === 'member') return 'org-member';
  return null;
}

// 'owner' | 'org-admin' | 'org-member' | null
export function projectRole(user, projectId) {
  const id = Number(projectId);
  return Number.isSafeInteger(id) ? roleFor(user, projectById.get(id)) : null;
}

// Projet accessible à l'utilisateur, sinon 404 (aussi pour un identifiant mal formé)
export function findProject(user, projectId) {
  const raw = String(projectId ?? '');
  const row = /^\d{1,15}$/.test(raw) ? projectById.get(Number(raw)) : undefined;
  const role = roleFor(user, row);
  if (!role) throw new HttpError(404, 'Projet introuvable');
  return { project: toProject(row), role };
}

// preHandler de toute route /api/projects/:pid… (à déclarer dans les options de la route :
// test/isolation.test.js vérifie sa présence sur chaque route enregistrée)
export async function loadProject(req, reply) {
  await requireUser(req, reply);
  if (reply.sent) return reply;
  const { project, role } = findProject(req.user, req.params.pid);
  req.project = project;
  req.projectRole = role;
}

// Propriétaire d'un projet perso, admin de l'org, ou administrateur du serveur
export function canDeleteProject(user, project, role) {
  if (user?.isAdmin) return true;
  if (role === 'owner') return project.orgId == null;
  return role === 'org-admin';
}
