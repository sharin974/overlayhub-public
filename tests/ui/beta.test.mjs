// Onglet Beta, thème par IA (panel/src/beta.js et sources Vue, sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectTabs, previewColors, previewFonts, betaState, clearBetaStates, applicableTheme,
  stepLabel, hasMagnificKey, draftFrom,
  canStart, canAbandon, otherMemberNote } from '../../panel/src/beta.js';
import { parseRoute } from '../../panel/src/router.js';

const lire = (chemin) => readFileSync(new URL(`../../panel/src/${chemin}`, import.meta.url), 'utf8');

test('onglet Beta : après Pilotage, seulement si aiBeta', () => {
  for (const user of [null, {}, { aiBeta: false }]) assert.ok(!projectTabs(user).some(([t]) => t === 'beta'));
  assert.deepEqual(projectTabs({ aiBeta: true }).slice(-2), [['pilotage', 'Pilotage'], ['beta', 'Beta']]);
  assert.deepEqual(parseRoute('#/p/3/beta'), { name: 'project', id: 3, tab: 'beta' });
  // Adresse directe sans aiBeta : la vue retombe sur la Régie
  assert.match(lire('views/ProjectView.vue'), /tabs\.value\.some\(\(\[t\]\) => t === route\.tab\) \? route\.tab : 'regie'/);
});

test('aperçu : seulement les clés renvoyées par le serveur', () => {
  const theme = { primary: '#123456', font: 'Inter' };
  assert.deepEqual(previewColors(theme), [['primary', 'Couleur principale', '#123456']]);
  assert.deepEqual(previewFonts(theme), [['font', 'Police des titres', 'Inter']]);
});

