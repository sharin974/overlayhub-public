// Panel : identifiant + mot de passe -> jeton de session, conservé en base (seul son hachage)
//   expiration après config.sessionIdleMs sans activité, config.sessionMaxMs au plus, 20 sessions au plus par compte
// Companion : clé de contrôle du projet dans l'adresse (voir control.js)
// Échecs répétés au login : blocage temporaire par adresse IP
import crypto from 'node:crypto';
import { config } from './config.js';
import { db } from './db/index.js';
import { HttpError } from './errors.js';
import { verifyPassword } from './passwords.js';
import { createFailureLimiter } from './ratelimit.js';

const MAX_SESSIONS = 20;
const MINUTE = 60 * 1000;
const BAD_LOGIN = 'Identifiant ou mot de passe incorrect';
// Empreinte qui ne correspond à rien : un identifiant inconnu coûte le même temps de calcul
const NO_HASH = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`;

// Login : 5 échecs en 15 min => 15 min de blocage
const loginLimiter = createFailureLimiter({ max: 5, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE });

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const tokenOf = (req) => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');

const findByName = db.prepare('SELECT * FROM users WHERE username = ?'); // colonne COLLATE NOCASE
const findById = db.prepare('SELECT * FROM users WHERE id = ?');
const findSession = db.prepare(`
  SELECT s.created_at, s.last_seen, u.id, u.username, u.display_name, u.is_admin, u.disabled
  FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
const insertSession = db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)');
const touchSession = db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?');
const deleteSession = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
const deleteUserSessions = db.prepare('DELETE FROM sessions WHERE user_id = ?');
const deleteOtherSessions = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?');
// Plafond : les sessions les plus anciennes du compte sautent
const trimSessions = db.prepare(`
  DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (
    SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${MAX_SESSIONS})`);

const identity = (u) => ({ id: u.id, username: u.username, displayName: u.display_name, isAdmin: !!u.is_admin });
const publicUser = (u) => ({ ...identity(u), prefs: JSON.parse(u.prefs) });

// Réponse 429 d'un blocage (aussi pour les clés de contrôle)
export function tooMany(reply, ms) {
  return reply
    .code(429)
    .header('Retry-After', String(Math.ceil(ms / 1000)))
    .send({ error: `Trop de tentatives, réessayez dans ${Math.ceil(ms / MINUTE)} min` });
}

// Route POST /api/auth/login
export async function loginHandler(req, reply) {
  const wait = loginLimiter.blockedFor(req.ip);
  if (wait) return tooMany(reply, wait);
  // Essai compté avant le calcul (asynchrone) : des essais simultanés ne passent pas la limite
  loginLimiter.fail(req.ip);
  const { username, password } = req.body ?? {};
  const found = typeof username === 'string' ? findByName.get(username) : undefined;
  const ok = await verifyPassword(typeof password === 'string' ? password : '', found?.password_hash ?? NO_HASH);
  // Relu après le calcul : le compte a pu être désactivé entre-temps
  const user = ok && found ? findById.get(found.id) : undefined;
  if (!user || user.disabled || user.password_hash !== found.password_hash) {
    req.log.warn({ ip: req.ip }, 'Échec de connexion au panel');
    return reply.code(401).send({ error: BAD_LOGIN });
  }
  loginLimiter.reset(req.ip);
  const token = crypto.randomBytes(24).toString('hex');
  const now = Date.now();
  insertSession.run(hashToken(token), user.id, now, now);
  trimSessions.run(user.id, user.id);
  return { token, expiresInMs: config.sessionIdleMs, user: publicUser(user) };
}

// Route POST /api/auth/logout
export async function logoutHandler(req) {
  deleteSession.run(hashToken(tokenOf(req)));
  return { ok: true };
}

// Réponse de /api/me (après requireUser). En solo, elle porte edition: 'solo' pour que le panel masque
// ce qui ne s'applique pas (absent = complet) ; PATCH aussi, le panel remplaçant son compte par la réponse.
// aiBeta: true (AI_BETA) fait apparaître l'onglet Beta des projets.
// live: true (OVERLAYHUB_LIVE) affiche le bandeau de session d'essai.
export async function meHandler(req) {
  const user = publicUser(findById.get(req.user.id));
  return {
    ...user,
    ...(config.edition === 'solo' && { edition: config.edition }),
    ...(config.aiBeta && { aiBeta: true }),
    ...(config.live && { live: true }),
  };
}

// Version solo : ni comptes, ni organisations, ni transfert
export function refuseInSolo() {
  if (config.edition === 'solo') throw new HttpError(403, 'Indisponible en version solo');
}

// Coupe toutes les sessions d'un compte (désactivation, changement de mot de passe)
export function revokeSessions(userId) {
  deleteUserSessions.run(userId);
}

// Coupe les autres sessions du compte connecté (changement de son propre mot de passe)
export function revokeOtherSessions(req) {
  deleteOtherSessions.run(req.user.id, hashToken(tokenOf(req)));
}

// Pose req.user ; renvoie le message d'erreur sinon. touch : repousse l'expiration d'inactivité
function authenticate(req, { touch = true } = {}) {
  const hash = hashToken(tokenOf(req));
  const s = findSession.get(hash);
  if (!s) return 'Non connecté';
  const now = Date.now();
  if (now - s.last_seen > config.sessionIdleMs || now - s.created_at > config.sessionMaxMs) {
    deleteSession.run(hash);
    return 'Session expirée, reconnectez-vous';
  }
  if (s.disabled) {
    deleteSession.run(hash);
    return 'Non connecté';
  }
  if (touch) touchSession.run(now, hash);
  req.user = identity(s);
}

// Contrôles d'accès ; les variantes NoTouch (tableau d'état, interrogé toutes les 5 s) ne prolongent
// pas la session
const userGuard = (options) => async function (req, reply) {
  const error = authenticate(req, options);
  if (error) return reply.code(401).send({ error });
};

const serverAdminGuard = (options) => async function (req, reply) {
  const error = authenticate(req, options);
  if (error) return reply.code(401).send({ error });
  if (!req.user.isAdmin) return reply.code(403).send({ error: 'Réservé à l\'administrateur du serveur' });
};

export const requireUser = userGuard();
export const requireServerAdmin = serverAdminGuard();
export const requireUserNoTouch = userGuard({ touch: false });
export const requireServerAdminNoTouch = serverAdminGuard({ touch: false });
