// Routes Exporter / Archiver / Archives, téléchargement par ticket, Importer et Restaurer
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { prepareEnv, makeApp, loginToken, createUser, createProject, bearer } from './helpers.js';

const dataDir = prepareEnv();
const app = await makeApp();
const { db } = await import('../src/db/index.js');
const store = await import('../src/ohub/store.js');
const { readOhub, writeOhub } = await import('../src/ohub/zip.js');
const { config } = await import('../src/config.js');
after(() => app.close());

const PASSWORD = 'mot-de-passe-solide';
const admin = await loginToken(app);
const call = (token, method, url, payload) => app.inject({ method, url, headers: token ? bearer(token) : {}, payload });

const users = {};
const tokens = {};
let ip = 1;
for (const name of ['alice', 'chef', 'membre', 'autre']) {
  users[name] = await createUser(app, admin, { username: name, password: PASSWORD });
  tokens[name] = await loginToken(app, name, PASSWORD, `10.7.0.${ip++}`);
}
const org = (await call(admin, 'POST', '/api/admin/orgs', { name: 'Asso', adminUserId: users.chef.id })).json();
await call(tokens.chef, 'POST', `/api/orgs/${org.id}/members`, { username: 'membre', role: 'member' });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4000, 7)]);
const DAY = 24 * 3600 * 1000;
const archivesDir = path.join(dataDir, 'archives');
const exportsDir = path.join(dataDir, 'exports');
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);

afterEach(() => {
  config.edition = 'complet';
  config.maxImportMb = 2048;
  store.clock.now = Date.now;
  store.disk.free = store.realFree;
});

async function project(token, name, extra = {}) {
  const p = await createProject(app, token, { name, ...extra });
  const rel = `${p.id}/logo-${p.id}.png`;
  fs.mkdirSync(path.join(dataDir, 'media', String(p.id)), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'media', rel), PNG);
  db.prepare("INSERT INTO media (event_id, kind, filename, original_name, mime, size) VALUES (?, 'image', ?, 'logo.png', 'image/png', ?)")
    .run(p.id, rel, PNG.length);
  return p;
}

const projectExists = (id) => !!db.prepare('SELECT 1 FROM events WHERE id = ?').get(id);
const exportOf = (token, p, body = {}) => call(token, 'POST', `/api/projects/${p.id}/export`, body);
const archiveOf = (token, p) => call(token, 'POST', `/api/projects/${p.id}/archive`);
const download = (ticket) => app.inject({ method: 'GET', url: `/api/download/${ticket}` });
const archives = async (token) => (await call(token, 'GET', '/api/archives')).json();

// Attend une suppression faite à la fermeture du flux, après la réponse
async function eventually(check) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check());
}

// Serveur réellement à l'écoute (envoi interrompu, WebSocket), une seule fois
let listening = null;
const appBase = () => (listening ??= app.listen({ port: 0, host: '127.0.0.1' }));

// Relit un téléchargement comme le ferait l'import
async function parse(body) {
  const file = path.join(dataDir, 'relu.ohub');
  fs.writeFileSync(file, body);
  const parsed = await readOhub(file, { maxTotalBytes: 1e9, maxEntries: 100 });
  fs.rmSync(file);
  return parsed;
}

test('export : ticket à usage unique, fichier .ohub, clés seulement sur demande', async () => {
  const p = await project(tokens.alice, 'Gala « d\'été » (1)');
  assert.deepEqual(list(exportsDir), []);
  const res = await exportOf(tokens.alice, p);
  assert.equal(res.statusCode, 200, res.body);
  const { ticket, missing } = res.json();
  assert.deepEqual(missing, []);
  assert.ok(ticket.length >= 32);
  assert.equal(list(exportsDir).length, 1);

  // Une requête HEAD ne consomme pas le ticket
  await app.inject({ method: 'HEAD', url: `/api/download/${ticket}` });
  const dl = await download(ticket);
  assert.equal(dl.statusCode, 200);
  assert.match(dl.headers['content-disposition'], /^attachment; filename="[A-Za-z0-9 _.-]+\.ohub"; filename\*=UTF-8''[A-Za-z0-9%_.!~-]+\.ohub$/);
  assert.equal(Number(dl.headers['content-length']), dl.rawPayload.length);
  assert.equal(dl.headers['cache-control'], 'no-store');
  const parsed = await parse(dl.rawPayload);
  assert.equal(parsed.manifest.project.name, p.name);
  assert.equal(parsed.medias.size, 1);
  assert.equal(parsed.project.controlKey, undefined);
  await eventually(() => list(exportsDir).length === 0);

  const again = await download(ticket);
  assert.equal(again.statusCode, 404);
  assert.ok(again.json().error);
  assert.ok(projectExists(p.id));

  const kept = (await exportOf(tokens.alice, p, { keepKeys: true })).json();
  assert.equal((await parse((await download(kept.ticket)).rawPayload)).project.controlKey, p.controlKey);
});

