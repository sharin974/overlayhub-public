// F-08 : le serveur envoie un message applicatif « ping » toutes les 10 s (les overlays détectent un silence)
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { prepareEnv, makeApp, loginToken, createProject } from './helpers.js';

prepareEnv();
mock.timers.enable({ apis: ['setInterval'] });
const app = await makeApp();
after(() => { mock.timers.reset(); return app.close(); });
const project = await createProject(app, await loginToken(app));

test('ping applicatif toutes les 10 s avec l\'heure du serveur', async () => {
  const messages = [];
  const ws = await app.injectWS(`/ws?p=${project.publicKey}`, {}, { onInit: (w) => w.on('message', (d) => messages.push(JSON.parse(d.toString()))) });
  mock.timers.tick(10000);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  const ping = messages.find((m) => m.type === 'ping');
  assert.ok(ping, JSON.stringify(messages.map((m) => m.type)));
  assert.equal(typeof ping.data.serverTime, 'number');
  ws.terminate();
});
