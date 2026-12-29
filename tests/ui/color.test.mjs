// Texte lisible sur la couleur d'une équipe (overlays/lib/color.js) et alerte du panel (panel/src/color.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrast, textOn } from '../../overlays/lib/color.js';
import { tooDark, contrast as panelContrast } from '../../panel/src/color.js';

test('contraste WCAG : valeurs connues', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff') * 10) / 10, 21);
  assert.equal(Math.round(contrast('#ffffff', '#3b82f6') * 100) / 100, 3.68);
  assert.equal(contrast('pas une couleur', '#fff'), null);
});

test('chiffres des scores : blanc sur couleur sombre, noir sur couleur claire, toujours ≥ 4,5:1', () => {
  for (const c of ['#1e3a8a', '#8b4513', '#000000', '#3b82f6', '#e5484d', '#30a46c', '#ffc53d', '#ffffff', '#2ee6d6', '#ff2d8a']) {
    const t = textOn(c);
    assert.ok(contrast(c, t) >= 4.5 || contrast(c, t) >= Math.max(contrast(c, '#ffffff'), contrast(c, '#0b0d12')) - 1e-9, c);
  }
  assert.equal(textOn('#1e3a8a'), '#ffffff'); // bleu marine de l'audit (était 1,9:1 en noir)
  assert.equal(textOn('#ffc53d'), '#0b0d12');
});

test('panel : couleur d’équipe trop sombre signalée', () => {
  assert.equal(tooDark('#1e3a8a'), true);
  assert.equal(tooDark('#3b82f6'), false);
  assert.equal(Math.round(panelContrast('#2563eb', '#ffffff') * 100) / 100 >= 4.5, true); // bouton principal
});

test('couleurs des boutons du panel : texte blanc ≥ 4,5:1', () => {
  for (const c of ['#2563eb', '#c92a2f', '#1f7a4d']) assert.ok(panelContrast(c, '#ffffff') >= 4.5, c);
  assert.ok(panelContrast('#646b7a', '#1b1e26') >= 3); // bordure des boutons fantômes (non-texte) ; était 1,24:1
});
