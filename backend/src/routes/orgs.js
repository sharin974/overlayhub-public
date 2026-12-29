// Organisations et membres. Rôles : admin et member. Une organisation garde toujours au moins un admin.
// Une org dont on n'est pas membre répond 404 (son existence n'est pas révélée), sauf à
// l'administrateur du serveur. createOrg sert aussi à cli.js
import { db } from '../db/index.js';
import { HttpError } from '../errors.js';
import { refuseInSolo, requireServerAdmin, requireUser } from '../auth.js';
import { findUser, findUserByName } from './users.js';

const ROLES = ['admin', 'member'];
const MAX_NAME = 100;

const orgById = db.prepare('SELECT id, name FROM orgs WHERE id = ?');
const insertOrg = db.prepare('INSERT INTO orgs (name) VALUES (?)');
const renameOrg = db.prepare('UPDATE orgs SET name = ? WHERE id = ?');
const allOrgs = db.prepare(`
  SELECT o.id, o.name, m.role FROM orgs o
  LEFT JOIN org_members m ON m.org_id = o.id AND m.user_id = ? ORDER BY o.name`);
const myOrgs = db.prepare(`
  SELECT o.id, o.name, m.role FROM orgs o
  JOIN org_members m ON m.org_id = o.id AND m.user_id = ? ORDER BY o.name`);
const members = db.prepare(`
  SELECT u.id, u.username, u.display_name AS displayName, m.role
  FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY u.username`);
const roleOf = db.prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?').pluck();
const adminCount = db.prepare("SELECT COUNT(*) FROM org_members WHERE org_id = ? AND role = 'admin'").pluck();
const setRole = db.prepare(`
  INSERT INTO org_members (org_id, user_id, role) VALUES (?, ?, ?)
  ON CONFLICT (org_id, user_id) DO UPDATE SET role = excluded.role`);
const removeMember = db.prepare('DELETE FROM org_members WHERE org_id = ? AND user_id = ?');

function cleanName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > MAX_NAME) throw new HttpError(400, `Nom d'organisation invalide (1 à ${MAX_NAME} caractères)`);
  return name;
}

// Exécute une écriture du nom ; la contrainte UNIQUE (insensible à la casse) signale le doublon
function writeName(statement, ...args) {
  try {
    return statement.run(...args);
  } catch (err) {
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, 'Nom d\'organisation déjà pris');
    throw err;
  }
}

export const createOrg = db.transaction((name, adminUserId) => {
  const clean = cleanName(name);
  const admin = findUser(adminUserId);
  const id = writeName(insertOrg, clean).lastInsertRowid;
  setRole.run(id, admin.id, 'admin');
  return { id, name: clean };
});

// Org visible par l'utilisateur (membre, ou administrateur du serveur) ; manage : admin de l'org exigé
function loadOrg(req, { manage = false } = {}) {
  const { oid } = req.params;
  const org = /^\d+$/.test(oid) ? orgById.get(Number(oid)) : undefined;
  const role = org && roleOf.get(org.id, req.user.id);
  if (!org || (!role && !req.user.isAdmin)) throw new HttpError(404, 'Organisation introuvable');
  if (manage && role !== 'admin' && !req.user.isAdmin) {
    throw new HttpError(403, 'Réservé aux admins de l\'organisation');
  }
  return org;
}

// Refuse de retirer ou de rétrograder le seul admin
function keepOneAdmin(orgId, userId) {
  if (roleOf.get(orgId, userId) === 'admin' && adminCount.get(orgId) === 1) {
    throw new HttpError(409, 'Une organisation garde au moins un admin');
  }
}

export async function orgRoutes(app) {
  const logged = { preHandler: requireUser };

  app.post('/api/admin/orgs', { preHandler: requireServerAdmin }, async (req) => {
    refuseInSolo();
    const { name, adminUserId } = req.body ?? {};
    return createOrg(name, adminUserId);
  });

  app.get('/api/orgs', logged, async (req) => (req.user.isAdmin ? allOrgs : myOrgs).all(req.user.id));

  app.patch('/api/orgs/:oid', logged, async (req) => {
    const { id } = loadOrg(req, { manage: true });
    const name = cleanName(req.body?.name);
    writeName(renameOrg, name, id);
    return { id, name };
  });

  app.get('/api/orgs/:oid/members', logged, async (req) => members.all(loadOrg(req).id));

  // Ajout d'un compte d'après son identifiant ; le rôle d'un membre se change par PUT …/members/:uid
  app.post('/api/orgs/:oid/members', logged, async (req) => {
    refuseInSolo();
    const org = loadOrg(req, { manage: true });
    const { username, role } = req.body ?? {};
    if (!ROLES.includes(role)) throw new HttpError(400, 'Rôle invalide (admin ou member)');
    const user = findUserByName(username);
    if (user.disabled) throw new HttpError(400, 'Compte désactivé');
    if (roleOf.get(org.id, user.id)) throw new HttpError(409, 'Déjà membre de l\'organisation');
    setRole.run(org.id, user.id, role);
    return { id: user.id, username: user.username, displayName: user.display_name, role };
  });

  app.put('/api/orgs/:oid/members/:uid', logged, async (req) => {
    const org = loadOrg(req, { manage: true });
    const role = req.body?.role;
    if (!ROLES.includes(role)) throw new HttpError(400, 'Rôle invalide (admin ou member)');
    const user = findUser(req.params.uid);
    if (role !== 'admin') keepOneAdmin(org.id, user.id);
    setRole.run(org.id, user.id, role);
    return { ok: true };
  });

  app.delete('/api/orgs/:oid/members/:uid', logged, async (req) => {
    const org = loadOrg(req, { manage: true });
    const uid = /^\d+$/.test(req.params.uid) ? Number(req.params.uid) : 0;
    if (!roleOf.get(org.id, uid)) throw new HttpError(404, 'Membre introuvable');
    keepOneAdmin(org.id, uid);
    removeMember.run(org.id, uid);
    return { ok: true };
  });
}
