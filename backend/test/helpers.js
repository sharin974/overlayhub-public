// Outils de test : environnement isolé (dossier de données temporaire) puis import de l'application.
// Chaque fichier de test tourne dans son propre processus (node --test) : base SQLite neuve à chaque fois.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ADMIN_PASSWORD = 'mot-de-passe-de-test-tres-long';

export function prepareEnv(extra = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlayhub-test-'));
  Object.assign(process.env, {
    DATA_DIR: dataDir,
    ADMIN_PASSWORD,
    OVERLAYS_DIR: path.resolve(import.meta.dirname, '../../overlays'),
    ...extra,
  });
  return dataDir;
}

// Construit l'application (après prepareEnv) ; logger coupé pour des sorties de test lisibles
export async function makeApp() {
  const { buildApp } = await import('../src/app.js');
  const app = await buildApp({ logger: false });
  await app.ready();
  return app;
}

export async function loginToken(app, username = 'admin', password = ADMIN_PASSWORD, ip = '10.0.0.1') {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, remoteAddress: ip });
  return res.json().token;
}

// Compte créé directement en base (après prepareEnv) ; renvoie son id
export async function insertUser({ username, password, displayName = username, isAdmin = false }) {
  const { db } = await import('../src/db/index.js');
  const { hashPassword } = await import('../src/passwords.js');
  return db.prepare('INSERT INTO users (username, display_name, password_hash, is_admin) VALUES (?, ?, ?, ?)')
    .run(username, displayName, await hashPassword(password), isAdmin ? 1 : 0).lastInsertRowid;
}

export const bearer = (token) => ({ authorization: `Bearer ${token}` });

// Compte créé par la route de l'administrateur ; renvoie { id, username, displayName, isAdmin, disabled }
export async function createUser(app, adminToken, { username, password, displayName = username }) {
  const res = await app.inject({ method: 'POST', url: '/api/admin/users', headers: bearer(adminToken), payload: { username, password, displayName } });
  if (res.statusCode !== 200) throw new Error(`Création du compte ${username} : ${res.statusCode} ${res.body}`);
  return res.json();
}

// Projet créé par la route du panel ; renvoie son format (id, publicKey, controlKey…)
export async function createProject(app, token, body = { name: 'Projet de test' }) {
  const res = await app.inject({ method: 'POST', url: '/api/projects', headers: bearer(token), payload: body });
  if (res.statusCode !== 200) throw new Error(`Création du projet : ${res.statusCode} ${res.body}`);
  return res.json();
}
