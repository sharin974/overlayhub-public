import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject, bearer } from './helpers.js';

prepareEnv();
const app = await makeApp();
const { db } = await import('../src/db/index.js');
after(() => app.close());

const token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, headers: bearer(token), payload });
const patch = (p, body) => call('PATCH', `/api/projects/${p.id}`, body);
const state = async (p) => (await app.inject({ method: 'GET', url: `/api/state/${p.publicKey}` })).json();
const column = (p, name) => db.prepare(`SELECT ${name} FROM events WHERE id = ?`).pluck().get(p.id);

test('projet jeux-irl créé avec ses contenus', async () => {
  const p = await createProject(app, token, { name: 'Soirée quiz', type: 'jeux-irl', style: 'gaming' });
  assert.ok(p.layers.includes('challenge'));
  assert.ok(!p.layers.includes('topic'));
  const s = await state(p);
  assert.deepEqual(s.teams.map((t) => [t.name, t.short, t.color]), [
    ['Équipe rouge', 'ROU', '#e5484d'], ['Équipe bleue', 'BLE', '#3b82f6'],
  ]);
  assert.deepEqual(s.challenges.map((c) => [c.name, c.points]), [['Quiz', 3], ['Réflexe', 2], ['Finale', 5]]);
  assert.deepEqual(s.lowerthirds.map((l) => [l.title, l.subtitle]), [['Prénom Nom', 'Animation']]);
  assert.equal(s.screens.intro.title, 'Soirée quiz');
  assert.equal(s.screens.intro.showCountdown, true);
  assert.equal(s.screens.end.showTeams, true);
  assert.equal(s.assets.scoreboard.config.showPoints, true);
  assert.equal(s.assets.scoreboard.config.showRounds, false);
  assert.equal(s.event.theme.primary, '#00e5ff');
  assert.equal(s.event.theme.font, 'Orbitron');
});

test('projet talkshow', async () => {
  const p = await createProject(app, token, { name: 'Plateau', type: 'talkshow' });
  assert.ok(p.layers.includes('topic'));
  assert.ok(p.layers.includes('audience'));
  assert.ok(!p.layers.includes('scoreboard'));
  const s = await state(p);
  assert.equal(s.assets.topic.config.text, 'Sujet du jour');
  assert.deepEqual(s.lowerthirds.map((l) => [l.title, l.subtitle]), [['Prénom Nom', 'Animation'], ['Invité·e', 'Fonction']]);
  assert.equal(s.screens.intro.title, 'Plateau');
});

test('projet libre : aucun contenu ajouté', async () => {
  const p = await createProject(app, token, { name: 'Libre' });
  assert.equal(p.layers.length, 14);
  const s = await state(p);
  assert.equal(s.teams.length, 0);
  assert.equal(s.challenges.length, 0);
  assert.equal(s.lowerthirds.length, 0);
  assert.equal(s.screens.intro.title, '');
  assert.equal(s.event.theme.primary, '#e5484d');
});

test('la DA reste quand on change de style, et seuls les écarts sont enregistrés', async () => {
  const p = await createProject(app, token, { name: 'DA', style: 'mignon' });
  assert.equal((await patch(p, { theme: { primary: '#123456' } })).statusCode, 200);
  assert.deepEqual(JSON.parse(column(p, 'config')).theme, { primary: '#123456' });
  const res = await patch(p, { style: 'corporate' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().style, 'corporate');
  for (const theme of [res.json().theme, (await state(p)).event.theme]) {
    assert.equal(theme.primary, '#123456');
    assert.equal(theme.bg, '#0b1f3a');
    assert.equal(theme.font, 'Montserrat');
  }
});

test('thème complet déjà enregistré : le changement de style ne garde que les écarts', async () => {
  const p = await createProject(app, token, { name: 'Ancien' });
  const { THEME_DEFAULTS } = await import('../src/db/index.js');
  db.prepare('UPDATE events SET config = ? WHERE id = ?')
    .run(JSON.stringify({ theme: { ...THEME_DEFAULTS, primary: '#123456' } }), p.id);
  const theme = (await patch(p, { style: 'corporate' })).json().theme;
  assert.equal(theme.primary, '#123456');
  assert.equal(theme.bg, '#0b1f3a');
  assert.deepEqual(JSON.parse(column(p, 'config')).theme, { primary: '#123456' });
});

test('changer de style remet les positions à zéro', async () => {
  const p = await createProject(app, token, { name: 'Positions' });
  const layout = '{"logo":{"x":10,"y":0,"scale":1}}';
  db.prepare('UPDATE events SET layout = ? WHERE id = ?').run(layout, p.id);
  // Même style renvoyé : les positions restent
  assert.equal((await patch(p, { style: 'classique' })).statusCode, 200);
  assert.equal(column(p, 'layout'), layout);
  assert.equal((await patch(p, { style: 'gaming' })).statusCode, 200);
  assert.equal(column(p, 'layout'), '{}');
});

test('revenir au thème du style', async () => {
  const p = await createProject(app, token, { name: 'Retour', style: 'gaming' });
  await patch(p, { theme: { primary: '#123456' } });
  const res = await patch(p, { theme: null });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().theme.primary, '#00e5ff');
  assert.deepEqual(JSON.parse(column(p, 'config')).theme, {});
});

test('type immuable', async () => {
  const p = await createProject(app, token, { name: 'Type' });
  const res = await patch(p, { type: 'talkshow' });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error, 'Le type d\'un projet ne change pas');
});

test('duplication : type et style repris, sans contenus de départ', async () => {
  const src = await createProject(app, token, { name: 'Source', type: 'jeux-irl', style: 'gaming' });
  const copy = await createProject(app, token, { name: 'Copie', from: src.id });
  assert.equal(copy.type, 'jeux-irl');
  assert.equal(copy.style, 'gaming');
  const s = await state(copy);
  assert.equal(s.teams.length, 0);
  assert.equal(s.challenges.length, 0);
  assert.equal(s.lowerthirds.length, 0);
});

test('duplication avec un autre style : la DA suit, pas le thème du style source', async () => {
  const src = await createProject(app, token, { name: 'Source DA' });
  const { THEME_DEFAULTS } = await import('../src/db/index.js');
  // Thème complet tel qu'enregistré avant les kits : écrit en base, sans PATCH (qui le réduirait)
  db.prepare('UPDATE events SET config = ? WHERE id = ?')
    .run(JSON.stringify({ theme: { ...THEME_DEFAULTS, primary: '#654321' } }), src.id);
  const copy = await createProject(app, token, { name: 'Copie DA', from: src.id, style: 'corporate', copy: ['look'] });
  assert.equal(copy.style, 'corporate');
  const { theme } = (await state(copy)).event;
  assert.equal(theme.primary, '#654321');
  assert.equal(theme.bg, '#0b1f3a');
  assert.equal(theme.font, 'Montserrat');
});

test('style inconnu refusé', async () => {
  const p = await createProject(app, token, { name: 'Style' });
  assert.equal((await patch(p, { style: 'rose' })).statusCode, 400);
  assert.equal((await patch(p, { style: null })).statusCode, 400);
  assert.equal((await call('POST', '/api/projects', { name: 'X', style: 'rose' })).statusCode, 400);
});
