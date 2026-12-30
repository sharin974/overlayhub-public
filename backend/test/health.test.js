// Tableau d'état : relevé du serveur (sondes factices, sans Docker, MediaMTX ni Nginx) et routes health
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepareEnv, makeApp, loginToken, bearer, createUser, createProject } from './helpers.js';

prepareEnv();
const app = await makeApp();
const health = await import('../src/health.js');
const { db } = await import('../src/db/index.js');
const { loadConfig } = await import('../src/config.js');
const { startHealth, stopHealth, currentHealth, levelOf, collect, defaultProbes } = health;

afterEach(() => stopHealth());
after(() => app.close());

const admin = await loginToken(app);
await createUser(app, admin, { username: 'membre', password: 'mot-de-passe-membre-1234' });
const member = await loginToken(app, 'membre', 'mot-de-passe-membre-1234', '10.0.0.2');

// ---------- Faux système ----------
const meminfo = (percent) => `MemTotal:       1000000 kB\nMemFree:          1000 kB\nMemAvailable:   ${percent * 10000} kB\n`;
const container = (service, state = 'running', status = 'Up 2 hours', extra = {}) => ({
  State: state,
  Status: status,
  Labels: { 'com.docker.compose.project': 'overlayhub', 'com.docker.compose.service': service, ...extra },
});
const ALL_UP = ['api', 'nginx', 'docker-proxy', 'mediamtx', 'dozzle', 'ffmpeg-worker'].map((s) => container(s));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function fakes({ disk = 50, memory = 50, temps = [40000], load = 0.4, containers = ALL_UP, paths = [], fetchFn } = {}) {
  return {
    fetchFn: fetchFn ?? (async (url) => {
      if (url.includes('/nginx-sante')) return new Response(null, { status: 204 });
      if (url.includes('/v3/paths/list')) return json({ items: paths });
      if (url.includes('/containers/json')) return json(containers);
      throw new Error(`adresse inattendue : ${url}`);
    }),
    statfs: async () => ({ blocks: 100, bavail: disk }),
    readFile: async (file) => {
      if (file === '/proc/meminfo') return meminfo(memory);
      const zone = file.match(/thermal_zone(\d+)\/temp$/);
      if (zone) return `${temps[Number(zone[1])]}\n`;
      throw new Error('ENOENT');
    },
    readdir: async () => ['cooling_device0', ...temps.map((_, i) => `thermal_zone${i}`)],
    loadavg: () => [load * 4, 0, 0],
    cores: () => 4,
    uptime: () => 3 * 3600 + 12 * 60,
  };
}
const read = (options) => collect(defaultProbes(fakes(options)));
const tile = (reading, key) => reading.tiles.find((t) => t.key === key);
const probe = (key, level) => ({ key, label: key, run: async () => ({ level, value: 'x', detail: null }) });

// ---------- Relevé ----------
test('configuration : adresses internes et projet Compose, avec défauts', () => {
  const c = loadConfig({});
  assert.equal(c.dockerProxyUrl, 'http://docker-proxy:2375');
  assert.equal(c.nginxUrl, 'http://nginx');
  assert.equal(c.composeProject, 'overlayhub');
  const d = loadConfig({ DOCKER_PROXY_URL: 'http://a:1', NGINX_URL: 'http://b', COMPOSE_PROJECT_NAME: 'regie' });
  assert.deepEqual([d.dockerProxyUrl, d.nginxUrl, d.composeProject], ['http://a:1', 'http://b', 'regie']);
});

test('tout va bien : toutes les tuiles, niveau global ok, FFmpeg et Ontime non installés', async () => {
  const reading = await read({ paths: [{ name: 'a', ready: true }, { name: 'b', ready: false }] });
  assert.deepEqual(reading.tiles.map((t) => t.key),
    ['api', 'sqlite', 'nginx', 'mediamtx', 'containers', 'disk', 'memory', 'temperature', 'load', 'ffmpeg', 'ontime']);
  assert.equal(reading.status, 'ok');
  assert.ok(reading.at > 0);
  for (const t of reading.tiles) assert.deepEqual(Object.keys(t), ['key', 'label', 'level', 'value', 'detail']);
  assert.equal(tile(reading, 'api').value, '3 h 12 min');
  assert.equal(tile(reading, 'mediamtx').value, '1 flux actif');
  assert.equal(tile(reading, 'temperature').value, '40 °C');
  for (const key of ['ffmpeg', 'ontime']) {
    assert.equal(tile(reading, key).level, 'absent');
    assert.equal(tile(reading, key).value, 'non installé');
  }
});

