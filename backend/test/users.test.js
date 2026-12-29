import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createUser, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());

const PASSWORD = 'mot-de-passe-solide';
const admin = await loginToken(app);
const call = (token, method, url, payload) => app.inject({ method, url, headers: token ? bearer(token) : {}, payload });
let ip = 1;
const token = (username, password = PASSWORD) => loginToken(app, username, password, `10.1.0.${ip++}`);
const me = (t) => call(t, 'GET', '/api/me');

test('un compte créé par l\'administrateur peut se connecter', async () => {
  const user = await createUser(app, admin, { username: 'Marie.L', password: PASSWORD, displayName: 'Marie' });
  assert.deepEqual(user, { id: user.id, username: 'marie.l', displayName: 'Marie', isAdmin: false, disabled: false });
  const t = await token('marie.l');
  assert.equal((await me(t)).json().displayName, 'Marie');
  const list = (await call(admin, 'GET', '/api/admin/users')).json();
  assert.deepEqual(list.map((u) => u.username), ['admin', 'marie.l']);
  assert.deepEqual(list[1], user);
});

test('un membre ordinaire reçoit 403 sur /api/admin/*, un anonyme 401', async () => {
  await createUser(app, admin, { username: 'simple', password: PASSWORD });
  const t = await token('simple');
  for (const [method, url] of [['GET', '/api/admin/users'], ['POST', '/api/admin/users'], ['PATCH', '/api/admin/users/1'], ['POST', '/api/admin/orgs']]) {
    assert.equal((await call(t, method, url, {})).statusCode, 403, `${method} ${url}`);
    assert.equal((await call(null, method, url, {})).statusCode, 401, `${method} ${url}`);
  }
});

test('doublon d\'identifiant : 409, quelle que soit la casse, même en simultané', async () => {
  const add = (username) => call(admin, 'POST', '/api/admin/users', { username, displayName: 'X', password: PASSWORD });
  await add('doublon');
  const res = await add('DOUBLON');
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error, 'Identifiant déjà pris');
  const both = await Promise.all([add('jumeau'), add('jumeau')]);
  assert.deepEqual(both.map((r) => r.statusCode).sort(), [200, 409]);
});

test('création refusée : identifiant, nom affiché ou mot de passe invalides', async () => {
  const base = { username: 'valide', displayName: 'Valide', password: PASSWORD };
  for (const bad of [{ username: 'ab' }, { username: 'a'.repeat(33) }, { username: 'avec espace' }, { username: 'été' }, { username: 12345 },
    { displayName: '  ' }, { displayName: undefined }, { displayName: 'x'.repeat(101) }, { password: 'court' }]) {
    const res = await call(admin, 'POST', '/api/admin/users', { ...base, ...bad });
    assert.equal(res.statusCode, 400, JSON.stringify(bad));
    assert.ok(res.json().error);
  }
});

test('PATCH /api/me : nom affiché et préférences fusionnées', async () => {
  await createUser(app, admin, { username: 'prefs', password: PASSWORD });
  const t = await token('prefs');
  let res = await call(t, 'PATCH', '/api/me', { displayName: ' Paul ', prefs: { theme: 'night' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().displayName, 'Paul');
  res = await call(t, 'PATCH', '/api/me', { prefs: { dense: true } });
  assert.deepEqual(res.json().prefs, { theme: 'night', dense: true });
  assert.deepEqual((await me(t)).json(), res.json());
});

test('PATCH /api/me : préférences refusées, rien n\'est modifié', async () => {
  await createUser(app, admin, { username: 'refus', password: PASSWORD });
  const t = await token('refus');
  for (const prefs of [{ theme: 'rose' }, { theme: null }, [], 'night', null]) {
    const res = await call(t, 'PATCH', '/api/me', { displayName: 'Autre', prefs });
    assert.equal(res.statusCode, 400, JSON.stringify(prefs));
  }
  const res = await call(t, 'PATCH', '/api/me', { prefs: { note: 'é'.repeat(1100) } });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'Préférences trop volumineuses');
  assert.equal((await me(t)).json().displayName, 'refus');
  assert.deepEqual((await me(t)).json().prefs, {});
});

test('changement de mot de passe : mot de passe actuel exigé, autres sessions coupées', async () => {
  await createUser(app, admin, { username: 'change', password: PASSWORD });
  const t = await token('change');
  const other = await token('change');
  for (const currentPassword of [undefined, 'pas-le-bon-mot']) {
    const res = await call(t, 'PATCH', '/api/me', { password: 'nouveau-mot-de-passe', currentPassword });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error, 'Mot de passe actuel incorrect');
  }
  assert.equal((await call(t, 'PATCH', '/api/me', { password: 'court', currentPassword: PASSWORD })).statusCode, 400);
  const res = await call(t, 'PATCH', '/api/me', { password: 'nouveau-mot-de-passe', currentPassword: PASSWORD });
  assert.equal(res.statusCode, 200);
  assert.equal((await me(t)).statusCode, 200);
  assert.equal((await me(other)).statusCode, 401);
  assert.equal(await token('change'), undefined);
  assert.ok(await token('change', 'nouveau-mot-de-passe'));
});

test('PATCH admin : mot de passe et désactivation coupent les sessions', async () => {
  const user = await createUser(app, admin, { username: 'cible', password: PASSWORD });
  const url = `/api/admin/users/${user.id}`;
  let t = await token('cible');
  assert.equal((await call(admin, 'PATCH', url, { password: 'remis-par-admin' })).statusCode, 200);
  assert.equal((await me(t)).statusCode, 401);
  t = await token('cible', 'remis-par-admin');
  const { db } = await import('../src/db/index.js');
  const sessions = () => db.prepare('SELECT COUNT(*) FROM sessions WHERE user_id = ?').pluck().get(user.id);
  assert.equal(sessions(), 1);
  const res = await call(admin, 'PATCH', url, { disabled: true, displayName: 'Cible' });
  assert.deepEqual(res.json(), { ...user, displayName: 'Cible', disabled: true });
  assert.equal(sessions(), 0); // supprimées, pas seulement refusées parce que le compte est désactivé
  assert.equal((await me(t)).statusCode, 401);
  assert.equal(await token('cible', 'remis-par-admin'), undefined);
  assert.equal((await call(admin, 'PATCH', url, { disabled: false, isAdmin: true })).json().isAdmin, true);
  assert.equal((await call(await token('cible', 'remis-par-admin'), 'GET', '/api/admin/users')).statusCode, 200);
});

test('PATCH admin : ni se désactiver ni se retirer les droits ; valeurs et compte contrôlés', async () => {
  const self = (await me(admin)).json();
  const url = `/api/admin/users/${self.id}`;
  for (const body of [{ disabled: true }, { isAdmin: false }, { disabled: 'oui' }, { isAdmin: 0 }]) {
    assert.equal((await call(admin, 'PATCH', url, body)).statusCode, 400, JSON.stringify(body));
  }
  assert.equal((await call(admin, 'PATCH', url, { disabled: false, isAdmin: true })).statusCode, 200);
  for (const id of ['999999', 'abc']) {
    const res = await call(admin, 'PATCH', `/api/admin/users/${id}`, { displayName: 'X' });
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error, 'Compte introuvable');
  }
});
