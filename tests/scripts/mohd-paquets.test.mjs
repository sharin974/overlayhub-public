// Paquets MOHD : PKGBUILD (package() exécuté dans un faux pkgdir), scripts avec faux binaires en tête du PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const PAQUETS = join(RACINE, 'mohd/paquets');
const NOMS = ['base', 'overlayhub', 'mode-solo', 'mode-association', 'mdns', 'heure', 'parefeu', 'wifi', 'companion', 'ontime', 'ndi-discovery', 'debit', 'ia-beta', 'ia-locale', 'syncthing', 'wireguard'].map((n) => `mohd-${n}`);
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lire = (chemin) => readFileSync(join(PAQUETS, chemin), 'utf8').replaceAll('\r\n', '\n');

// Dossier jetable ; les fichiers des paquets demandés y sont copiés, les faux binaires mis dans bin/
function machine(t, faux = {}, scripts = []) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-paq-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 's', 'etc']) mkdirSync(join(d, s));
  const executable = (chemin, contenu) => { writeFileSync(join(d, chemin), contenu); chmodSync(join(d, chemin), 0o755); };
  for (const [nom, corps] of Object.entries(faux)) executable(`bin/${nom}`, `#!/usr/bin/env bash\n${corps}\n`);
  for (const s of scripts) executable(`s/${s.split('/')[1]}`, lire(s));
  const fichier = (chemin) => (existsSync(join(d, chemin)) ? readFileSync(join(d, chemin), 'utf8') : '');
  const lancer = (commande, { entree, env = {} } = {}) => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" MOHD_ETC="$PWD/etc"; ${commande}`], {
      cwd: d, encoding: 'utf8', input: entree, env: { ...process.env, ...env },
    });
    return { ...r, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const ok = (commande, options) => {
    const r = lancer(commande, options);
    assert.equal(r.status, 0, r.sortie);
    return r;
  };
  const ecrire = (chemin, contenu) => writeFileSync(join(d, chemin), contenu);
  return { d, lancer, ok, ecrire, fichier, appels: () => fichier('appels.txt') };
}

