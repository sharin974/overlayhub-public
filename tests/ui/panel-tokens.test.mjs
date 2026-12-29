// Jetons de couleur du panel : contrastes WCAG AA dans les deux thèmes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contrast } from '../../panel/src/color.js';

const css = readFileSync(new URL('../../panel/src/styles/tokens.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');

const vars = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const block = (selector) => {
  const at = css.indexOf(selector);
  assert.ok(at >= 0, `sélecteur ${selector} absent`);
  const open = css.indexOf('{', at);
  return vars(css.slice(open + 1, css.indexOf('}', open)));
};

const TEXT = [
  ['--text', '--bg'], ['--text', '--surface'], ['--text', '--surface-2'], ['--muted', '--bg'], ['--muted', '--surface'],
  ['--on-accent', '--accent'], ['--on-live', '--live'], ['--accent', '--surface'], ['--ok', '--surface'], ['--warn', '--surface'],
  ['--warn', '--bg'], ['--warn', '--surface-2'],
];
// Bordures de contrôles et pastilles (non-texte)
const GRAPHIC = [['--line-strong', '--surface'], ['--line-strong', '--bg'], ['--live', '--surface']];

for (const theme of ['day', 'night']) {
  test(`jetons ${theme} : contrastes`, () => {
    const t = block(`:root[data-theme="${theme}"]`);
    for (const [pairs, min] of [[TEXT, 4.5], [GRAPHIC, 3]]) {
      for (const [a, b] of pairs) {
        const c = contrast(t[a], t[b]);
        assert.ok(c >= min, `${a} ${t[a]} sur ${b} ${t[b]} : ${c?.toFixed(2)} < ${min}`);
      }
    }
  });
}

test('sans attribut data-theme : jetons jour, et nuit si l\'appareil est en sombre', () => {
  assert.match(css, /:root,\s*:root\[data-theme="day"\]/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)/);
  assert.deepEqual(block(':root:not([data-theme])'), block(':root[data-theme="night"]'));
});
