// WebSocket /ws : contrôle d'Origin, taille des trames, messages entrants refusés (F-02)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject } from './helpers.js';

prepareEnv({ WS_ORIGINS: 'http://localhost:5173' });
const app = await makeApp();
after(() => app.close());
const project = await createProject(app, await loginToken(app));

// Ouvre un WebSocket injecté et collecte les messages dès l'ouverture
async function open(headers = {}) {
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${project.publicKey}`, { headers }, { onInit: (w) => w.on('message', (d) => messages.push(JSON.parse(d.toString()))) });
  await new Promise((r) => setTimeout(r, 20));
  return { ws, messages };
}
const closed = (ws) => new Promise((r) => ws.on('close', (code) => r(code)));

test('sans Origin (vMix, outils) : accepté', async () => {
  const { ws, messages } = await open();
  assert.equal(messages[0]?.type, 'state:full');
  ws.terminate();
});

test('Origin identique à l\'hôte : accepté', async () => {
  const { ws, messages } = await open({ host: 'nuc.local:8080', origin: 'http://nuc.local:8080' });
  assert.equal(messages[0]?.type, 'state:full');
  ws.terminate();
});

test('Origin listée dans WS_ORIGINS : acceptée', async () => {
  const { ws } = await open({ host: 'nuc.local', origin: 'http://localhost:5173' });
  ws.terminate();
});

test('Origin étrangère : refusée (403)', async () => {
  await assert.rejects(open({ host: 'nuc.local', origin: 'http://pirate.example' }), /403/);
});

test('message entrant : connexion fermée (diffusion seule)', async () => {
  const { ws } = await open();
  const code = closed(ws);
  ws.send('bonjour');
  assert.equal(await code, 1008);
});

test('trame trop grosse : connexion fermée (maxPayload)', async () => {
  const { ws } = await open();
  const code = closed(ws);
  ws.send('x'.repeat(64 * 1024));
  assert.equal(await code, 1009);
});

// Sorties connectées : poussées au panel (« &panel=1 », qui ne se compte pas), sans sondage
test('clients:update : overlays du projet comptés, panel exclu, autre projet non prévenu', async () => {
  const token = await loginToken(app);
  const a = await createProject(app, token, { name: 'Compteur A' });
  const b = await createProject(app, token, { name: 'Compteur B' });
  const listen = async (query) => {
    const messages = [];
    const ws = await app.injectWS(`/ws?p=${query}`, {}, { onInit: (w) => w.on('message', (d) => messages.push(JSON.parse(d.toString()))) });
    await new Promise((r) => setTimeout(r, 30));
    return { ws, messages };
  };
  const counts = (m) => m.filter((x) => x.type === 'clients:update').map((x) => x.data.count);
  const panelB = await listen(`${b.publicKey}&panel=1`);
  const panelA = await listen(`${a.publicKey}&panel=1`);
  assert.equal(panelA.messages[0].data.clients, 0);
  const other = await listen(`${a.publicKey}&panel=1`);
  assert.deepEqual(counts(panelA.messages), []);

  const overlay = await listen(a.publicKey);
  assert.equal(overlay.messages[0].data.clients, 1);
  assert.deepEqual(counts(panelA.messages), [1]);
  const res = await app.inject({ url: `/api/projects/${a.id}`, headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.json().live, 1);

  overlay.ws.terminate();
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(counts(panelA.messages), [1, 0]);
  assert.deepEqual(counts(panelB.messages), []);
  for (const c of [panelA, panelB, other]) c.ws.terminate();
});
