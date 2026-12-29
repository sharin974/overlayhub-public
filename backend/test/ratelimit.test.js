import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFailureLimiter } from '../src/ratelimit.js';

test('bloque après max échecs dans la fenêtre, puis libère', () => {
  let now = 0;
  const lim = createFailureLimiter({ max: 3, windowMs: 1000, blockMs: 5000, now: () => now });
  assert.equal(lim.blockedFor('a'), 0);
  lim.fail('a'); lim.fail('a');
  assert.equal(lim.blockedFor('a'), 0);
  lim.fail('a');
  assert.equal(lim.blockedFor('a'), 5000);
  now = 5001;
  assert.equal(lim.blockedFor('a'), 0);
});

test('les échecs anciens sortent de la fenêtre', () => {
  let now = 0;
  const lim = createFailureLimiter({ max: 2, windowMs: 1000, blockMs: 5000, now: () => now });
  lim.fail('a');
  now = 1500;
  lim.fail('a');
  assert.equal(lim.blockedFor('a'), 0);
});

test('reset efface les échecs ; taille bornée', () => {
  let now = 0;
  const lim = createFailureLimiter({ max: 2, windowMs: 1000, blockMs: 5000, maxKeys: 10, now: () => now });
  lim.fail('a'); lim.reset('a'); lim.fail('a');
  assert.equal(lim.blockedFor('a'), 0);
  for (let i = 0; i < 100; i++) lim.fail(`k${i}`);
  assert.ok(lim.size() <= 10);
});
