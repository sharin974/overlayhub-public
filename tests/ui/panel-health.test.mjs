// Voyants et bandeau d'état du panel : fonctions pures, interrogation périodique, appels d'api.js
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formatDuration, sortOutputs, bannerLines, bannerName, companionText, serverTime, createPolling, healthFailed,
  tileLevel, ignoreOutput, trialUrl,
} from '../../panel/src/health.js';

test('durées', () => {
  assert.equal(formatDuration(12_000), '12 s');
  assert.equal(formatDuration(185_000), '3 min');
  assert.equal(formatDuration(59_999), '59 s');
  assert.equal(formatDuration(3_900_000), '1 h 5 min');
  assert.equal(formatDuration(-500), '0 s'); // jamais de durée négative
});

test('bandeau : « live, 192.168.1.30 » sans nom, nom choisi tel quel', () => {
  assert.equal(bannerName('live, 192.168.1.30'), 'live (192.168.1.30)');
  assert.equal(bannerName('Caméra salle'), 'Caméra salle');
});

test('tri des sorties par libellé, sans modifier la liste reçue', () => {
  const list = [{ label: 'pause, 10.0.0.2' }, { label: 'Caméra salle' }, { label: 'live, 10.0.0.2' }];
  assert.deepEqual(sortOutputs(list).map((o) => o.label), ['Caméra salle', 'live, 10.0.0.2', 'pause, 10.0.0.2']);
  assert.equal(list[0].label, 'pause, 10.0.0.2');
});

test('bandeau : ignorées exclues, la plus ancienne d\'abord, redonnée si elle se reperd', () => {
  const lost = [{ id: 'b-2', label: 'Caméra salle', since: 2000 }, { id: 'a-1', label: 'live, 192.168.1.30', since: 1000 }];
  assert.deepEqual(bannerLines(lost, []).map((l) => l.id), ['a-1', 'b-2']);
  const ignored = new Set(['a-1']);
  assert.deepEqual(bannerLines(lost, ignored).map((l) => l.id), ['b-2']);
  // Revenue puis reperdue : nouvel identifiant
  assert.deepEqual(bannerLines([{ id: 'c-3', label: 'live, 192.168.1.30', since: 3000 }], ignored).map((l) => l.id), ['c-3']);
});

test('Companion : aucun appel, ou durée depuis le dernier', () => {
  assert.equal(companionText(null, 10_000), 'aucun appel');
  assert.equal(companionText(1_000, 121_000), 'dernier appel il y a 2 min');
});

test('heure du serveur : celle de la réponse, avancée du temps local écoulé', () => {
  // L'horloge du poste n'entre pas en compte : seulement le temps écoulé depuis la réponse
  assert.equal(serverTime({ now: 500_000, receivedAt: 100 }, 4_100), 504_000);
});

test('interrogation : immédiate, périodique, arrêtée page cachée, reprise au retour, arrêt final', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const listeners = new Set();
  const doc = {
    hidden: false,
    addEventListener: (_, f) => listeners.add(f),
    removeEventListener: (_, f) => listeners.delete(f),
  };
  const show = (visible) => { doc.hidden = !visible; for (const f of listeners) f(); };
  const settle = () => new Promise((r) => setImmediate(r));
  let calls = 0;
  const stop = createPolling(async () => { calls += 1; }, 5000, doc);
  assert.equal(calls, 1);
  await settle();
  mock.timers.tick(5000);
  assert.equal(calls, 2);
  await settle();
  show(false);
  mock.timers.tick(20000);
  assert.equal(calls, 2);
  show(true);
  assert.equal(calls, 3);
  await settle();
  stop();
  mock.timers.tick(20000);
  assert.equal(calls, 3);
  assert.equal(listeners.size, 0);
  mock.timers.reset();
});

test('interrogation : pas d\'appel tant que le précédent n\'est pas fini ; rien si la page est cachée', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const doc = { hidden: true, addEventListener() {}, removeEventListener() {} };
  let calls = 0;
  createPolling(() => { calls += 1; }, 5000, doc)();
  assert.equal(calls, 0);
  doc.hidden = false;
  const stop = createPolling(() => { calls += 1; return new Promise(() => {}); }, 5000, doc);
  mock.timers.tick(15000);
  assert.equal(calls, 1);
  stop();
  mock.timers.reset();
});

test('relevé refusé (401) : les pertes affichées restent, « expired » est posé', () => {
  const data = { now: 5000, outputs: { lost: [{ id: 'a-1', label: 'Caméra salle', since: 1000 }] } };
  const health = { data, failed: false, expired: false };
  healthFailed(health, Object.assign(new Error('Session expirée'), { status: 401 }));
  assert.equal(health.data, data);
  assert.equal(health.failed, true);
  assert.equal(health.expired, true);
  // Panne passagère (réseau, serveur) : pertes gardées aussi, session non mise en cause
  const offline = { data, failed: false, expired: false };
  healthFailed(offline, new Error('Serveur injoignable'));
  assert.deepEqual(offline, { data, failed: true, expired: false });
});

