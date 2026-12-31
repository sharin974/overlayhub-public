// Dépôt MOHD signé : cle-depot.sh, fabriquer-iso.sh, interieur.sh, mohd-cible et mohd-base.install.
// gpg et git sont les vrais (trousseaux jetables) ; le reste est faux.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');
const ASC = 'mohd/paquets/mohd-base/mohd-depot.asc';
const EN_LIGNE = '[mohd]\nSigLevel = Required DatabaseRequired\nServer = https://mohd.makeyourclutch.re/depot/$arch\n';

function machine(t, faux = {}, copies = []) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-dep-'));
  const poser = (chemin, contenu) => {
    mkdirSync(join(d, chemin, '..'), { recursive: true });
    writeFileSync(join(d, chemin), contenu);
  };
  for (const s of ['bin', 'gnupg']) mkdirSync(join(d, s));
  chmodSync(join(d, 'gnupg'), 0o700);
  for (const f of copies) poser(`depot/${f}`, lire(f));
  for (const [nom, corps] of Object.entries(faux)) {
    poser(`bin/${nom}`, `#!/usr/bin/env bash\necho "${nom} $*" >> "$APPELS"\n${corps}\n`);
    chmodSync(join(d, 'bin', nom), 0o755);
  }
  const lancer = (commande, env = {}) => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" GNUPGHOME="$PWD/gnupg"; ${commande}`], {
      cwd: d, encoding: 'utf8', env: { ...process.env, ...env },
    });
    const fichier = join(d, 'appels.txt');
    return { ...r, sortie: `${r.stdout}\n${r.stderr}`, appels: existsSync(fichier) ? readFileSync(fichier, 'utf8') : '' };
  };
  const ok = (commande, env) => {
    const r = lancer(commande, env);
    assert.equal(r.status, 0, r.sortie);
    return r;
  };
  const lu = (chemin) => readFileSync(join(d, chemin), 'utf8');
  t.after(() => {
    spawnSync(BASH, ['-c', 'GNUPGHOME="$PWD/gnupg" gpgconf --kill all'], { cwd: d });
    rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  return { d, poser, lancer, ok, lu };
}

// Vraie clé jetable, exportée par cle-depot.sh dans la copie du dépôt
function avecCle(m) {
  m.ok('bash depot/mohd/cle-depot.sh creer && mkdir -p nas && bash depot/mohd/cle-depot.sh exporter nas');
}

test('cle-depot.sh : création unique, export public dans le paquet, clé privée en 0600 hors du dépôt', (t) => {
  const m = machine(t, {}, ['mohd/cle-depot.sh', ASC]);
  const vide = m.lancer('bash depot/mohd/cle-depot.sh empreinte');
  assert.notEqual(vide.status, 0);
  assert.match(vide.stderr, /aucune clé/);
  avecCle(m);
  assert.match(m.ok('bash depot/mohd/cle-depot.sh empreinte').stdout, /^[0-9A-F]{40}\n$/);
  const infos = m.ok('gpg --with-colons --list-secret-keys').stdout;
  assert.match(infos, /^uid:.*:MOHD \(Make Your Clutch\):/m);
  const [, , , algo, , creee, expire] = infos.match(/^sec:.*$/m)[0].split(':');
  assert.equal(algo, '22'); // EdDSA
  assert.equal(Math.round((expire - creee) / 86400 / 365), 5);
  assert.match(m.lu(`depot/${ASC}`), /BEGIN PGP PUBLIC KEY BLOCK/);
  assert.doesNotMatch(m.lu(`depot/${ASC}`), /PRIVATE/);
  assert.match(m.lu('nas/mohd-depot-PRIVEE.asc'), /BEGIN PGP PRIVATE KEY BLOCK/);
  if (process.platform !== 'win32') assert.equal(statSync(join(m.d, 'nas/mohd-depot-PRIVEE.asc')).mode & 0o777, 0o600);
  const encore = m.lancer('bash depot/mohd/cle-depot.sh creer');
  assert.notEqual(encore.status, 0);
  assert.match(encore.stderr, /existe déjà/);
});

test('cle-depot.sh exporter : refus dans un dépôt Git, rien n\'est écrit', (t) => {
  const m = machine(t, {}, ['mohd/cle-depot.sh', ASC]);
  m.ok('git init -q depot && bash depot/mohd/cle-depot.sh creer');
  m.ok('mkdir -p depot/sous');
  for (const dossier of ['depot', 'depot/sous', 'depot/.git']) {
    const r = m.lancer(`bash depot/mohd/cle-depot.sh exporter ${dossier}`);
    assert.notEqual(r.status, 0, r.sortie);
    assert.match(r.stderr, /dépôt Git/);
    assert.ok(!existsSync(join(m.d, dossier, 'mohd-depot-PRIVEE.asc')));
  }
  assert.equal(m.lu(`depot/${ASC}`), lire(ASC));
});

const HOTE = {
  uname: 'if [[ $1 == -m ]]; then echo x86_64; else echo Linux; fi',
  df: 'echo; echo "/dev/x 1 1 50000000 1% /"',
  git: '[[ $* != *rev-parse ]] || exit 1; mkdir -p "${@: -1}"; echo OVERLAYHUB_LIVE=false > "${@: -1}/.env.example"',
  docker: 'case " $* " in *" config --images "*) echo overlayhub-api ;; *" image inspect "*) exit 1 ;; *" save "*) echo i > "$3" ;; esac',
};
const FABRIQUER = 'bash depot/mohd/fabriquer-iso.sh v1 --sortie iso';
const SCRIPTS = ['mohd/cle-depot.sh', 'mohd/fabriquer-iso.sh', 'mohd/interieur.sh', 'mohd/CACHYOS_ISO_COMMIT'];
const lignesRun = (appels) => appels.split('\n').filter((l) => l.startsWith('docker run'));

test('fabriquer-iso.sh : refus sans clé publique ou sans clé privée, avant toute construction', (t) => {
  const m = machine(t, HOTE, SCRIPTS);
  m.poser(`depot/${ASC}`, '');
  const refus = (message) => {
    const r = m.lancer(FABRIQUER, { MOHD_GNUPG: '' });
    assert.notEqual(r.status, 0, r.sortie);
    assert.match(r.stderr, message);
    assert.doesNotMatch(r.appels, /git clone|docker (run|compose)/);
  };
  refus(/clé de signature absente.*MOHD_SANS_SIGNATURE=1/);
  // Clé publique présente, trousseau d'une autre machine
  avecCle(m);
  rmSync(join(m.d, 'gnupg/private-keys-v1.d'), { recursive: true, force: true });
  refus(/clé privée/);
});

test('fabriquer-iso.sh : trousseau monté en lecture seule ; MOHD_SANS_SIGNATURE=1 sans trousseau', (t) => {
  const m = machine(t, HOTE, SCRIPTS);
  m.poser(`depot/${ASC}`, '');
  const sans = m.ok(FABRIQUER, { MOHD_SANS_SIGNATURE: '1' });
  assert.match(lignesRun(sans.appels)[0], / -e MOHD_SANS_SIGNATURE=1 /);
  assert.doesNotMatch(lignesRun(sans.appels)[0], /gnupg/);
  avecCle(m);
  const avec = m.ok(`MOHD_GNUPG="$PWD/gnupg" ${FABRIQUER}`);
  assert.match(lignesRun(avec.appels)[1], / -v \S+\/gnupg:\/gnupg:ro /);
  assert.doesNotMatch(lignesRun(avec.appels)[1], /SANS_SIGNATURE/);
});

const CONTENEUR = {
  pacman: 'true', 'pacman-key': 'true', useradd: 'true', chown: 'true',
  runuser: 'shift 3; exec "$@"',
  makepkg: 'echo "version ${PWD##*/} $(grep "^pkg[vr]" PKGBUILD | tr "\\n" " ")" >> "$APPELS"; touch "$PKGDEST/${PWD##*/}-1-any.pkg.tar.zst"; [[ ! -f mohd-depot.asc ]] || cp mohd-depot.asc "$MOHD_SORTIE/asc-empaquetee"',
  'repo-add': 'while [[ $1 == --* ]]; do [[ $1 != --key ]] || shift; shift; done; echo db > "$1"',
  mkarchiso: 'while [[ $1 != -o ]]; do shift; done; echo iso > "$2/x.iso"',
  git: `[[ $* != *rev-parse ]] || exit 1
if [[ $1 == clone ]]; then
  r="\${@: -1}"; mkdir -p "$r/archiso/airootfs/etc/pacman.d"; : > "$r/util.sh"
  printf 'import(){ source "$1"; }\\n' > "$r/util-msg.sh"
  printf 'prepare_profile(){ echo "Server = https://b/" > "$src_dir/archiso/airootfs/etc/pacman.d/cachyos-mirrorlist"; }\\nmodify_mkarchiso(){ :; }\\n' > "$r/util-iso.sh"
fi`,
};

const PKGBUILD = 'pkgver=1.0.0\npkgrel=1\n';

function conteneur(t) {
  const m = machine(t, CONTENEUR, [...SCRIPTS, ASC]);
  for (const nom of ['mohd-a', 'mohd-base', 'mohd-overlayhub']) m.poser(`depot/mohd/paquets/${nom}/PKGBUILD`, PKGBUILD);
  for (const s of ['branding', 'profil']) m.poser(`depot/mohd/${s}/x`, '');
  m.poser('depot/mohd/profil/appliquer.sh', 'ls "$2" > "$MOHD_SORTIE/dans-iso"\n');
  m.poser('etc/pacman.conf', '[options]\n[core]\n');
  m.poser('etc/pacman.d/mirrorlist', 'Server = https://b/\n');
  for (const s of ['sortie', 'travail/sources']) mkdirSync(join(m.d, s), { recursive: true });
  const env = 'MOHD_SRC="$PWD/depot" MOHD_SORTIE="$PWD/sortie" MOHD_TRAVAIL="$PWD/travail" MOHD_SYSTEME="$PWD/etc" MOHD_TROUSSEAU="$PWD/gnupg"';
  return { ...m, interieur: (autre = '', iso = 'x.iso') => m.lancer(`export MOHD_SORTIE="$PWD/sortie"; ${autre} ${env} bash depot/mohd/interieur.sh ${iso}`) };
}

test('interieur.sh : chaque paquet signé par la clé du dépôt, base signée, dépôt de publication en sortie', (t) => {
  const m = conteneur(t);
  avecCle(m);
  const r = m.interieur();
  assert.equal(r.status, 0, r.sortie);
  const fpr = m.ok('bash depot/mohd/cle-depot.sh empreinte').stdout.trim();
  for (const nom of ['mohd-a', 'mohd-base']) {
    const p = `sortie/depot/x86_64/${nom}-1-any.pkg.tar.zst`;
    assert.match(m.ok(`gpg --status-fd 1 --verify ${p}.sig ${p}`).stdout, new RegExp(`VALIDSIG ${fpr} `));
  }
  assert.match(r.appels, new RegExp(`repo-add --sign --key ${fpr} \\S+/mohd\\.db\\.tar\\.zst \\S+mohd-a`));
  // mohd-overlayhub (plusieurs Go) : dans le dépôt de l'ISO, jamais dans celui publié
  assert.match(m.lu('sortie/dans-iso'), /^mohd-overlayhub-/m);
  assert.doesNotMatch(readdirSync(join(m.d, 'sortie/depot/x86_64')).join('\n'), /overlayhub/);
  assert.doesNotMatch(r.appels.match(/^repo-add --sign .*$/m)[0], /overlayhub/);
  // Le dépôt local de l'ISO reste sans signatures, et aucune clé privée ne sort
  assert.doesNotMatch(m.lu('sortie/dans-iso'), /\.sig/);
  assert.match(m.lu('sortie/asc-empaquetee'), /PUBLIC KEY/);
  const produits = readdirSync(join(m.d, 'sortie'), { recursive: true }).join('\n');
  assert.doesNotMatch(produits, /private-keys|PRIVEE|\.key$/m);
});

test('interieur.sh : sans signature, aucun dépôt de publication et clé retirée du paquet ; sinon clé exigée', (t) => {
  const m = conteneur(t);
  m.poser(`depot/${ASC}`, '');
  const refus = m.interieur();
  assert.notEqual(refus.status, 0, refus.sortie);
  assert.doesNotMatch(refus.appels, /makepkg|mkarchiso/);
  m.poser(`depot/${ASC}`, 'une clé');
  const r = m.interieur('MOHD_SANS_SIGNATURE=1');
  assert.equal(r.status, 0, r.sortie);
  assert.equal(m.lu('sortie/asc-empaquetee'), '');
  assert.ok(!existsSync(join(m.d, 'sortie/depot')));
  assert.doesNotMatch(r.appels, /repo-add --sign/);
});

// --- Machine installée ---
const FAUX_GPG = 'echo "fpr:::::::::ABCD1234:"';
const CONF = '[options]\nArchitecture = auto\n\n[mohd]\nSigLevel = Optional TrustAll\nServer = file:///opt/mohd-repo\n\n[cachyos-v3]\nInclude = x\n\n[cachyos]\nInclude = y\n';

function cible(t, faux, cle = 'clé') {
  const m = machine(t, { pacman: 'exit 1', systemctl: 'true', gpg: FAUX_GPG, gpgconf: 'true', ...faux }, ['mohd/calamares/scripts/mohd-cible']);
  m.poser('root/etc/pacman.conf', CONF);
  m.poser('root/usr/share/mohd/mohd-depot.asc', cle);
  return { ...m, fin: () => m.ok('bash depot/mohd/calamares/scripts/mohd-cible fin root') };
}

test('mohd-cible fin : [mohd] en ligne avant les autres dépôts, clé importée dans le trousseau de la cible', (t) => {
  const c = cible(t, { 'pacman-key': 'true' });
  const r = c.fin();
  c.fin(); // rejouable
  const conf = c.lu('root/etc/pacman.conf');
  assert.equal(conf, `[options]\nArchitecture = auto\n\n${EN_LIGNE}\n[cachyos-v3]\nInclude = x\n\n[cachyos]\nInclude = y\n`);
  assert.doesNotMatch(conf, /file:/);
  assert.match(r.appels, /pacman-key --gpgdir root\/etc\/pacman\.d\/gnupg --add root\/usr\/share\/mohd\/mohd-depot\.asc\npacman-key --gpgdir \S+ --lsign-key ABCD1234\n/);
  assert.match(r.appels, /gpgconf --homedir root\/etc\/pacman\.d\/gnupg --kill all/);
  // Contournement de la notice (dépôt injoignable) : il retire la section écrite par mohd-cible, elle seule
  const sed = lire('mohd/MAINTENANCE.md').match(/^(sed '.*') \/etc\/pacman\.conf >/m)[1];
  assert.equal(c.ok(`${sed} root/etc/pacman.conf`).stdout, conf.replace(`${EN_LIGNE}\n`, ''));
});

test('mohd-cible fin : base [mohd] non signée de l\'installation supprimée à la bascule en ligne', (t) => {
  const c = cible(t, { 'pacman-key': 'true' });
  const sync = ['mohd.db', 'mohd.db.sig', 'core.db'].map((f) => `root/var/lib/pacman/sync/${f}`);
  for (const f of sync) c.poser(f, 'x');
  c.fin();
  assert.deepEqual(sync.map((f) => existsSync(join(c.d, f))), [false, false, true]);
});

test('mohd-cible fin : sans clé ou import impossible, aucun dépôt [mohd] (pacman resterait bloqué)', (t) => {
  for (const [faux, cle] of [[{ 'pacman-key': 'true' }, ''], [{ 'pacman-key': 'exit 1' }, 'clé']]) {
    const c = cible(t, faux, cle);
    c.fin();
    assert.doesNotMatch(c.lu('root/etc/pacman.conf'), /mohd/);
  }
});

test('mohd-base.install : clé importée puis signée localement, à l\'installation et à la mise à jour', (t) => {
  const m = machine(t, { 'pacman-key': 'true', gpg: FAUX_GPG, systemctl: 'true' }, ['mohd/paquets/mohd-base/mohd-base.install']);
  const appel = (f) => m.ok(`rm -f appels.txt; function /usr/bin/mohd-https-miroirs { :; }; function /usr/bin/mohd-os-release { :; }; source depot/mohd/paquets/mohd-base/mohd-base.install; MOHD_CLE=cle.asc ${f}`);
  for (const f of ['post_install', 'post_upgrade']) {
    m.poser('cle.asc', 'clé');
    assert.match(appel(f).appels, /pacman-key --add cle\.asc\npacman-key --lsign-key ABCD1234\n/);
    m.poser('cle.asc', '');
    const vide = appel(f);
    assert.doesNotMatch(vide.appels, /pacman-key/);
    assert.match(vide.stdout, /pas de clé de signature/);
  }
  assert.match(lire('mohd/paquets/mohd-base/PKGBUILD'), /mohd-depot\.asc" "\$pkgdir\/usr\/share\/mohd\/mohd-depot\.asc"/);
});

test('--depot-seul : paquets compilés et signés, sans ISO ; refusé sans signature', (t) => {
  const h = machine(t, HOTE, SCRIPTS);
  h.poser(`depot/${ASC}`, '');
  const refus = h.lancer(`${FABRIQUER} --depot-seul`, { MOHD_SANS_SIGNATURE: '1' });
  assert.notEqual(refus.status, 0, refus.sortie);
  assert.match(refus.stderr, /--depot-seul/);
  assert.doesNotMatch(refus.appels, /git clone|docker (run|compose)/);
  avecCle(h);
  const r = h.ok(`MOHD_GNUPG="$PWD/gnupg" ${FABRIQUER} --depot-seul`);
  assert.match(lignesRun(r.appels)[0], / -e MOHD_DEPOT_SEUL=1 /);
  assert.doesNotMatch(r.stdout, /ISO :/);

  const m = conteneur(t);
  avecCle(m);
  const c = m.interieur('MOHD_DEPOT_SEUL=1');
  assert.equal(c.status, 0, c.sortie);
  assert.doesNotMatch(c.appels, /mkarchiso|git clone/);
  assert.deepEqual(readdirSync(join(m.d, 'sortie')), ['asc-empaquetee', 'depot']);   // pas d'ISO ni de somme
  assert.ok(existsSync(join(m.d, 'sortie/depot/x86_64/mohd-base-1-any.pkg.tar.zst.sig')));
});

test('interieur.sh : pkgrel horodaté commun, mohd-overlayhub suit le tag, PKGBUILD du dépôt intacts', (t) => {
  for (const [tag, pkgver] of [['v0.5.0', '0.5.0'], ['v0.5.0-rc1', '0.5.0.rc1']]) {
    const m = conteneur(t);
    m.poser(`depot/${ASC}`, 'une clé');
    const minute = () => Number(new Date().toISOString().replace(/\D/g, '').slice(0, 12));
    const avant = minute();
    const r = m.interieur('MOHD_SANS_SIGNATURE=1', `mohd-2026.12.31-${tag}.iso`);
    assert.equal(r.status, 0, r.sortie);
    const versions = Object.fromEntries([...r.appels.matchAll(/^version (\S+) pkgver=(\S+) pkgrel=(\S+)/gm)].map(([, nom, v, rel]) => [nom, [v, rel]]));
    const rel = versions['mohd-a'][1];
    assert.ok(/^\d{12}$/.test(rel) && rel >= avant && rel <= minute(), rel);
    assert.deepEqual(versions, { 'mohd-a': ['1.0.0', rel], 'mohd-base': ['1.0.0', rel], 'mohd-overlayhub': [pkgver, '1'] });
    for (const nom of ['mohd-a', 'mohd-base', 'mohd-overlayhub']) assert.equal(m.lu(`depot/mohd/paquets/${nom}/PKGBUILD`), PKGBUILD);
  }
});