test('export : média absent du disque signalé ; droits', async () => {
  const p = await project(tokens.chef, 'Projet d\'asso', { orgId: org.id });
  assert.equal((await exportOf(tokens.membre, p)).statusCode, 200);
  assert.equal((await exportOf(tokens.autre, p)).statusCode, 404);
  assert.equal((await exportOf(admin, p)).statusCode, 404);
  assert.equal((await call(null, 'POST', `/api/projects/${p.id}/export`)).statusCode, 401);
  fs.rmSync(path.join(dataDir, 'media', `${p.id}/logo-${p.id}.png`));
  assert.deepEqual((await exportOf(tokens.membre, p)).json().missing, ['logo.png']);
});

test('ticket expiré : refusé, fichier temporaire supprimé', async () => {
  const p = await project(tokens.alice, 'Expiration');
  const before = list(exportsDir);
  const { ticket } = (await exportOf(tokens.alice, p)).json();
  const [file] = list(exportsDir).filter((f) => !before.includes(f));
  const later = Date.now() + 61 * 1000;
  store.clock.now = () => later;
  assert.equal((await download(ticket)).statusCode, 404);
  assert.ok(!list(exportsDir).includes(file));
});

test('archiver : refusé au simple membre, permis à l\'admin d\'org ; le projet est retiré, l\'archive listée', async () => {
  const p = await project(tokens.chef, 'Festival', { orgId: org.id });
  const refused = await archiveOf(tokens.membre, p);
  assert.equal(refused.statusCode, 403);
  assert.ok(projectExists(p.id));

  const res = await archiveOf(tokens.chef, p);
  assert.equal(res.statusCode, 200, res.body);
  const { archiveId, ticket, missing } = res.json();
  assert.deepEqual(missing, []);
  assert.ok(!projectExists(p.id));
  assert.ok(!fs.existsSync(path.join(dataDir, 'media', String(p.id))));

  const parsed = await parse((await download(ticket)).rawPayload);
  assert.equal(parsed.project.controlKey, p.controlKey);
  assert.equal(parsed.project.publicKey, p.publicKey);
  // L'archive reste après le téléchargement
  assert.ok(fs.existsSync(path.join(archivesDir, `${archiveId}.ohub`)));

  const [entry] = (await archives(tokens.chef)).filter((a) => a.id === archiveId);
  assert.equal(entry.name, 'Festival');
  assert.deepEqual(entry.space, { kind: 'org', id: org.id, name: 'Asso' });
  assert.equal(entry.daysLeft, 30);
  assert.equal(entry.canDownload, true);
  assert.ok(entry.size > 0);
  assert.ok(entry.createdAt && entry.expiresAt);
  assert.ok(!JSON.stringify(entry).includes(p.controlKey));

  for (const who of ['membre', 'alice', 'autre']) {
    assert.ok(!(await archives(tokens[who])).some((a) => a.id === archiveId), who);
    assert.equal((await call(tokens[who], 'POST', `/api/archives/${archiveId}/ticket`)).statusCode, 404, who);
    assert.equal((await call(tokens[who], 'DELETE', `/api/archives/${archiveId}`)).statusCode, 404, who);
  }

  // Administrateur du serveur : voit et supprime, sans télécharger
  const [seen] = (await archives(admin)).filter((a) => a.id === archiveId);
  assert.equal(seen.canDownload, false);
  assert.equal((await call(admin, 'POST', `/api/archives/${archiveId}/ticket`)).statusCode, 403);

  const again = await call(tokens.chef, 'POST', `/api/archives/${archiveId}/ticket`);
  assert.equal(again.statusCode, 200);
  assert.equal((await download(again.json().ticket)).statusCode, 200);

  assert.equal((await call(admin, 'DELETE', `/api/archives/${archiveId}`)).statusCode, 200);
  assert.deepEqual(list(archivesDir).filter((f) => f.startsWith(archiveId)), []);
  assert.equal((await call(tokens.chef, 'POST', `/api/archives/${archiveId}/ticket`)).statusCode, 404);
});