test('seuils : disque, mémoire, température, charge', async () => {
  for (const [percent, level] of [[20, 'ok'], [10, 'warn'], [3, 'down']]) {
    assert.equal(tile(await read({ disk: percent }), 'disk').level, level, `disque ${percent} %`);
    assert.equal(tile(await read({ memory: percent }), 'memory').level, level, `mémoire ${percent} %`);
  }
  for (const [temps, level] of [[[75000], 'ok'], [[40000, 80000], 'warn'], [[90000, 40000], 'down']]) {
    assert.equal(tile(await read({ temps }), 'temperature').level, level, `température ${temps}`);
  }
  for (const [load, level] of [[1.5, 'ok'], [2, 'warn'], [3.5, 'down']]) {
    assert.equal(tile(await read({ load }), 'load').level, level, `charge ${load}`);
  }
});

test('levelOf : le pire niveau, absent ignoré', () => {
  assert.equal(levelOf([{ level: 'ok' }, { level: 'absent' }]), 'ok');
  assert.equal(levelOf([{ level: 'warn' }, { level: 'ok' }]), 'warn');
  assert.equal(levelOf([{ level: 'warn' }, { level: 'down' }, { level: 'ok' }]), 'down');
  assert.equal(levelOf([{ level: 'absent' }]), 'ok');
  assert.equal(levelOf([]), 'ok');
});

test('mesure illisible : absent, « non disponible », ignorée du niveau global', async () => {
  const fail = async () => { throw new Error('ENOENT'); };
  const reading = await collect(defaultProbes({ ...fakes(), readFile: fail, readdir: fail, statfs: fail }));
  for (const key of ['disk', 'memory', 'temperature']) {
    assert.equal(tile(reading, key).level, 'absent', key);
    assert.equal(tile(reading, key).value, 'non disponible', key);
  }
  assert.equal(reading.status, 'ok');
  // Aucune zone thermique (Docker Desktop) : pareil
  assert.equal(tile(await read({ temps: [] }), 'temperature').level, 'absent');
});

test('sonde qui dépasse 1,5 s : down pour elle seule, les autres renseignées', async () => {
  const hang = { key: 'lente', label: 'Lente', run: () => new Promise(() => {}) };
  const start = Date.now();
  const reading = await collect([probe('a', 'ok'), hang, probe('b', 'warn')]);
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 1400 && elapsed < 2500, `délai ${elapsed} ms`);
  assert.deepEqual(reading.tiles.map((t) => t.level), ['ok', 'down', 'warn']);
  assert.equal(tile(reading, 'lente').detail, 'Pas de réponse en 1,5 s');
  assert.equal(reading.status, 'down');
});

test('les appels réseau sont abandonnés après le délai', async () => {
  const signals = [];
  await read({ fetchFn: async (url, options) => { signals.push(options.signal); return json({ items: [] }); } });
  assert.equal(signals.length, 3);
  for (const s of signals) assert.ok(s instanceof AbortSignal);
});

test('Nginx et MediaMTX injoignables ou en erreur : down', async () => {
  for (const fetchFn of [async () => { throw new Error('ECONNREFUSED'); }, async () => json({}, 500)]) {
    const reading = await read({ fetchFn });
    assert.equal(tile(reading, 'nginx').level, 'down');
    assert.equal(tile(reading, 'mediamtx').level, 'down');
  }
});

