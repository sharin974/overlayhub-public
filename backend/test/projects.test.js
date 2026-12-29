import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareEnv, makeApp, loginToken, createUser, bearer } from './helpers.js';

const dataDir = prepareEnv();
const app = await makeApp();
const { db } = await import('../src/db/index.js');
after(() => app.close());

const PASSWORD = 'mot-de-passe-solide';
const KEY_RE = /^[A-Za-z0-9_-]{24}$/;
const PAGES = ['main', 'bug', 'live', 'lower', 'intro', 'pause', 'end'];
const admin = await loginToken(app);
const call = (token, method, url, payload) => app.inject({ method, url, headers: token ? bearer(token) : {}, payload });

const u = {};
for (const [i, name] of ['alice', 'bob', 'chef', 'membre'].entries()) {
  const user = await createUser(app, admin, { username: name, password: PASSWORD });
  u[name] = { id: user.id, token: await loginToken(app, name, PASSWORD, `10.3.0.${i + 1}`) };
}
const { alice, bob, chef, membre } = u;

const newOrg = async (name, adminUser, members = []) => {
  const org = (await call(admin, 'POST', '/api/admin/orgs', { name, adminUserId: adminUser.id })).json();
  for (const m of members) await call(adminUser.token, 'PUT', `/api/orgs/${org.id}/members/${m.id}`, { role: 'member' });
  return org;
};
const club = await newOrg('Club', chef, [alice, membre]);
const autre = await newOrg('Autre', bob, [alice]);
const solo = await newOrg('Solo', bob);

const create = (token, body) => call(token, 'POST', '/api/projects', body);
const list = async (token) => (await call(token, 'GET', '/api/projects')).json();

test('liste : espace perso vide et orgs dont on est membre, avec son rôle', async () => {
  const l = await list(alice.token);
  assert.deepEqual(l.perso, []);
  assert.deepEqual(l.orgs, [
    { id: autre.id, name: 'Autre', role: 'member', projects: [] },
    { id: club.id, name: 'Club', role: 'member', projects: [] },
  ]);
  assert.ok('disk' in l);
  assert.deepEqual((await list(chef.token)).orgs.map((o) => [o.name, o.role]), [['Club', 'admin']]);
  assert.equal((await call(null, 'GET', '/api/projects')).statusCode, 401);
});

test('création dans l\'espace perso : format complet, visible seulement de son propriétaire', async () => {
  const res = await create(alice.token, { name: ' Gala ' });
  assert.equal(res.statusCode, 200);
  const p = res.json();
  assert.equal(p.name, 'Gala');
  assert.equal(p.type, 'libre');
  assert.equal(p.style, 'classique');
  assert.deepEqual(p.space, { kind: 'perso' });
  assert.equal(p.live, 0);
  assert.ok(p.createdAt);
  assert.match(p.publicKey, KEY_RE);
  assert.match(p.controlKey, KEY_RE);
  assert.notEqual(p.publicKey, p.controlKey);
  assert.deepEqual(Object.keys(p.urls).sort(), [...PAGES].sort());
  for (const page of PAGES) assert.equal(p.urls[page], `/o/${p.publicKey}/${page}`);
  assert.deepEqual((await list(alice.token)).perso, [p]);
  assert.deepEqual((await list(bob.token)).perso, []);
  assert.deepEqual((await call(alice.token, 'GET', `/api/projects/${p.id}`)).json(), p);
});

test('création dans une org : réservée à ses membres, type et style contrôlés', async () => {
  const res = await create(alice.token, { name: 'Match', orgId: club.id, type: 'jeux-irl', style: 'gaming' });
  assert.equal(res.statusCode, 200);
  const p = res.json();
  assert.deepEqual(p.space, { kind: 'org', id: club.id, name: 'Club' });
  assert.equal(p.type, 'jeux-irl');
  assert.equal(p.style, 'gaming');
  // Visible de tous les membres de l'org, pas dans l'espace perso de la créatrice
  assert.deepEqual((await list(chef.token)).orgs[0].projects, [p]);
  assert.ok(!(await list(alice.token)).perso.some((x) => x.id === p.id));
  assert.equal((await create(bob.token, { name: 'Intrus', orgId: club.id })).statusCode, 404);
  assert.equal((await create(alice.token, { name: 'X', type: 'cirque' })).statusCode, 400);
  assert.equal((await create(alice.token, { name: 'X', style: 'baroque' })).statusCode, 400);
  assert.equal((await create(alice.token, { name: '  ' })).statusCode, 400);
});