test('libellés, et aucune écriture avant « Appliquer le thème »', () => {
  const vue = lire('components/BetaAiCard.vue');
  for (const label of ['Fabriquer le prompt', 'Coller la réponse', 'Appliquer le thème']) assert.ok(vue.includes(label), label);
  assert.equal(vue.match(/setTheme\(/g).length, 1);
  assert.match(vue, /applicableTheme\(s\.preview\.theme, live\.event\.theme\)/);
  // Une seule application par réponse (sinon « Annuler » perd le thème d'origine)
  assert.match(vue, /:disabled="s\.applied \|\|/);
  assert.match(vue, /@click="apply">Appliquer le thème</);
  assert.doesNotMatch(vue, /updateEvent|updateScreen/);
});

test('saisie gardée par projet, vidée à la déconnexion', () => {
  betaState(1).pitch = 'Gala';
  assert.equal(betaState(1).pitch, 'Gala');
  assert.equal(betaState(2).pitch, '');
  clearBetaStates();
  assert.equal(betaState(1).pitch, '');
});

test('police importée entre l’aperçu et « Appliquer » : non remplacée', () => {
  const theme = { bg: '#000000', font: 'Inter', fontBody: 'Nunito' };
  assert.deepEqual(applicableTheme(theme, { fontUrl: '/m/a.woff2', fontBodyUrl: '' }), { bg: '#000000', fontBody: 'Nunito' });
  assert.deepEqual(applicableTheme(theme, { fontBodyUrl: '/m/b.woff2' }), { bg: '#000000', font: 'Inter' });
  assert.deepEqual(applicableTheme(theme, {}), theme);
});

test('Magnific : clé utilisable, étapes en français, champs repris de l’aperçu', () => {
  assert.equal(hasMagnificKey(null), false);
  assert.equal(hasMagnificKey([]), false);
  assert.equal(hasMagnificKey([{ provider: 'magnific', unreadable: true }]), false);
  assert.equal(hasMagnificKey([{ provider: 'magnific', last4: 'abcd' }]), true);
  assert.equal(stepLabel({ step: 'images', images: { intro: '/media/a' } }), 'Création des images (1 sur 3 reçues)');
  for (const [step, label] of [['video', 'Création de la vidéo'], ['convert', 'Conversion de la vidéo'],
    ['ready', 'Fonds prêts : à appliquer'], ['failed', 'La génération a échoué']]) {
    assert.equal(stepLabel({ step }), label);
  }
  assert.deepEqual(draftFrom({ backgrounds: { intro: 'a' } }), { backgrounds: { intro: 'a', pause: '', end: '' }, videoPrompt: '' });
});

test('Magnific : bouton sans clé, erreur de l’API, lecture seule, avancée relue', () => {
  const vue = lire('components/BetaGenerateCard.vue');
  assert.match(vue, /:disabled="!hasMagnificKey\(keys\) \|\| busy\('ai:run'\)"/);
  assert.match(vue, /href="#\/compte"/);
  assert.ok(vue.includes('Chaque génération consomme des crédits de votre compte Magnific'));
  // Erreur affichée telle que l'API la renvoie
  assert.match(vue, /error\.value = message;/);
  assert.match(vue, /role="alert">\{\{ loadError \}\}/);
  assert.match(vue, /role="alert">\{\{ keysError \}\}/);
  // Relecture sans run() ; « Annuler » oublié après application du thème
  assert.doesNotMatch(vue, /run\((aiCurrentRun|listAiKeys)/);
  assert.match(vue, /patch\.theme\) ui\.lastChange = null/);
  // Région d'annonce hors de la carte conditionnelle
  assert.match(vue, /<p class="sr-only" role="status">[^\n]*\n\s*<article/);
  assert.match(vue, /role="alert">\{\{ error \}\}/);
  assert.match(vue, /role="alert">\{\{ current\.error \}\}/);
  assert.match(vue, /v-if="current\?\.step === 'ready' && mine"/);
  assert.match(vue, /watch\(\(\) => live\.aiRun, load\)/);
  assert.match(lire('api.js'), /'ai:progress': \(d\) => \{ live\.aiRun = d\.run; \}/);
  assert.match(lire('components/BetaAiCard.vue'), /<BetaGenerateCard \/>/);
});

test('Magnific : qui peut générer, abandonner, et mention pour les autres', () => {
  const run = (step) => ({ step, userId: 1 });
  assert.equal(canStart({}, {}, null), true);
  assert.equal(canStart(null, {}, null), false);
  for (const step of ['images', 'video', 'convert', 'ready']) assert.equal(canStart({}, {}, run(step)), false);
  for (const step of ['failed', 'applied']) assert.equal(canStart({}, {}, run(step)), true);
  for (const step of ['convert', 'ready', 'failed']) assert.equal(canAbandon(run(step), 2), true);
  for (const step of ['images', 'video']) {
    assert.equal(canAbandon(run(step), 1), true);
    assert.equal(canAbandon(run(step), 2), false);
  }
  assert.equal(canAbandon(run('convert'), 1), true);
  assert.match(otherMemberNote(run('convert'), 2), /abandonner, pas l’appliquer/);
  assert.equal(canAbandon(run('applied'), 1), false);
  assert.equal(canAbandon(null, 1), false);
  assert.equal(otherMemberNote(run('ready'), 1), '');
  assert.match(otherMemberNote(run('ready'), 2), /abandonner, pas l’appliquer/);
  assert.match(otherMemberNote(run('video'), 2), /lecture seule/);
});

test('IA locale : bouton si disponible, réponse remplie puis aperçu, sans écriture', () => {
  const vue = lire('components/BetaAiCard.vue');
  assert.match(vue, /v-if="local"[^>]*@click="generate">Générer avec l’IA locale</);
  assert.match(vue, /s\.answer = reponse;\s*read\(\);/);
  // Délai du panel plus long que celui de l'api (5 min), sinon abandon au bout de 15 s
  assert.match(lire('api.js'), /projectUrl\('\/ai\/local'\), \{ prompt \}, session\.token, \{ timeoutMs: 310_000 \}/);
  // Et nginx de même (60 s par défaut)
  const nginx = readFileSync(new URL('../../nginx/nginx.conf', import.meta.url), 'utf8');
  assert.match(nginx, /\/ai\/local\$ \{\s*proxy_read_timeout 6m;/);
  const compose = readFileSync(new URL('../../docker-compose.yml', import.meta.url), 'utf8');
  for (const v of ['OLLAMA_URL', 'OLLAMA_MODEL']) assert.ok(compose.includes(`${v}: \${${v}:-}`), v);
});
