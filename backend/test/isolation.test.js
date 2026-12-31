// Review Focus 1 : un identifiant de projet deviné ne donne accès à rien.
// Toutes les routes /api/projects/:pid… sont découvertes à l'exécution (app.projectRoutes, tenu par
// un hook onRoute) : celles ajoutées plus tard sont couvertes sans toucher à ce test.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createUser, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
after(() => app.close());

const PASSWORD = 'mot-de-passe-solide';
const admin = await loginToken(app);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
const call = (token, method, url, payload) => app.inject({ method, url, headers: bearer(token), payload });

await createUser(app, admin, { username: 'compte-a', password: PASSWORD });
await createUser(app, admin, { username: 'compte-b', password: PASSWORD });
const a = await loginToken(app, 'compte-a', PASSWORD, '10.4.0.1');
const b = await loginToken(app, 'compte-b', PASSWORD, '10.4.0.2');
const projectA = (await call(a, 'POST', '/api/projects', { name: 'Projet A' })).json();
const projectB = (await call(b, 'POST', '/api/projects', { name: 'Projet B' })).json();

const P = (project) => `/api/projects/${project.id}`;
// État public sans l'heure du serveur (seule valeur qui change d'un appel à l'autre)
const publicState = async (project) => {
  const { serverTime, ...rest } = (await app.inject(`/api/state/${project.publicKey}`)).json();
  return rest;
};

// Adresse concrète : :pid = projet de A, autres paramètres = 1, joker = x
const concrete = (url) => url.replace(':pid', String(projectA.id)).replace(/:\w+/g, '1').replace(/\*/g, 'x');

test('routes de projet découvertes, toutes protégées par loadProject', () => {
  const routes = app.projectRoutes;
  const seen = new Set(routes.map((r) => `${r.method} ${r.url}`));
  for (const expected of ['GET /api/projects/:pid', 'PATCH /api/projects/:pid', 'DELETE /api/projects/:pid',
    'POST /api/projects/:pid/transfer', 'POST /api/projects/:pid/control-key']) {
    assert.ok(seen.has(expected), `route attendue : ${expected}`);
  }
  for (const r of routes) {
    assert.ok(r.guarded, `${r.method} ${r.url} n'utilise pas loadProject`);
    // loadProject lit req.params.pid : toute route /api/projects/:… doit nommer ce paramètre :pid
    assert.equal(r.url.match(/^\/api\/projects\/:(\w+)/)?.[1], 'pid', `${r.method} ${r.url} : premier paramètre autre que :pid`);
  }
  // Routes du contenu d'un projet (Task 6) bien relevées
  for (const expected of ['POST /api/projects/:pid/assets/:key/:action', 'POST /api/projects/:pid/sponsors',
    'PATCH /api/projects/:pid/lowerthirds/:id', 'DELETE /api/projects/:pid/quiz/questions/:id',
    'PATCH /api/projects/:pid/teams/:id', 'PATCH /api/projects/:pid/screens/:kind', 'POST /api/projects/:pid/demo',
    'POST /api/projects/:pid/media/convert', 'GET /api/projects/:pid/jobs', 'DELETE /api/projects/:pid/jobs/:id',
    'PUT /api/projects/:pid/screens/:kind/media/:mediaId', 'DELETE /api/projects/:pid/media/:mediaId',
    'POST /api/projects/:pid/ai/prompt', 'POST /api/projects/:pid/ai/parse', 'POST /api/projects/:pid/ai/local',
    'POST /api/projects/:pid/ai/runs', 'GET /api/projects/:pid/ai/runs/current',
    'POST /api/projects/:pid/ai/runs/:id/apply', 'DELETE /api/projects/:pid/ai/runs/:id']) {
    assert.ok(seen.has(expected), `route attendue : ${expected}`);
  }
});

