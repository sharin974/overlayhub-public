// Calques Jeux IRL / talkshow : libellé du carton d'épreuve, chrono, ordre du classement (fonctions pures)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { challengeLabel } from '../../overlays/layers/challenge.js';
import { timerMs, formatTimer, nextChangeIn } from '../../overlays/lib/timer.js';
import { rankingOrder, rankingDensity } from '../../overlays/layers/ranking.js';

const both = { showNumber: true, showPoints: true };

test('carton : numéro et points', () => {
  assert.equal(challengeLabel({ number: 2, points: 3 }, both), 'Épreuve 2 · 3 points en jeu');
});

test('carton : 1 point au singulier', () => {
  assert.equal(challengeLabel({ number: 1, points: 1 }, both), 'Épreuve 1 · 1 point en jeu');
});

test('carton : 0 point, pas de mention des points', () => {
  assert.equal(challengeLabel({ number: 4, points: 0 }, both), 'Épreuve 4');
});

test('carton : sans numéro', () => {
  assert.equal(challengeLabel({ number: 2, points: 3 }, { showNumber: false, showPoints: true }), '3 points en jeu');
});

test('carton : ni numéro ni points', () => {
  assert.equal(challengeLabel({ number: 2, points: 3 }, { showNumber: false, showPoints: false }), '');
});

const running = { mode: 'down', duration: 60, running: true, startedAt: 1000, elapsed: 0 };

test('chrono : compte à rebours en marche', () => {
  assert.equal(timerMs(running, 31000), 30000);
});

test('chrono : compte à rebours en pause', () => {
  assert.equal(timerMs({ ...running, running: false, startedAt: 0, elapsed: 5000 }, 999999), 55000);
});

test('chrono : dépassement du compte à rebours', () => {
  assert.equal(timerMs(running, 1000 + 61000), 0);
});

test('chrono : mode « up », temps écoulé', () => {
  assert.equal(timerMs({ ...running, mode: 'up', elapsed: 2000 }, 31000), 32000);
});

test('chrono : format M:SS', () => {
  assert.equal(formatTimer(30000, 'down'), '0:30');
  assert.equal(formatTimer(59001, 'down'), '1:00');
  assert.equal(formatTimer(61999, 'up'), '1:01');
  assert.equal(formatTimer(0, 'down'), '0:00');
  assert.equal(formatTimer(5999000, 'down'), '99:59');
});

test('chrono : délai avant le prochain changement d’affichage', () => {
  assert.equal(nextChangeIn(30500, 'down'), 500);
  assert.equal(nextChangeIn(30000, 'down'), 1000);
  assert.equal(nextChangeIn(61999, 'up'), 1);
  assert.equal(nextChangeIn(62000, 'up'), 1000);
});

const team = (id, points, rounds = []) => ({ id, name: `E${id}`, points, rounds });

test('classement : points décroissants, égalité dans l’ordre d’origine', () => {
  const order = rankingOrder([team(1, 5), team(2, 9), team(3, 5), team(4, 7)], false).map((t) => t.id);
  assert.deepEqual(order, [2, 4, 1, 3]);
});

test('classement par manches : 2 manches gagnées devant 1, même avec moins de points', () => {
  const teams = [team(1, 12, ['win', 'lose', 'lose']), team(2, 3, ['win', 'win', 'lose'])];
  assert.deepEqual(rankingOrder(teams, true).map((t) => t.id), [2, 1]);
});

test('classement par manches : égalité de manches départagée par les points', () => {
  const teams = [team(1, 4, ['win']), team(2, 8, ['win']), team(3, 8, ['win'])];
  assert.deepEqual(rankingOrder(teams, true).map((t) => t.id), [2, 3, 1]);
});

test('classement : la liste d’origine n’est pas modifiée', () => {
  const teams = [team(1, 1), team(2, 2)];
  rankingOrder(teams, false);
  assert.deepEqual(teams.map((t) => t.id), [1, 2]);
});

test('classement : lignes compactes au-delà de 8, deux colonnes au-delà de 14', () => {
  assert.deepEqual([1, 8, 9, 12, 14, 15, 16, 28].map(rankingDensity),
    [null, null, 'compact', 'compact', 'compact', 'columns', 'columns', 'columns']);
});
