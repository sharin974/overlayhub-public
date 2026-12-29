// Zones de l'écran du live (overlays/lib/layout.js) : node --test tests/ui
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, BOTTOM, GAP, TICKER_H, CHALLENGE_TOP, SCORE_LIST_TOP } from '../../overlays/lib/layout.js';

// Boîtes verticales (depuis le bas de l'écran) des calques du bas, comme le CSS les place
function boxes(l, { quizH = 0, safeY = 40 } = {}) {
  const lowerH = 163; // lower third « default » mesuré à 1080 px
  const ctaH = 96;
  const q = safeY + BOTTOM.quiz + l.bottomInset;
  return {
    ticker: [safeY, safeY + TICKER_H],
    quiz: [q, q + quizH],
    cta: [safeY + BOTTOM.cta + l.bottomInset + l.quizLift, safeY + BOTTOM.cta + l.bottomInset + l.quizLift + ctaH],
    lower: [safeY + BOTTOM.lower + l.bottomInset + l.quizLift, safeY + BOTTOM.lower + l.bottomInset + l.quizLift + lowerH],
  };
}
const overlap = ([a1, a2], [b1, b2]) => a1 < b2 && b1 < a2;

test('rien d’actif : aucun décalage', () => {
  const l = computeLayout({});
  assert.equal(l.bottomInset, 0);
  assert.equal(l.quizLift, 0);
  assert.equal(l.bugMaxWidth, 1400);
});

test('quiz en carré + lower third + Suivez-nous + bandeau : plus aucun chevauchement (cas de l’audit)', () => {
  for (const safeY of [40, 54]) {
    const quizH = 306; // carré mesuré à l'écran
    const l = computeLayout({ tickerVisible: true, quizVisible: true, quizHeight: quizH, safeY });
    const b = boxes(l, { quizH, safeY });
    assert.ok(!overlap(b.quiz, b.ticker), 'quiz / bandeau');
    assert.ok(!overlap(b.cta, b.ticker), 'Suivez-nous / bandeau');
    assert.ok(!overlap(b.lower, b.ticker), 'lower / bandeau');
    assert.ok(!overlap(b.quiz, b.cta), 'quiz / Suivez-nous');
    assert.ok(!overlap(b.quiz, b.lower), 'quiz / lower');
    assert.ok(!overlap(b.cta, b.lower), 'Suivez-nous / lower');
    assert.ok(b.lower[1] < 1080 - 150, 'le lower third reste sous les scores');
  }
});

test('bandeau seul : tout le bas passe au-dessus avec une marge', () => {
  const l = computeLayout({ tickerVisible: true });
  const b = boxes(l);
  assert.ok(b.cta[0] >= b.ticker[1] + GAP);
  assert.equal(l.quizLift, 0);
});

test('quiz masqué ou pas encore mesuré : pas de remontée', () => {
  assert.equal(computeLayout({ quizVisible: false, quizHeight: 300 }).quizLift, 0);
  assert.equal(computeLayout({ quizVisible: true, quizHeight: 0 }).quizLift, 0);
});

test('cadre logo plafonné à côté des scores, des deux côtés', () => {
  const scoreRect = { left: 641, right: 1279 };
  const right = computeLayout({ scoreRect, bug: { pos: 'top-right', margin: 40 } });
  assert.ok(1920 - 48 - right.bugMaxWidth >= 1279 + GAP, 'à droite : bord gauche du cadre après les scores');
  const left = computeLayout({ scoreRect, bug: { pos: 'top-left', margin: 40 } });
  assert.ok(48 + left.bugMaxWidth <= 641 - GAP, 'à gauche : bord droit du cadre avant les scores');
  assert.equal(computeLayout({ scoreRect: null, bug: { pos: 'top-right' } }).bugMaxWidth, 1400);
});

test('horloge du même côté que le cadre : elle passe dessous', () => {
  const l = computeLayout({ bug: { visible: true, pos: 'top-right', margin: 40, height: 96 }, clockPos: 'top-right' });
  assert.equal(l.clockTop, 40 + 96 + GAP);
  const other = computeLayout({ bug: { visible: true, pos: 'top-right', margin: 40, height: 96 }, clockPos: 'top-left' });
  assert.equal(other.clockTop, 48);
});

