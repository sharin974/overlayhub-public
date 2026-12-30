// Bandeau de session d'essai (panel/src/live.js et AppShell.vue, sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isLive } from '../../panel/src/live.js';

test('isLive : seulement si le compte porte live: true', () => {
  assert.equal(isLive({ live: true }), true);
  for (const user of [{}, null, undefined, { live: 'true' }]) assert.equal(isLive(user), false);
});

test('bandeau : dans la coquille connectée, texte exact, role="status"', () => {
  const vue = readFileSync(new URL('../../panel/src/components/AppShell.vue', import.meta.url), 'utf8');
  assert.match(vue, /<div v-if="isLive\(session\.user\)" class="live-banner" role="status">/);
  assert.ok(vue.includes('Session d’essai : tout sera effacé à l’extinction. Pensez à Exporter.')
    || vue.includes("Session d'essai : tout sera effacé à l'extinction. Pensez à Exporter."));
});