test('archives : identifiant forgé refusé, sans session refusé', async () => {
  for (const id of ['..%2F..%2Fdb.sqlite', 'x', '00000000-0000-0000-0000-000000000000']) {
    assert.equal((await call(admin, 'DELETE', `/api/archives/${id}`)).statusCode, 404, id);
    assert.equal((await call(admin, 'POST', `/api/archives/${id}/ticket`)).statusCode, 404, id);
  }
  assert.equal((await call(null, 'GET', '/api/archives')).statusCode, 401);
  assert.equal((await download('inconnu')).statusCode, 404);
});

test('plus de 30 jours : archive invisible puis supprimée par le ménage', async () => {
  const p = await project(tokens.alice, 'Vieux');
  const { archiveId } = (await archiveOf(tokens.alice, p)).json();
  const at = (days) => { const t = Date.now() + days * DAY; store.clock.now = () => t; };
  const files = () => list(archivesDir).filter((f) => f.startsWith(archiveId));

  at(29);
  store.cleanup();
  assert.equal(files().length, 2);
  // La session n'est pas concernée par l'horloge des archives
  assert.equal((await archives(tokens.alice)).find((a) => a.id === archiveId).daysLeft, 1);
  at(31);
  assert.ok(!(await archives(tokens.alice)).some((a) => a.id === archiveId));
  assert.equal((await call(tokens.alice, 'POST', `/api/archives/${archiveId}/ticket`)).statusCode, 404);
  store.cleanup();
  assert.deepEqual(files(), []);
});

test('ménage pendant une opération : une archive expirée reste (restauration en cours)', async () => {
  const p = await project(tokens.alice, 'En cours');
  const { archiveId } = (await archiveOf(tokens.alice, p)).json();
  const files = () => list(archivesDir).filter((f) => f.startsWith(archiveId));
  const later = Date.now() + 31 * DAY;
  store.clock.now = () => later;
  await store.withLock(async () => store.cleanup());
  assert.equal(files().length, 2);
  store.cleanup();
  assert.deepEqual(files(), []);
});

test('ménage : exports, imports et archives à moitié écrites supprimés ; le reste intact', () => {
  const importDir = path.join(dataDir, 'import-12345678-1234-1234-1234-123456789abc');
  fs.mkdirSync(importDir);
  fs.writeFileSync(path.join(importDir, '0'), 'x');
  fs.mkdirSync(exportsDir, { recursive: true });
  fs.mkdirSync(archivesDir, { recursive: true });
  const id = '11111111-2222-3333-4444-555555555555';
  fs.writeFileSync(path.join(exportsDir, `${id}.ohub`), 'x');
  fs.writeFileSync(path.join(archivesDir, `${id}.ohub`), 'x'); // sans fiche : projet jamais retiré
  const corrupt = '99999999-2222-3333-4444-555555555555';
  fs.writeFileSync(path.join(archivesDir, `${corrupt}.ohub`), 'x');
  fs.writeFileSync(path.join(archivesDir, `${corrupt}.json`), '{abîmé'); // peut-être la seule copie : gardée

  store.cleanup();
  assert.ok(!fs.existsSync(importDir));
  assert.ok(!fs.existsSync(path.join(exportsDir, `${id}.ohub`)));
  assert.ok(!fs.existsSync(path.join(archivesDir, `${id}.ohub`)));
  assert.ok(fs.existsSync(path.join(archivesDir, `${corrupt}.ohub`)));
  fs.rmSync(path.join(archivesDir, `${corrupt}.ohub`));
  fs.rmSync(path.join(archivesDir, `${corrupt}.json`));
});

