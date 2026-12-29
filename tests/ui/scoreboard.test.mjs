// Scores : seules les manches nouvellement jouées s'animent (overlays/layers/scoreboard.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMarks, shapeOf } from '../../overlays/layers/scoreboard.js';

test('une nouvelle manche : un seul marqueur animé', () => {
  assert.deepEqual(newMarks(['win', 'lose'], ['win', 'lose', 'win']), [2]);
});

test('+1 point (manches identiques) : aucune animation de manche', () => {
  assert.deepEqual(newMarks(['win', 'lose', 'win'], ['win', 'lose', 'win']), []);
});

test('annulation de la dernière manche : rien à animer', () => {
  assert.deepEqual(newMarks(['win', 'lose'], ['win']), []);
});

test('la forme ne change pas avec les points ni les manches (pas de reconstruction)', () => {
  const cfg = { names: 'short', showRounds: true, rounds: 3, showPoints: true };
  const a = [{ id: 1, name: 'A', short: 'A', color: '#f00', logo: '', points: 0, rounds: [] }];
  const b = [{ ...a[0], points: 5, rounds: ['win'] }];
  assert.equal(shapeOf(a, cfg), shapeOf(b, cfg));
  assert.notEqual(shapeOf(a, cfg), shapeOf([{ ...a[0], color: '#00f' }], cfg));
});
