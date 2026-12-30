// Thème par IA sans clé : prompt, lecture de la réponse collée, routes derrière AI_BETA
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, bearer } from './helpers.js';

delete process.env.AI_BETA;
prepareEnv();
const app = await makeApp();
after(() => app.close());

const { buildThemePrompt, parseAiAnswer, EMBEDDED_FONTS } = await import('../src/ai/theme.js');
const { config, loadConfig } = await import('../src/config.js');

const token = await loginToken(app);
const call = (method, url, payload) => app.inject({ method, url, headers: bearer(token), payload });
const project = (await call('POST', '/api/projects', { name: 'IA', type: 'talkshow', style: 'gaming' })).json();
const AI = `/api/projects/${project.id}/ai`;

const answer = (theme) => JSON.stringify({ theme, backgrounds: { intro: 'Vagues', pause: 'Calme', end: 'Confettis' } });

test('polices embarquées : les familles de overlays/fonts', () => {
  assert.deepEqual(EMBEDDED_FONTS, ['Fredoka', 'Inter', 'Montserrat', 'Nunito', 'Orbitron', 'Rajdhani']);
});

test('prompt contient le type, le style et le gabarit JSON', () => {
  const input = { pitch: 'Tournoi de handball', mood: 'festive', type: 'jeux-irl', style: 'mignon', fonts: ['Inter'] };
  const prompt = buildThemePrompt(input);
  for (const part of ['Tournoi de handball', 'festive', 'Jeux IRL', 'mignon', 'Inter', '#rrggbb', '4,5:1',
    '"theme"', '"primary"', '"secondary"', '"bg"', '"text"', '"panel"', '"panelText"', '"highlight"', '"font"',
    '"fontBody"', '"backgrounds"', '"intro"', '"pause"', '"end"', '"videoPrompt"']) {
    assert.ok(prompt.includes(part), part);
  }
  assert.ok(!prompt.includes('imposée'));
  assert.match(buildThemePrompt({ ...input, lockedFont: 'Marque' }), /police des titres est imposée.*Marque/);
});

test('réponse avec texte autour → JSON extrait', () => {
  const text = `Voici {ma} proposition :\n\`\`\`json\n${answer({ primary: '#112233', font: 'orbitron' })}\n\`\`\`\nAutre : {"theme":{}}`;
  const r = parseAiAnswer(text);
  assert.deepEqual(r.theme, { primary: '#112233', font: 'Orbitron' });
  assert.deepEqual(r.backgrounds, { intro: 'Vagues', pause: 'Calme', end: 'Confettis' });
  assert.equal(r.videoPrompt, '');
  assert.deepEqual(r.rejected, []);
  // accolade isolée avant l'objet, accolade dans une chaîne
  assert.equal(parseAiAnswer('a { b {"videoPrompt":"x } y"}').videoPrompt, 'x } y');
});

test('couleur \'red\' → rejetée, autres gardées', () => {
  const r = parseAiAnswer(answer({ primary: 'red', secondary: '#00ff00', glow: 5, fontUrl: '/media/x' }));
  assert.deepEqual(r.theme, { secondary: '#00ff00' });
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0], /^primary/);
});

test('police inconnue → rejetée', () => {
  const r = parseAiAnswer(answer({ font: 'Comic Sans', fontBody: 'Nunito' }));
  assert.deepEqual(r.theme, { fontBody: 'Nunito' });
  assert.match(r.rejected[0], /^font : police/);
});

test('contraste text/bg < 4,5 → signalé dans warnings, couleurs gardées', () => {
  const r = parseAiAnswer(answer({ text: '#777777', bg: '#888888' }));
  assert.deepEqual(r.theme, { text: '#777777', bg: '#888888' });
  assert.deepEqual(r.rejected, []);
  assert.match(r.warnings[0], /contraste/i);
  assert.deepEqual(parseAiAnswer(answer({ text: '#ffffff', bg: '#000000' })).warnings, []);
});

test('réponse sans JSON → message, rien d\'autre', () => {
  for (const text of ['désolé', '{"theme": {"primary": "#112233",}}', undefined]) {
    const r = parseAiAnswer(text);
    assert.deepEqual(r.theme, {});
    assert.equal(r.rejected.length, 1);
  }
});

test('AI_BETA absent → 404', async () => {
  assert.equal(config.aiBeta, false);
  assert.equal(loadConfig({ AI_BETA: 'true' }).aiBeta, true);
  assert.equal(loadConfig({ AI_BETA: '1' }).aiBeta, false);
  for (const path of ['prompt', 'parse']) {
    const res = await call('POST', `${AI}/${path}`, {});
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error, 'Fonction désactivée');
  }
});

