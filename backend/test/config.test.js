import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, ADMIN_PASSWORD } from './helpers.js';

prepareEnv();
const { loadConfig } = await import('../src/config.js');
const base = { ADMIN_PASSWORD };

test('secrets valides acceptés', () => {
  const c = loadConfig(base);
  assert.equal(c.adminPassword, ADMIN_PASSWORD);
});

test('ADMIN_PASSWORD facultatif (absent ou vide)', () => {
  assert.equal(loadConfig({}).adminPassword, undefined);
  assert.equal(loadConfig({ ADMIN_PASSWORD: '' }).adminPassword, undefined);
});

test('valeur par défaut « change-moi » refusée', () => {
  assert.throws(() => loadConfig({ ...base, ADMIN_PASSWORD: 'change-moi' }), /valeur d'exemple/);
});

test('secret de moins de 16 caractères refusé', () => {
  assert.throws(() => loadConfig({ ...base, ADMIN_PASSWORD: 'court123' }), /16/);
});

test('GET sur /api/control désactivé par défaut, activable', () => {
  assert.equal(loadConfig(base).controlAllowGet, false);
  assert.equal(loadConfig({ ...base, CONTROL_ALLOW_GET: 'true' }).controlAllowGet, true);
});

test('durée de session réglable (12 h par défaut)', () => {
  assert.equal(loadConfig(base).sessionIdleMs, 12 * 3600 * 1000);
  assert.equal(loadConfig({ ...base, SESSION_HOURS: '4' }).sessionIdleMs, 4 * 3600 * 1000);
});

test('durée maximale absolue de session réglable (72 h par défaut)', () => {
  assert.equal(loadConfig(base).sessionMaxMs, 72 * 3600 * 1000);
  assert.equal(loadConfig({ ...base, SESSION_MAX_HOURS: '24' }).sessionMaxMs, 24 * 3600 * 1000);
  // Jamais plus courte que la durée d'inactivité
  assert.equal(loadConfig({ ...base, SESSION_HOURS: '12', SESSION_MAX_HOURS: '4' }).sessionMaxMs, 12 * 3600 * 1000);
});

test('origines WebSocket supplémentaires', () => {
  assert.deepEqual(loadConfig(base).wsOrigins, []);
  assert.deepEqual(loadConfig({ ...base, WS_ORIGINS: 'http://a:5173, http://b' }).wsOrigins, ['http://a:5173', 'http://b']);
});

test('administrateur initial : « admin » par défaut, réglable par ADMIN_USER', () => {
  assert.equal(loadConfig(base).adminUser, 'admin');
  assert.equal(loadConfig({ ...base, ADMIN_USER: 'sharin' }).adminUser, 'sharin');
});

test('proxies de confiance : entier d\'au moins 1, 1 par défaut', () => {
  assert.equal(loadConfig(base).trustProxy, 1);
  assert.equal(loadConfig({ ...base, TRUST_PROXY: '2' }).trustProxy, 2);
  for (const v of ['', '0', '-1', '1.5', 'oui', 'true']) {
    assert.equal(loadConfig({ ...base, TRUST_PROXY: v }).trustProxy, 1, `TRUST_PROXY=${v}`);
  }
});

test('plus de clé API globale', () => {
  assert.equal('apiKey' in loadConfig({ ...base, API_KEY: 'change-moi' }), false);
});

test('l\'application applique le nombre de proxies réglé', async (t) => {
  const { config } = await import('../src/config.js');
  const { buildApp } = await import('../src/app.js');
  // Adresse vue selon le nombre de proxies : 1 = nginx seul, 2 = Nginx Proxy Manager devant nginx
  for (const [hops, attendu] of [[1, '10.0.0.2'], [2, '203.0.113.9']]) {
    config.trustProxy = hops;
    const app = await buildApp({ logger: false });
    t.after(() => app.close()); // même si une assertion échoue, sinon le processus reste ouvert
    app.get('/test-ip', async (req) => ({ ip: req.ip }));
    const res = await app.inject({
      url: '/test-ip',
      headers: { 'x-forwarded-for': '198.51.100.1, 203.0.113.9, 10.0.0.2' },
      remoteAddress: '10.0.0.3',
    });
    assert.equal(res.json().ip, attendu, `TRUST_PROXY=${hops}`);
  }
});

// « undefined » ne doit jamais tenir lieu de secret quand le réglage est absent
test('sans secret configuré, ni la clé ni le mot de passe « undefined » ne passent', async () => {
  const { config } = await import('../src/config.js');
  const { loginHandler } = await import('../src/auth.js');
  const { loadControlProject } = await import('../src/control.js');
  const reply = () => ({
    status: 200,
    code(c) { this.status = c; return this; },
    header() { return this; },
    send() { return this; },
  });
  const log = { warn() {} };

  const key = reply();
  await loadControlProject({ params: { ckey: 'undefined' }, ip: '10.0.0.9', log }, key);
  assert.equal(key.status, 401);

  config.adminPassword = undefined;
  const login = reply();
  await loginHandler({ body: { password: 'undefined' }, ip: '10.0.0.9', log }, login);
  assert.equal(login.status, 401);
});

test('OVERLAYHUB_MODE : complet par défaut, solo accepté, autre valeur refusée', () => {
  assert.equal(loadConfig(base).edition, 'complet');
  assert.equal(loadConfig({ ...base, OVERLAYHUB_MODE: '' }).edition, 'complet');
  assert.equal(loadConfig({ ...base, OVERLAYHUB_MODE: '  ' }).edition, 'complet');
  assert.equal(loadConfig({ ...base, OVERLAYHUB_MODE: ' Solo ' }).edition, 'solo');
  assert.equal(loadConfig({ ...base, OVERLAYHUB_MODE: 'COMPLET' }).edition, 'complet');
  assert.throws(() => loadConfig({ ...base, OVERLAYHUB_MODE: 'lite' }), /solo.*complet|complet.*solo/);
});

test('session d\'essai : OVERLAYHUB_LIVE=true seulement', () => {
  assert.equal(loadConfig({ ...base, OVERLAYHUB_LIVE: 'true' }).live, true);
  for (const v of [undefined, '', 'false', '1', 'TRUE']) assert.equal(loadConfig({ ...base, OVERLAYHUB_LIVE: v }).live, false);
});
