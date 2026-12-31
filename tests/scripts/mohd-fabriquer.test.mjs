// mohd/fabriquer-iso.sh et mohd/interieur.sh : docker, uname, df, git, pacman, mkarchiso sont de faux binaires.
// Aucune image ni ISO n'est construite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');
const COMMIT = lire('mohd/CACHYOS_ISO_COMMIT').trim();

// Dépôt jetable : les deux scripts, et les faux binaires (journal commun appels.txt)
function machine(t, faux) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-iso-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 'depot/mohd/paquets/mohd-a', 'depot/mohd/paquets/mohd-base', 'depot/mohd/branding', 'depot/mohd/profil']) mkdirSync(join(d, s), { recursive: true });
  for (const f of ['fabriquer-iso.sh', 'interieur.sh', 'CACHYOS_ISO_COMMIT']) writeFileSync(join(d, 'depot/mohd', f), lire(`mohd/${f}`));
  for (const [nom, corps] of Object.entries(faux)) {
    writeFileSync(join(d, 'bin', nom), `#!/usr/bin/env bash\necho "${nom} $*" >> "$APPELS"\n${corps}\n`);
    chmodSync(join(d, 'bin', nom), 0o755);
  }
  const lancer = (commande, env = {}) => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt"; ${commande}`], {
      cwd: d, encoding: 'utf8', env: { ...process.env, MOHD_SANS_SIGNATURE: '1', ...env },   // signature : mohd-depot.test.mjs
    });
    const appels = existsSync(join(d, 'appels.txt')) ? readFileSync(join(d, 'appels.txt'), 'utf8') : '';
    return { ...r, appels, sortie: `${r.stdout}\n${r.stderr}` };
  };
  return { d, lancer };
}

const HOTE = {
  uname: 'if [[ $1 == -m ]]; then echo "${MACHINE:-x86_64}"; else echo "${SYSTEME:-Linux}"; fi',
  df: 'echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "/dev/x 100000000 1 ${LIBRE:-50000000} 1% /"',
  git: 'mkdir -p "${@: -1}"; echo "${EXEMPLE-OVERLAYHUB_LIVE=false}" > "${@: -1}/.env.example"',
  docker: `case " $* " in
  *" info "*) exit "\${SANS_DOCKER:-0}" ;;
  *" image inspect "*) case "\${@: -1}" in overlayhub-api) echo sha256:api ;; amir20/dozzle:v1) echo sha256:dozzle ;; *) exit 1 ;; esac ;;
  *" build "*) exit "\${CODE_BUILD:-0}" ;;
  *" config --images "*) printf '%s\\n' overlayhub-api overlayhub-nginx amir20/dozzle:v1 getontime/ontime:v2 ;;
  *" save "*) echo image > "$3" ;;
  *" run "*) exit "\${CODE_RUN:-0}" ;;
esac`,
};
const fabriquer = (t, args = 'v1.0.0 --sortie iso', env = {}) => machine(t, HOTE).lancer(`bash depot/mohd/fabriquer-iso.sh ${args}`, env);
const refus = (r, message) => {
  assert.notEqual(r.status, 0, r.sortie);
  assert.match(r.stderr, message);
  assert.doesNotMatch(r.appels, /docker (run|compose .*build)|git clone/);
};

test('fabriquer-iso.sh : tag manquant ou invalide = usage', (t) => {
  for (const args of ['', '--sortie iso', "'../x'", "'-v1'", 'v1 v2', 'v1 --sortie']) refus(fabriquer(t, args), /usage : fabriquer-iso\.sh <tag/);
});