test('AI_BETA : prompt du projet et lecture sans écriture', async () => {
  config.aiBeta = true;
  const { prompt } = (await call('POST', `${AI}/prompt`, { pitch: 'Soirée rétro' })).json();
  for (const part of ['Soirée rétro', 'Talkshow', 'gaming']) assert.ok(prompt.includes(part), part);
  const before = (await call('GET', `/api/projects/${project.id}`)).json();
  const res = await call('POST', `${AI}/parse`, { text: answer({ primary: '#123456' }) });
  assert.deepEqual(res.json().theme, { primary: '#123456' });
  assert.deepEqual((await call('GET', `/api/projects/${project.id}`)).json(), before);
  assert.equal((await call('POST', `${AI}/parse`, { text: 'x'.repeat(20001) })).statusCode, 400);
});

test('police non textuelle → rejetée sans erreur', () => {
  const r = parseAiAnswer('{"theme":{"font":{"toString":1},"fontBody":["Inter"]}}');
  assert.deepEqual(r.theme, {});
  assert.deepEqual(r.rejected, ['font : police inconnue', 'fontBody : police inconnue',
    'Aucune couleur ni police reconnue (clé "theme" attendue)']);
});

test('20 000 accolades → réponse rapide, pas de JSON', () => {
  const start = performance.now();
  const r = parseAiAnswer('{'.repeat(20000));
  assert.ok(performance.now() - start < 500);
  assert.match(r.rejected[0], /Aucun objet JSON/);
});

test('contraste panelText/panel < 4,5 → signalé dans warnings', () => {
  const r = parseAiAnswer(answer({ panelText: '#777777', panel: '#888888' }));
  assert.deepEqual(r.rejected, []);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /contraste.*cadre/i);
});

test('police importée : imposée dans le prompt, retirée de la lecture', async () => {
  config.aiBeta = true;
  const { db } = await import('../src/db/index.js');
  db.prepare('UPDATE events SET config = ? WHERE id = ?')
    .run(JSON.stringify({ theme: { font: 'Marque', fontUrl: '/media/marque.woff2' } }), project.id);
  const { prompt } = (await call('POST', `${AI}/prompt`, {})).json();
  assert.match(prompt, /police des titres est imposée.*Marque/);
  const r = (await call('POST', `${AI}/parse`, { text: answer({ font: 'Inter', fontBody: 'Nunito' }) })).json();
  assert.deepEqual(r.theme, { fontBody: 'Nunito' });
  assert.deepEqual(r.rejected, ['police des titres imposée par la police importée']);
});

test('GET /api/me : aiBeta seulement si AI_BETA', async () => {
  config.aiBeta = false;
  assert.equal('aiBeta' in (await call('GET', '/api/me')).json(), false);
  config.aiBeta = true;
  assert.equal((await call('GET', '/api/me')).json().aiBeta, true);
});

test('police de texte importée : imposée dans le prompt, retirée de la lecture', async () => {
  config.aiBeta = true;
  const { db } = await import('../src/db/index.js');
  db.prepare('UPDATE events SET config = ? WHERE id = ?')
    .run(JSON.stringify({ theme: { fontBody: 'Corps', fontBodyUrl: '/media/corps.woff2' } }), project.id);
  const { prompt } = (await call('POST', `${AI}/prompt`, {})).json();
  assert.match(prompt, /police des textes est imposée.*Corps/);
  const r = (await call('POST', `${AI}/parse`, { text: answer({ font: 'Inter', fontBody: 'Nunito' }) })).json();
  assert.deepEqual(r.theme, { font: 'Inter' });
  assert.deepEqual(r.rejected, ['police du texte imposée par la police importée']);
});

test('JSON de la mauvaise forme : signalé', () => {
  for (const text of ['{"primary":"#123456"}', '{"theme":"bleu"}', '{"theme":{}}']) {
    assert.deepEqual(parseAiAnswer(text).rejected, ['Aucune couleur ni police reconnue (clé "theme" attendue)'], text);
  }
});

test('contraste : la couleur absente de la réponse vient du thème du projet', async () => {
  config.aiBeta = true;
  const { db } = await import('../src/db/index.js');
  db.prepare('UPDATE events SET config = ? WHERE id = ?')
    .run(JSON.stringify({ theme: { bg: '#000000' } }), project.id);
  const low = (await call('POST', `${AI}/parse`, { text: '{"theme":{"text":"#111111"}}' })).json();
  assert.deepEqual(low.theme, { text: '#111111' });
  assert.match(low.warnings[0], /texte \/ fond/);
  const ok = (await call('POST', `${AI}/parse`, { text: '{"theme":{"text":"#ffffff"}}' })).json();
  assert.deepEqual(ok.warnings, []);
});