test('une opération à la fois : 409, puis le verrou est relâché', async () => {
  const p = await project(tokens.alice, 'Verrou');
  const [a, b] = await Promise.all([exportOf(tokens.alice, p), exportOf(tokens.alice, p)]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
  const busy = a.statusCode === 409 ? a : b;
  assert.equal(busy.json().error, 'Une autre archive est en cours, réessayez dans un instant');
  const ok = a.statusCode === 200 ? a : b;
  assert.equal((await parse((await download(ok.json().ticket)).rawPayload)).medias.size, 1);
  assert.equal((await exportOf(tokens.alice, p)).statusCode, 200);

  await assert.rejects(store.withLock(async () => { throw new Error('panne'); }), /panne/);
  assert.equal(store.busy(), false);
});

test('téléchargement interrompu : fichier temporaire supprimé, rien de bloqué', async () => {
  const p = await project(tokens.alice, 'Coupure');
  const big = path.join(dataDir, 'media', `${p.id}/logo-${p.id}.png`);
  fs.writeFileSync(big, Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)]));
  store.cleanup();
  const before = list(exportsDir);
  const { ticket } = (await exportOf(tokens.alice, p)).json();
  const [file] = list(exportsDir).filter((f) => !before.includes(f));
  assert.ok(fs.statSync(path.join(exportsDir, file)).size > 8 * 1024 * 1024);
  const base = await appBase();
  const abort = new AbortController();
  const res = await fetch(`${base}/api/download/${ticket}`, { signal: abort.signal });
  await res.body.getReader().read();
  abort.abort();
  await eventually(() => !list(exportsDir).includes(file));
  assert.equal(store.busy(), false);
});

test('espace insuffisant : refus avec la place manquante, le projet reste', async () => {
  const p = await project(tokens.alice, 'Disque plein');
  store.cleanup();
  const before = list(archivesDir);
  store.disk.free = () => 100;
  for (const res of [await exportOf(tokens.alice, p), await archiveOf(tokens.alice, p)]) {
    assert.equal(res.statusCode, 409);
    assert.match(res.json().error, /Espace disque insuffisant : il manque [\d,]+ (Ko|Mo|Go)/);
  }
  assert.ok(projectExists(p.id));
  assert.deepEqual(list(archivesDir), before);
  assert.equal(store.busy(), false);
});

test('écriture impossible : message clair, projet conservé, aucun fichier partiel', async (t) => {
  const p = await project(tokens.alice, 'Panne');
  store.cleanup();
  const before = list(archivesDir);
  const create = fs.createWriteStream;
  t.mock.method(fs, 'createWriteStream', (file, options) => {
    const stream = create(file, options);
    stream._write = (chunk, encoding, cb) => cb(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'write' }));
    stream._writev = (chunks, cb) => cb(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC', syscall: 'write' }));
    return stream;
  });
  const res = await archiveOf(tokens.alice, p);
  assert.equal(res.statusCode, 500, res.body);
  assert.match(res.json().error, /projet est conservé/);
  assert.ok(projectExists(p.id));
  assert.deepEqual(list(archivesDir), before);
  assert.equal(store.busy(), false);
});

test('archive que l\'import refuserait : archivage refusé avec la raison, projet conservé', async () => {
  const p = await project(tokens.alice, 'Ancien média');
  fs.writeFileSync(path.join(dataDir, 'media', `${p.id}/logo-${p.id}.png`), 'pas une image');
  store.cleanup();
  const before = list(archivesDir);
  const res = await archiveOf(tokens.alice, p);
  assert.equal(res.statusCode, 422, res.body);
  assert.match(res.json().error, /média au format non accepté.*projet est conservé/);
  assert.ok(projectExists(p.id));
  assert.deepEqual(list(archivesDir), before);
  assert.deepEqual(fs.readdirSync(dataDir).filter((f) => f.startsWith('import-')), []);
});

