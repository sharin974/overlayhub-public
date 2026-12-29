// Kits côté panel : calques proposés selon le type, libellés des tuiles, chrono (panel/src/kits.js, sans navigateur)
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasLayer, consoleTile, TILE_LABELS, timerMs, formatTimer, participantWords, sectionsFor, POSITION_LABELS, positionKeysFor, snapPosition,
  LAYER_LABELS, chatView, chatThaw } from '../../panel/src/kits.js';
// backend/src/kits.js lit des fichiers à un chemin propre au conteneur : la liste est lue dans sa source
const LAYER_KEYS = [...readFileSync(new URL('../../backend/src/kits.js', import.meta.url), 'utf8')
  .match(/LAYER_KEYS = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('hasLayer : liste absente = tout, liste vide = aucun élément', () => {
  assert.equal(hasLayer(undefined, 'topic'), true);
  assert.equal(hasLayer(null, 'topic'), true);
  assert.equal(hasLayer([], 'topic'), false);
  assert.equal(hasLayer(['chat'], 'chat'), true);
  assert.equal(hasLayer(['lower'], 'topic'), false);
  assert.equal(hasLayer(['topic'], 'topic'), true);
});

test('libellés des tuiles Jeux IRL et talk-show', () => {
  assert.deepEqual(TILE_LABELS, {
    challenge: 'Carton d’épreuve',
    announce: 'Annonce plein écran',
    timer: 'Chrono',
    ranking: 'Classement',
    topic: 'Carton de sujet',
    audience: 'Question du public',
    chat: 'Message du chat',
  });
});

test('timerMs : compte à rebours, arrêté puis en marche', () => {
  assert.equal(timerMs({ mode: 'down', duration: 60, running: false, elapsed: 0 }, 1e6), 60000);
  assert.equal(timerMs({ mode: 'down', duration: 60, running: false, elapsed: 15000 }, 1e6), 45000);
  assert.equal(timerMs({ mode: 'down', duration: 60, running: true, startedAt: 1000, elapsed: 5000 }, 11000), 45000);
  // Jamais sous zéro
  assert.equal(timerMs({ mode: 'down', duration: 10, running: true, startedAt: 0, elapsed: 0 }, 60000), 0);
});

test('timerMs : chronomètre et valeurs manquantes', () => {
  assert.equal(timerMs({ mode: 'up', running: true, startedAt: 1000, elapsed: 2000 }, 4000), 5000);
  assert.equal(timerMs({ mode: 'up', running: false, elapsed: 7000 }, 99999), 7000);
  assert.equal(timerMs(null, 1000), 0);
  // Horloge en retard sur le départ : pas de temps négatif
  assert.equal(timerMs({ mode: 'up', running: true, startedAt: 5000, elapsed: 0 }, 1000), 0);
});

test('formatTimer : M:SS, arrondi selon le sens, 99:59 au plus', () => {
  assert.equal(formatTimer(60000, 'down'), '1:00');
  assert.equal(formatTimer(59001, 'down'), '1:00');
  assert.equal(formatTimer(1, 'down'), '0:01');
  assert.equal(formatTimer(0, 'down'), '0:00');
  assert.equal(formatTimer(1999, 'up'), '0:01');
  assert.equal(formatTimer(605000, 'up'), '10:05');
  assert.equal(formatTimer(200 * 60000, 'up'), '99:59');
});

test('participantWords : équipes par défaut, joueurs sur demande', () => {
  assert.equal(participantWords('teams').one, 'équipe');
  assert.equal(participantWords(undefined).none, 'Aucune équipe');
  assert.equal(participantWords('players').one, 'joueur');
  assert.equal(participantWords('players').the, 'le joueur');
  assert.equal(participantWords('players').none, 'Aucun joueur');
});

const addresses = (layers) => sectionsFor(layers).map(([s]) => s);

test('sectionsFor : Jeux IRL', () => {
  assert.deepEqual(
    addresses(['lower', 'quiz', 'scoreboard', 'logo', 'sponsors', 'clock', 'cta', 'challenge', 'announce', 'timer', 'ranking']),
    ['elements', 'partenaires', 'lower-thirds', 'epreuves', 'quiz', 'equipes', 'ecrans', 'positions', 'theme', 'parametres'],
  );
});

test('sectionsFor : talk-show', () => {
  assert.deepEqual(
    addresses(['lower', 'logo', 'sponsors', 'clock', 'cta', 'topic', 'audience']),
    ['elements', 'partenaires', 'lower-thirds', 'plateau', 'ecrans', 'positions', 'theme', 'parametres'],
  );
});

test('sectionsFor : anciens projets (liste absente) = toutes les sections, avec leurs libellés', () => {
  assert.deepEqual(sectionsFor(undefined), [
    ['elements', 'Éléments'], ['partenaires', 'Partenaires'], ['lower-thirds', 'Lower thirds'], ['plateau', 'Plateau'],
    ['epreuves', 'Épreuves'], ['quiz', 'Quiz'], ['equipes', 'Équipes'], ['ecrans', 'Écrans'], ['positions', 'Positions'],
    ['theme', 'Thème'], ['parametres', 'Paramètres'],
  ]);
});

test('libellés des positions : les 13 éléments réglables, dans l’ordre', () => {
  assert.deepEqual(Object.keys(POSITION_LABELS), [
    'logo', 'clock', 'scoreboard', 'lower', 'sponsors', 'cta', 'quiz', 'challenge', 'timer', 'topic', 'audience', 'chat', 'screen',
  ]);
  assert.equal(POSITION_LABELS.cta, 'Appel à l’action');
  assert.equal(POSITION_LABELS.screen, 'Textes des écrans');
});

test('positionKeysFor : calques actifs dans l’ordre des libellés, écrans toujours en dernier', () => {
  assert.deepEqual(positionKeysFor(['lower', 'logo', 'topic']), ['logo', 'lower', 'topic', 'screen']);
  assert.deepEqual(positionKeysFor(undefined), Object.keys(POSITION_LABELS));
  assert.deepEqual(positionKeysFor([]), ['screen']);
  assert.ok(positionKeysFor(['chat']).includes('chat'));
  // announce et ranking (plein écran) ne se déplacent pas
  assert.deepEqual(positionKeysFor(['announce', 'ranking']), ['screen']);
});

test('snapPosition : bornes, pas du curseur, champ vide ou illisible = null (jamais 0)', () => {
  assert.equal(snapPosition('', -960, 960, 2), null);
  assert.equal(snapPosition('   ', -960, 960, 2), null);
  assert.equal(snapPosition('abc', -960, 960, 2), null);
  assert.equal(snapPosition(undefined, 50, 200, 5), null);
  assert.equal(snapPosition('0', -960, 960, 2), 0);
  assert.equal(snapPosition('3', -960, 960, 2), 4);
  assert.equal(snapPosition('-7', -540, 540, 2), -6);
  assert.equal(snapPosition('999', -540, 540, 2), 540);
  assert.equal(snapPosition('123', 50, 200, 5), 125);
  assert.equal(snapPosition('12', 50, 200, 5), 50);
  assert.equal(snapPosition(37.4, -960, 960, 2), 38);
});

test('consoleTile : un calque hors kit à l’antenne (Companion) garde sa tuile pour être masqué', () => {
  const talkshow = ['lower', 'logo', 'topic', 'audience'];
  assert.deepEqual(consoleTile(talkshow, 'topic', false), { shown: true, outside: false });
  assert.deepEqual(consoleTile(talkshow, 'timer', false), { shown: false, outside: true });
  assert.deepEqual(consoleTile(talkshow, 'timer', true), { shown: true, outside: true });
  assert.deepEqual(consoleTile([], 'timer', false), { shown: false, outside: true }); // tout décoché
});

test('sectionsFor : aucun élément = seulement les sections sans calques, dont Paramètres', () => {
  assert.deepEqual(sectionsFor([]).map(([s]) => s),
    ['elements', 'partenaires', 'lower-thirds', 'ecrans', 'positions', 'theme', 'parametres']);
});

test('LAYER_LABELS : une case par élément de l’api, dans le même ordre ; « Message du chat » partout', () => {
  assert.deepEqual(Object.keys(LAYER_LABELS), LAYER_KEYS);
  assert.equal(LAYER_LABELS.chat, 'Message du chat');
  assert.equal(TILE_LABELS.chat, 'Message du chat');
  assert.equal(POSITION_LABELS.chat, 'Message du chat');
});

test('sectionsFor : chrono, annonce ou classement seuls gardent leurs réglages', () => {
  assert.ok(addresses(['timer']).includes('epreuves'));
  assert.ok(addresses(['announce']).includes('epreuves'));
  assert.ok(addresses(['ranking']).includes('equipes'));
});

test('chatView : liste figée sous le pointeur, nouveaux messages comptés', () => {
  const m = (id, receivedAt = id) => ({ id, receivedAt });
  const frozen = [m(2), m(1)];
  assert.deepEqual(chatView(null, frozen), { list: frozen, waiting: 0 });
  assert.deepEqual(chatView(frozen, [m(4), m(3), m(2)]), { list: frozen, waiting: 2 });
  // Liste vidée, ou identifiant réattribué après « Vider » : rien de périmé sous le clic
  assert.deepEqual(chatView(frozen, []), { list: [], waiting: 0 });
  assert.deepEqual(chatView(frozen, [m(1, 9)]), { list: [m(1, 9)], waiting: 0 });
});

test('chatThaw : un doigt levé ne défige pas la liste, la souris qui sort oui', () => {
  const frozen = [{ id: 1 }];
  assert.equal(chatThaw(frozen, 'touch'), frozen);
  assert.equal(chatThaw(frozen, 'mouse'), null);
});