test('Nginx : seul le statut 204 compte (ancienne configuration = le panel répond 200)', async () => {
  for (const status of [200, 404, 500]) {
    const reading = await read({ fetchFn: async () => json({ items: [] }, status) });
    assert.equal(tile(reading, 'nginx').level, 'down', `${status}`);
    assert.equal(tile(reading, 'nginx').detail, `Réponse ${status} inattendue : configuration nginx à recharger`);
  }
  assert.equal(tile(await read(), 'nginx').level, 'ok');
});

test('conteneurs : api ou nginx arrêté = down, les autres = warn, proxy injoignable = warn', async () => {
  const withOne = (service, state, status) => ALL_UP.map((c) => (
    c.Labels['com.docker.compose.service'] === service ? container(service, state, status) : c));
  const level = async (containers) => tile(await read({ containers }), 'containers').level;
  assert.equal(await level(ALL_UP), 'ok');
  assert.equal(await level(withOne('nginx', 'exited', 'Exited (1) 1 min ago')), 'down');
  assert.equal(await level(withOne('api', 'running', 'Up 2 min (unhealthy)')), 'down');
  assert.equal(await level(withOne('dozzle', 'exited', 'Exited (0) 1 min ago')), 'warn');
  assert.equal(await level(withOne('mediamtx', 'restarting', 'Restarting (1)')), 'warn');
  assert.equal(await level(withOne('docker-proxy', 'running', 'Up 1 h (unhealthy)')), 'warn');
  // Autre projet Compose et conteneur ponctuel (docker compose run) : ignorés
  const other = { State: 'exited', Status: 'Exited', Labels: { 'com.docker.compose.project': 'autre', 'com.docker.compose.service': 'nginx' } };
  const oneoff = container('api', 'exited', 'Exited (0)', { 'com.docker.compose.oneoff': 'True' });
  assert.equal(await level([...ALL_UP, other, oneoff]), 'ok');
  assert.equal(await level([other]), 'warn'); // aucun conteneur du projet

  const down = await read({ fetchFn: async () => { throw new Error('ENOTFOUND docker-proxy'); } });
  assert.equal(tile(down, 'containers').level, 'warn');
  const stuck = defaultProbes(fakes({ fetchFn: () => new Promise(() => {}) })).filter((p) => p.key === 'containers');
  assert.equal((await collect(stuck, { timeoutMs: 20 })).tiles[0].level, 'warn');
});

test('conteneurs : un service attendu sans aucun conteneur compte comme arrêté', async () => {
  const without = (service) => ALL_UP.filter((c) => c.Labels['com.docker.compose.service'] !== service);
  for (const [service, level] of [['api', 'down'], ['nginx', 'down'], ['docker-proxy', 'warn'], ['mediamtx', 'warn'], ['dozzle', 'warn'], ['ffmpeg-worker', 'warn']]) {
    const reading = await read({ containers: without(service) });
    assert.equal(tile(reading, 'containers').level, level, service);
    assert.equal(tile(reading, 'containers').value, '5 / 6 en marche', service);
    assert.equal(tile(reading, 'containers').detail, `${service} : absent`);
    assert.equal(reading.status, level, service);
  }
  // Seul un conteneur ponctuel reste pour l'api : elle est absente
  const oneoff = container('api', 'running', 'Up 1 min', { 'com.docker.compose.oneoff': 'True' });
  const reading = await read({ containers: [...without('api'), oneoff] });
  assert.equal(tile(reading, 'containers').detail, 'api : absent');
});

test('un relevé lent n’en lance pas un second en parallèle', async () => {
  let running = 0;
  let max = 0;
  let calls = 0;
  const slow = {
    key: 'lente', label: 'Lente',
    run: async () => {
      calls += 1;
      running += 1;
      max = Math.max(max, running);
      await sleep(60);
      running -= 1;
      return { level: 'ok', value: null, detail: null };
    },
  };
  startHealth({ intervalMs: 10, probes: [slow] });
  await sleep(200);
  stopHealth();
  assert.equal(max, 1);
  assert.ok(calls >= 2, `${calls} relevés`);
  const after200 = calls;
  await sleep(60);
  assert.equal(calls, after200, 'plus de relevé après stopHealth');
});

