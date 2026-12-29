// Version solo (OVERLAYHUB_MODE=solo) : un compte, un projet, ni comptes ni organisations en plus
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject, bearer, ADMIN_PASSWORD } from './helpers.js';

prepareEnv({ OVERLAYHUB_MODE: 'solo' });
const app = await makeApp();
after(() => app.close());
const { config } = await import('../src/config.js');
const token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, payload, headers: bearer(token) });

const LIMITE = { error: 'Version solo : un seul projet. Supprimez-le pour en créer un autre.' };
const INDISPONIBLE = { error: 'Indisponible en version solo' };
let projet;

test('GET /api/me : edition solo, absente de la réponse de connexion', async () => {
  const me = await call('GET', '/api/me');
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().edition, 'solo');
  assert.equal(me.json().username, 'admin');
  // Le panel remplace son compte par la réponse de PATCH : l'édition doit y rester
  assert.equal((await call('PATCH', '/api/me', { displayName: 'Admin' })).json().edition, 'solo');
  const login = await app.inject({
    method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: ADMIN_PASSWORD }, remoteAddress: '10.0.0.2',
  });
  assert.equal('edition' in login.json().user, false);
});

test('premier projet créé, deuxième refusé 409 avec le message exact', async () => {
  projet = await createProject(app, token);
  const res = await call('POST', '/api/projects', { name: 'Deuxième' });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.json(), LIMITE);
});

test('duplication du projet unique : 409', async () => {
  const res = await call('POST', '/api/projects', { name: 'Copie', from: projet.id, copy: ['look'] });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.json(), LIMITE);
});

test('supprimer le projet puis en recréer un : 200', async () => {
  assert.equal((await call('DELETE', `/api/projects/${projet.id}`)).statusCode, 200);
  projet = await createProject(app, token, { name: 'Nouveau' });
});

test('compte, organisation, membre et transfert : 403 « Indisponible en version solo »', async () => {
  const routes = [
    ['/api/admin/users', { username: 'lea', password: 'mot-de-passe-de-lea', displayName: 'Léa' }],
    ['/api/admin/orgs', { name: 'Asso', adminUserId: 1 }],
    ['/api/orgs/1/members', { username: 'admin', role: 'member' }],
    [`/api/projects/${projet.id}/transfer`, { orgId: 1 }],
  ];
  for (const [url, payload] of routes) {
    const res = await call('POST', url, payload);
    assert.equal(res.statusCode, 403, url);
    assert.deepEqual(res.json(), INDISPONIBLE, url);
  }
  assert.equal((await call('GET', '/api/admin/users')).json().length, 1);
});

test('sans session : 401 avant le refus solo', async () => {
  const res = await app.inject({ method: 'POST', url: '/api/admin/users', payload: {} });
  assert.equal(res.statusCode, 401);
});

test('base déjà peuplée de 2 projets puis passage en solo : les deux restent lisibles, création 409', async () => {
  config.edition = 'complet';
  assert.equal('edition' in (await call('GET', '/api/me')).json(), false); // complet : réponse inchangée
  const second = await createProject(app, token, { name: 'Ancien' });
  config.edition = 'solo';
  for (const { id } of [projet, second]) {
    assert.equal((await call('GET', `/api/projects/${id}`)).statusCode, 200);
  }
  assert.equal((await call('GET', '/api/projects')).json().perso.length, 2);
  const res = await call('POST', '/api/projects', { name: 'Troisième' });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.json(), LIMITE);
});
