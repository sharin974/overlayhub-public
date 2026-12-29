// Hachage des mots de passe (scrypt) et clés de projet
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv } from './helpers.js';

prepareEnv(); // passwords.js charge la configuration : l'environnement doit être prêt avant l'import
const { hashPassword, verifyPassword, checkPasswordRules } = await import('../src/passwords.js');
const { newKey } = await import('../src/keys.js');

test('hachage puis vérification', async () => {
  const h = await hashPassword('un-mot-de-passe-solide');
  assert.match(h, /^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
  assert.equal(await verifyPassword('un-mot-de-passe-solide', h), true);
  assert.equal(await verifyPassword('mauvais', h), false);
});

test('deux hachages du même mot de passe diffèrent (sel)', async () => {
  const a = await hashPassword('un-mot-de-passe-solide');
  const b = await hashPassword('un-mot-de-passe-solide');
  assert.notEqual(a, b);
});

test('empreinte illisible : vérification refusée sans erreur', async () => {
  for (const stored of ['', null, undefined, 'scrypt$', 'scrypt$00$00', 'autre$00$11']) {
    assert.equal(await verifyPassword('un-mot-de-passe-solide', stored), false, String(stored));
  }
});

test('mot de passe trop court refusé', () => {
  assert.throws(() => checkPasswordRules('court'), { statusCode: 400, message: 'Mot de passe trop court (10 caractères minimum)' });
  assert.throws(() => checkPasswordRules(undefined), /10 caractères/);
  assert.doesNotThrow(() => checkPasswordRules('0123456789'));
});

test('clé de projet : 24 caractères base64url, différente à chaque fois', () => {
  const a = newKey();
  assert.match(a, /^[A-Za-z0-9_-]{24}$/);
  assert.notEqual(a, newKey());
});
