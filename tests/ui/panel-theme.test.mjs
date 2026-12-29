// Thème du panel : résolution jour / nuit (panel/src/theme.js, importable sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { resolveTheme, nextTheme, THEMES, storedTheme, storeTheme } from '../../panel/src/theme.js';

test('thème : préférence explicite, système, valeur inconnue', () => {
  assert.equal(resolveTheme('day', true), 'day');
  assert.equal(resolveTheme('night', false), 'night');
  assert.equal(resolveTheme('system', true), 'night');
  assert.equal(resolveTheme('system', false), 'day');
  assert.equal(resolveTheme('n-importe', true), 'night');
  assert.equal(nextTheme('day'), 'night');
  assert.equal(nextTheme('night'), 'day');
  assert.deepEqual(THEMES, ['system', 'day', 'night']);
});

test('stockage indisponible : préférence système, sans erreur', () => {
  assert.equal(storedTheme(), 'system');
  assert.doesNotThrow(() => storeTheme('night'));
});

test('theme-init.js applique la même règle que resolveTheme avant le premier affichage', () => {
  const code = readFileSync(new URL('../../panel/public/theme-init.js', import.meta.url), 'utf8');
  for (const pref of [null, 'system', 'day', 'night', 'n-importe']) {
    for (const dark of [true, false]) {
      const root = { dataset: {} };
      const meta = {};
      runInNewContext(code, {
        localStorage: { getItem: () => pref },
        matchMedia: () => ({ matches: dark }),
        document: { documentElement: root, querySelector: () => meta },
      });
      const expected = resolveTheme(pref, dark);
      assert.equal(root.dataset.theme, expected, `${pref} / ${dark}`);
      assert.equal(meta.content, expected === 'night' ? 'dark' : 'light');
    }
  }
});
