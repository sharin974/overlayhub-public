// Sorties vMix nommées et perdues, dernier appel Companion, santé du projet et du téléphone
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createUser, createProject, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());
const { projectOutputs, checkClients, setClock } = await import('../src/ws/hub.js');
const { lastCompanionCall } = await import('../src/control.js');
const { db } = await import('../src/db/index.js');

let now = Date.now();
setClock(() => now);

const token = await loginToken(app);
const newProject = (name) => createProject(app, token, { name });
const wait = () => new Promise((r) => setTimeout(r, 30));
const received = []; // tous les messages WebSocket reçus par les tests

async function open(project, query = '&page=live', ip = '192.168.1.30', { pong = true } = {}) {
  const ws = await app.injectWS(`/ws?p=${project.publicKey}${query}`, 
    // Comme derrière nginx : la socket est celle du proxy, l'adresse du client dans X-Forwarded-For
    { headers: { 'x-forwarded-for': ip }, socket: { remoteAddress: '172.18.0.5' } },
    { onInit: (w) => {
      w.on('message', (d) => received.push(d.toString()));
      if (pong) w.on('ping', () => w.pong()); // le client injecté ne répond pas de lui-même
    } });
  await wait();
  return ws;
}
async function cut(ws) {
  ws.terminate();
  await wait();
}
// Tour du battement : les connexions vivantes répondent
async function beat() {
  checkClients();
  await wait();
}
const labels = (list) => list.map((o) => o.label);

test('sortie coupée : perdue après 5 s, sa jumelle reste connectée, retour = retirée', async () => {
  const p = await newProject('Jumelles');
  const a = await open(p);
  const b = await open(p);
  await beat();
  await cut(a);
  now += 4999;
  assert.deepEqual(projectOutputs(p.id).lost, []);
  now += 1;
  const { connected, lost } = projectOutputs(p.id);
  assert.deepEqual(labels(connected), ['live, 192.168.1.30']);
  assert.deepEqual(labels(lost), ['live, 192.168.1.30']);
  assert.equal(lost[0].since, now - 5000);
  assert.deepEqual(Object.keys(lost[0]).sort(), ['id', 'label', 'since']);
  assert.equal(projectOutputs(p.id).lost[0].id, lost[0].id); // stable d'une lecture à l'autre

  const again = await open(p);
  assert.deepEqual(projectOutputs(p.id).lost, []);
  // Nouvelle coupure : nouvel identifiant (une sortie ignorée se représente)
  await beat();
  await cut(again);
  now += 5000;
  assert.notEqual(projectOutputs(p.id).lost[0].id, lost[0].id);
  await cut(b);
});

test('deux sorties identiques coupées : un seul retour n\'en retire qu\'une', async () => {
  const p = await newProject('Deux coupées');
  const a = await open(p);
  const b = await open(p);
  await beat();
  await cut(a);
  await cut(b);
  now += 6000;
  assert.equal(projectOutputs(p.id).lost.length, 2);
  const again = await open(p);
  assert.equal(projectOutputs(p.id).lost.length, 1);
  await cut(again);
});

test('rechargement en moins de 5 s : jamais perdue', async () => {
  const p = await newProject('Rechargement');
  await cut(await open(p));
  now += 3000;
  assert.deepEqual(projectOutputs(p.id).lost, []);
  const ws = await open(p);
  now += 10000;
  assert.deepEqual(projectOutputs(p.id).lost, []);
  await cut(ws);
});

test('nouvelle connexion avant la fermeture de l\'ancienne : aucune perdue, mais la suivante compte', async () => {
  const p = await newProject('Chevauchement');
  const old = await open(p);
  await beat();
  const fresh = await open(p);
  await cut(old);
  now += 6000;
  assert.deepEqual(projectOutputs(p.id).lost, []);
  assert.equal(projectOutputs(p.id).connected.length, 1);
  await cut(fresh);
  now += 6000;
  assert.equal(projectOutputs(p.id).lost.length, 1);
});

test('une nouvelle connexion ne couvre qu\'une ancienne', async () => {
  const p = await newProject('Une seule');
  const a = await open(p);
  const b = await open(p);
  await beat();
  const c = await open(p);
  await cut(a);
  await cut(b);
  now += 6000;
  assert.equal(projectOutputs(p.id).lost.length, 1);
  await cut(c);
});