test('le compte B reçoit 404 sur chaque route du projet de A, et rien ne change', async () => {
  // Liste des projets de A, sans la place disque (elle bouge d'elle-même)
  const projectsOfA = async () => { const { disk, ...rest } = (await call(a, 'GET', '/api/projects')).json(); return rest; };
  const before = await projectsOfA();
  const stateBefore = await publicState(projectA);
  assert.equal(before.perso[0].id, projectA.id);
  for (const r of app.projectRoutes) {
    const url = concrete(r.url);
    const res = await call(b, r.method, url, r.method === 'GET' || r.method === 'HEAD' ? undefined : {});
    assert.equal(res.statusCode, 404, `${r.method} ${url}`);
    if (r.method !== 'HEAD') assert.equal(res.json().error, 'Projet introuvable', `${r.method} ${url}`);
  }
  assert.deepEqual(await projectsOfA(), before);
  assert.deepEqual(await publicState(projectA), stateBefore);
  // B garde son propre projet
  assert.equal((await call(b, 'GET', `/api/projects/${projectB.id}`)).statusCode, 200);
});

test('le compte B, sur son propre projet, ne touche à aucun élément du projet de A', async () => {
  // Contenu de A : un partenaire, un lower third, une question, une équipe
  const form = new FormData();
  form.append('name', 'Partenaire A');
  form.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png');
  const sponsor = (await app.inject({ method: 'POST', url: `${P(projectA)}/sponsors`, payload: form, headers: bearer(a) })).json()[0];
  const lt = (await call(a, 'POST', `${P(projectA)}/lowerthirds`, { kind: 'text', title: 'Invité A' })).json()[0];
  const question = (await call(a, 'POST', `${P(projectA)}/quiz/questions`, { question: 'Q A ?', correct: 'Oui', wrong: ['Non'] })).json().questions[0];
  const team = (await call(a, 'POST', `${P(projectA)}/teams`, { name: 'Équipe A' })).json()[0];
  assert.ok(sponsor?.id && lt?.id && question?.id && team?.id);

  const questionsA = async () => (await call(a, 'GET', `${P(projectA)}/quiz/questions`)).json();
  const stateBefore = await publicState(projectA);
  const questionsBefore = await questionsA();

  const attempts = [
    ['PATCH', `sponsors/${sponsor.id}`, { name: 'Pirate', active: false }, 'Partenaire introuvable'],
    ['DELETE', `sponsors/${sponsor.id}`, undefined, 'Partenaire introuvable'],
    ['PATCH', `lowerthirds/${lt.id}`, { title: 'Pirate' }, 'Lower third introuvable'],
    ['DELETE', `lowerthirds/${lt.id}`, undefined, 'Lower third introuvable'],
    ['POST', `lowerthirds/${lt.id}/show`, undefined, 'Lower third introuvable'],
    ['PUT', `quiz/questions/${question.id}`, { question: 'Pirate ?', correct: 'a', wrong: ['b'] }, 'Question introuvable'],
    ['DELETE', `quiz/questions/${question.id}`, undefined, 'Question introuvable'],
    ['POST', `quiz/questions/${question.id}/show`, undefined, 'Question introuvable'],
    ['PATCH', `teams/${team.id}`, { name: 'Pirate', points: 99 }, 'Équipe introuvable'],
    ['DELETE', `teams/${team.id}`, undefined, 'Équipe introuvable'],
    ['POST', `teams/${team.id}/score/plus`, undefined, 'Équipe introuvable'],
  ];
  for (const [method, path, payload, error] of attempts) {
    const res = await call(b, method, `${P(projectB)}/${path}`, payload);
    assert.equal(res.statusCode, 404, `${method} ${path}`);
    assert.equal(res.json().error, error, `${method} ${path}`);
  }
  // Ordres envoyés avec les ids de A : sans effet sur A
  for (const path of ['sponsors/order', 'lowerthirds/order', 'quiz/order', 'teams/order']) {
    const ids = [sponsor.id, lt.id, question.id, team.id];
    assert.equal((await call(b, 'PUT', `${P(projectB)}/${path}`, { ids })).statusCode, 200, path);
  }

  assert.deepEqual(await publicState(projectA), stateBefore);
  assert.deepEqual(await questionsA(), questionsBefore);
});
