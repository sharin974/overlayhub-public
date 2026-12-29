import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createUser, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());

const PASSWORD = 'mot-de-passe-solide';
const admin = await loginToken(app);
const call = (token, method, url, payload) => app.inject({ method, url, headers: token ? bearer(token) : {}, payload });
const LAST_ADMIN = 'Une organisation garde au moins un admin';

const accounts = {};
for (const [i, name] of ['chef', 'membre', 'dehors'].entries()) {
  const user = await createUser(app, admin, { username: name, password: PASSWORD });
  accounts[name] = { id: user.id, token: await loginToken(app, name, PASSWORD, `10.2.0.${i + 1}`) };
}
const { chef, membre, dehors } = accounts;

const created = await call(admin, 'POST', '/api/admin/orgs', { name: ' Club ', adminUserId: chef.id });
const org = created.json();
const url = `/api/orgs/${org.id}`;
const member = (user) => `${url}/members/${user.id}`;

test('création d\'une org avec un premier admin', async () => {
  assert.equal(created.statusCode, 200);
  assert.deepEqual(org, { id: org.id, name: 'Club' });
  assert.deepEqual((await call(chef.token, 'GET', '/api/orgs')).json(), [{ ...org, role: 'admin' }]);
  // Administrateur du serveur : toutes les orgs, rôle null s'il n'est pas membre
  assert.deepEqual((await call(admin, 'GET', '/api/orgs')).json(), [{ ...org, role: null }]);
  assert.deepEqual((await call(dehors.token, 'GET', '/api/orgs')).json(), []);
});

test('création refusée : nom vide ou pris, compte inconnu, non administrateur du serveur', async () => {
  const add = (token, body) => call(token, 'POST', '/api/admin/orgs', body);
  assert.equal((await add(admin, { name: ' ', adminUserId: chef.id })).statusCode, 400);
  assert.equal((await add(admin, { name: 'CLUB', adminUserId: chef.id })).statusCode, 409);
  assert.equal((await add(admin, { name: 'Sans admin', adminUserId: 999999 })).statusCode, 404);
  assert.equal((await add(admin, { name: 'Sans admin' })).statusCode, 404);
  assert.equal((await add(chef.token, { name: 'Autre', adminUserId: chef.id })).statusCode, 403);
  assert.equal((await call(admin, 'GET', '/api/orgs')).json().length, 1);
});

test('un admin d\'org ajoute un membre, qui voit l\'org et ses membres', async () => {
  assert.equal((await call(chef.token, 'PUT', member(membre), { role: 'member' })).statusCode, 200);
  assert.deepEqual((await call(membre.token, 'GET', '/api/orgs')).json(), [{ ...org, role: 'member' }]);
  const res = await call(membre.token, 'GET', `${url}/members`);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), [
    { id: chef.id, username: 'chef', displayName: 'chef', role: 'admin' },
    { id: membre.id, username: 'membre', displayName: 'membre', role: 'member' },
  ]);
});

test('un membre simple ne peut ni ajouter, ni retirer, ni renommer', async () => {
  for (const res of [
    await call(membre.token, 'PUT', member(dehors), { role: 'member' }),
    await call(membre.token, 'DELETE', member(chef)),
    await call(membre.token, 'PATCH', url, { name: 'Pirate' }),
  ]) {
    assert.equal(res.statusCode, 403);
    assert.equal(res.json().error, 'Réservé aux admins de l\'organisation');
  }
});

test('un non-membre reçoit 404 sur toutes les routes de l\'org', async () => {
  for (const [method, target, body] of [
    ['GET', `${url}/members`], ['PUT', member(dehors), { role: 'admin' }], ['DELETE', member(chef)], ['PATCH', url, { name: 'Pirate' }],
    ['GET', '/api/orgs/999999/members'], ['GET', '/api/orgs/abc/members'],
  ]) {
    const res = await call(dehors.token, method, target, body);
    assert.equal(res.statusCode, 404, `${method} ${target}`);
    assert.equal(res.json().error, 'Organisation introuvable');
  }
  assert.equal((await call(admin, 'GET', '/api/orgs/999999/members')).statusCode, 404);
  assert.equal((await call(null, 'GET', `${url}/members`)).statusCode, 401);
});

test('le dernier admin ne peut être ni retiré ni rétrogradé', async () => {
  for (const res of [
    await call(chef.token, 'DELETE', member(chef)),
    await call(chef.token, 'PUT', member(chef), { role: 'member' }),
    await call(admin, 'DELETE', member(chef)),
  ]) {
    assert.equal(res.statusCode, 409);
    assert.equal(res.json().error, LAST_ADMIN);
  }
  assert.equal((await call(chef.token, 'PUT', member(chef), { role: 'admin' })).statusCode, 200);
});