test('duplication : même espace ou perso vers org acceptées, org vers perso ou autre org refusées', async () => {
  const src = (await create(alice.token, { name: 'Source' })).json();
  const patched = await call(alice.token, 'PATCH', `/api/projects/${src.id}`, { theme: { primary: '#112233' } });
  assert.equal(patched.statusCode, 200);
  db.prepare('INSERT INTO sponsors (event_id, name, position, active) VALUES (?, ?, 0, 1)').run(src.id, 'Partenaire');

  const perso = await create(alice.token, { name: 'Copie', from: src.id, copy: ['look', 'sponsors'] });
  assert.equal(perso.statusCode, 200);
  const copy = perso.json();
  assert.deepEqual(copy.space, { kind: 'perso' });
  assert.notEqual(copy.publicKey, src.publicKey);
  assert.equal(JSON.parse(db.prepare('SELECT config FROM events WHERE id = ?').get(copy.id).config).theme.primary, '#112233');
  assert.equal(db.prepare('SELECT COUNT(*) FROM sponsors WHERE event_id = ?').pluck().get(copy.id), 1);

  const toOrg = await create(alice.token, { name: 'Copie org', orgId: club.id, from: src.id, copy: ['look'] });
  assert.equal(toOrg.statusCode, 200);
  assert.deepEqual(toOrg.json().space, { kind: 'org', id: club.id, name: 'Club' });

  const orgSrc = toOrg.json();
  const sameOrg = await create(alice.token, { name: 'Copie même org', orgId: club.id, from: orgSrc.id });
  assert.equal(sameOrg.statusCode, 200);
  for (const body of [{ name: 'Vers perso', from: orgSrc.id }, { name: 'Vers autre org', orgId: autre.id, from: orgSrc.id }]) {
    const res = await create(alice.token, body);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.json().error, 'Duplication impossible vers cet espace');
  }
  // Source inaccessible : introuvable
  assert.equal((await create(bob.token, { name: 'Vol', from: src.id })).statusCode, 404);
});

