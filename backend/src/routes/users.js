// Comptes : son propre compte (/api/me) et gestion par l'administrateur du serveur (/api/admin/users)
// Les fonctions de création et de mot de passe servent aussi à cli.js
import { db } from '../db/index.js';
import { HttpError } from '../errors.js';
import { USERNAME_RE, USERNAME_RULE } from '../usernames.js';
import { checkPasswordRules, hashPassword, verifyPassword } from '../passwords.js';
import { config } from '../config.js';
import { deleteKey, listKeys, saveKey } from '../ai/keys.js';
import { meHandler, refuseInSolo, requireServerAdmin, requireUser, revokeOtherSessions, revokeSessions } from '../auth.js';

const THEMES = ['system', 'day', 'night'];
const MAX_NAME = 100;
const MAX_PREFS_BYTES = 2048;
const TAKEN = 'Identifiant déjà pris';

const userById = db.prepare('SELECT * FROM users WHERE id = ?');
const userByName = db.prepare('SELECT * FROM users WHERE username = ?'); // colonne COLLATE NOCASE
const allUsers = db.prepare('SELECT * FROM users ORDER BY username');
const insertUser = db.prepare('INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)');
const updateProfile = db.prepare('UPDATE users SET display_name = ?, prefs = ?, password_hash = ? WHERE id = ?');
const updateAccount = db.prepare('UPDATE users SET display_name = ?, password_hash = ?, disabled = ?, is_admin = ? WHERE id = ?');

const account = (u) => ({
  id: u.id, username: u.username, displayName: u.display_name, isAdmin: !!u.is_admin, disabled: !!u.disabled,
});

// Compte d'après son id (nombre ou texte venu de l'adresse) ou 404
export function findUser(id) {
  const user = /^\d+$/.test(String(id)) ? userById.get(Number(id)) : undefined;
  if (!user) throw new HttpError(404, 'Compte introuvable');
  return user;
}

export function findUserByName(username) {
  const user = userByName.get(String(username ?? ''));
  if (!user) throw new HttpError(404, 'Compte introuvable');
  return user;
}

function cleanDisplayName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > MAX_NAME) throw new HttpError(400, `Nom affiché invalide (1 à ${MAX_NAME} caractères)`);
  return name;
}

export async function createUser({ username, displayName, password } = {}) {
  const id = typeof username === 'string' ? username.toLowerCase() : '';
  if (!USERNAME_RE.test(id)) {
    throw new HttpError(400, `Identifiant invalide (${USERNAME_RULE})`);
  }
  const name = cleanDisplayName(displayName);
  checkPasswordRules(password);
  if (userByName.get(id)) throw new HttpError(409, TAKEN);
  const hash = await hashPassword(password);
  try {
    return account(userById.get(insertUser.run(id, name, hash).lastInsertRowid));
  } catch (err) {
    // Deux créations simultanées : la contrainte UNIQUE tranche
    if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, TAKEN);
    throw err;
  }
}

export async function newPasswordHash(password) {
  checkPasswordRules(password);
  return hashPassword(password);
}

// Préférences : fusion à un niveau avec celles déjà enregistrées
function mergePrefs(current, prefs) {
  if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) throw new HttpError(400, 'Préférences invalides');
  if ('theme' in prefs && !THEMES.includes(prefs.theme)) throw new HttpError(400, 'Thème invalide');
  const json = JSON.stringify({ ...JSON.parse(current), ...prefs });
  if (Buffer.byteLength(json) > MAX_PREFS_BYTES) throw new HttpError(400, 'Préférences trop volumineuses');
  return json;
}

async function updateMe(req) {
  const { displayName, prefs, password, currentPassword } = req.body ?? {};
  let hash;
  if (password !== undefined) {
    const { password_hash: stored } = findUser(req.user.id);
    if (typeof currentPassword !== 'string' || !(await verifyPassword(currentPassword, stored))) {
      throw new HttpError(400, 'Mot de passe actuel incorrect');
    }
    hash = await newPasswordHash(password);
  }
  // Relu après les calculs (asynchrones) ; tout est validé avant d'écrire
  const user = findUser(req.user.id);
  updateProfile.run(
    displayName === undefined ? user.display_name : cleanDisplayName(displayName),
    prefs === undefined ? user.prefs : mergePrefs(user.prefs, prefs),
    hash ?? user.password_hash,
    user.id,
  );
  if (hash) revokeOtherSessions(req);
  return meHandler(req);
}

async function updateUser(req) {
  const { id } = findUser(req.params.id);
  const { displayName, password, disabled, isAdmin } = req.body ?? {};
  for (const [key, value] of Object.entries({ disabled, isAdmin })) {
    if (value !== undefined && typeof value !== 'boolean') throw new HttpError(400, `Valeur invalide pour ${key}`);
  }
  if (id === req.user.id && disabled === true) throw new HttpError(400, 'Impossible de désactiver son propre compte');
  if (id === req.user.id && isAdmin === false) {
    throw new HttpError(400, 'Impossible de se retirer les droits d\'administrateur');
  }
  const hash = password === undefined ? undefined : await newPasswordHash(password);
  const user = findUser(id);
  updateAccount.run(
    displayName === undefined ? user.display_name : cleanDisplayName(displayName),
    hash ?? user.password_hash,
    Number(disabled ?? user.disabled),
    Number(isAdmin ?? user.is_admin),
    id,
  );
  if (hash || disabled) revokeSessions(id);
  return account(userById.get(id));
}

// Après requireUser : sans session, 401 comme les autres routes
async function aiEnabled() {
  if (!config.aiBeta) throw new HttpError(404, 'Fonction désactivée');
}

export async function userRoutes(app) {
  const logged = { preHandler: requireUser };
  const admin = { preHandler: requireServerAdmin };

  app.get('/api/me', logged, meHandler);
  app.patch('/api/me', logged, updateMe);

  const ai = { preHandler: [requireUser, aiEnabled] };
  app.get('/api/me/ai-keys', ai, async (req) => listKeys(req.user.id));
  app.put('/api/me/ai-keys/:provider', ai, async (req) => {
    saveKey(req.user.id, req.params.provider, req.body?.key);
    return listKeys(req.user.id);
  });
  app.delete('/api/me/ai-keys/:provider', ai, async (req) => {
    deleteKey(req.user.id, req.params.provider);
    return listKeys(req.user.id);
  });

  app.get('/api/admin/users', admin, async () => allUsers.all().map(account));
  app.post('/api/admin/users', admin, async (req) => {
    refuseInSolo();
    return createUser(req.body ?? {});
  });
  app.patch('/api/admin/users/:id', admin, updateUser);
}
