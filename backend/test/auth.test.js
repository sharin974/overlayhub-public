import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { prepareEnv, makeApp, loginToken, insertUser, bearer, ADMIN_PASSWORD } from './helpers.js';

prepareEnv({ SESSION_HOURS: '2', SESSION_MAX_HOURS: '5', TRUST_PROXY: '2' });
// Horloge simulée partant de l'heure réelle : le processus du test « redémarrage » utilise la vraie
mock.timers.enable({ apis: ['Date'], now: Date.now() });
const app = await makeApp();
after(() => app.close());
const { db } = await import('../src/db/index.js');
const { buildApp } = await import('../src/app.js');
const { revokeSessions, requireServerAdmin } = await import('../src/auth.js');

const HOUR = 3600 * 1000;
const PASSWORD = 'un-autre-mot-de-passe';
const BAD_LOGIN = 'Identifiant ou mot de passe incorrect';

const me = (token) => app.inject({ method: 'GET', url: '/api/me', headers: bearer(token) });
const login = (username, password, ip = '10.0.0.1', headers = {}) =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password }, remoteAddress: ip, headers });
const token = (ip, username = 'admin', password = ADMIN_PASSWORD) => loginToken(app, username, password, ip);

test('connexion : jeton, durée et compte ; seul le hachage du jeton est stocké', async () => {
  const res = await login('admin', ADMIN_PASSWORD, '10.0.0.2');
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.match(body.token, /^[0-9a-f]{48}$/);
  assert.equal(body.expiresInMs, 2 * HOUR);
  const expected = { id: body.user.id, username: 'admin', displayName: 'admin', isAdmin: true, prefs: {} };
  assert.deepEqual(body.user, expected);
  assert.deepEqual((await me(body.token)).json(), expected);
  const hashes = db.prepare('SELECT token_hash FROM sessions').all().map((r) => r.token_hash);
  assert.ok(hashes.includes(crypto.createHash('sha256').update(body.token).digest('hex')));
  assert.ok(!hashes.includes(body.token));
});

test('sans jeton ou avec un jeton inconnu : « Non connecté »', async () => {
  for (const res of [await app.inject({ method: 'GET', url: '/api/me' }), await me('inconnu')]) {
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error, 'Non connecté');
  }
});

test('identifiant insensible à la casse', async () => {
  const res = await login('Admin', ADMIN_PASSWORD, '10.0.0.3');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().user.username, 'admin');
});

test('même erreur pour un identifiant inconnu, un mauvais mot de passe ou un corps incomplet', async () => {
  for (const [username, password] of [
    ['personne', ADMIN_PASSWORD],
    ['admin', 'mauvais'],
    [undefined, ADMIN_PASSWORD],
    [{ toString: 1 }, ADMIN_PASSWORD],
  ]) {
    const res = await login(username, password, '10.0.0.4');
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.json(), { error: BAD_LOGIN });
  }
});

test('session expirée après SESSION_HOURS sans activité', async () => {
  const t = await token('10.0.0.10');
  assert.equal((await me(t)).statusCode, 200);
  mock.timers.tick(HOUR); // activité : la session glisse
  assert.equal((await me(t)).statusCode, 200);
  mock.timers.tick(2 * HOUR + 60000); // > 2 h sans activité
  const res = await me(t);
  assert.equal(res.statusCode, 401);
  assert.match(res.json().error, /expirée/i);
});

test('session bornée dans le temps même avec activité (SESSION_MAX_HOURS)', async () => {
  const t = await token('10.0.0.11');
  for (let i = 0; i < 4; i++) {
    mock.timers.tick(HOUR);
    assert.equal((await me(t)).statusCode, 200);
  }
  mock.timers.tick(HOUR + 60000); // 5 h passées depuis la connexion
  const res = await me(t);
  assert.equal(res.statusCode, 401);
  assert.match(res.json().error, /expirée/i);
});

test('session conservée après un redémarrage de l\'api', async () => {
  const t = await token('10.0.0.12');
  // Autre processus sur le même DATA_DIR : rien ne survit en mémoire
  const script = `
    const { buildApp } = await import(${JSON.stringify(new URL('../src/app.js', import.meta.url).href)});
    const app = await buildApp({ logger: false });
    const res = await app.inject({ method: 'GET', url: '/api/me', headers: { authorization: 'Bearer ' + process.argv[1] } });
    process.stdout.write(String(res.statusCode));
    await app.close();`;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, t]);
  assert.equal(stdout, '200');
});