test('rôle, compte et membre contrôlés', async () => {
  assert.equal((await call(chef.token, 'PUT', member(dehors), { role: 'owner' })).statusCode, 400);
  assert.equal((await call(chef.token, 'PUT', `${url}/members/999999`, { role: 'member' })).statusCode, 404);
  const res = await call(chef.token, 'DELETE', member(dehors));
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'Membre introuvable');
});

test('l\'administrateur du serveur gère une org dont il n\'est pas membre', async () => {
  assert.equal((await call(admin, 'PUT', member(dehors), { role: 'admin' })).statusCode, 200);
  assert.equal((await call(admin, 'DELETE', member(chef))).statusCode, 200);
  assert.equal((await call(chef.token, 'GET', `${url}/members`)).statusCode, 404);
  const res = await call(admin, 'PATCH', url, { name: 'Nouveau nom' });
  assert.deepEqual(res.json(), { id: org.id, name: 'Nouveau nom' });
  await call(admin, 'POST', '/api/admin/orgs', { name: 'Autre', adminUserId: chef.id });
  assert.equal((await call(admin, 'PATCH', url, { name: 'autre' })).statusCode, 409);
  assert.equal((await call(admin, 'PATCH', url, { name: '' })).statusCode, 400);
});

// Ajout par identifiant : org et comptes propres à ces tests, créés au premier besoin (pour ne pas
// fausser les listes d'orgs vérifiées plus haut)
let cache;
const troupeSetup = () => (cache ??= (async () => {
  const bob = await createUser(app, admin, { username: 'bob', password: PASSWORD });
  const ancien = await createUser(app, admin, { username: 'ancien', password: PASSWORD });
  await call(admin, 'PATCH', `/api/admin/users/${ancien.id}`, { disabled: true });
  const patron = await createUser(app, admin, { username: 'patron', password: PASSWORD });
  const patronToken = await loginToken(app, 'patron', PASSWORD, '10.2.0.10');
  const troupe = (await call(admin, 'POST', '/api/admin/orgs', { name: 'Troupe', adminUserId: patron.id })).json();
  const membersUrl = `/api/orgs/${troupe.id}/members`;
  const add = (token, username, role = 'member') => call(token, 'POST', membersUrl, { username, role });
  return { bob, patron, patronToken, membersUrl, add };
})());

test('ajout par identifiant : admin d\'org ajoute un compte, insensible à la casse', async () => {
  const { bob, patronToken, membersUrl, add } = await troupeSetup();
  const res = await add(patronToken, 'Bob');
  assert.equal(res.statusCode, 200, res.body);
  const expected = { id: bob.id, username: 'bob', displayName: 'bob', role: 'member' };
  assert.deepEqual(res.json(), expected);
  assert.deepEqual((await call(patronToken, 'GET', membersUrl)).json().find((m) => m.id === bob.id), expected);
});

test('ajout par identifiant : inconnu 404, déjà membre 409 sans changer le rôle, désactivé 400, rôle invalide 400', async () => {
  const { patron, patronToken, membersUrl, add } = await troupeSetup();
  const before = (await call(patronToken, 'GET', membersUrl)).json();
  for (const [username, role, status, error] of [
    ['personne', 'member', 404, 'Compte introuvable'],
    ['patron', 'member', 409, 'Déjà membre de l\'organisation'],
    ['ancien', 'member', 400, 'Compte désactivé'],
    ['dehors', 'owner', 400, 'Rôle invalide (admin ou member)'],
  ]) {
    const res = await add(patronToken, username, role);
    assert.equal(res.statusCode, status, username);
    assert.equal(res.json().error, error, username);
  }
  assert.deepEqual((await call(patronToken, 'GET', membersUrl)).json(), before);
  assert.equal(before.find((m) => m.id === patron.id).role, 'admin');
});

test('ajout par identifiant : simple membre 403, non-membre 404, administrateur du serveur autorisé', async () => {
  const { add } = await troupeSetup();
  const simple = await add(await loginToken(app, 'bob', PASSWORD, '10.2.0.11'), 'dehors');
  assert.equal(simple.statusCode, 403);
  assert.equal(simple.json().error, 'Réservé aux admins de l\'organisation');
  const outsider = await add(membre.token, 'dehors');
  assert.equal(outsider.statusCode, 404);
  assert.equal(outsider.json().error, 'Organisation introuvable');
  const res = await add(admin, 'dehors', 'admin');
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().role, 'admin');
});
