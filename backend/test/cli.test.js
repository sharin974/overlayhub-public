import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { prepareEnv, makeApp, loginToken, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const { db } = await import('../src/db/index.js');

const backendDir = path.resolve(import.meta.dirname, '..');
const cli = (args, input = '') => spawnSync(process.execPath, ['src/cli.js', ...args], {
  cwd: backendDir, env: { ...process.env }, input, encoding: 'utf8',
});
const succeeds = (args, input) => {
  const res = cli(args, input);
  assert.equal(res.status, 0, res.stderr);
  return res.stdout;
};
const fails = (args, message, input) => {
  const res = cli(args, input);
  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stderr, message);
  assert.doesNotMatch(res.stderr, /\n\s+at /); // pas de trace technique
};
let ip = 1;
const token = (username, password) => loginToken(app, username, password, `10.3.0.${ip++}`);
const me = (t) => app.inject({ method: 'GET', url: '/api/me', headers: bearer(t) });

test('user:add crée un compte utilisable', async () => {
  succeeds(['user:add', 'Jean', 'Jean', 'Payet'], 'motdepasse-solide\n');
  const t = await token('jean', 'motdepasse-solide');
  assert.equal((await me(t)).json().displayName, 'Jean Payet');
});

test('user:passwd change le mot de passe et coupe les sessions', async () => {
  succeeds(['user:add', 'oubli', 'Oubli'], 'motdepasse-solide\n');
  const t = await token('oubli', 'motdepasse-solide');
  succeeds(['user:passwd', 'OUBLI'], 'tout-nouveau-mot\r\n');
  assert.equal((await me(t)).statusCode, 401);
  assert.ok(await token('oubli', 'tout-nouveau-mot'));
});

test('user:admin donne les droits et réactive un compte bloqué', async () => {
  succeeds(['user:add', 'bloque', 'Bloqué'], 'motdepasse-solide\n');
  db.prepare("UPDATE users SET disabled = 1 WHERE username = 'bloque'").run();
  succeeds(['user:admin', 'bloque']);
  const t = await token('bloque', 'motdepasse-solide');
  assert.equal((await me(t)).json().isAdmin, true);
});

test('org:add crée l\'organisation avec son admin', () => {
  succeeds(['org:add', 'Handball Club', 'admin']);
  const row = db.prepare(`SELECT u.username, m.role FROM orgs o JOIN org_members m ON m.org_id = o.id
    JOIN users u ON u.id = m.user_id WHERE o.name = 'Handball Club'`).get();
  assert.deepEqual(row, { username: 'admin', role: 'admin' });
});

test('erreurs : message en français et code 1', () => {
  fails(['user:add', 'admin', 'Doublon'], /Identifiant déjà pris/, 'motdepasse-solide\n');
  fails(['user:add', 'court', 'Court'], /Mot de passe trop court/, 'court\n');
  fails(['user:add', 'vide', 'Vide'], /Mot de passe trop court/, '');
  fails(['user:passwd', 'personne'], /Compte introuvable/, 'motdepasse-solide\n');
  fails(['user:admin', 'personne'], /Compte introuvable/);
  fails(['org:add', 'Sans admin', 'personne'], /Compte introuvable/);
  fails(['org:add', 'Handball Club', 'admin'], /déjà pris/);
  fails(['user:add', 'seul'], /Usage/);
  fails(['nimporte'], /Usage/);
});