test('projet modifié pendant l\'écriture : archivage refusé, projet conservé', async (t) => {
  const p = await project(tokens.alice, 'Course');
  store.cleanup();
  const before = list(archivesDir);
  const create = fs.createWriteStream;
  let done = false;
  t.mock.method(fs, 'createWriteStream', (file, options) => {
    if (!done && String(file).startsWith(archivesDir)) {
      done = true;
      db.prepare("INSERT INTO sponsors (event_id, name, position, active) VALUES (?, 'Arrivé en route', 0, 1)").run(p.id);
    }
    return create(file, options);
  });
  const res = await archiveOf(tokens.alice, p);
  assert.equal(res.statusCode, 409, res.body);
  assert.match(res.json().error, /modifié pendant l'archivage/);
  assert.ok(projectExists(p.id));
  assert.deepEqual(list(archivesDir), before);
});

test('journaux : le ticket est masqué', async () => {
  const p = await project(tokens.alice, 'Journal');
  const { ticket } = (await exportOf(tokens.alice, p)).json();
  const { buildApp } = await import('../src/app.js');
  let logs = '';
  const logged = await buildApp({ logger: { level: 'info', stream: { write: (line) => { logs += line; } } } });
  await logged.inject({ method: 'HEAD', url: `/api/download/${ticket}` });
  await logged.inject({ method: 'POST', url: `/api/download/${ticket}` });
  assert.equal((await logged.inject({ method: 'GET', url: `/api/download/${ticket}?x=1` })).statusCode, 200);
  await logged.close();
  assert.ok(logs.includes('/api/download/***'), logs);
  assert.ok(!logs.includes(ticket), logs);
});

// ---------- Importer et Restaurer ----------

const BOUNDARY = 'limite-de-test';
const field = (name, value) => Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
const filePart = (content, filename = 'projet.ohub') => Buffer.concat([
  Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
  content, Buffer.from('\r\n'),
]);
const form = (parts) => Buffer.concat([...parts, Buffer.from(`--${BOUNDARY}--\r\n`)]);
const contentType = `multipart/form-data; boundary=${BOUNDARY}`;

// fields : envoyés après le fichier (l'ordre ne doit pas compter)
const importOf = (token, content, fields = {}, filename) => app.inject({
  method: 'POST',
  url: '/api/import',
  headers: { ...(token ? bearer(token) : {}), 'content-type': contentType },
  payload: form([filePart(content, filename), ...Object.entries(fields).map(([k, v]) => field(k, v))]),
});
const restoreOf = (token, id, body) => call(token, 'POST', `/api/archives/${id}/restore`, body);

const rowOf = (id) => db.prepare('SELECT name, org_id, owner_user_id, public_key, control_key FROM events WHERE id = ?').get(id);
const projectCount = () => db.prepare('SELECT COUNT(*) FROM events').pluck().get();
const leftovers = () => list(dataDir).filter((f) => f.startsWith('import-'));
const mediaOf = (id) => db.prepare('SELECT filename FROM media WHERE event_id = ?').pluck().all(id);
const remove = (token, id) => call(token, 'DELETE', `/api/projects/${id}`);

async function ohubOf(token, p, body = {}) {
  const { ticket } = (await exportOf(token, p, body)).json();
  return (await download(ticket)).rawPayload;
}

test('import : dans le perso, adresses reprises si libres, sinon nouvelles', async () => {
  const p = await project(tokens.alice, 'Importé');
  const file = await ohubOf(tokens.alice, p, { keepKeys: true });

  const taken = await importOf(tokens.alice, file, { space: 'perso' });
  assert.equal(taken.statusCode, 200, taken.body);
  assert.equal(taken.json().keysChanged, true);
  assert.notEqual(rowOf(taken.json().id).control_key, p.controlKey);

  await remove(tokens.alice, p.id);
  const free = (await importOf(tokens.alice, file)).json(); // sans champ space : perso
  assert.equal(free.keysChanged, false);
  const row = rowOf(free.id);
  assert.equal(row.name, 'Importé');
  assert.equal(row.owner_user_id, users.alice.id);
  assert.equal(row.org_id, null);
  assert.equal(row.public_key, p.publicKey);
  assert.equal(row.control_key, p.controlKey);
  assert.equal(mediaOf(free.id).length, 1);
  assert.ok(fs.existsSync(path.join(dataDir, 'media', mediaOf(free.id)[0])));
  assert.deepEqual(leftovers(), []);
});

test('import : dans une org dont on est membre ; les autres espaces sont introuvables', async () => {
  const file = await ohubOf(tokens.alice, await project(tokens.alice, 'Pour l\'asso'));
  const res = await importOf(tokens.membre, file, { space: String(org.id) });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(rowOf(res.json().id).org_id, org.id);
  assert.equal(rowOf(res.json().id).owner_user_id, null);

  const count = projectCount();
  for (const [token, space] of [[tokens.autre, org.id], [admin, org.id], [tokens.alice, 999], [tokens.alice, 'abc']]) {
    const refused = await importOf(token, file, { space: String(space) });
    assert.equal(refused.statusCode, 404, String(space));
    assert.equal(refused.json().error, 'Organisation introuvable');
  }
  assert.equal((await importOf(null, file)).statusCode, 401);
  assert.equal(projectCount(), count);
  assert.deepEqual(leftovers(), []);
});

test('import : droit retiré pendant l\'import, rien n\'est créé', async () => {
  const file = await ohubOf(tokens.alice, await project(tokens.alice, 'Départ'));
  await call(tokens.chef, 'POST', `/api/orgs/${org.id}/members`, { username: 'autre', role: 'member' });
  const count = projectCount();
  // Second contrôle de place : l'archive est lue, le projet pas encore créé
  let calls = 0;
  store.disk.free = () => {
    if (++calls === 2) db.prepare('DELETE FROM org_members WHERE org_id = ? AND user_id = ?').run(org.id, users.autre.id);
    return 1e15;
  };
  const res = await importOf(tokens.autre, file, { space: String(org.id) });
  assert.equal(res.statusCode, 404, res.body);
  assert.equal(res.json().error, 'Organisation introuvable');
  assert.equal(calls, 2);
  assert.equal(projectCount(), count);
  assert.deepEqual(leftovers(), []);
});

test('import : au-delà de MAX_IMPORT_MB, 413 sans fichier restant', async () => {
  config.maxImportMb = 1;
  const res = await importOf(tokens.alice, Buffer.alloc(1024 * 1024 + 10, 1));
  assert.equal(res.statusCode, 413, res.body);
  assert.match(res.json().error, /trop lourd \(1 Mo max\)/);
  assert.deepEqual(leftovers(), []);
  assert.equal(store.busy(), false);
});

test('import : contenu refusé avec un message, rien ne reste', async () => {
  const count = projectCount();
  const newer = path.join(dataDir, 'recent.ohub');
  await writeOhub(fs.createWriteStream(newer), {
    manifest: { format: 2, project: { name: 'Futur', type: 'libre', style: 'mignon' } }, project: {}, medias: [],
  });
  const cases = [
    [await importOf(tokens.alice, fs.readFileSync(newer)), /plus récente.*mettez à jour/],
    [await importOf(tokens.alice, Buffer.from('pas une archive')), /Fichier \.ohub invalide/],
    [await importOf(tokens.alice, fs.readFileSync(newer), {}, 'projet.zip'), /Fichier \.ohub attendu/],
    [await app.inject({
      method: 'POST', url: '/api/import', headers: { ...bearer(tokens.alice), 'content-type': contentType },
      payload: form([field('space', 'perso')]),
    }), /Aucun fichier/],
    [await call(tokens.alice, 'POST', '/api/import', { space: 'perso' }), /Fichier attendu/],
    [await app.inject({
      method: 'POST', url: '/api/import', headers: { ...bearer(tokens.alice), 'content-type': contentType },
      payload: form([filePart(Buffer.from('a')), filePart(Buffer.from('b'))]),
    }), /Un seul fichier/],
  ];
  fs.rmSync(newer);
  for (const [res, message] of cases) {
    assert.ok([400, 413].includes(res.statusCode), res.body);
    assert.match(res.json().error, message);
  }
  assert.equal(projectCount(), count);
  assert.deepEqual(leftovers(), []);
});

test('import : une archive à la fois, espace disque contrôlé', async () => {
  const file = await ohubOf(tokens.alice, await project(tokens.alice, 'Occupé'));
  const count = projectCount();
  let release;
  const held = store.withLock(() => new Promise((r) => { release = r; }));
  const busy = await importOf(tokens.alice, file);
  assert.equal(busy.statusCode, 409);
  assert.match(busy.json().error, /Une autre archive est en cours/);
  release();
  await held;

  store.disk.free = () => 100;
  const full = await importOf(tokens.alice, file);
  assert.equal(full.statusCode, 409, full.body);
  assert.match(full.json().error, /Espace disque insuffisant : il manque/);
  assert.equal(projectCount(), count);
  assert.deepEqual(leftovers(), []);
  assert.equal(store.busy(), false);
});

test('import interrompu : verrou relâché, fichier temporaire supprimé', async () => {
  const base = new URL(await appBase());
  const socket = net.connect(Number(base.port), base.hostname);
  await new Promise((r) => socket.once('connect', r));
  socket.write(`POST /api/import HTTP/1.1\r\nHost: ${base.host}\r\nAuthorization: Bearer ${tokens.alice}\r\n`
    + `Content-Type: ${contentType}\r\nContent-Length: 5000000\r\n\r\n`);
  socket.write(filePart(Buffer.alloc(100000, 1)).subarray(0, 50000));
  await eventually(() => leftovers().length === 1);
  socket.destroy();
  await eventually(() => !store.busy() && leftovers().length === 0);
});

test('restaurer : dans l\'espace d\'origine, mêmes adresses, puis l\'archive est retirée', async () => {
  const p = await project(tokens.chef, 'Retour', { orgId: org.id });
  const { archiveId } = (await archiveOf(tokens.chef, p)).json();
  assert.equal((await restoreOf(tokens.membre, archiveId)).statusCode, 404);
  assert.equal((await restoreOf(admin, archiveId)).statusCode, 403);
  assert.equal((await restoreOf(null, archiveId)).statusCode, 401);

  const res = await restoreOf(tokens.chef, archiveId);
  assert.equal(res.statusCode, 200, res.body);
  const { id, keysChanged } = res.json();
  assert.equal(keysChanged, false);
  assert.equal(rowOf(id).org_id, org.id);
  assert.equal(rowOf(id).control_key, p.controlKey);
  assert.equal(mediaOf(id).length, 1);
  assert.deepEqual(list(archivesDir).filter((f) => f.startsWith(archiveId)), []);
  assert.equal((await restoreOf(tokens.chef, archiveId)).statusCode, 404);
});

test('restaurer : adresses prises entre-temps → nouvelles ; pas de plafond de taille', async () => {
  const p = await project(tokens.alice, 'Gros');
  const { archiveId } = (await archiveOf(tokens.alice, p)).json();
  const other = await project(tokens.alice, 'A pris la clé');
  db.prepare('UPDATE events SET public_key = ? WHERE id = ?').run(p.publicKey, other.id);
  config.maxImportMb = 0;
  const limit = config.maxUploadBytes;
  config.maxUploadBytes = 10;
  const res = await restoreOf(tokens.alice, archiveId);
  config.maxUploadBytes = limit;
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.json().keysChanged, true);
  assert.equal(rowOf(res.json().id).owner_user_id, users.alice.id);
  assert.equal(rowOf(res.json().id).control_key, p.controlKey);
});