test('chaque PKGBUILD : champs, package() installe ses fichiers', (t) => {
  assert.deepEqual(readdirSync(PAQUETS).filter((n) => n !== 'modele').sort(), [...NOMS].sort());
  const m = machine(t);
  mkdirSync(join(m.d, 'src/images'), { recursive: true });
  m.ecrire('src/overlayhub.tar', 'x');
  m.ecrire('src/images/api.tar', 'x');
  for (const nom of NOMS) {
    const texte = lire(`${nom}/PKGBUILD`);
    for (const attendu of [new RegExp(`^pkgname=${nom}$`, 'm'), /^pkgver=\S+$/m, /^pkgrel=\d+$/m, /^arch=\('any'\)$/m, /^package\(\) \{$/m]) assert.match(texte, attendu, nom);
    cpSync(join(PAQUETS, nom), join(m.d, nom), { recursive: true });
    m.ok(`set -e; startdir="$PWD/${nom}" pkgdir="$PWD/pkg/${nom}" MOHD_SOURCES="$PWD/src" MOHD_BRANDING="${join(RACINE, 'mohd/branding').replaceAll('\\', '/')}"; cd "$startdir"; source PKGBUILD; package`);
    const install = texte.match(/^install=(.+)$/m)?.[1].replace('$pkgname', nom);
    if (install) assert.ok(existsSync(join(PAQUETS, nom, install)), install);
  }
  const installe = (c) => assert.ok(existsSync(join(m.d, 'pkg', c)), c);
  for (const f of ['mohd-demarrage', 'mohd-maj', 'mohd-maj-systeme', 'mohd-https-miroirs', 'mohd-composants']) installe(`mohd-base/usr/bin/${f}`);
  for (const f of ['mohd-demarrage.service', 'mohd-maj-fond.service']) installe(`mohd-base/usr/lib/systemd/system/${f}`);
  installe('mohd-base/usr/share/libalpm/hooks/mohd-https-miroirs.hook');
  for (const f of ['usr/bin/mohd-bienvenue', 'etc/xdg/autostart/mohd-session.desktop', 'usr/share/fonts/mohd/Poppins-SemiBold.ttf',
    'usr/share/licenses/mohd-base/OFL-OpenSans.txt', 'usr/share/plymouth/themes/mohd/logo.png',
    'usr/share/backgrounds/mohd/fond-ecran.svg', 'usr/share/mohd/limine.conf']) installe(`mohd-base/${f}`);
  installe('mohd-base/usr/share/applications/mohd-composants.desktop');
  installe('mohd-overlayhub/usr/share/mohd/overlayhub.tar');
  installe('mohd-overlayhub/usr/share/mohd/images/api.tar');
  installe('mohd-companion/etc/mohd/composants.d/companion');
  installe('mohd-ontime/etc/mohd/composants.d/ontime');
  installe('mohd-ia-beta/etc/mohd/ia-beta');
  installe('mohd-ia-locale/usr/bin/mohd-ia-locale');
  assert.ok(lire('mohd-ia-locale/PKGBUILD').includes("\ndepends=('pciutils' 'mohd-base')\n"));
  assert.ok(lire('mohd-ia-locale/PKGBUILD').includes("\ngroups=('mohd-composants' 'mohd-beta')\n"));
  installe('mohd-syncthing/etc/mohd/composants.d/syncthing');
  installe('mohd-wireguard/etc/mohd/composants.d/wireguard');
  installe('mohd-wireguard/usr/bin/mohd-wireguard');
  for (const [nom, deps] of [['mohd-syncthing', "'syncthing'"], ['mohd-wireguard', "'wireguard-tools' 'qrencode'"]]) {
    const texte = lire(`${nom}/PKGBUILD`);
    assert.ok(texte.includes(`\ndepends=(${deps} 'mohd-base')\n`), nom);
    assert.ok(texte.includes("\ngroups=('mohd-composants' 'mohd-stable')\n"), nom);
  }
  assert.equal(m.fichier('pkg/mohd-mode-solo/etc/mohd/mode'), 'solo\n');
  assert.equal(m.fichier('pkg/mohd-mode-association/etc/mohd/mode'), 'complet\n');
  // Masques posés par le .install : un fichier livré entrerait en conflit avec celui de buildiso.sh
  assert.equal(existsSync(join(m.d, 'pkg/mohd-base/etc/systemd')), false);
  assert.equal(m.appels(), '');
  assert.match(lire('mohd-base/PKGBUILD'), /^backup=\('etc\/conf\.d\/cachyos-rate-mirrors\.env'\)$/m);
  assert.match(lire('mohd-heure/PKGBUILD'), /^backup=\('etc\/mohd\/chrony\.conf'\)$/m);
  assert.match(lire('mohd-base/PKGBUILD'), /^depends=\('docker' 'docker-compose' 'git' 'jq' 'curl' 'libnewt'\)$/m);
  assert.match(lire('mohd-mode-solo/PKGBUILD'), /^conflicts=\('mohd-mode-association'\)$/m);
  assert.match(lire('mohd-mode-association/PKGBUILD'), /^conflicts=\('mohd-mode-solo'\)$/m);
});

test('bash -n sur tous les scripts, PKGBUILD et .install', () => {
  const fichiers = readdirSync(PAQUETS, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name))
    .filter((f) => /PKGBUILD$|\.install$/.test(f) || readFileSync(f, 'utf8').startsWith('#!'));
  assert.ok(fichiers.length >= 20);
  for (const f of fichiers) {
    const r = spawnSync(BASH, ['-n', f], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${f}\n${r.stderr}`);
  }
});

test('mohd-overlayhub : post_install extrait vers /opt/overlayhub seulement s\'il n\'existe pas', (t) => {
  const m = machine(t);
  mkdirSync(join(m.d, 'depot/.git'), { recursive: true });
  m.ecrire('depot/fichier', 'v1');
  cpSync(join(PAQUETS, 'mohd-overlayhub/mohd-overlayhub.install'), join(m.d, 's/i'));
  const installer = 'set -e; tar -cf a.tar -C depot .; MOHD_ARCHIVE="$PWD/a.tar" MOHD_OH="$PWD/opt/overlayhub"; source s/i; post_install';
  m.ok(installer);
  assert.equal(m.fichier('opt/overlayhub/fichier'), 'v1');
  assert.ok(existsSync(join(m.d, 'opt/overlayhub/.git')));
  m.ecrire('depot/fichier', 'v2');
  m.ok(installer);
  assert.equal(m.fichier('opt/overlayhub/fichier'), 'v1');
});

test('mohd-wifi retiré : la connexion du point d\'accès est supprimée', (t) => {
  // nmcli en échec (connexion jamais créée) : le retrait continue
  const m = machine(t, { nmcli: 'echo "nmcli $*" >> "$APPELS"; exit 10' });
  assert.match(lire('mohd-wifi/PKGBUILD'), /^install=mohd-wifi\.install$/m);
  const nom = lire('mohd-wifi/mohd-wifi').match(/^NOM=(\S+)/m)[1];
  cpSync(join(PAQUETS, 'mohd-wifi/mohd-wifi.install'), join(m.d, 's/i'));
  m.ok('set -e; source s/i; pre_remove');
  assert.equal(m.appels(), `nmcli connection delete ${nom}\n`);
});

// Chaîne DOCKER-USER simulée dans un fichier, une règle par ligne
const IPTABLES = `echo "iptables $*" >> "$APPELS"
[ "$1" != -w ] || shift
touch chaine
action="$1"; chaine="$2"; shift 2
case "$action" in
  -N) exit 0 ;;
  -S) echo "-N $chaine"; sed "s/^/-A $chaine /" chaine ;;
  -D) grep -qxF -- "$*" chaine || exit 1; awk -v r="$*" '!fait && $0 == r { fait = 1; next } 1' chaine > t; mv t chaine ;;
  -I) n="$1"; shift; awk -v n="$n" -v r="$*" 'NR == n { print r; fait = 1 } 1; END { if (!fait) print r }' chaine > t; mv t chaine ;;
