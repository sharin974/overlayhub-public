// Mode pilote du panel : route #/pilote, adresses des actions de la Régie, état « pilot » d'api.js
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, routeHash } from '../../panel/src/router.js';
import { regieRequest } from '../../panel/src/regieRoutes.js';

const KEY = 'Ab3_-xYz0123456789AbCdE';

test('routeur : #/pilote/<clé>', () => {
  assert.deepEqual(parseRoute(`#/pilote/${KEY}`), { name: 'pilot', key: KEY });
  assert.deepEqual(parseRoute('#/pilote'), { name: 'pilot', key: null });
  assert.deepEqual(parseRoute('#/pilote/'), { name: 'pilot', key: null });
  assert.deepEqual(parseRoute('#/pilote/abc'), { name: 'pilot', key: null, invalid: true });
  assert.deepEqual(parseRoute(`#/pilote/${'a'.repeat(65)}`), { name: 'pilot', key: null, invalid: true });
  assert.equal(routeHash({ name: 'pilot', key: KEY }), `#/pilote/${KEY}`);
  assert.equal(routeHash({ name: 'pilot', key: null }), '#/pilote');
});

test('actions : routes Companion avec une clé, routes du projet sans', () => {
  // action, arguments, suite de l'adresse par clé, suite de l'adresse du projet, corps (projet seulement)
  const cases = [
    ['asset', { key: 'logo', action: 'toggle' }, '/logo/toggle', '/assets/logo/toggle'],
    ['showLowerthird', { id: 3 }, '/lowerthird/3/show', '/lowerthirds/3/show'],
    ['showQuestion', { id: 5 }, '/question/5/show', '/quiz/questions/5/show'],
    ['teamScore', { id: 4, action: 'win' }, '/team/4/win', '/teams/4/score/win'],
    ['adjustTeamPoints', { id: 4, delta: -2 }, '/team/4/add/-2', '/teams/4/points', { delta: -2 }],
    ['resetScores', undefined, '/teams/reset', '/teams/reset'],
    ['showChallenge', { id: 6 }, '/challenge/6/show', '/challenges/6/show'],
    ['announceChallenge', { id: 6 }, '/challenge/6/announce', '/challenges/6/announce'],
    ['awardChallenge', { id: 6, teamId: 2 }, '/challenge/6/award/2', '/challenges/6/award/2'],
    ['showAudience', { id: 8 }, '/audience/8/show', '/audience/8/show'],
    ['showChat', { id: 9 }, '/chat/9/show', '/chat/9/show'],
  ];
  for (const [action, args, byKey, byProject, body] of cases) {
    assert.deepEqual(regieRequest(action, args, { key: KEY }), { method: 'POST', url: `/api/control/${KEY}${byKey}` }, action);
    assert.deepEqual(regieRequest(action, args, { pid: 7 }),
      { method: 'POST', url: `/api/projects/7${byProject}`, ...(body ? { body } : {}) }, action);
  }
  assert.throws(() => regieRequest('inconnue', {}, { pid: 7 }));
});

// ---------- api.js, avec un navigateur factice (à poser avant de l'importer) ----------

const stored = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) };
};
globalThis.localStorage = stored();
globalThis.sessionStorage = stored();
sessionStorage.setItem('overlayhub-token', 'jeton-du-panel'); // même navigateur : un panel est connecté
globalThis.window = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
globalThis.document = { documentElement: { dataset: {} }, querySelector: () => null };
globalThis.location = { protocol: 'http:', host: 'nuc' };

const sockets = [];
globalThis.WebSocket = class {
  static OPEN = 1;
  readyState = 1;
  constructor(url) { this.url = url; sockets.push(this); }
  close() { this.readyState = 3; }
  receive(type, data) { this.onmessage?.({ data: JSON.stringify({ type, data }) }); }
};

const calls = [];
let revoked = false; // la clé n'est plus acceptée par le serveur
const sessionBody = {
  project: { name: 'Finale', type: 'jeux', style: 'gaming', layers: ['quiz'], publicKey: 'publique' },
  questions: [{ id: 1, question: 'Capitale ?' }],
};
globalThis.fetch = async (url, { method, headers }) => {
  calls.push({ method, url, auth: headers.Authorization });
  const refused = revoked && url.startsWith('/api/control/');
  const data = refused ? { error: 'Clé de contrôle invalide' } : url.endsWith('/session') ? sessionBody : {};
  return { ok: !refused, status: refused ? 401 : 200, json: async () => data };
};

const api = await import('../../panel/src/api.js');
const { pilot, live, currentProject, session, ui, PILOT_STORAGE_KEY } = api;
const settle = () => new Promise((r) => setImmediate(r));

