// File d'enregistrement des positions (panel/src/saveQueue.js) : node --test tests/ui
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSaveQueue } from '../../panel/src/saveQueue.js';

// Requêtes résolues à la main, dans l'ordre d'envoi
function fakeSend() {
  const sent = [];
  const pending = [];
  const send = (key, entry) => {
    sent.push({ key, ...entry });
    return new Promise((resolve) => pending.push(resolve));
  };
  const settle = async () => { pending.shift()?.(); await new Promise((r) => setImmediate(r)); };
  return { sent, send, settle };
}

test('une requête à la fois par clé, puis seulement la dernière valeur', async () => {
  const { sent, send, settle } = fakeSend();
  const q = createSaveQueue(send);
  q.push('logo', { pid: 1, position: { x: 2 } });
  q.push('logo', { pid: 1, position: { x: 4 } });
  q.push('logo', { pid: 1, position: { x: 6 } });
  assert.equal(sent.length, 1);
  assert.equal(q.busy('logo'), true);
  await settle();
  assert.deepEqual(sent.map((s) => s.position.x), [2, 6]);
  await settle();
  assert.equal(q.busy('logo'), false);
});

test('« Revenir à la position du style » pendant un enregistrement : la remise à zéro part en dernier', async () => {
  const { sent, send, settle } = fakeSend();
  const q = createSaveQueue(send);
  q.push('clock', { pid: 1, position: { x: 10 } });
  q.push('clock', { pid: 1, position: { x: 20 } }); // valeur en attente
  q.push('clock', { pid: 1, reset: true }); // remplace la valeur en attente
  await settle();
  await settle();
  assert.deepEqual(sent.map((s) => (s.reset ? 'reset' : s.position.x)), [10, 'reset']);
});

test('projet changé ou carte fermée : la file en attente est abandonnée', async () => {
  const { sent, send, settle } = fakeSend();
  const idle = [];
  const q = createSaveQueue(send, { onIdle: (k) => idle.push(k) });
  q.push('logo', { pid: 1, position: { x: 2 } });
  q.push('logo', { pid: 1, position: { x: 4 } });
  q.drop();
  assert.equal(q.busy('logo'), false);
  await settle();
  assert.equal(sent.length, 1, 'la valeur en attente ne part pas');
  assert.deepEqual(idle, [], 'pas de resynchronisation pour l’ancienne file');
  // Nouvelle file sur un autre projet : repart normalement, avec son propre pid
  q.push('logo', { pid: 2, position: { x: 8 } });
  assert.deepEqual(sent.at(-1), { key: 'logo', pid: 2, position: { x: 8 } });
  await settle();
  assert.deepEqual(idle, ['logo']);
});

test('une requête en échec ne bloque pas la clé', async () => {
  let calls = 0;
  const q = createSaveQueue(async () => { calls += 1; if (calls === 1) throw new Error('réseau'); });
  q.push('logo', { pid: 1, position: { x: 2 } });
  await new Promise((r) => setImmediate(r));
  assert.equal(q.busy('logo'), false);
  q.push('logo', { pid: 1, position: { x: 4 } });
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 2);
});