test('libellé : nom nettoyé, sinon page et IP', async () => {
  const p = await newProject('Libellés');
  const named = await open(p, `&page=lower&nom=${encodeURIComponent(' Caméra-salle_2 ')}`, '10.0.0.7');
  const dirty = await open(p, `&page=live&nom=${encodeURIComponent(`<b>"${'x'.repeat(60)}`)}`);
  const odd = await open(p, `&page=${encodeURIComponent('<x>')}&nom=${encodeURIComponent('!!!')}`);
  const [first, second, third] = projectOutputs(p.id).connected;
  assert.deepEqual(first, { label: 'Caméra-salle_2', page: 'lower', name: 'Caméra-salle_2', ip: '10.0.0.7', since: now });
  assert.equal(second.label, `b${'x'.repeat(39)}`);
  assert.equal(third.label, '?, 192.168.1.30');
  assert.equal(third.name, null);
  for (const ws of [named, dirty, odd]) await cut(ws);
});

test('panel et téléphones jamais comptés comme sorties', async () => {
  const p = await newProject('Panel');
  const panel = await open(p, '&panel=1');
  const pilot = await open(p, '&pilot=1');
  assert.deepEqual(projectOutputs(p.id), { connected: [], lost: [], pilots: 1 });
  await cut(panel);
  await cut(pilot);
  now += 6000;
  assert.deepEqual(projectOutputs(p.id), { connected: [], lost: [], pilots: 0 });
});

test('GET /api/projects/:pid/health : membres seulement, niveaux seuls, session non prolongée', async () => {
  const p = await newProject('Santé');
  await cut(await open(p, '&page=live&nom=Plateau'));
  now += 6000;
  const url = `/api/projects/${p.id}/health`;
  db.prepare('UPDATE sessions SET last_seen = last_seen - 60000').run();
  const seen = () => db.prepare('SELECT MAX(last_seen) FROM sessions').pluck().get();
  const before = seen();
  const res = await app.inject({ url, headers: bearer(token) });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(seen(), before);
  assert.equal(res.headers['cache-control'], 'no-store');
  const body = res.json();
  assert.deepEqual(Object.keys(body).sort(), ['companion', 'now', 'outputs', 'server']);
  assert.deepEqual(labels(body.outputs.lost), ['Plateau']);
  assert.equal(body.outputs.pilots, 0);
  assert.deepEqual(body.companion, { lastCall: null });
  // Aucun relevé dans les tests : niveaux par défaut, sans mesure ni détail
  assert.deepEqual(body.server, { status: 'ok', disk: 'absent', temperature: 'absent' });

  assert.equal((await app.inject({ url })).statusCode, 401);
  await createUser(app, token, { username: 'etranger', password: 'mot-de-passe-solide' });
  const other = await loginToken(app, 'etranger', 'mot-de-passe-solide', '10.4.0.9');
  const refused = await app.inject({ url, headers: bearer(other) });
  assert.equal(refused.statusCode, 404);
  assert.deepEqual(refused.json(), { error: 'Projet introuvable' });
});

test('POST /api/control/:ckey/health : les sorties perdues seulement, sans compter comme Companion', async () => {
  const p = await newProject('Téléphone');
  await cut(await open(p, '&page=live&nom=Plateau'));
  now += 6000;
  const res = await app.inject({ method: 'POST', url: `/api/control/${p.controlKey}/health` });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(Object.keys(res.json()).sort(), ['lost', 'now']);
  assert.deepEqual(labels(res.json().lost), ['Plateau']);
  assert.equal(lastCompanionCall(p.id), null);
  assert.equal((await app.inject({ method: 'POST', url: '/api/control/inconnue/health' })).statusCode, 401);
});

test('health : « now » = heure du serveur, pour les deux routes (durées indépendantes de l\'horloge du poste)', async () => {
  const p = await newProject('Heure');
  for (const req of [
    { url: `/api/projects/${p.id}/health`, headers: bearer(token) },
    { method: 'POST', url: `/api/control/${p.controlKey}/health` },
  ]) {
    const before = Date.now();
    const { now: serverNow } = (await app.inject(req)).json();
    assert.ok(serverNow >= before && serverNow <= Date.now(), `${req.url} : ${serverNow}`);
  }
});

test('projet supprimé : sorties perdues et dernier appel oubliés', async () => {
  const p = await newProject('À supprimer');
  await cut(await open(p));
  await app.inject({ method: 'POST', url: `/api/control/${p.controlKey}/logo/show` });
  const live = await open(p);
  assert.ok(lastCompanionCall(p.id));
  const res = await app.inject({ method: 'DELETE', url: `/api/projects/${p.id}`, headers: bearer(token) });
  assert.equal(res.statusCode, 200, res.body);
  await cut(live);
  now += 6000;
  assert.deepEqual(projectOutputs(p.id), { connected: [], lost: [], pilots: 0 });
  assert.equal(lastCompanionCall(p.id), null);
});

test('aucun message WebSocket ne contient d\'IP', () => {
  assert.ok(received.length);
  for (const m of received) assert.doesNotMatch(m, /192\.168\.1\.30|10\.0\.0\.7/);
});

test('GET /api/admin/health : chaque projet avec son nombre de sorties, sans libellé ni adresse', async () => {
  const project = await newProject('Administration');
  const empty = await newProject('Sans sortie');
  const sockets = [
    await open(project, '&page=live&nom=Salle'),
    await open(project, '&page=lower', '192.168.1.31'),
    await open(project, '&panel=1'),
  ];
  const res = await app.inject({ url: '/api/admin/health', headers: bearer(token) });
  assert.equal(res.statusCode, 200);
  const byId = new Map(res.json().projects.map((p) => [p.id, p]));
  assert.deepEqual(byId.get(project.id), { id: project.id, name: 'Administration', outputs: 2 });
  assert.deepEqual(byId.get(empty.id), { id: empty.id, name: 'Sans sortie', outputs: 0 });
  assert.doesNotMatch(res.body, /Salle|192\.168|publicKey|controlKey/);
  for (const ws of sockets) await cut(ws);
});

test('coupure réseau silencieuse : la sortie qui ne répond plus aux pings est perdue', async () => {
  const p = await newProject('Battement');
  const muette = await open(p, '&page=live&nom=Muette', '192.168.1.30', { pong: false });
  const vive = await open(p, '&page=live&nom=Vive');
  await beat(); // interrogées
  assert.equal(projectOutputs(p.id).connected.length, 2);
  await beat(); // sans réponse : coupée
  assert.deepEqual(labels(projectOutputs(p.id).connected), ['Vive']);
  now += 5000;
  assert.deepEqual(labels(projectOutputs(p.id).lost), ['Muette']);
  await cut(muette);
  await cut(vive);
});

test('essai=1 (page ouverte depuis le panel) : reçoit le projet, jamais comptée ni perdue', async () => {
  const p = await newProject('Essai');
  const trial = await open(p, '&page=pause&essai=1');
  assert.deepEqual(projectOutputs(p.id), { connected: [], lost: [], pilots: 0 });
  await cut(trial);
  now += 6000;
  assert.deepEqual(projectOutputs(p.id), { connected: [], lost: [], pilots: 0 });
  // Elle ne fait pas non plus passer pour revenue une sortie perdue de même identité
  await cut(await open(p, '&page=pause'));
  const again = await open(p, '&page=pause&essai=1');
  now += 6000;
  assert.equal(projectOutputs(p.id).lost.length, 1);
  await cut(again);
});

// Une perte, et les deux façons de l'ignorer : panel (membre) ou téléphone (clé de contrôle)
async function lostOutput(name) {
  const p = await newProject(name);
  await cut(await open(p, '&page=live&nom=Plateau'));
  now += 6000;
  return { p, id: projectOutputs(p.id).lost[0].id };
}
const IGNORE = {
  panel: (p, id) => ({ method: 'POST', url: `/api/projects/${p.id}/health/lost/${id}/ignore`, headers: bearer(token) }),
  'téléphone': (p, id) => ({ method: 'POST', url: `/api/control/${p.controlKey}/health/lost/${id}/ignore` }),
};

for (const [who, request] of Object.entries(IGNORE)) {
  test(`Ignorer (${who}) : la perte disparaît pour tous, et revient si la sortie se reperd`, async () => {
    const { p, id } = await lostOutput(`Ignorer ${who}`);
    const res = await app.inject(request(p, id));
    assert.equal(res.statusCode, 200, res.body);
    const panel = await app.inject({ url: `/api/projects/${p.id}/health`, headers: bearer(token) });
    const phone = await app.inject({ method: 'POST', url: `/api/control/${p.controlKey}/health` });
    assert.deepEqual(panel.json().outputs.lost, []);
    assert.deepEqual(phone.json().lost, []);
    assert.equal(lastCompanionCall(p.id), null);
    const unknown = await app.inject(request(p, id));
    assert.equal(unknown.statusCode, 404);
    assert.deepEqual(unknown.json(), { error: 'Sortie perdue introuvable' });
    await cut(await open(p, '&page=live&nom=Plateau'));
    now += 6000;
    const [again] = projectOutputs(p.id).lost;
    assert.equal(again.label, 'Plateau');
    assert.notEqual(again.id, id);
  });
}

test('Ignorer : ni un autre projet, ni un compte étranger ; session non prolongée', async () => {
  const { p, id } = await lostOutput('Cloisonnée');
  const other = await newProject('Voisine');
  assert.equal((await app.inject(IGNORE.panel(other, id))).statusCode, 404);
  assert.equal((await app.inject(IGNORE['téléphone'](other, id))).statusCode, 404);
  await createUser(app, token, { username: 'intrus', password: 'mot-de-passe-solide' });
  const intrus = await loginToken(app, 'intrus', 'mot-de-passe-solide', '10.4.0.10');
  const refused = await app.inject({ ...IGNORE.panel(p, id), headers: bearer(intrus) });
  assert.equal(refused.statusCode, 404);
  assert.deepEqual(refused.json(), { error: 'Projet introuvable' });
  assert.equal(projectOutputs(p.id).lost.length, 1);
  db.prepare('UPDATE sessions SET last_seen = last_seen - 60000').run();
  const seen = () => db.prepare('SELECT MAX(last_seen) FROM sessions').pluck().get();
  const before = seen();
  assert.equal((await app.inject(IGNORE.panel(p, id))).statusCode, 200);
  assert.equal(seen(), before);
});
