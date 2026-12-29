import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv } from './helpers.js';

prepareEnv({ ADMIN_USER: 'Jean Michel' });
const { db, bootstrapAdmin } = await import('../src/db/index.js');
const { config } = await import('../src/config.js');

test('ADMIN_USER invalide : démarrage refusé, aucun compte créé ; valide : enregistré en minuscules', async () => {
  for (const bad of ['Jean Michel', 'ab', 'été', 'a'.repeat(33)]) {
    config.adminUser = bad;
    await assert.rejects(bootstrapAdmin(), /ADMIN_USER invalide/, bad);
  }
  assert.equal(db.prepare('SELECT COUNT(*) FROM users').pluck().get(), 0);
  config.adminUser = 'Sharin';
  await bootstrapAdmin();
  assert.equal(db.prepare('SELECT username FROM users').pluck().get(), 'sharin');
});