afterEach(() => {
  api.leavePilot();
  revoked = false;
  calls.length = 0;
  sockets.length = 0;
});

test('entrée : session lue par la clé, sans Authorization, temps réel en « pilot=1 »', async () => {
  await api.enterPilot(KEY);
  assert.equal(pilot.state, 'ready');
  assert.deepEqual(calls, [{ method: 'POST', url: `/api/control/${KEY}/session`, auth: undefined }]);
  assert.equal(currentProject.name, 'Finale');
  assert.equal(currentProject.publicKey, 'publique');
  assert.deepEqual(currentProject.layers, ['quiz']);
  assert.equal(currentProject.id, null);
  assert.deepEqual(live.questions, sessionBody.questions);
  assert.equal(sockets[0].url, 'ws://nuc/ws?p=publique&pilot=1');
  assert.equal(localStorage.getItem(PILOT_STORAGE_KEY), KEY);
  assert.equal(PILOT_STORAGE_KEY, 'overlayhub-pilot-key');
});

test('actions et relecture des questions : jamais les routes du projet ni le jeton du panel', async () => {
  await api.enterPilot(KEY);
  calls.length = 0;
  await api.assetAction('logo', 'toggle');
  await api.adjustTeamPoints(4, 5);
  await api.setThemePref('night');
  sockets[0].receive('state:full', { teams: [] }); // (re)connexion : session relue
  sockets[0].receive('quiz:update', { live: live.quiz, changed: true });
  await settle();
  assert.deepEqual(calls.map((c) => c.url), [
    `/api/control/${KEY}/logo/toggle`,
    `/api/control/${KEY}/team/4/add/5`,
    `/api/control/${KEY}/session`,
    `/api/control/${KEY}/session`,
  ]);
  assert.ok(calls.every((c) => c.auth === undefined));
  assert.equal(sockets.length, 1);
});

test('clé refusée sur une action : « expiré », clé oubliée, session du panel intacte', async () => {
  await api.enterPilot(KEY);
  revoked = true;
  await api.run(() => api.assetAction('logo', 'show'));
  assert.equal(pilot.state, 'expired');
  assert.equal(pilot.key, KEY); // toujours en mode pilote : rien ne part vers les routes du projet
  assert.equal(localStorage.getItem(PILOT_STORAGE_KEY), null);
  assert.equal(ui.error, '');
  assert.equal(currentProject.name, '');
  assert.deepEqual(live.questions, []);
  assert.equal(sockets[0].readyState, 3);
  assert.equal(session.token, 'jeton-du-panel');
});

test('fermeture 4401 : session relue, « expiré », pas de reconnexion', async () => {
  await api.enterPilot(KEY);
  revoked = true;
  sockets[0].onclose({ code: 4401 });
  await settle();
  assert.equal(pilot.state, 'expired');
  assert.equal(sockets.length, 1);
});

test('projet supprimé : « deleted », état vidé', async () => {
  await api.enterPilot(KEY);
  sockets[0].receive('project:deleted', { id: 1 });
  assert.equal(pilot.state, 'deleted');
  assert.equal(currentProject.name, '');
  assert.equal(localStorage.getItem(PILOT_STORAGE_KEY), null);
});

test('clé hors format : « invalid », aucune requête', async () => {
  await api.enterPilot('abc');
  assert.equal(pilot.state, 'invalid');
  assert.equal(pilot.key, null);
  assert.equal(calls.length, 0);
});

test('« Oublier ce lien » : clé retirée, mode quitté', async () => {
  await api.enterPilot(KEY);
  api.forgetPilot();
  assert.equal(localStorage.getItem(PILOT_STORAGE_KEY), null);
  assert.deepEqual({ ...pilot }, { key: null, state: 'idle' });
});

test('retour au panel : routes du projet avec le jeton, temps réel en « panel=1 »', async () => {
  await api.enterPilot(KEY);
  api.openCreatedProject({ id: 7, name: 'Panel', publicKey: 'autre' }); // ouvrir un projet quitte le pilotage
  assert.equal(pilot.key, null);
  api.leavePilot(); // tardif : sans effet sur le projet ouvert
  assert.equal(currentProject.id, 7);
  assert.equal(sockets.at(-1).url, 'ws://nuc/ws?p=autre&panel=1');
  calls.length = 0;
  await api.showAudience(8);
  assert.deepEqual(calls, [{ method: 'POST', url: '/api/projects/7/audience/8/show', auth: 'Bearer jeton-du-panel' }]);
  api.leaveProject();
});