test('relevé au démarrage ; un relevé terminé après l’arrêt est ignoré', async () => {
  await startHealth({ intervalMs: 60000, probes: [probe('a', 'warn')] });
  assert.equal(currentHealth().status, 'warn');
  stopHealth();
  const pending = startHealth({ intervalMs: 60000, probes: [probe('a', 'down')] });
  stopHealth();
  await pending;
  assert.deepEqual(currentHealth(), { at: null, status: 'ok', tiles: [] });
});

test('FFmpeg : aucun worker déclaré, « non installé » ; battement récent ou ancien', async () => {
  const ffmpeg = async () => tile(await read(), 'ffmpeg');
  assert.deepEqual([(await ffmpeg()).level, (await ffmpeg()).value], ['absent', 'non installé']);
  const beat = db.prepare('INSERT OR REPLACE INTO worker_heartbeat (id, at) VALUES (1, ?)');
  try {
    beat.run(Date.now() - 20000);
    assert.deepEqual([(await ffmpeg()).level, (await ffmpeg()).value], ['warn', 'Convertisseur arrêté']);
    assert.equal((await read()).status, 'warn');

    beat.run(Date.now() - 5000);
    assert.deepEqual([(await ffmpeg()).level, (await ffmpeg()).detail], ['ok', 'En attente']);
    const project = await createProject(app, admin);
    db.prepare("INSERT INTO jobs (event_id, source_file, profile, status, progress) VALUES (?, 'x', '720p', 'running', 42)")
      .run(project.id);
    assert.equal((await ffmpeg()).detail, 'Conversion 42 %');
    db.prepare('DELETE FROM jobs').run();
  } finally {
    db.prepare('DELETE FROM worker_heartbeat').run();
  }
});

test('FFmpeg : lecture de la base en échec, orange et jamais rouge', async () => {
  db.exec('ALTER TABLE worker_heartbeat RENAME TO worker_heartbeat_absent');
  try {
    assert.equal(tile(await read(), 'ffmpeg').level, 'warn');
  } finally {
    db.exec('ALTER TABLE worker_heartbeat_absent RENAME TO worker_heartbeat');
  }
});

// ---------- Routes ----------
test('GET /api/health : 200 même quand une tuile est down, sans détail', async () => {
  await startHealth({ probes: [probe('a', 'down')] });
  const res = await app.inject('/api/health');
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true, status: 'down' });
});

test('GET /api/admin/health : 401 sans session, 403 pour un membre, tuiles pour l’admin', async () => {
  await startHealth({ probes: defaultProbes(fakes()) });
  assert.equal((await app.inject('/api/admin/health')).statusCode, 401);
  const forbidden = await app.inject({ url: '/api/admin/health', headers: bearer(member) });
  assert.equal(forbidden.statusCode, 403);
  assert.ok(!forbidden.body.includes('tiles'));
  const res = await app.inject({ url: '/api/admin/health', headers: bearer(admin) });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().status, 'ok');
  assert.equal(res.json().tiles.length, 11);
});

test('GET /api/admin/health ne prolonge pas la session', async () => {
  const past = Date.now() - 3600 * 1000;
  db.prepare('UPDATE sessions SET last_seen = ?').run(past);
  const lastSeen = () => db.prepare('SELECT last_seen FROM sessions').all().map((r) => r.last_seen);
  assert.equal((await app.inject({ url: '/api/admin/health', headers: bearer(admin) })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/admin/health', headers: bearer(member) })).statusCode, 403);
  assert.ok(lastSeen().every((t) => t === past));
  // Témoin : une route ordinaire la prolonge bien
  await app.inject({ url: '/api/projects', headers: bearer(admin) });
  assert.ok(lastSeen().some((t) => t > past));
});

test('le relevé ne démarre avec l’application que sur demande, et s’arrête avec elle', async () => {
  assert.equal(currentHealth().at, null);
  const { buildApp } = await import('../src/app.js');
  const other = await buildApp({ logger: false, health: { probes: [probe('a', 'warn')], intervalMs: 10 } });
  await other.ready();
  await sleep(30);
  assert.equal(currentHealth().status, 'warn');
  await other.close();
  assert.equal(currentHealth().at, null);
});
