// La clé de contrôle est dans l'adresse : elle ne doit jamais apparaître dans les journaux
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject } from './helpers.js';

prepareEnv();
const setup = await makeApp();
const project = await createProject(setup, await loginToken(setup));
await setup.close();

const { buildApp } = await import('../src/app.js');
let logs = '';
const app = await buildApp({ logger: { level: 'info', stream: { write: (line) => { logs += line; } } } });
await app.ready();
after(() => app.close());

test('journaux : la clé de contrôle est masquée, le reste de l\'adresse est conservé', async () => {
  const key = project.controlKey;
  const calls = [
    ['POST', `/api/control/${key}/logo/toggle`, 200],
    ['GET', `/api/control/${key}/logo/show`, 405],
    ['HEAD', `/api/control/${key}/logo/show`, 405],
    ['POST', `/api/control/${key}/action/qui/n/existe/pas`, 404], // le 404 par défaut de Fastify journalise l'adresse
    ['POST', `/api/control/${key}`, 404],
    ['POST', '/api/control/cle-essayee-inconnue/logo/show', 401],
  ];
  for (const [method, url, status] of calls) {
    assert.equal((await app.inject({ method, url })).statusCode, status, `${method} ${url}`);
  }
  assert.ok(logs.includes('/api/control/***/logo/toggle'), logs);
  assert.ok(!logs.includes(key), logs);
  assert.ok(!logs.includes('cle-essayee-inconnue'), logs);
  // Comme le sérialiseur par défaut : méthode et adresse du client toujours présentes
  const incoming = logs.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.req);
  assert.equal(incoming.req.method, 'POST');
  assert.equal(incoming.req.remoteAddress, '127.0.0.1');
});