// Navigateur factice pour importer api.js
function fakeBrowser() {
  const store = () => ({ getItem: () => null, setItem() {}, removeItem() {} });
  globalThis.localStorage = store();
  globalThis.sessionStorage = store();
  globalThis.window = {
    location: { hash: '' },
    addEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  globalThis.document = { documentElement: { dataset: {} }, querySelector: () => null };
}

test('api.js : en-tête pilote sur /api/control/, routes health', async () => {
  fakeBrowser();
  const sent = [];
  globalThis.fetch = async (url, { method, headers }) => {
    sent.push({ url, method, headers });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const api = await import('../../panel/src/api.js');
  await api.getProjectHealth(7);
  api.pilot.key = 'Ab3_-xYz0123456789AbCdE';
  await api.getPilotHealth();
  await api.showLowerthird(3); // toute action du téléphone
  assert.deepEqual(sent.map((s) => [s.method, s.url]), [
    ['GET', '/api/projects/7/health'],
    ['POST', '/api/control/Ab3_-xYz0123456789AbCdE/health'],
    ['POST', '/api/control/Ab3_-xYz0123456789AbCdE/lowerthird/3/show'],
  ]);
  assert.equal(sent[0].headers['X-OverlayHub-Pilote'], undefined);
  for (const s of sent.slice(1)) assert.deepEqual(s.headers, { 'X-OverlayHub-Pilote': '1' });
});

test('api.js : un 401 sur le relevé d\'état ne déconnecte pas ; l\'action suivante, si', async () => {
  fakeBrowser();
  const api = await import('../../panel/src/api.js');
  api.pilot.key = null;
  api.session.token = 'jeton-expire';
  api.session.expired = false;
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'Session expirée' }) });
  await assert.rejects(api.getProjectHealth(7), (e) => e.status === 401);
  assert.equal(api.session.token, 'jeton-expire');
  assert.equal(api.session.expired, false);
  await assert.rejects(api.listProjects());
  assert.equal(api.session.token, '');
  assert.equal(api.session.expired, true);
});

test('tuiles de l’administration : niveau en mot et icône, jamais vert sans relevé', () => {
  const word = (level, value) => tileLevel({ level, value }).word;
  assert.equal(word('ok', '12 ms'), 'OK');
  assert.equal(word('warn', '10 % libre'), 'Attention');
  assert.equal(word('down', null), 'En panne');
  assert.equal(word('absent', 'non installé'), 'Non installé');
  assert.equal(word('absent', 'non disponible'), 'Non disponible');
  assert.equal(word('absent', null), 'Non disponible');
  assert.deepEqual(tileLevel({ level: 'ok' }), { tone: 'ok', icon: 'check', word: 'OK' });
  assert.equal(tileLevel({ level: 'down' }).tone, 'down');
  // Relevé périmé : inconnu, quel que soit le dernier niveau
  assert.deepEqual(tileLevel({ level: 'ok' }, true), { tone: 'idle', icon: 'minus', word: 'Inconnu' });
});

test('Ignorer : masquée tout de suite, puis confirmée par le serveur', async () => {
  const ignored = new Set();
  let sent = null;
  await ignoreOutput('a-1', async (id) => { sent = [id, ignored.has(id)]; }, ignored);
  assert.deepEqual(sent, ['a-1', true]);
  assert.ok(ignored.has('a-1'));
});

test('Ignorer : en échec la ligne revient ; déjà retirée par un autre appareil (404), elle reste masquée', async () => {
  const fail = (status) => async () => { throw Object.assign(new Error('Serveur injoignable'), { status }); };
  const ignored = new Set();
  await assert.rejects(ignoreOutput('a-1', fail(undefined), ignored), /injoignable/);
  assert.equal(ignored.size, 0);
  await ignoreOutput('a-1', fail(404), ignored);
  assert.ok(ignored.has('a-1'));
});

test('overlay ouvert depuis le panel : essai=1 ; les adresses à copier dans vMix n\'en ont pas', () => {
  assert.equal(trialUrl('/o/cle/pause'), '/o/cle/pause?essai=1');
  assert.equal(trialUrl('/o/cle/live?debug=1'), '/o/cle/live?debug=1&essai=1');
  assert.equal(trialUrl(undefined), undefined);
  const source = (name) => readFileSync(new URL(`../../panel/src/components/${name}.vue`, import.meta.url), 'utf8');
  assert.match(source('ScreenCard'), /:href="trialUrl\(currentProject\.urls\[kind\]\)"/);
  assert.doesNotMatch(source('AddressesCard'), /essai|trialUrl/);
});