test('PATCH : nom et thème contrôlés, projet d\'un autre introuvable', async () => {
  const p = (await create(alice.token, { name: 'Avant' })).json();
  const res = await call(alice.token, 'PATCH', `/api/projects/${p.id}`, { name: ' Après ', theme: { glow: 500 } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().name, 'Après');
  assert.equal(res.json().theme.glow, 100);
  assert.equal((await call(alice.token, 'PATCH', `/api/projects/${p.id}`, { theme: { primary: 'rouge' } })).statusCode, 400);
  assert.equal((await call(alice.token, 'PATCH', `/api/projects/${p.id}`, { theme: { font: 'a;b{}' } })).statusCode, 400);
  assert.equal((await call(alice.token, 'PATCH', `/api/projects/${p.id}`, { name: '' })).statusCode, 400);
  const other = await call(bob.token, 'PATCH', `/api/projects/${p.id}`, { name: 'Pirate' });
  assert.equal(other.statusCode, 404);
  assert.equal(other.json().error, 'Projet introuvable');
});

test('PATCH layers : liste contrôlée, dédoublonnée et ordonnée ; null revient au type ; la copie la garde', async () => {
  const p = (await create(alice.token, { name: 'Éléments', type: 'talkshow' })).json();
  const patch = (layers) => call(alice.token, 'PATCH', `/api/projects/${p.id}`, { layers });
  assert.deepEqual((await patch(['chat', 'lower', 'chat'])).json().layers, ['lower', 'chat']);
  for (const bad of [['inconnu'], 'lower', [1]]) assert.equal((await patch(bad)).statusCode, 400, JSON.stringify(bad));
  assert.deepEqual((await list(alice.token)).perso.find((x) => x.id === p.id).layers, ['lower', 'chat']);
  const copy = (await create(alice.token, { name: 'Éléments copie', from: p.id })).json();
  assert.deepEqual(copy.layers, ['lower', 'chat']);
  assert.deepEqual((await patch([])).json().layers, []);
  assert.deepEqual((await patch(null)).json().layers, p.layers);
  assert.equal(db.prepare('SELECT layers FROM events WHERE id = ?').pluck().get(p.id), null);
});

test('PATCH layers : un élément retiré quitte l\'antenne, son contenu reste', async () => {
  const p = (await create(alice.token, { name: 'Antenne', type: 'talkshow' })).json();
  const qid = db.prepare("INSERT INTO audience_questions (event_id, author, text, position) VALUES (?, 'Léa', 'Ça va ?', 0)")
    .run(p.id).lastInsertRowid;
  db.prepare("UPDATE assets SET visible = 1, config = json_set(config, '$.current', ?) WHERE event_id = ? AND key = 'audience'")
    .run(qid, p.id);
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${p.publicKey}`, {}, { onInit: (w) => w.on('message', (d) => messages.push(JSON.parse(d.toString()))) });
  const res = await call(alice.token, 'PATCH', `/api/projects/${p.id}`, { layers: p.layers.filter((k) => k !== 'audience') });
  assert.equal(res.statusCode, 200);
  await new Promise((r) => setTimeout(r, 20));
  ws.terminate();
  assert.equal(db.prepare("SELECT visible FROM assets WHERE event_id = ? AND key = 'audience'").pluck().get(p.id), 0);
  assert.ok(messages.some((m) => m.type === 'asset:update' && m.data.key === 'audience' && m.data.visible === false));
  assert.equal(db.prepare('SELECT COUNT(*) FROM audience_questions WHERE event_id = ?').pluck().get(p.id), 1);
});

test('PATCH layers : pas de relance automatique d\'un appel à l\'action retiré', async (t) => {
  const { startCta } = await import('../src/cta.js');
  const p = (await create(alice.token, { name: 'Relance', type: 'talkshow' })).json();
  db.prepare("UPDATE assets SET config = json_set(config, '$.every', 1, '$.twitch', 'chaine') WHERE event_id = ? AND key = 'cta'").run(p.id);
  const visible = () => db.prepare("SELECT visible FROM assets WHERE event_id = ? AND key = 'cta'").pluck().get(p.id);
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() });
  const stop = startCta();
  t.after(stop);
  t.mock.timers.tick(60000);
  assert.equal(visible(), 1, 'relance active tant que l\'élément est là');
  await call(alice.token, 'PATCH', `/api/projects/${p.id}`, { layers: [] });
  assert.equal(visible(), 0);
  t.mock.timers.tick(120000);
  assert.equal(visible(), 0);
});

test('transfert perso vers org : clés inchangées, l\'ancien propriétaire y accède en membre', async () => {
  const p = (await create(alice.token, { name: 'À transférer' })).json();
  assert.equal((await call(bob.token, 'POST', `/api/projects/${p.id}/transfer`, { orgId: autre.id })).statusCode, 404);
  assert.equal((await call(alice.token, 'POST', `/api/projects/${p.id}/transfer`, { orgId: solo.id })).statusCode, 404);
  const res = await call(alice.token, 'POST', `/api/projects/${p.id}/transfer`, { orgId: club.id });
  assert.equal(res.statusCode, 200);
  const t = res.json();
  assert.equal(t.publicKey, p.publicKey);
  assert.equal(t.controlKey, p.controlKey);
  assert.deepEqual(t.space, { kind: 'org', id: club.id, name: 'Club' });
  const l = await list(alice.token);
  assert.ok(!l.perso.some((x) => x.id === p.id));
  assert.ok(l.orgs.find((o) => o.id === club.id).projects.some((x) => x.id === p.id));
  assert.equal((await call(alice.token, 'GET', `/api/projects/${p.id}`)).statusCode, 200);
  assert.equal((await call(chef.token, 'GET', `/api/projects/${p.id}`)).json().publicKey, p.publicKey);
  // Un projet d'organisation ne se transfère pas
  const again = await call(alice.token, 'POST', `/api/projects/${p.id}/transfer`, { orgId: autre.id });
  assert.equal(again.statusCode, 400);
  assert.equal(again.json().error, 'Un projet d\'organisation ne peut pas être transféré');
});

test('suppression d\'un projet d\'org : refusée au membre simple, permise à l\'admin de l\'org', async () => {
  const p = (await create(membre.token, { name: 'À supprimer', orgId: club.id })).json();
  const refused = await call(membre.token, 'DELETE', `/api/projects/${p.id}`);
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().error, 'Suppression réservée au propriétaire ou aux admins de l\'organisation');
  assert.equal((await call(chef.token, 'DELETE', `/api/projects/${p.id}`)).statusCode, 200);
  assert.equal((await call(chef.token, 'GET', `/api/projects/${p.id}`)).statusCode, 404);
  // Projet perso : son propriétaire le supprime
  const mine = (await create(membre.token, { name: 'Perso' })).json();
  assert.equal((await call(membre.token, 'DELETE', `/api/projects/${mine.id}`)).statusCode, 200);
});

test('régénération de la clé de pilotage : nouvelle controlKey, publicKey inchangée', async () => {
  const p = (await create(alice.token, { name: 'Clés' })).json();
  const res = await call(alice.token, 'POST', `/api/projects/${p.id}/control-key`);
  assert.equal(res.statusCode, 200);
  assert.match(res.json().controlKey, KEY_RE);
  assert.notEqual(res.json().controlKey, p.controlKey);
  assert.equal(res.json().publicKey, p.publicKey);
  assert.equal((await call(bob.token, 'POST', `/api/projects/${p.id}/control-key`)).statusCode, 404);
});

test('administrateur du serveur : voit et supprime tous les projets sans pouvoir les ouvrir', async () => {
  const p = (await create(bob.token, { name: 'Projet de Bob' })).json();
  // Un média, pour vérifier que ses fichiers partent avec le projet
  const rel = `${p.id}/image.png`;
  fs.mkdirSync(path.join(dataDir, 'media', String(p.id)), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'media', rel), 'png');
  db.prepare("INSERT INTO media (event_id, kind, filename, original_name, mime, size) VALUES (?, 'image', ?, 'image.png', 'image/png', 3)").run(p.id, rel);

  const res = await call(admin, 'GET', '/api/admin/projects');
  assert.equal(res.statusCode, 200);
  const entry = res.json().find((x) => x.id === p.id);
  assert.deepEqual(entry, { id: p.id, name: 'Projet de Bob', space: { kind: 'perso' }, ownerUsername: 'bob', bytes: 3, files: 1 });
  assert.ok(!JSON.stringify(res.json()).includes(p.publicKey));
  assert.ok(!res.json().some((x) => 'publicKey' in x || 'controlKey' in x));
  assert.deepEqual(res.json().find((x) => x.space.kind === 'org').space.kind, 'org');
  assert.equal((await call(bob.token, 'GET', '/api/admin/projects')).statusCode, 403);

  for (const [method, url] of [['GET', `/api/projects/${p.id}`], ['PATCH', `/api/projects/${p.id}`], ['POST', `/api/projects/${p.id}/control-key`]]) {
    assert.equal((await call(admin, method, url, {})).statusCode, 404, `${method} ${url}`);
  }
  assert.equal((await call(admin, 'DELETE', `/api/projects/${p.id}`)).statusCode, 404);
  assert.equal((await call(bob.token, 'DELETE', `/api/admin/projects/${p.id}`)).statusCode, 403);

  assert.equal((await call(admin, 'DELETE', `/api/admin/projects/${p.id}`)).statusCode, 200);
  assert.ok(!(await list(bob.token)).perso.some((x) => x.id === p.id));
  assert.ok(!fs.existsSync(path.join(dataDir, 'media', rel)));
  assert.equal((await call(admin, 'DELETE', `/api/admin/projects/${p.id}`)).statusCode, 404);
});

test('membre retiré d\'une org : projets de l\'org introuvables pour lui, toujours là pour les autres', async () => {
  const p = (await create(membre.token, { name: 'Projet du membre', orgId: club.id })).json();
  assert.equal((await call(chef.token, 'DELETE', `/api/orgs/${club.id}/members/${membre.id}`)).statusCode, 200);
  assert.equal((await call(membre.token, 'GET', `/api/projects/${p.id}`)).statusCode, 404);
  assert.equal((await call(membre.token, 'PATCH', `/api/projects/${p.id}`, { name: 'X' })).statusCode, 404);
  assert.deepEqual((await list(membre.token)).orgs, []);
  assert.equal((await call(chef.token, 'GET', `/api/projects/${p.id}`)).statusCode, 200);
  assert.ok((await list(alice.token)).orgs.find((o) => o.id === club.id).projects.some((x) => x.id === p.id));
});