// Carton d'épreuve (sous l'horloge, à gauche) et scores en liste (3 équipes et plus, à gauche)
test('3 équipes + carton d’épreuve visible : les scores en liste passent sous le carton', () => {
  for (const [safeY, height] of [[40, 90], [40, 130], [54, 130]]) {
    const l = computeLayout({ safeY, challenge: { visible: true, height } });
    const cardTop = l.clockTop + CHALLENGE_TOP;
    assert.ok(l.scoreListTop >= cardTop + height + GAP, `safeY ${safeY}, carton ${height} px`);
  }
  // Horloge sous le cadre du logo (même côté) : le carton descend, la liste aussi
  const bug = { visible: true, pos: 'top-left', margin: 40, height: 96 };
  const l = computeLayout({ bug, clockPos: 'top-left', challenge: { visible: true, height: 100 } });
  assert.ok(l.scoreListTop >= l.clockTop + CHALLENGE_TOP + 100 + GAP);
});

test('carton d’épreuve masqué : scores en liste à leur place d’origine', () => {
  assert.equal(computeLayout({}).scoreListTop, SCORE_LIST_TOP);
  assert.equal(computeLayout({ challenge: { visible: false, height: 120 } }).scoreListTop, 200);
});

// Colonne de gauche (cartons d'épreuve et de sujet) : jamais sur le cadre logo ni sur l'horloge
const BUG_LEFT = { visible: true, pos: 'top-left', margin: 40, height: 96 };
const bugBottom = (b) => Math.max(b.margin, 40) + b.height;

test('colonne de gauche par défaut (logo en haut à droite, horloge à gauche) : inchangée', () => {
  assert.equal(computeLayout({}).leftColumnTop, 48 + CHALLENGE_TOP);
  const l = computeLayout({ bug: { visible: true, pos: 'top-right', margin: 40, height: 96 }, clockPos: 'top-left' });
  assert.equal(l.leftColumnTop, l.clockTop + CHALLENGE_TOP);
  assert.equal(l.leftColumnTop, 120);
});

test('logo en haut à gauche, horloge à droite : les cartons passent sous le cadre', () => {
  for (const height of [96, 160]) {
    const bug = { ...BUG_LEFT, height };
    const l = computeLayout({ bug, clockPos: 'top-right' });
    assert.ok(l.leftColumnTop >= bugBottom(bug) + GAP, `cadre ${height} px`);
    // Et la liste des scores sous le carton d'épreuve
    const s = computeLayout({ bug, clockPos: 'top-right', challenge: { visible: true, height: 100 } });
    assert.ok(s.scoreListTop >= s.leftColumnTop + 100 + GAP);
  }
});

test('logo et horloge en haut à gauche : les cartons passent sous l’horloge, elle-même sous le cadre', () => {
  const l = computeLayout({ bug: BUG_LEFT, clockPos: 'top-left' });
  assert.equal(l.clockTop, bugBottom(BUG_LEFT) + GAP);
  assert.equal(l.leftColumnTop, l.clockTop + CHALLENGE_TOP);
});

test('logo masqué en haut à gauche, horloge à droite : les cartons restent à leur place par défaut', () => {
  const l = computeLayout({ bug: { ...BUG_LEFT, visible: false }, clockPos: 'top-right' });
  assert.equal(l.leftColumnTop, 48 + CHALLENGE_TOP);
  assert.equal(computeLayout({ safeY: 54, clockPos: 'top-right' }).leftColumnTop, 62 + CHALLENGE_TOP);
});

test('horloge et logo en haut à droite, scores face-à-face : les cartons restent sous la bande des scores', () => {
  const bug = { visible: true, pos: 'top-right', margin: 40, height: 96 };
  const scoreRect = { left: 582, right: 1338 }; // face-à-face 2 équipes, de y 40 à 116
  for (const safeY of [40, 54]) {
    const l = computeLayout({ safeY, bug, clockPos: 'top-right', scoreRect });
    assert.ok(l.leftColumnTop > safeY + 76, `safeY ${safeY} : ${l.leftColumnTop}`);
    // Même place que le rendu par défaut (horloge à gauche)
    assert.equal(l.leftColumnTop, computeLayout({ safeY, bug, clockPos: 'top-left', scoreRect }).leftColumnTop);
  }
});

test('message du chat : position plafonnée pour que le haut du carton reste dans la marge', () => {
  assert.equal(computeLayout({ chatHeight: 340 }).chatMaxBottom, 1080 - 40 - 340);
  assert.equal(computeLayout({ chatHeight: 340, safeY: 54 }).chatMaxBottom, 1080 - 54 - 340);
});