esac`;
const LOG = (nom) => `echo "${nom} $*" >> "$APPELS"`;

test('mohd-parefeu regles : réseaux privés puis rejet des ports publiés', (t) => {
  const m = machine(t, { iptables: IPTABLES }, ['mohd-parefeu/mohd-parefeu']);
  const lignes = m.ok('s/mohd-parefeu regles').stdout.trim().split('\n');
  assert.ok(lignes.every((l) => l.startsWith('-A DOCKER-USER ')));
  for (const r of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']) assert.ok(lignes.includes(`-A DOCKER-USER -s ${r} -j RETURN`), r);
  assert.match(lignes[0], /ESTABLISHED/);
  assert.equal(lignes.at(-1), '-A DOCKER-USER -m conntrack --ctstate DNAT -j REJECT --reject-with icmp-port-unreachable');
});

test('mohd-parefeu appliquer : sans doublon, avant le RETURN de Docker, ports des composants', (t) => {
  const m = machine(t, { iptables: IPTABLES, ufw: LOG('ufw') }, ['mohd-parefeu/mohd-parefeu']);
  m.ecrire('chaine', '-j RETURN\n');
  const regles = m.ok('s/mohd-parefeu regles').stdout.replaceAll('-A DOCKER-USER ', '');
  m.ok('s/mohd-parefeu appliquer');
  assert.equal(m.fichier('chaine'), `${regles}-j RETURN\n`);
  // Chaîne déjà bonne : aucune règle retirée ni insérée
  m.ecrire('appels.txt', '');
  m.ok('s/mohd-parefeu appliquer');
  assert.doesNotMatch(m.appels(), /^iptables .*-[DI] /m);
  // Chaîne abîmée : reposée sans doublon
  m.ecrire('chaine', `${regles.split('\n').slice(2).join('\n')}-j RETURN\n`);
  m.ok('s/mohd-parefeu appliquer');
  assert.equal(m.fichier('chaine'), `${regles}-j RETURN\n`);
  assert.match(m.appels(), /^ufw allow from 192\.168\.0\.0\/16 to any port 22 proto tcp$/m);
  assert.match(m.appels(), /^ufw allow from 10\.0\.0\.0\/8 to any port 80 proto tcp$/m);
  assert.match(m.appels(), /^ufw --force enable$/m);
  assert.doesNotMatch(m.appels(), /port (8000|4001|123) /);
  mkdirSync(join(m.d, 'etc/composants.d'));
  m.ecrire('etc/composants.d/companion', '');
  m.ecrire('etc/composants.d/ontime', '');
  m.ecrire('etc/chrony.conf', '');
  m.ok('s/mohd-parefeu appliquer');
  for (const p of ['8000 proto tcp', '16622 proto tcp', '4001 proto tcp', '123 proto udp']) assert.match(m.appels(), new RegExp(`port ${p}$`, 'm'));
});

const NMCLI = `echo "nmcli $*" >> "$APPELS"
case "$*" in
  *"device") echo "enp1s0:ethernet"; echo "p2p-dev-wlan0:wifi-p2p"; echo "wlan0:wifi" ;;
  *"show --active") [ ! -f actif ] || echo mohd-wifi ;;
  "connection up mohd-wifi") touch actif ;;
  "connection down mohd-wifi") rm -f actif ;;
