// Version solo côté panel (panel/src/edition.js, sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSolo, canCreateProject, adminSections, emptyHomeText, wizardLead } from '../../panel/src/edition.js';

// /api/me ne porte « edition » qu'en solo ; compte pas encore lu : complet
const solo = { id: 1, isAdmin: true, edition: 'solo' };
const complet = { id: 1, isAdmin: true };

test('isSolo : seulement si le compte porte edition solo', () => {
  assert.equal(isSolo(solo), true);
  assert.equal(isSolo(complet), false);
  assert.equal(isSolo(null), false);
  assert.equal(isSolo(undefined), false);
});

test('canCreateProject : en solo, un seul projet ; en complet, sans limite', () => {
  assert.equal(canCreateProject(solo, []), true);
  assert.equal(canCreateProject(solo, [{ id: 1 }]), false);
  assert.equal(canCreateProject(solo, [{ id: 1 }, { id: 2 }]), false);
  assert.equal(canCreateProject(complet, [{ id: 1 }, { id: 2 }]), true);
  assert.equal(canCreateProject(null, [{ id: 1 }]), true);
});

test('adminSections : « état » en premier ; en solo, avec « serveur » seulement', () => {
  assert.deepEqual(adminSections(solo), ['etat', 'serveur']);
  assert.deepEqual(adminSections(complet), ['etat', 'comptes', 'orgs', 'projets', 'serveur']);
  assert.deepEqual(adminSections(null), ['etat', 'comptes', 'orgs', 'projets', 'serveur']);
});

test('textes d’accueil et d’assistant : en solo, pas « un projet par émission »', () => {
  assert.doesNotMatch(emptyHomeText(solo), /par émission/);
  assert.match(emptyHomeText(solo), /un projet à la fois/);
  assert.doesNotMatch(wizardLead(solo), /par émission/);
  assert.equal(emptyHomeText(complet),
    'Aucun projet pour l’instant. Créez-en un par émission ou événement : chacun a ses propres adresses vMix et Companion.');
  assert.equal(wizardLead(complet),
    'Un projet par émission ou événement : il a ses propres adresses vMix et sa clé Companion.');
});