test('restaurer : échec, l\'archive est gardée', async () => {
  const { archiveId } = (await archiveOf(tokens.alice, await project(tokens.alice, 'Abîmé'))).json();
  const file = path.join(archivesDir, `${archiveId}.ohub`);
  fs.writeFileSync(file, 'abîmé');
  const count = projectCount();
  const res = await restoreOf(tokens.alice, archiveId);
  assert.equal(res.statusCode, 400, res.body);
  assert.equal(projectCount(), count);
  assert.ok(fs.existsSync(file) && fs.existsSync(path.join(archivesDir, `${archiveId}.json`)));
  assert.equal(store.busy(), false);
  assert.deepEqual(leftovers(), []);
});

test('restaurer : organisation disparue → perso de l\'administrateur du serveur, seul à voir l\'archive', async () => {
  const gone = (await call(admin, 'POST', '/api/admin/orgs', { name: 'Éphémère', adminUserId: users.chef.id })).json();
  const p = await project(tokens.chef, 'Orphelin', { orgId: gone.id });
  const { archiveId } = (await archiveOf(tokens.chef, p)).json();
  db.prepare('DELETE FROM orgs WHERE id = ?').run(gone.id);
  assert.equal((await restoreOf(tokens.chef, archiveId)).statusCode, 404);
  const res = await restoreOf(admin, archiveId);
  assert.equal(res.statusCode, 200, res.body);
  const row = rowOf(res.json().id);
  assert.equal(row.org_id, null);
  assert.equal(row.owner_user_id, db.prepare("SELECT id FROM users WHERE username = 'admin'").pluck().get());
});

