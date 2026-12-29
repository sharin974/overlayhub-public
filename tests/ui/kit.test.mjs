// Style du kit : positions des éléments et polices de la DA (fonctions pures, sans DOM)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { positionTransform, fontStack, KIT_STYLES, transformBox, unionBox, coversStage, textOnly, resolvePercents } from '../../overlays/lib/kit.js';

test('styles de kit', () => {
  assert.deepEqual(KIT_STYLES, ['mignon', 'corporate', 'gaming']);
});

test('position → transform', () => {
  assert.equal(positionTransform({ x: 40, y: -20, scale: 1.25 }), 'translate(40px, -20px) scale(1.25)');
  assert.equal(positionTransform(undefined), 'none');
  assert.equal(positionTransform(null), 'none');
  assert.equal(positionTransform({ x: 'a', y: 0, scale: 1 }), 'none');
  assert.equal(positionTransform({ x: 0, y: 0, scale: 0 }), 'none');
});

test('police de DA prioritaire sur le nom de police', () => {
  assert.deepEqual(fontStack({ font: 'Fredoka', fontBody: 'Nunito', fontUrl: '/media/1/a.woff2', fontBodyUrl: '' }),
    { font: '"oh-font", system-ui, sans-serif', fontBody: '"Nunito", system-ui, sans-serif' });
  assert.deepEqual(fontStack({ font: '', fontBody: '' }), { font: null, fontBody: null });
  assert.deepEqual(fontStack({ font: 'Inter', fontBody: '' }),
    { font: '"Inter", system-ui, sans-serif', fontBody: '"Inter", system-ui, sans-serif' });
  assert.deepEqual(fontStack({ font: 'Inter', fontBodyUrl: '/media/1/b.woff2' }),
    { font: '"Inter", system-ui, sans-serif', fontBody: '"oh-font-body", system-ui, sans-serif' });
  assert.deepEqual(fontStack(undefined), { font: null, fontBody: null });
});

// ---------- Origine de l'échelle ----------

test('boîte transformée autour de son origine', () => {
  const box = { left: 0, top: 0, right: 200, bottom: 100 };
  const id = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  assert.deepEqual(transformBox(box, id, { x: 100, y: 50 }), box);
  // translate(-50%, 0) d'un tableau de scores de 200 px : recentré sur son point d'ancrage
  assert.deepEqual(transformBox(box, { ...id, e: -100 }, { x: 100, y: 50 }), { left: -100, top: 0, right: 100, bottom: 100 });
  // scale(2) autour du centre
  assert.deepEqual(transformBox(box, { ...id, a: 2, d: 2 }, { x: 100, y: 50 }), { left: -100, top: -50, right: 300, bottom: 150 });
  // scaleY(0) depuis le bas (barre du gabarit par défaut)
  assert.deepEqual(transformBox(box, { ...id, d: 0 }, { x: 100, y: 100 }), { left: 0, top: 100, right: 200, bottom: 100 });
});

test('pourcentages des translate résolus sur la boîte de l\'élément', () => {
  // Image clé d'arrivée d'une transition des scores (non résolue par le navigateur)
  assert.equal(resolvePercents('translate(-50%)', 637, 73), 'translate(-318.5px)');
  assert.equal(resolvePercents('translate(-50%, 0px)', 637, 73), 'translate(-318.5px, 0px)');
  assert.equal(resolvePercents('translate(-50%, -20%)', 200, 100), 'translate(-100px, -20px)');
  assert.equal(resolvePercents('translateY(160%) scale(1.1)', 528, 96), 'translateY(153.6px) scale(1.1)');
  assert.equal(resolvePercents('translateX(-50%) skewX(-20deg)', 300, 50), 'translateX(-150px) skewX(-20deg)');
  assert.equal(resolvePercents('matrix(1, 0, 0, 1, -318.5, 0)', 637, 73), 'matrix(1, 0, 0, 1, -318.5, 0)');
  assert.equal(resolvePercents('none', 10, 10), 'none');
  // translate(-50%, 0) des scores de 637 px : boîte au repos centrée sur le point d'ancrage (960)
  const box = { left: 0, top: 0, right: 637, bottom: 73 };
  const m = { a: 1, b: 0, c: 0, d: 1, e: -318.5, f: 0 };
  const r = transformBox(box, m, { x: 318.5, y: 36.5 });
  assert.deepEqual({ left: r.left + 960, right: r.right + 960 }, { left: 641.5, right: 1278.5 });
});

test('mutation de texte seulement : ignorée', () => {
  const text = { nodeType: 3 };
  const elem = { nodeType: 1 };
  assert.equal(textOnly({ type: 'childList', addedNodes: [text], removedNodes: [text] }), true);
  assert.equal(textOnly({ type: 'childList', addedNodes: [elem], removedNodes: [] }), false);
  assert.equal(textOnly({ type: 'attributes', addedNodes: [], removedNodes: [] }), false);
});

test('union des boîtes affichées, boîtes vides ignorées', () => {
  assert.equal(unionBox([]), null);
  assert.equal(unionBox([{ left: 10, top: 10, right: 10, bottom: 50 }]), null);
  assert.deepEqual(unionBox([
    { left: 10, top: 20, right: 110, bottom: 60 },
    { left: 0, top: 0, right: 0, bottom: 0 },
    { left: 50, top: 40, right: 200, bottom: 90 },
  ]), { left: 10, top: 20, right: 200, bottom: 90 });
});

test('conteneur plein cadre', () => {
  assert.equal(coversStage({ left: 0, top: -90, right: 1920, bottom: 990 }, 1920, 1080), true);
  assert.equal(coversStage({ left: 96, top: 787, right: 493, bottom: 910 }, 1920, 1080), false);
});