esac`;

test('mohd-wifi : mot de passe généré une fois puis réutilisé, etat selon le point d\'accès', (t) => {
  const m = machine(t, { nmcli: NMCLI, uname: 'echo mohd' }, ['mohd-wifi/mohd-wifi']);
  assert.equal(m.lancer('s/mohd-wifi etat').status, 1);
  const premier = m.ok('s/mohd-wifi start').stdout;
  const mdp = m.fichier('etc/wifi').trim();
  assert.match(mdp, /^[A-Za-z0-9]{12}$/);
  assert.ok(premier.includes('MOHD-mohd') && premier.includes(mdp));
  assert.match(m.appels(), /connection add type wifi ifname wlan0 .*ssid MOHD-mohd/);
  assert.ok(m.ok('s/mohd-wifi etat').stdout.split('\n').slice(0, 3).join(' ').includes(mdp));
  m.ok('s/mohd-wifi stop');
  assert.equal(m.lancer('s/mohd-wifi etat').status, 1);
  m.ok('s/mohd-wifi start');
  assert.equal(m.fichier('etc/wifi').trim(), mdp);
  // Sans les droits, mot de passe déjà créé : message clair
  m.ecrire('bin/chmod', '#!/usr/bin/env bash\necho "chmod: Operation not permitted" >&2; exit 1\n');
  m.ok('/usr/bin/chmod +x bin/chmod');
  const refus = m.lancer('s/mohd-wifi start');
  assert.equal(refus.status, 1);
  assert.equal(refus.stderr.trim(), 'Droits insuffisants : lancez « sudo mohd-wifi start ».');
  rmSync(join(m.d, 'bin/chmod'));
  m.ecrire('etc/wifi', 'DejaChoisi12\n');
  m.ok('s/mohd-wifi start');
  assert.match(m.appels(), /wifi-sec\.psk DejaChoisi12$/m);
});

test('mohd-ndi : sans argument, mode d\'emploi ; archive sans le binaire refusée ; avec binaire installée', (t) => {
  const m = machine(t, { systemctl: LOG('systemctl') }, ['mohd-ndi-discovery/mohd-ndi']);
  const env = { env: { MOHD_NDI: 'opt/ndi', TMPDIR: '.' } };
  assert.match(m.ok('s/mohd-ndi', env).stdout, /https:\/\/ndi\.video[\s\S]*sudo mohd-ndi/);
  const bin = 'NDI SDK for Linux/bin/x86_64-linux-gnu';
  mkdirSync(join(m.d, 'sdk', bin), { recursive: true });
  m.ecrire('sdk/lisez-moi', 'x');
  m.ok('tar -czf vide.tar.gz -C sdk .');
  const r = m.lancer('s/mohd-ndi vide.tar.gz', env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Discovery Server/);
  assert.equal(existsSync(join(m.d, 'opt')), false);
  assert.doesNotMatch(m.appels(), /systemctl/);

  m.ecrire(`sdk/${bin}/ndi-directory-service`, 'binaire');
  m.ok('tar -czf sdk.tar.gz -C sdk .');
  m.ok('s/mohd-ndi sdk.tar.gz', env);
  assert.equal(m.fichier('opt/ndi/ndi-discovery-server'), 'binaire');
  assert.match(m.appels(), /^systemctl enable --now mohd-ndi-discovery\.service$/m);

  // Archive officielle : un installeur qui fait accepter la licence puis dépose le SDK
  rmSync(join(m.d, 'opt'), { recursive: true });
  mkdirSync(join(m.d, 'officiel'));
  m.ecrire('officiel/Install_NDI_SDK_v6_Linux.sh', `read -r oui; [ "$oui" = y ] || exit 1\nmkdir -p "${bin}"; printf sdk > "${bin}/ndi-discovery-service"\n`);
  m.ok('tar -czf officiel.tar.gz -C officiel .');
  m.ok('s/mohd-ndi officiel.tar.gz', { ...env, entree: 'y\n' });
  assert.equal(m.fichier('opt/ndi/ndi-discovery-server'), 'sdk');
});

test('mohd-https-miroirs : ne garde que https ; liste sans https intacte avec avertissement', (t) => {
  const m = machine(t, {}, ['mohd-base/mohd-https-miroirs']);
  mkdirSync(join(m.d, 'p'));
  m.ecrire('p/cachyos-mirrorlist', '# titre\nServer = http://a/$repo\nServer = https://b/$repo\n  Server=HTTP://c/$repo\n#Server = http://d\n');
  m.ecrire('p/mirrorlist', 'Server = http://a/$repo\n');
  m.ecrire('p/autre', 'Server = http://a\n');
  const r = m.ok('MOHD_PACMAN_D=p s/mohd-https-miroirs');
  assert.equal(m.fichier('p/cachyos-mirrorlist'), '# titre\nServer = https://b/$repo\n#Server = http://d\n');
  assert.equal(m.fichier('p/mirrorlist'), 'Server = http://a/$repo\n');
  assert.match(r.stderr, /ATTENTION.*mirrorlist/);
  assert.equal(m.fichier('p/autre'), 'Server = http://a\n');
});

test('mohd-maj-systeme : avertit, ne met à jour qu\'après confirmation', (t) => {
  const m = machine(t, { pacman: LOG('pacman'), sudo: 'exec "$@"' }, ['mohd-base/mohd-maj-systeme']);
  for (const entree of ['', '\n', 'n\n']) {
    assert.match(m.lancer('s/mohd-maj-systeme', { entree }).stdout, /veille d'un événement/);
    assert.equal(m.appels(), '');
  }
  m.ok('s/mohd-maj-systeme', { entree: 'o\n' });
  assert.equal(m.appels(), 'pacman -Syu\n');
});

test('mohd-mdns et mohd-heure : réglages ajoutés une fois, retirés à la désinstallation', (t) => {
  const m = machine(t, { systemctl: LOG('systemctl') });
  cpSync(join(PAQUETS, 'mohd-mdns/mohd-mdns.install'), join(m.d, 's/mdns'));
  cpSync(join(PAQUETS, 'mohd-heure/mohd-heure.install'), join(m.d, 's/heure'));
  const nss = 'hosts: mymachines resolve [!UNAVAIL=return] files myhostname dns\n';
  m.ecrire('etc/nss', nss);
  m.ecrire('etc/chrony', 'pool x\n');
  const appel = (s, f) => m.ok(`set -e; MOHD_NSSWITCH=etc/nss MOHD_CHRONY=etc/chrony; source s/${s}; ${f}`);
  for (const s of ['mdns', 'heure']) { appel(s, 'post_install'); appel(s, 'post_install'); }
  assert.equal(m.fichier('etc/nss'), 'hosts: mymachines mdns_minimal [NOTFOUND=return] resolve [!UNAVAIL=return] files myhostname dns\n');
  assert.equal(m.fichier('etc/chrony'), 'pool x\ninclude /etc/mohd/chrony.conf\n');
  for (const s of ['mdns', 'heure']) appel(s, 'post_remove');
  assert.equal(m.fichier('etc/nss'), nss);
  assert.equal(m.fichier('etc/chrony'), 'pool x\n');
  const conf = lire('mohd-heure/chrony.conf');
  for (const l of ['local stratum 10', 'allow 10.0.0.0/8', 'allow 172.16.0.0/12', 'allow 192.168.0.0/16']) assert.ok(conf.includes(`\n${l}\n`), l);
  assert.match(conf, /^pool \S+pool\.ntp\.org iburst$/m);
});

test('.install : minuteries masquées à l\'installation et à la mise à jour, unités désactivées au retrait', (t) => {
  // systemctl échoue (déjà masqué, unité absente) : rien ne s'arrête
  const m = machine(t, { systemctl: `${LOG('systemctl')}; exit 1` });
  const appel = (nom, f) => {
    cpSync(join(PAQUETS, `${nom}/${nom}.install`), join(m.d, 's/i'));
    m.ecrire('appels.txt', '');
    m.ok(`function /usr/bin/mohd-https-miroirs { :; }; function /usr/bin/mohd-os-release { echo os-release >> "$APPELS"; }; function /usr/bin/mohd-composants { echo "composants $*" >> "$APPELS"; }; source s/i; ${f}`);
    return m.appels();
  };
  for (const f of ['post_install', 'post_upgrade']) {
    const a = appel('mohd-base', f);
    assert.match(a, /^systemctl mask cachyos-rate-mirrors\.timer$/m);
    assert.match(a, /^systemctl --global mask arch-update\.timer$/m);
    assert.match(a, /^os-release$/m);
    // Liste vue posée à l'installation seulement : une mise à jour doit laisser paraître les nouveaux
    assert.equal(/^composants vus$/m.test(a), f === 'post_install');
  }
  for (const [nom, unite] of [['mohd-base', 'mohd-demarrage'], ['mohd-parefeu', 'mohd-parefeu'], ['mohd-mdns', 'avahi-daemon'], ['mohd-heure', 'chronyd'], ['mohd-ndi-discovery', 'mohd-ndi-discovery']]) {
    assert.match(appel(nom, 'pre_remove'), new RegExp(`^systemctl disable --now ${unite}\\.service$`, 'm'), nom);
  }
});

test('os-release : hook après ceux de CachyOS, nom MOHD reposé, ID conservé', (t) => {
  const hook = lire('mohd-base/zz-mohd-os-release.hook');
  for (const cible of ['filesystem', 'cachyos-hooks']) assert.match(hook, new RegExp(`^Target = ${cible}$`, 'm'));
  assert.match(hook, /^When = PostTransaction$/m);
  assert.match(hook, /^Exec = \/usr\/bin\/mohd-os-release$/m);
  // libalpm exécute les hooks dans l'ordre des noms
  for (const cachyos of ['os-release.hook', 'cachyos-branding.hook']) assert.ok('zz-mohd-os-release.hook' > cachyos);
  assert.match(lire('mohd-base/PKGBUILD'), /zz-mohd-os-release\.hook/);
  const m = machine(t, {}, ['mohd-base/mohd-os-release']);
  m.ecrire('os-release', 'NAME="CachyOS Linux"\nPRETTY_NAME="CachyOS"\nID=cachyos\nID_LIKE=arch\n');
  m.ok('MOHD_OS_RELEASE="$PWD/os-release" s/mohd-os-release');
  assert.equal(m.fichier('os-release'), 'NAME="MOHD"\nPRETTY_NAME="MOHD (basée sur CachyOS)"\nID=cachyos\nID_LIKE=arch\n');
});

test('mohd-parefeu : Syncthing et WireGuard ouverts seulement si installés, refermés sinon', (t) => {
  const m = machine(t, { iptables: IPTABLES, ufw: LOG('ufw') }, ['mohd-parefeu/mohd-parefeu']);
  m.ok('s/mohd-parefeu appliquer');
  assert.doesNotMatch(m.appels(), /^ufw allow .*(22000|21027|51820)/m);
  assert.match(m.appels(), /^ufw delete allow from 192\.168\.0\.0\/16 to any port 22000 proto tcp$/m);
  assert.match(m.appels(), /^ufw delete allow 51820\/udp$/m);
  mkdirSync(join(m.d, 'etc/composants.d'));
  m.ecrire('etc/composants.d/syncthing', '');
  m.ecrire('etc/composants.d/wireguard', '');
  m.ecrire('appels.txt', '');
  m.ok('s/mohd-parefeu appliquer');
  for (const p of ['22000 proto tcp', '22000 proto udp', '21027 proto udp']) {
    assert.match(m.appels(), new RegExp(`^ufw allow from 10\\.0\\.0\\.0/8 to any port ${p}$`, 'm'));
  }
  // VPN : joignable depuis Internet
  assert.match(m.appels(), /^ufw allow 51820\/udp$/m);
  assert.doesNotMatch(m.appels(), /^ufw delete .*(22000|21027|51820)/m);
  // La règle suivante reste une ouverture
  assert.doesNotMatch(m.appels(), /^ufw delete .* port (22|80) /m);
});

test('mohd-syncthing : service de l\'utilisateur 1000 activé puis désactivé, pare-feu relancé', (t) => {
  const m = machine(t, { systemctl: LOG('systemctl') });
  cpSync(join(PAQUETS, 'mohd-syncthing/mohd-syncthing.install'), join(m.d, 's/i'));
  m.ecrire('passwd', 'root:x:0:0::/root:/bin/bash\nregie:x:1000:1000::/home/regie:/bin/bash\n');
  const appel = (f) => {
    m.ecrire('appels.txt', '');
    const r = m.ok(`set -e; MOHD_PASSWD=passwd; source s/i; ${f}`);
    return r.stdout + m.appels();
  };
  const pose = appel('post_install');
  assert.match(pose, /^systemctl enable --now syncthing@regie\.service$/m);
  assert.match(pose, /^systemctl try-restart mohd-parefeu\.service$/m);
  assert.match(pose, /ssh -L 8384:127\.0\.0\.1:8384/);
  assert.match(appel('pre_remove'), /^systemctl disable --now syncthing@regie\.service$/m);
  assert.match(appel('post_remove'), /^systemctl try-restart mohd-parefeu\.service$/m);
  // Installateur : pas encore d'utilisateur (mohd-cible l'activera)
  m.ecrire('passwd', 'root:x:0:0::/root:/bin/bash\n');
  assert.doesNotMatch(appel('post_install'), /syncthing@/);
});

test('mohd-wireguard.install : retrait sans effacer les clés, pare-feu relancé', (t) => {
  const m = machine(t, { systemctl: LOG('systemctl'), rm: LOG('rm') });
  cpSync(join(PAQUETS, 'mohd-wireguard/mohd-wireguard.install'), join(m.d, 's/i'));
  const r = m.ok('set -e; source s/i; pre_remove; post_remove');
  assert.match(m.appels(), /^systemctl disable --now wg-quick@wg0\.service$/m);
  assert.match(m.appels(), /^systemctl try-restart mohd-parefeu\.service$/m);
  assert.doesNotMatch(m.appels(), /^rm /m);
  assert.match(r.stdout, /\/etc\/wireguard/);
});

// Faux wg : clés numérotées ; la clé publique ne dépend que de la clé privée lue sur l'entrée
const WG = `case "$1" in
  genkey) echo x >> compteur; echo "PRIVEE$(wc -l < compteur | tr -d ' ')" ;;
  pubkey) read -r k; echo "PUB-$k" ;;
