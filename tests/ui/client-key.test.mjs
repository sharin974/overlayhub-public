// Adresse d'overlay par projet : clé lue dans /o/<clé>/<page>, WebSocket /ws?p=<clé>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connect, projectKeyFromPath } from '../../overlays/lib/client.js';

const KEY = 'AbCdEfGhIjKlMnOpQrStUvWx';
const MESSAGE = "Adresse d'overlay incomplète ou inconnue";

test('clé extraite de l\'adresse d\'un overlay', () => {
  assert.equal(projectKeyFromPath(`/o/${KEY}/main`), KEY);
  assert.equal(projectKeyFromPath('/o/a_-456789012345678901234/live'), 'a_-456789012345678901234');
  assert.equal(projectKeyFromPath(`/o/${KEY}/main.html`), KEY);
});

test('adresse sans clé valide : null', () => {
  for (const path of ['/o/main', '/o/main.html', '/o/fonts/fonts.css', '/o/court/main',
    `/o/${KEY}x/main`, `/o/${KEY}/main.php`, `/o/${KEY}/main.html.html`, '/o/templates/lower/default.html']) {
    assert.equal(projectKeyFromPath(path), null, path);
  }
});

// ---------- connect() avec un navigateur simulé ----------
function browser(t, pathname, { search = '?debug=1', status = 200 } = {}) {
  const sockets = [];
  const lights = [];
  const warnings = [];
  const fetched = [];
  const stage = { hidden: false };
  class FakeSocket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 0; this.closed = false; sockets.push(this); }
    close() { this.closed = true; }
  }
  const fakes = {
    location: { protocol: 'http:', host: 'regie', pathname, search },
    document: {
      createElement: () => ({ dataset: {}, setAttribute() {} }),
      body: { appendChild: (e) => lights.push(e) },
      getElementById: () => stage,
    },
    WebSocket: FakeSocket,
    fetch: async (url) => { fetched.push(url); return { status }; },
  };
  const saved = Object.fromEntries(Object.keys(fakes).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(fakes)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  t.after(() => {
    for (const [k, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.mock.method(console, 'warn', (m) => warnings.push(m));
  return { sockets, lights, warnings, fetched, stage };
}
const settle = () => new Promise((r) => setImmediate(r));

test('WebSocket ouvert avec la clé du projet', (t) => {
  const b = browser(t, `/o/${KEY}/live`);
  connect({});
  assert.equal(b.sockets[0].url, `ws://regie/ws?p=${KEY}&page=live`);
});

test('sans clé : rien n\'est ouvert ni affiché, message en mode debug', (t) => {
  const b = browser(t, '/o/main');
  connect({});
  t.mock.timers.tick(60000);
  assert.equal(b.sockets.length, 0);
  assert.equal(b.stage.hidden, true);
  assert.equal(b.lights[0].textContent, MESSAGE);
  assert.equal(b.warnings.length, 1);
});

for (const [name, end] of [
  ['message project:deleted', (ws) => ws.onmessage({ data: JSON.stringify({ type: 'project:deleted', data: { id: 1 } }) })],
  ['fermeture 4404', (ws) => ws.onclose({ code: 4404 })],
]) {
  test(`${name} : scène masquée, plus de reconnexion`, (t) => {
    const b = browser(t, `/o/${KEY}/live`);
    connect({});
    b.sockets[0].onopen();
    assert.equal(b.stage.hidden, false);
    end(b.sockets[0]);
    assert.equal(b.stage.hidden, true);
    t.mock.timers.tick(60000);
    assert.equal(b.sockets.length, 1);
    assert.equal(b.lights[0].textContent, MESSAGE);
  });
}

test('clé inconnue (refus avant ouverture) : message, et la reconnexion continue', async (t) => {
  const b = browser(t, `/o/${KEY}/live`, { status: 404 });
  connect({});
  b.sockets[0].onclose({ code: 1006 });
  await settle();
  assert.deepEqual(b.fetched, [`/api/state/${KEY}`]);
  assert.equal(b.lights[0].textContent, MESSAGE);
  t.mock.timers.tick(500);
  assert.equal(b.sockets.length, 2);
  assert.equal(b.lights[0].textContent, MESSAGE);
});

test('api arrêtée : voyant d\'attente habituel et reconnexion', async (t) => {
  const b = browser(t, `/o/${KEY}/live`, { status: 502 });
  connect({});
  b.sockets[0].onclose({ code: 1006 });
  await settle();
  assert.equal(b.lights[0].textContent, 'En attente du serveur…');
  t.mock.timers.tick(500);
  assert.equal(b.sockets.length, 2);
});

test('nom de la sortie (?nom=) transmis au serveur, encodé', (t) => {
  const b = browser(t, `/o/${KEY}/lower.html`, { search: '?nom=Cam%C3%A9ra%20salle%26co' });
  connect({});
  assert.equal(b.sockets[0].url, `ws://regie/ws?p=${KEY}&page=lower&nom=Cam%C3%A9ra%20salle%26co`);
});

test('page d\'essai (?essai=1, ouverte depuis le panel) signalée au serveur', (t) => {
  const b = browser(t, `/o/${KEY}/pause`, { search: '?essai=1' });
  connect({});
  assert.equal(b.sockets[0].url, `ws://regie/ws?p=${KEY}&page=pause&essai=1`);
});

// Sans Docker : la règle de nginx est relue (accolades = guillemets obligatoires) et rejouée en JS
test('nginx : réécriture /o/<clé>/<page> avant try_files', () => {
  const conf = readFileSync(new URL('../../nginx/nginx.conf', import.meta.url), 'utf8');
  const m = /location \/o\/ \{[^}]*?rewrite "([^"]+)" (\S+) break;\s*try_files /.exec(conf);
  assert.ok(m, 'rewrite entre guillemets, dans location /o/, avant try_files');
  const rewrite = (path) => path.replace(new RegExp(m[1]), m[2]);
  assert.equal(rewrite(`/o/${KEY}/main`), '/o/main');
  assert.equal(rewrite(`/o/${KEY}/main.html`), '/o/main');
  for (const path of ['/o/lib/client.js', '/o/fonts/fonts.css', '/o/templates/lower/default.html', '/o/live', '/o/main.html', `/o/${KEY}/main.php`]) {
    assert.equal(rewrite(path), path);
  }
});