test('déconnexion : le jeton ne marche plus', async () => {
  const t = await token('10.0.0.13');
  await app.inject({ method: 'POST', url: '/api/auth/logout', headers: bearer(t) });
  assert.equal((await me(t)).statusCode, 401);
});

test('20 sessions au plus par utilisateur (les plus anciennes sautent)', async () => {
  await insertUser({ username: 'voisin', password: PASSWORD });
  const other = await token('10.0.0.14', 'voisin', PASSWORD);
  const first = await token('10.0.0.14');
  const second = await token('10.0.0.14');
  for (let i = 0; i < 19; i++) await token('10.0.0.14');
  assert.equal((await me(first)).statusCode, 401);
  assert.equal((await me(second)).statusCode, 200);
  assert.equal((await me(other)).statusCode, 200);
});

test('compte désactivé : ses sessions tombent, plus de connexion possible', async () => {
  const id = await insertUser({ username: 'parti', password: PASSWORD, displayName: 'Parti' });
  const t = await token('10.0.0.15', 'parti', PASSWORD);
  assert.equal((await me(t)).statusCode, 200);
  db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(id);
  revokeSessions(id);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(id).n, 0);
  assert.equal((await me(t)).statusCode, 401);
  const res = await login('parti', PASSWORD, '10.0.0.15');
  assert.equal(res.statusCode, 401);
  assert.equal(res.json().error, BAD_LOGIN);
});

test('compte désactivé sans révocation : le jeton est refusé quand même', async () => {
  const id = await insertUser({ username: 'suspendu', password: PASSWORD });
  const t = await token('10.0.0.16', 'suspendu', PASSWORD);
  db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(id);
  assert.equal((await me(t)).statusCode, 401);
});

test('requireServerAdmin : 401 sans session, 403 sans le droit, sinon passe', async (t) => {
  const other = await buildApp({ logger: false });
  t.after(() => other.close());
  other.get('/essai', { preHandler: requireServerAdmin }, async (req) => req.user);
  await insertUser({ username: 'simple', password: PASSWORD });
  const call = (jwt) => other.inject({ method: 'GET', url: '/essai', headers: jwt ? bearer(jwt) : {} });
  assert.equal((await call()).statusCode, 401);
  const refused = await call(await token('10.0.0.17', 'simple', PASSWORD));
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().error, 'Réservé à l\'administrateur du serveur');
  const ok = await call(await token('10.0.0.17'));
  assert.equal(ok.statusCode, 200);
  assert.deepEqual(Object.keys(ok.json()).sort(), ['displayName', 'id', 'isAdmin', 'username']);
});

test('login : 5 échecs par IP puis 429, même avec le bon mot de passe', async () => {
  const ip = '10.0.0.20';
  for (let i = 0; i < 5; i++) assert.equal((await login('admin', 'mauvais', ip)).statusCode, 401);
  const blocked = await login('admin', ADMIN_PASSWORD, ip);
  assert.equal(blocked.statusCode, 429);
  assert.ok(Number(blocked.headers['retry-after']) > 0);
  // Une autre IP n'est pas bloquée
  assert.ok(await token('10.0.0.21'));
  // Débloqué après 15 min
  mock.timers.tick(16 * 60000);
  assert.ok(await token(ip));
});

test('login : des essais simultanés ne contournent pas la limite', async () => {
  const results = await Promise.all(Array.from({ length: 12 }, () => login('admin', 'mauvais', '10.0.0.22')));
  assert.equal(results.filter((r) => r.statusCode === 401).length, 5);
  assert.equal(results.filter((r) => r.statusCode === 429).length, 7);
});

test('TRUST_PROXY=2 : le blocage compte l\'adresse du client transmise par les proxies', async () => {
  const via = (client) => ({ 'x-forwarded-for': `${client}, 10.0.0.2` });
  for (let i = 0; i < 5; i++) await login('admin', 'mauvais', '10.0.0.3', via('203.0.113.9'));
  assert.equal((await login('admin', ADMIN_PASSWORD, '10.0.0.3', via('203.0.113.9'))).statusCode, 429);
  // Même proxy, autre client : pas bloqué
  assert.equal((await login('admin', ADMIN_PASSWORD, '10.0.0.3', via('203.0.113.10'))).statusCode, 200);
});

test('GET /api/me : live seulement si OVERLAYHUB_LIVE', async () => {
  const { config } = await import('../src/config.js');
  const t = await token('10.0.0.90');
  assert.equal('live' in (await me(t)).json(), false);
  config.live = true;
  try {
    assert.equal((await me(t)).json().live, true);
  } finally {
    config.live = false;
  }
});