esac`;

test('mohd-wireguard : serveur créé une fois, pairs numérotés, secrets protégés', (t) => {
  const m = machine(t, {
    id: 'echo 0', wg: WG, systemctl: LOG('systemctl'), qrencode: 'echo "qrencode $*" >> "$APPELS"; cat > /dev/null; echo QRCODE',
    ip: 'echo "3: docker0    inet 172.17.0.1/16 brd x scope global docker0"; echo "2: enp1s0    inet 192.168.1.20/24 brd x scope global enp1s0"',
  }, ['mohd-wireguard/mohd-wireguard']);
  const env = { env: { MOHD_WG: 'wg', MOHD_ECRAN: '1' } };
  assert.equal(m.ok('s/mohd-wireguard liste', env).stdout.trim(), 'Aucun client.');

  const premier = m.ok('s/mohd-wireguard nouveau tel', env);
  assert.match(premier.stderr, /réseau local/);
  assert.match(premier.stdout, /QRCODE/);
  assert.doesNotMatch(premier.sortie, /PRIVEE/);
  const serveur = m.fichier('wg/wg0.conf');
  assert.match(serveur, /^\[Interface\]\nAddress = 10\.66\.0\.1\/24\nListenPort = 51820\nPrivateKey = PRIVEE1$/m);
  assert.match(serveur, /^# client: tel\n\[Peer\]\nPublicKey = PUB-PRIVEE2\nAllowedIPs = 10\.66\.0\.2\/32$/m);
  assert.equal(m.fichier('wg/clients/tel.conf'), '[Interface]\nPrivateKey = PRIVEE2\nAddress = 10.66.0.2/32\n\n[Peer]\nPublicKey = PUB-PRIVEE1\nEndpoint = 192.168.1.20:51820\nAllowedIPs = 10.66.0.0/24\nPersistentKeepalive = 25\n');
  assert.match(m.appels(), /^systemctl enable wg-quick@wg0\.service$/m);
  assert.match(m.appels(), /^systemctl reload-or-restart wg-quick@wg0\.service$/m);
  assert.doesNotMatch(m.appels(), /PRIVEE/);

  const second = m.ok('s/mohd-wireguard nouveau portable --hote vpn.exemple.re', env);
  assert.doesNotMatch(second.stderr, /réseau local/);
  const apres = m.fichier('wg/wg0.conf');
  assert.ok(apres.startsWith(serveur), apres);
  assert.equal(apres.match(/PrivateKey/g).length, 1);
  assert.match(apres, /AllowedIPs = 10\.66\.0\.3\/32/);
  assert.match(m.fichier('wg/clients/portable.conf'), /^Endpoint = vpn\.exemple\.re:51820$/m);
  m.ok('s/mohd-wireguard nouveau six --hote 2001:db8::1', env);
  assert.match(m.fichier('wg/clients/six.conf'), /^Endpoint = \[2001:db8::1\]:51820$/m);
  assert.equal(m.ok('s/mohd-wireguard liste', env).stdout, 'tel\t10.66.0.2\nportable\t10.66.0.3\nsix\t10.66.0.4\n');

  // Sortie redirigée : le QR code (clé privée) n'est pas écrit
  const journal = m.ok('s/mohd-wireguard nouveau muet', { env: { MOHD_WG: 'wg' } });
  assert.doesNotMatch(journal.stdout, /QRCODE/);

  // Refus sans rien écrire : doublon, nom ou hôte douteux, hôte avec port
  const intact = m.fichier('wg/wg0.conf');
  for (const args of ['nouveau tel', "nouveau '../x'", "nouveau 'a b'", 'nouveau', 'nouveau y --hote', "nouveau y --hote 'a b'", 'nouveau y --hote hote:51820', 'autre']) {
    assert.equal(m.lancer(`s/mohd-wireguard ${args}`, env).status, 1, args);
  }
  assert.equal(m.fichier('wg/wg0.conf'), intact);

  assert.match(lire('mohd-wireguard/mohd-wireguard'), /^umask 077$/m);
  if (process.platform !== 'win32') {
    for (const f of ['wg/wg0.conf', 'wg/clients/tel.conf']) assert.equal(statSync(join(m.d, f)).mode & 0o777, 0o600, f);
  }
});

test('mohd-parefeu : un retrait refusé par ufw ne bloque pas l\'activation, une ouverture refusée arrête', (t) => {
  const refuse = (verbe) => machine(t, { iptables: IPTABLES, ufw: `${LOG('ufw')}; [ "$1" != ${verbe} ]` }, ['mohd-parefeu/mohd-parefeu']);
  const retrait = refuse('delete');
  retrait.ok('s/mohd-parefeu appliquer');
  assert.match(retrait.appels(), /^ufw delete allow 51820\/udp$/m);
  assert.match(retrait.appels(), /^ufw --force enable$/m);
  const ouverture = refuse('allow');
  assert.notEqual(ouverture.lancer('s/mohd-parefeu appliquer').status, 0);
  assert.doesNotMatch(ouverture.appels(), /--force enable/);
});

