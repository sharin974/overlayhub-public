// Assistant « Nouvel overlay complet » (panel/src/wizard.js, sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EVENT_TYPES, STEPS, nextStep, prevStep, stepPosition, daSteps, daThemePatch, importFailureMessage,
} from '../../panel/src/wizard.js';

test('étapes : la saisie de la DA est sautée sans DA, dans les deux sens', () => {
  assert.deepEqual(STEPS, ['type', 'da', 'da-form', 'style']);
  assert.equal(nextStep('type', { hasDa: false }), 'da');
  assert.equal(nextStep('da', { hasDa: false }), 'style');
  assert.equal(nextStep('da', { hasDa: true }), 'da-form');
  assert.equal(nextStep('da-form', { hasDa: true }), 'style');
  assert.equal(nextStep('style', { hasDa: true }), 'style'); // dernière étape
  assert.equal(prevStep('style', { hasDa: false }), 'da');
  assert.equal(prevStep('style', { hasDa: true }), 'da-form');
  assert.equal(prevStep('da-form', { hasDa: true }), 'da');
  assert.equal(prevStep('da', { hasDa: false }), 'type');
  assert.equal(prevStep('type', { hasDa: false }), 'type'); // première étape
});

test('daSteps : imports à faire, dans l\'ordre, pour les seuls champs remplis', () => {
  const fichier = { name: 'logo.png' };
  assert.deepEqual(daSteps({ logo: fichier, background: null, colors: { primary: '#123456', secondary: null, text: null }, font: null, fontBody: null }), ['logo', 'colors']);
  assert.deepEqual(daSteps({}), []);
  assert.deepEqual(daSteps({ colors: { primary: null, secondary: null, text: null } }), []);
  assert.deepEqual(daSteps({ fontBody: fichier, font: fichier, background: fichier, logo: fichier, colors: { text: '#ffffff' } }),
    ['logo', 'background', 'colors', 'font', 'fontBody']);
});

test('daThemePatch : seulement les couleurs choisies', () => {
  assert.deepEqual(daThemePatch({ colors: { primary: '#123456', secondary: null, text: '#ffffff' } }), { primary: '#123456', text: '#ffffff' });
  assert.deepEqual(daThemePatch({}), {});
});

test('types : seuls Talkshow et Jeux IRL sont prêts, les autres sont « Bientôt »', () => {
  assert.deepEqual(EVENT_TYPES.filter((t) => t.ready).map((t) => t.key), ['talkshow', 'jeux-irl']);
  assert.equal(EVENT_TYPES.length, 13);
  assert.deepEqual(EVENT_TYPES.slice(0, 2).map((t) => t.label), ['Talkshow', 'Jeux IRL']);
  assert.ok(EVENT_TYPES.slice(2).every((t) => !t.ready && t.key && t.label));
});

test('stepPosition : « Étape n sur m » selon le parcours', () => {
  assert.deepEqual(stepPosition('da', { hasDa: true }), { index: 2, total: 4 });
  assert.deepEqual(stepPosition('style', { hasDa: true }), { index: 4, total: 4 });
  assert.deepEqual(stepPosition('style', { hasDa: false }), { index: 3, total: 3 });
});

test('importFailureMessage : un échec, plusieurs échecs, aucun', () => {
  assert.equal(importFailureMessage([]), '');
  assert.equal(importFailureMessage([['background', 'Fichier trop lourd']]),
    'Projet créé, mais le fond des écrans n’a pas pu être importé : Fichier trop lourd. Tu peux le refaire dans Habillage.');
  assert.equal(importFailureMessage([['logo', 'Format accepté : PNG.'], ['font', 'Erreur 500']]),
    'Projet créé, mais certains éléments n’ont pas pu être importés : le logo (Format accepté : PNG), la police des titres (Erreur 500). Tu peux les refaire dans Habillage.');
});