test('fabriquer-iso.sh : refus hors Linux, hors x86_64, sans Docker, sous 20 Go, dépôt non HTTPS', (t) => {
  refus(fabriquer(t, undefined, { SYSTEME: 'MINGW64_NT' }), /Linux/);
  refus(fabriquer(t, undefined, { MACHINE: 'aarch64' }), /x86_64/);
  refus(fabriquer(t, undefined, { SANS_DOCKER: '1' }), /Docker/);
  refus(fabriquer(t, undefined, { LIBRE: String(20 * 1024 * 1024 - 1) }), /20 Go/);
  refus(fabriquer(t, undefined, { MOHD_DEPOT: 'http://exemple/x.git' }), /https:\/\//);
});

test('fabriquer-iso.sh : dépôt avec identifiants refusé, sans les afficher', (t) => {
  for (const url of ['https://jeton@exemple.invalid/x.git', 'https://moi:secret@exemple.invalid/x.git']) {
    const r = fabriquer(t, undefined, { MOHD_DEPOT: url });
    refus(r, /identifiant/);
    assert.doesNotMatch(r.sortie, /jeton|secret/);
  }
});

test('fabriquer-iso.sh : clone, une archive par image, conteneur privilégié (dépôt en :ro, sortie montée)', (t) => {
  const r = fabriquer(t);
  assert.equal(r.status, 0, r.sortie);
  assert.match(r.appels, /git clone --depth 1 --branch v1\.0\.0 https:\/\/github\.com\/sharin974\/overlayhub-public\.git /);
  assert.match(r.appels, /docker compose .*--profile companion --profile ontime build --pull/);
  assert.match(r.appels, /docker compose .*pull --ignore-buildable/);
  for (const image of ['overlayhub-api', 'overlayhub-nginx', 'amir20/dozzle:v1', 'getontime/ontime:v2']) {
    assert.match(r.appels, new RegExp(`docker save -o \\S+/images/${image.replace(/[/:]/g, '_')}\\.tar ${image}\\n`));
  }
  const run = r.appels.split('\n').find((l) => l.startsWith('docker run'));
  assert.match(run, / --privileged /);
  assert.match(run, /\/depot:\/depot:ro /);
  assert.match(run, /\/iso:\/sortie /);
  assert.match(run, /\/iso\/\.travail\.\S+:\/travail /);
  assert.match(run, /archlinux:latest bash \/depot\/mohd\/interieur\.sh mohd-\d{4}\.\d\d\.\d\d-v1\.0\.0\.iso$/);
});

test('fabriquer-iso.sh : dossier de travail retiré, succès comme échec', (t) => {
  for (const code of ['0', '1']) {
    const m = machine(t, HOTE);
    const r = m.lancer('bash depot/mohd/fabriquer-iso.sh v1 --sortie iso', { CODE_RUN: code });
    assert.equal(r.status, Number(code), r.sortie);
    assert.deepEqual(readdirSync(join(m.d, 'iso')), []);
  }
});

test('fabriquer-iso.sh : les images en service retrouvent leur tag, succès comme échec', (t) => {
  for (const env of [{}, { CODE_BUILD: '1' }, { CODE_RUN: '1' }]) {
    const r = fabriquer(t, undefined, env);
    assert.equal(r.status, Object.keys(env).length, r.sortie);
    const tags = r.appels.split('\n').filter((l) => l.startsWith('docker tag '));
    assert.deepEqual(tags, [
      'docker tag amir20/dozzle:v1 mohd-sauvegarde/amir20_dozzle_v1:avant',
      'docker tag overlayhub-api mohd-sauvegarde/overlayhub-api:avant',
      'docker tag mohd-sauvegarde/amir20_dozzle_v1:avant amir20/dozzle:v1',
      'docker tag mohd-sauvegarde/overlayhub-api:avant overlayhub-api',
    ], r.appels);
    assert.match(r.appels, /docker image rm mohd-sauvegarde\/overlayhub-api:avant/);
    // Copies faites avant la construction, tags remis après le dernier « save »
    assert.ok(r.appels.indexOf('mohd-sauvegarde/overlayhub-api:avant\n') < r.appels.indexOf(' build --pull'), r.appels);
    assert.ok(r.appels.indexOf('docker tag mohd-sauvegarde') > r.appels.lastIndexOf('docker save '), r.appels);
  }
});

test('fabriquer-iso.sh : tag trop ancien pour MOHD refusé avant toute construction', (t) => {
  const r = fabriquer(t, undefined, { EXEMPLE: 'COMPOSE_PROJECT_NAME=overlayhub' });
  assert.notEqual(r.status, 0, r.sortie);
  assert.match(r.stderr, /ne contient pas encore ce dont MOHD a besoin : publiez une version plus récente/);
  assert.doesNotMatch(r.appels, /docker (run|compose)/);
});

const rien = 'true';
const CONTENEUR = {
  pacman: rien, 'pacman-key': rien, useradd: rien, chown: rien, sudo: rien,
  runuser: 'shift 3; exec "$@"',
  makepkg: 'echo "makepkg-env ${PKGDEST##*/} ${MOHD_SOURCES##*/} $PWD" >> "$APPELS"; touch "$PKGDEST/${PWD##*/}-1-any.pkg.tar.zst"',
  'repo-add': 'touch "$1"',
  mkarchiso: 'while [[ $1 != -o ]]; do shift; done; echo iso > "$2/cachyos-2026.01.01-x86_64.iso"',
  // Faux profil CachyOS : appliquer.sh est à part, util-iso.sh réduit à ce que interieur.sh appelle
  git: `if [[ $1 == clone ]]; then
  r="\${@: -1}"; mkdir -p "$r/archiso/airootfs/etc/pacman.d"
  : > "$r/util.sh"
  printf 'import(){ source "$1"; }\\n' > "$r/util-msg.sh"
  cat > "$r/util-iso.sh" << 'FIN'
prepare_profile() {
  echo "prepare_profile $1" >> "$APPELS"
  echo CachyOS > "$src_dir/archiso/airootfs/etc/motd"
  printf 'Server = http://a/\\nServer = https://b/\\n' > "$src_dir/archiso/airootfs/etc/pacman.d/cachyos-mirrorlist"
}
# Même forme que l'original : avec inherit_errexit, il se croit déjà appliqué et ne patche rien
modify_mkarchiso() {
  local _is_hack_applied="$(grep -q archlinux-keyring-wkd-sync.timer /dev/null; echo $?)"
  if [ $_is_hack_applied -ne 0 ]; then echo modify_mkarchiso >> "$APPELS"; fi
}
FIN
fi`,
};

test('interieur.sh : bash -n, commit figé, ordre des étapes, miroirs HTTPS, ISO et somme', (t) => {
  assert.equal(spawnSync(BASH, ['-n', join(RACINE, 'mohd/interieur.sh')]).status, 0);
  const m = machine(t, CONTENEUR);
  for (const s of ['etc/pacman.d', 'sortie', 'travail/sources/images']) mkdirSync(join(m.d, s), { recursive: true });
  mkdirSync(join(m.d, 'depot/mohd/paquets/modele'));   // modèle à copier : jamais compilé
  for (const p of ['mohd-a', 'mohd-base', 'modele']) writeFileSync(join(m.d, `depot/mohd/paquets/${p}/PKGBUILD`), 'pkgrel=1\n');
  writeFileSync(join(m.d, 'etc/pacman.conf'), '[options]\n[core]\nInclude = x\n');
  writeFileSync(join(m.d, 'etc/pacman.d/mirrorlist'), 'Server = http://a/\nServer = https://b/\n');
  writeFileSync(join(m.d, 'depot/mohd/profil/appliquer.sh'), 'echo "appliquer $1 $2" >> "$APPELS"\n');
  // Copie des miroirs prise au moment de mkarchiso : le dossier de travail est effacé à la fin
  writeFileSync(join(m.d, 'bin/mkarchiso'), `#!/usr/bin/env bash\necho "mkarchiso $*" >> "$APPELS"\ncp "\${@: -1}/airootfs/etc/pacman.d/cachyos-mirrorlist" "$MOHD_SORTIE/miroirs"\ncp "\${@: -1}/airootfs/etc/motd" "$MOHD_SORTIE/motd"\n${CONTENEUR.mkarchiso}\n`);
  const r = m.lancer('MOHD_SRC="$PWD/depot" MOHD_SORTIE="$PWD/sortie" MOHD_TRAVAIL="$PWD/travail" MOHD_SYSTEME="$PWD/etc" PROPRIETAIRE=1000:1000 bash depot/mohd/interieur.sh mohd-x.iso');
  assert.equal(r.status, 0, r.sortie);
  assert.match(r.appels, new RegExp(`git -C \\S+/iso checkout --quiet ${COMMIT}`));
  assert.match(r.appels, /git clone --quiet https:\/\/github\.com\/CachyOS\/CachyOS-Live-ISO\.git/);
  assert.match(r.appels, /makepkg-env depot sources \S+\/mohd\/paquets\/mohd-a/);
  assert.doesNotMatch(r.appels, /paquets\/modele/);
  const etapes = ['pacman-key --recv-keys', 'pacman -Syu', 'makepkg -d', 'repo-add ', 'git clone', 'appliquer ', 'prepare_profile desktop', 'modify_mkarchiso', 'mkarchiso -v', 'chown 1000:1000'];
  const rangs = etapes.map((e) => r.appels.indexOf(`\n${e}`));
  assert.ok(rangs.every((x, i) => x >= 0 && (i === 0 || x > rangs[i - 1])), `${etapes}\n${rangs}\n${r.appels}`);
  assert.match(r.appels, /repo-add \S+\/depot\/mohd\.db\.tar\.zst /);
  assert.match(r.appels, /--keyserver hkps:\/\//);
  assert.equal(readFileSync(join(m.d, 'etc/pacman.d/mirrorlist'), 'utf8'), 'Server = https://b/\n');
  assert.equal(readFileSync(join(m.d, 'sortie/miroirs'), 'utf8'), 'Server = https://b/\n');
  assert.match(readFileSync(join(m.d, 'etc/pacman.conf'), 'utf8'), /\[cachyos\]\nServer = https:\/\/mirror\.cachyos\.org\/repo\/\$arch\/\$repo\n\n\[core\]/);
  assert.equal(readFileSync(join(m.d, 'sortie/motd'), 'utf8'), 'MOHD, basée sur CachyOS.\n');
  assert.equal(readFileSync(join(m.d, 'sortie/mohd-x.iso'), 'utf8'), 'iso\n');
  assert.match(readFileSync(join(m.d, 'sortie/mohd-x.iso.sha256'), 'utf8'), /^[0-9a-f]{64} [ *]mohd-x\.iso\n$/);
  assert.deepEqual(readdirSync(join(m.d, 'travail')), ['sources']);
});
