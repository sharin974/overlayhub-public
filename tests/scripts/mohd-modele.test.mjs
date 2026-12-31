// Modèle de composant (mohd/paquets/modele) et commande de ménage du LXC écrite dans mohd/MAINTENANCE.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');

function dossier(t) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-mod-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

test('modèle : groupes valides, package() pose composants.d, .install commenté', (t) => {
  const pkgbuild = lire('mohd/paquets/modele/PKGBUILD');
  assert.match(pkgbuild, /^pkgname=mohd-modele$/m);
  assert.match(pkgbuild, /^groups=\('mohd-composants' 'mohd-stable'\)/m);
  assert.match(pkgbuild, /^install=mohd-modele\.install/m);
  for (const champ of ['pkgdesc=', 'depends=', 'package\\(\\)']) assert.match(pkgbuild, new RegExp(`^${champ}`, 'm'));
  const d = dossier(t);
  writeFileSync(join(d, 'PKGBUILD'), pkgbuild);
  writeFileSync(join(d, 'mohd-modele.install'), lire('mohd/paquets/modele/mohd-modele.install'));
  const r = spawnSync(BASH, ['-c', 'set -eu; . ./PKGBUILD; . ./mohd-modele.install; pkgdir="$PWD/pkg"; package; systemctl() { echo "$*"; }; post_install; pre_remove; post_remove'], { cwd: d, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.match(/^try-restart mohd-parefeu\.service$/gm)?.length, 2);
  assert.ok(existsSync(join(d, 'pkg/etc/mohd/composants.d/modele')));
  assert.ok(existsSync(join(RACINE, 'mohd/paquets/modele/LISEZMOI.md')));
});

test('modèle : après les étapes de la notice, install= désigne le fichier présent', (t) => {
  const etapes = lire('mohd/MAINTENANCE.md').match(/### Copier le modèle\n\n```bash\n([\s\S]*?)\n```/)[1].replaceAll('<nom>', 'essai');
  const d = dossier(t);
  cpSync(join(RACINE, 'mohd/paquets/modele'), join(d, 'mohd/paquets/modele'), { recursive: true });
  const r = spawnSync(BASH, ['-euc', etapes], { cwd: d, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const nouveau = join(d, 'mohd/paquets/mohd-essai');
  const pkgbuild = readFileSync(join(nouveau, 'PKGBUILD'), 'utf8').replaceAll('\r\n', '\n').replaceAll('modele', 'essai');
  assert.match(pkgbuild, /^install=mohd-essai\.install$/m);
  assert.deepEqual(readdirSync(nouveau).sort(), ['PKGBUILD', 'mohd-essai.install']);
});

test('ménage du LXC : liste sans rien effacer, puis garde les paquets de la base et les deux dernières ISO', (t) => {
  const script = lire('mohd/MAINTENANCE.md').match(/<<'FIN'\n(set -euo pipefail\n[\s\S]*?)\nFIN\n/)?.[1];
  assert.ok(script, 'commande de ménage absente');
  const d = dossier(t);
  const depot = join(d, 'depot/x86_64');
  for (const s of [depot, join(d, 'iso'), join(d, 'base/a-2-1')]) mkdirSync(s, { recursive: true });
  for (const f of ['a-1-1-any.pkg.tar.zst', 'a-2-1-any.pkg.tar.zst']) for (const s of ['', '.sig']) writeFileSync(join(depot, f + s), 'x');
  writeFileSync(join(d, 'base/a-2-1/desc'), '%FILENAME%\na-2-1-any.pkg.tar.zst\n\n%NAME%\na\n');
  ['1', '2', '3'].forEach((n, i) => {
    for (const s of ['', '.sha256']) writeFileSync(join(d, 'iso', `mohd-${n}.iso${s}`), 'x');
    utimesSync(join(d, 'iso', `mohd-${n}.iso`), 1e9 + i, 1e9 + i);
  });
  const lancer = (arg) => spawnSync(BASH, ['-s', '--', arg], { cwd: d, encoding: 'utf8', input: script.replaceAll('/var/www/html/mohd', '.') });
  const restants = () => [...readdirSync(depot), ...readdirSync(join(d, 'iso'))].sort();

  // Base illisible : rien n'est touché
  writeFileSync(join(depot, 'mohd.db'), 'pas une archive');
  const avant = restants();
  assert.notEqual(lancer('supprimer').status, 0);
  assert.deepEqual(restants(), avant);

  assert.equal(spawnSync(BASH, ['-c', 'tar -C base -czf depot/x86_64/mohd.db a-2-1'], { cwd: d }).status, 0);
  const liste = lancer('lister');
  assert.equal(liste.status, 0, liste.stderr);
  assert.equal(liste.stdout, 'a-1-1-any.pkg.tar.zst\nmohd-1.iso\n');
  assert.deepEqual(restants(), avant);

  const r = lancer('supprimer');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(restants(), ['a-2-1-any.pkg.tar.zst', 'a-2-1-any.pkg.tar.zst.sig', 'mohd-2.iso', 'mohd-2.iso.sha256', 'mohd-3.iso', 'mohd-3.iso.sha256', 'mohd.db']);
});
