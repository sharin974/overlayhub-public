// nginx/19-max-import.envsh : sourcé au démarrage du conteneur nginx, avant 20-envsubst-on-templates.sh
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
// Sous Windows, « sh » n'est pas dans le PATH : celui de Git
const gitSh = 'C:/Program Files/Git/bin/sh.exe';
const SH = process.platform === 'win32' && existsSync(gitSh) ? gitSh : 'sh';

function sourcer(valeur) {
  const env = { ...process.env, MAX_IMPORT_MB: valeur, MAX_VIDEO_SOURCE_MB: '2048' };
  // La valeur est relue par un processus enfant : elle doit rester exportée (envsubst)
  const r = spawnSync(SH, ['-c', `set -e; . ./nginx/19-max-import.envsh; sh -c 'echo "$MAX_IMPORT_MB"'`], { cwd: RACINE, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return { valeur: r.stdout.trim(), journal: r.stderr };
}

test('MAX_IMPORT_MB invalide : 2048, et c\'est dit dans la sortie du conteneur', () => {
  for (const v of ['4G', '4096m', '4096.5', '', '0', '-1', '1 000']) {
    const r = sourcer(v);
    assert.equal(r.valeur, '2048', v);
    assert.match(r.journal, /MAX_IMPORT_MB invalide/, v);
  }
});

test('MAX_IMPORT_MB entier : gardé sans message', () => {
  assert.deepEqual(sourcer('4096'), { valeur: '4096', journal: '' });
});

test('MAX_VIDEO_SOURCE_MB invalide : même repli', () => {
  const env = { ...process.env, MAX_IMPORT_MB: '2048', MAX_VIDEO_SOURCE_MB: '2G' };
  const r = spawnSync(SH, ['-c', `set -e; . ./nginx/19-max-import.envsh; sh -c 'echo "$MAX_VIDEO_SOURCE_MB"'`], { cwd: RACINE, env, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '2048', r.stderr);
  assert.match(r.stderr, /MAX_VIDEO_SOURCE_MB invalide/);
});

test('image nginx : le script est copié, exécutable, dans /docker-entrypoint.d/', () => {
  assert.match(readFileSync(`${RACINE}/nginx/Dockerfile`, 'utf8'), /^COPY --chmod=755 nginx\/19-max-import\.envsh \/docker-entrypoint\.d\/\r?$/m);
});