// ---------- Version solo (la base est vidée : à garder en fin de fichier) ----------

async function solo() {
  config.edition = 'complet';
  for (const { id } of db.prepare('SELECT id FROM events').all()) db.prepare('DELETE FROM events WHERE id = ?').run(id);
  const source = await project(admin, 'Venu d\'ailleurs');
  const file = await ohubOf(admin, source, { keepKeys: true });
  await remove(admin, source.id);
  config.edition = 'solo';
  return { source, file };
}

test('solo : sans projet, import simple ; avec un projet, confirmation puis remplacement', async () => {
  const { source, file } = await solo();
  const first = await importOf(admin, file);
  assert.equal(first.statusCode, 200, first.body);
  await remove(admin, first.json().id);

  const old = await project(admin, 'Actuel');
  const ask = await importOf(admin, file);
  assert.equal(ask.statusCode, 409, ask.body);
  assert.match(ask.json().error, /remplacera le projet « Actuel ».*[Cc]onfirmez/);
  assert.deepEqual(ask.json().replace, { id: old.id, name: 'Actuel' });
  assert.equal(projectCount(), 1);
  assert.ok(projectExists(old.id));

  const res = await importOf(admin, file, { replace: '1' });
  assert.equal(res.statusCode, 200, res.body);
  const { id, keysChanged } = res.json();
  assert.equal(keysChanged, false); // clés de l'ancien projet : les inputs vMix restent bons
  assert.equal(projectCount(), 1);
  assert.equal(rowOf(id).name, source.name);
  assert.equal(rowOf(id).public_key, old.publicKey);
  assert.equal(rowOf(id).control_key, old.controlKey);
  assert.ok(!fs.existsSync(path.join(dataDir, 'media', String(old.id))));
});

