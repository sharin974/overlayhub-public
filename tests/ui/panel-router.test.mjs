// Routeur à hachage du panel (panel/src/router.js, importable sans navigateur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, routeHash, route, go } from '../../panel/src/router.js';

test('routes : lecture, valeurs par défaut, adresses invalides', () => {
  assert.deepEqual(parseRoute(''), { name: 'home' });
  assert.deepEqual(parseRoute('#/p/12'), { name: 'project', id: 12, tab: 'regie' });
  assert.deepEqual(parseRoute('#/p/12/habillage/partenaires'), { name: 'project', id: 12, tab: 'habillage', section: 'partenaires' });
  assert.deepEqual(parseRoute('#/p/12/inconnu'), { name: 'project', id: 12, tab: 'regie' });
  assert.deepEqual(parseRoute('#/p/abc'), { name: 'home' });
  assert.deepEqual(parseRoute('#/admin'), { name: 'admin', section: 'comptes' });
  assert.deepEqual(parseRoute('#/admin/inconnu'), { name: 'admin', section: 'comptes' });
  assert.deepEqual(parseRoute('#/org/3'), { name: 'org', id: 3 });
  assert.deepEqual(parseRoute('#/org'), { name: 'home' });
  assert.deepEqual(parseRoute('#direct'), { name: 'home' }); // anciens signets
  assert.deepEqual(parseRoute('#/nouveau'), { name: 'new' });
});

test('routes : aller-retour', () => {
  for (const h of ['#/', '#/p/12/regie', '#/p/12/habillage/partenaires', '#/compte', '#/admin/orgs', '#/admin/etat', '#/org/3', '#/nouveau'])
    assert.equal(routeHash(parseRoute(h)), h);
});

test('routes : go met la route à jour et retire les champs de la précédente (sans navigateur)', () => {
  go({ name: 'project', id: 4, tab: 'habillage', section: 'partenaires' });
  assert.deepEqual({ ...route }, { name: 'project', id: 4, tab: 'habillage', section: 'partenaires' });
  go({ name: 'home' });
  assert.deepEqual({ ...route }, { name: 'home' });
});

test('routes : onglets Sorties et Pilotage ; l’ancien « adresses » mène à Pilotage', () => {
  assert.deepEqual(parseRoute('#/p/12/sorties'), { name: 'project', id: 12, tab: 'sorties' });
  assert.deepEqual(parseRoute('#/p/12/pilotage'), { name: 'project', id: 12, tab: 'pilotage' });
  assert.deepEqual(parseRoute('#/p/12/adresses'), { name: 'project', id: 12, tab: 'pilotage' });
});
