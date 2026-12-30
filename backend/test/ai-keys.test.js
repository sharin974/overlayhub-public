// Clé Magnific par membre : chiffrée en base, jamais renvoyée, jamais exportée
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prepareEnv, makeApp, loginToken, createProject, createUser, bearer } from './helpers.js';

const SECRET = crypto.randomBytes(32).toString('hex');
prepareEnv({ AI_BETA: 'true', AI_SECRET: SECRET });
const app = await makeApp();
after(() => app.close());

const { db } = await import('../src/db/index.js');
const { config, loadConfig } = await import('../src/config.js');
const { getKey } = await import('../src/ai/keys.js');
const { serializeProject } = await import('../src/ohub/project.js');

const admin = await loginToken(app);
const adminId = db.prepare("SELECT id FROM users WHERE username = 'admin'").pluck().get();
await createUser(app, admin, { username: 'membre', password: 'mot-de-passe-membre' });
const member = await loginToken(app, 'membre', 'mot-de-passe-membre', '10.0.0.2');

const KEY = 'mgk_CLE-SECRETE-de-test-7f3a';
const call = (method, url, payload, token = admin) => app.inject({ method, url, headers: bearer(token), payload });
const save = (key = KEY, provider = 'magnific') => call('PUT', `/api/me/ai-keys/${provider}`, { key });
const list = async (token) => (await call('GET', '/api/me/ai-keys', undefined, token)).json();

test('clé stockée ≠ clé en clair dans la base', async () => {
  assert.equal((await save()).statusCode, 200);
  const row = db.prepare('SELECT * FROM user_ai_keys').get();
  assert.ok(!Buffer.concat([row.key_enc, row.iv, row.tag]).includes(KEY));
  assert.equal(getKey(adminId, 'magnific'), KEY);
});

test('GET ne renvoie que last4 et la date', async () => {
  const saved = await save();
  assert.ok(!saved.body.includes('SECRETE'));
  const [entry, ...rest] = await list();
  assert.equal(rest.length, 0);
  assert.deepEqual(Object.keys(entry).sort(), ['last4', 'provider', 'updatedAt']);
  assert.equal(entry.last4, '7f3a');
  assert.ok(!Number.isNaN(Date.parse(entry.updatedAt)));
});

test('autre membre → ne voit pas mes clés', async () => {
  assert.deepEqual(await list(member), []);
  await call('DELETE', '/api/me/ai-keys/magnific', undefined, member);
  assert.equal(getKey(adminId, 'magnific'), KEY);
});

test('AI_SECRET changé → getKey null, liste marquée « clé à ressaisir »', async () => {
  const good = config.aiSecret;
  config.aiSecret = crypto.randomBytes(32);
  try {
    assert.equal(getKey(adminId, 'magnific'), null);
    const [entry] = await list();
    assert.equal(entry.unreadable, true);
    assert.equal(entry.last4, null);
  } finally {
    config.aiSecret = good;
  }
});

test('suppression', async () => {
  await save();
  assert.equal((await call('DELETE', '/api/me/ai-keys/magnific')).statusCode, 200);
  assert.deepEqual(await list(), []);
  assert.equal(getKey(adminId, 'magnific'), null);
});

test('fournisseur autre que magnific → 400 ; clé invalide → 400', async () => {
  assert.equal((await save(KEY, 'openai')).statusCode, 400);
  assert.equal((await call('DELETE', '/api/me/ai-keys/openai')).statusCode, 400);
  for (const bad of ['', 'court', 'avec des espaces', 'retour\r\nligne', 12345678, 'x'.repeat(600)]) {
    assert.equal((await save(bad)).statusCode, 400, String(bad));
  }
});

test('AI_SECRET absent → PUT 500 lisible « AI_SECRET manquant dans .env »', async () => {
  assert.equal(loadConfig({ AI_SECRET: 'pas-hexadecimal' }).aiSecret, null);
  const good = config.aiSecret;
  config.aiSecret = null;
  try {
    const res = await save();
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.json(), { error: 'AI_SECRET manquant dans .env (relancer ./scripts/update.sh <version en service>)' });
  } finally {
    config.aiSecret = good;
  }
});

test('sans AI_BETA → 404 « Fonction désactivée » ; sans session → 401', async () => {
  assert.equal((await app.inject({ method: 'GET', url: '/api/me/ai-keys' })).statusCode, 401);
  config.aiBeta = false;
  try {
    for (const [method, url] of [['GET', '/api/me/ai-keys'], ['PUT', '/api/me/ai-keys/magnific'], ['DELETE', '/api/me/ai-keys/magnific']]) {
      const res = await call(method, url, method === 'PUT' ? { key: KEY } : undefined);
      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.json(), { error: 'Fonction désactivée' });
    }
  } finally {
    config.aiBeta = true;
  }
});

test('export .ohub sans user_ai_keys ni ai_runs', async () => {
  await save();
  const project = await createProject(app, admin, { name: 'Export' });
  db.prepare('INSERT INTO ai_runs (event_id, user_id, input, result) VALUES (?, ?, ?, ?)')
    .run(project.id, adminId, '{"pitch":"PITCH-IA"}', '{"videoPrompt":"RESULTAT-IA"}');
  const out = serializeProject(project.id, { withKeys: true });
  const json = JSON.stringify(out);
  for (const secret of ['PITCH-IA', 'RESULTAT-IA', '7f3a', 'user_ai_keys', 'ai_runs']) assert.ok(!json.includes(secret), secret);
});