test('solo : les overlays du projet remplacé se reconnectent au lieu de s\'arrêter', async () => {
  const { file } = await solo();
  const old = await project(admin, 'En place');
  const ws = new WebSocket(`${(await appBase()).replace('http', 'ws')}/ws?p=${old.publicKey}`);
  const types = [];
  ws.onmessage = (e) => types.push(JSON.parse(e.data).type);
  const closed = new Promise((r) => { ws.onclose = r; });
  await eventually(() => types.includes('state:full'));
  assert.equal((await importOf(admin, file, { replace: '1' })).statusCode, 200);
  const { code } = await closed;
  assert.equal(code, 1012);
  assert.ok(!types.includes('project:deleted'));
});

test('solo : plusieurs projets → refus, import comme restauration', async () => {
  const { file } = await solo();
  const kept = await project(admin, 'Un');
  const { archiveId } = (await archiveOf(admin, kept)).json();
  config.edition = 'complet';
  await project(admin, 'Deux');
  await project(admin, 'Trois');
  config.edition = 'solo';
  for (const res of [await importOf(admin, file, { replace: '1' }), await restoreOf(admin, archiveId, { replace: 1 })]) {
    assert.equal(res.statusCode, 409, res.body);
    assert.equal(res.json().error, 'Version solo : gardez un seul projet avant d\'importer');
  }
  assert.equal(projectCount(), 2);
});

test('solo : restaurer demande aussi la confirmation', async () => {
  await solo();
  const p = await project(admin, 'Ancien');
  const { archiveId } = (await archiveOf(admin, p)).json();
  const current = await project(admin, 'Courant');
  const ask = await restoreOf(admin, archiveId);
  assert.equal(ask.statusCode, 409);
  assert.equal(ask.json().replace.id, current.id);
  const res = await restoreOf(admin, archiveId, { replace: 1 });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(projectCount(), 1);
  assert.equal(rowOf(res.json().id).control_key, current.controlKey);
});
