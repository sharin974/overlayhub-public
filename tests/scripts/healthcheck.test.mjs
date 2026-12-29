// scripts/healthcheck.sh : code de sortie selon /api/health (0 ok, 1 attention, 2 panne ou injoignable).
// curl est un faux binaire placé en tête du PATH : aucun serveur n'est contacté.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');

const CURL = `#!/usr/bin/env bash
echo "curl $*" >> appels.txt
printf '%s' "\${REPONSE:-}"
exit "\${CURL_CODE:-0}"
`;

function controler(t, { env, reponse = '', code = 0 } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'oh-health-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, 'scripts'));
  mkdirSync(join(d, 'bin'));
  for (const n of ['lib-env', 'healthcheck']) writeFileSync(join(d, `scripts/${n}.sh`), lire(`scripts/${n}.sh`));
  writeFileSync(join(d, 'bin/curl'), CURL);
  chmodSync(join(d, 'bin/curl'), 0o755);
  if (env !== undefined) writeFileSync(join(d, '.env'), env);
  const r = spawnSync(BASH, ['-c', 'export PATH="$PWD/bin:$PATH"; bash scripts/healthcheck.sh'], {
    cwd: d, encoding: 'utf8', env: { ...process.env, REPONSE: reponse, CURL_CODE: String(code) },
  });
  return { ...r, appel: readFileSync(join(d, 'appels.txt'), 'utf8') };
}

test('healthcheck.sh : ok = 0, warn = 1, down = 2, niveau affiché', (t) => {
  for (const [status, sortie] of [['ok', 0], ['warn', 1], ['down', 2]]) {
    const r = controler(t, { env: 'HTTP_PORT=80\n', reponse: `{"ok":true,"status":"${status}"}` });
    assert.equal(r.status, sortie, `${status}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, new RegExp(`\\(${status}\\)`));
  }
});

test('healthcheck.sh : serveur injoignable ou réponse illisible = 2', (t) => {
  for (const cas of [{ code: 7 }, { code: 22 }, { reponse: '<html>' }, { reponse: '{"ok":true}' }]) {
    const r = controler(t, cas);
    assert.equal(r.status, 2, JSON.stringify(cas));
    assert.match(r.stderr, /ERREUR/);
  }
});

test('healthcheck.sh : port pris dans HTTP_PORT (80 par défaut, sans .env aussi)', (t) => {
  const reponse = '{"ok":true,"status":"ok"}';
  const cas = [['HTTP_PORT=8080\r\n', '8080'], ['HTTP_PORT="8081"\n', '8081'], ['HTTP_PORT=127.0.0.1:8082\n', '8082'], ['HTTP_PORT=\n', '80'], ['A=1\n', '80'], [undefined, '80']];
  for (const [env, port] of cas) {
    const r = controler(t, { env, reponse });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.appel.includes(`http://127.0.0.1:${port}/api/health`), `${env} : ${r.appel}`);
  }
});
