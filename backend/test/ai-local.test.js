// IA locale (Ollama) dans l'onglet Beta, avec un faux serveur Ollama
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { prepareEnv, makeApp, loginToken, createUser, createProject, bearer } from './helpers.js';

delete process.env.OLLAMA_URL;
delete process.env.OLLAMA_MODEL;
prepareEnv({ AI_BETA: 'true' });
const app = await makeApp();
const { config, loadConfig } = await import('../src/config.js');

// Comportement du faux Ollama, changé par chaque test
let generate;
const received = [];
const ollama = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    if (req.url === '/api/tags') return res.end('{"models":[]}');
    received.push({ url: req.url, body: JSON.parse(body) });
    generate(res);
  });
});
await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve));
const URL_OLLAMA = `http://127.0.0.1:${ollama.address().port}`;
after(async () => {
  ollama.closeAllConnections();
  ollama.close();
  await app.close();
});
const answers = (res) => res.end(JSON.stringify({ response: '{"theme":{}}' }));
const configure = () => Object.assign(config, { aiBeta: true, ollamaUrl: URL_OLLAMA, ollamaModel: 'modele-test', ollamaTimeoutMs: 5000 });

const admin = await loginToken(app);
const call = (method, url, payload, token = admin) => app.inject({ method, url, headers: bearer(token), payload });
const project = await createProject(app, admin);
const LOCAL = `/api/projects/${project.id}/ai/local`;

test('réglages lus dans l\'environnement', () => {
  const c = loadConfig({ OLLAMA_URL: 'http://ollama:11434/', OLLAMA_MODEL: 'm' });
  assert.deepEqual([c.ollamaUrl, c.ollamaModel, c.ollamaTimeoutMs], ['http://ollama:11434', 'm', 300000]);
  assert.equal(loadConfig({}).ollamaUrl, '');
});

test('non configuré : indisponible et message lisible', async () => {
  assert.deepEqual((await call('GET', '/api/ai/local')).json(), { disponible: false, modele: null });
  const res = await call('POST', LOCAL, { prompt: 'Bonjour' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'IA locale non configurée');
});

test('disponible, et réponse du modèle relayée', async () => {
  configure();
  generate = answers;
  assert.deepEqual((await call('GET', '/api/ai/local')).json(), { disponible: true, modele: 'modele-test' });
  assert.equal((await app.inject('/api/ai/local')).statusCode, 401);
  const res = await call('POST', LOCAL, { prompt: 'Un thème' });
  assert.deepEqual(res.json(), { reponse: '{"theme":{}}' });
  assert.deepEqual(received.at(-1), { url: '/api/generate', body: { model: 'modele-test', prompt: 'Un thème', stream: false } });
});

test('prompt vide ou trop long : refusé sans appel à Ollama', async () => {
  configure();
  const before = received.length;
  for (const prompt of [undefined, '  ', 'x'.repeat(20001)]) {
    assert.equal((await call('POST', LOCAL, { prompt })).statusCode, 400);
  }
  assert.equal(received.length, before);
});

test('délai dépassé, serveur en erreur ou éteint : messages lisibles', async () => {
  configure();
  config.ollamaTimeoutMs = 100;
  generate = () => {};
  assert.equal((await call('POST', LOCAL, { prompt: 'a' })).json().error, 'L\'IA locale n\'a pas répondu à temps');
  config.ollamaTimeoutMs = 5000;
  generate = (res) => res.writeHead(404).end('{"error":"model not found"}');
  assert.equal((await call('POST', LOCAL, { prompt: 'a' })).json().error, 'IA locale injoignable');
  config.ollamaUrl = 'http://127.0.0.1:1';
  assert.deepEqual((await call('GET', '/api/ai/local')).json(), { disponible: false, modele: null });
  assert.equal((await call('POST', LOCAL, { prompt: 'a' })).json().error, 'IA locale injoignable');
});

test('une seule génération à la fois par projet', async () => {
  configure();
  let release;
  const waiting = new Promise((resolve) => { generate = (res) => { release = () => answers(res); resolve(); }; });
  // inject() ne part qu'à la lecture de la réponse : then() la lance tout de suite
  const first = call('POST', LOCAL, { prompt: 'a' }).then((r) => r);
  await Promise.race([waiting, first]); // sans appel à Ollama, ne pas attendre pour rien
  const second = await call('POST', LOCAL, { prompt: 'b' });
  assert.equal(second.statusCode, 409);
  const other = await createProject(app, admin, { name: 'Autre' });
  generate = answers;
  assert.equal((await call('POST', `/api/projects/${other.id}/ai/local`, { prompt: 'c' })).statusCode, 200);
  release();
  assert.equal((await first).statusCode, 200);
  assert.equal((await call('POST', LOCAL, { prompt: 'd' })).statusCode, 200);
});

test('projet d\'un autre : 404 « Projet introuvable » ; sans AI_BETA : 404', async () => {
  configure();
  await createUser(app, admin, { username: 'voisin', password: 'mot-de-passe-solide' });
  const other = await loginToken(app, 'voisin', 'mot-de-passe-solide', '10.0.0.2');
  const res = await call('POST', LOCAL, { prompt: 'a' }, other);
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error, 'Projet introuvable');
  config.aiBeta = false;
  assert.equal((await call('POST', LOCAL, { prompt: 'a' })).statusCode, 404);
  assert.deepEqual((await call('GET', '/api/ai/local')).json(), { disponible: false, modele: null });
});
