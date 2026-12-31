// mohd-composants : pacman, whiptail, id, docker et mohd-maj sont des faux binaires en tête du PATH.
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

const FAUX = {
  pacman: `echo "pacman $*" >> "$APPELS"
case "$*" in
  "-Sg mohd-composants") for n in mohd-wifi mohd-companion mohd-ia-locale; do echo "mohd-composants $n"; done ;;
  "-Sg mohd-beta") echo "mohd-beta mohd-ia-locale" ;;
  -Qq) printf 'bash\\nmohd-base\\nmohd-companion\\n' ;;
  -Si*) shift; for n; do printf 'Repository      : mohd\\nName            : %s\\nDescription     : MOHD : essai %s\\n\\n' "$n" "$n"; done ;;
  --config*-Sy) cp "$2" conf-sy; exit "\${SY_CODE:-0}" ;;
esac`,
  whiptail: `echo "whiptail $*" >> "$APPELS"
case "$*" in
  *--yesno*) exit "\${OUI:-0}" ;;
  *) printf '%b' "\${COCHE:-}" >&2; exit "\${MENU_CODE:-0}" ;;
esac`,
  id: 'echo "${UID_FAUX:-0}"',
  docker: 'echo "docker $*" >> "$APPELS"',
  'mohd-maj': 'echo "mohd-maj $*" >> "$APPELS"',
};

function machine(t) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-comp-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 'oh', 'var', 'sync']) mkdirSync(join(d, s));
  writeFileSync(join(d, 'sync/mohd.db'), 'x');
  const executable = (chemin, contenu) => { writeFileSync(join(d, chemin), contenu); chmodSync(join(d, chemin), 0o755); };
  for (const [nom, corps] of Object.entries(FAUX)) executable(`bin/${nom}`, `#!/usr/bin/env bash\n${corps}\n`);
  executable('mohd-composants', lire('mohd/paquets/mohd-base/mohd-composants'));
  writeFileSync(join(d, 'pacman.conf'), '[options]\nArchitecture = auto\n\n[mohd]\nServer = https://x\n\n[core]\nInclude = y\n');
  const fichier = (chemin) => (existsSync(join(d, chemin)) ? readFileSync(join(d, chemin), 'utf8') : '');
  const lancer = (args, env = {}) => spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" MOHD_VAR="$PWD/var" MOHD_OH="$PWD/oh" MOHD_PACMAN_CONF="$PWD/pacman.conf" MOHD_SYNC="$PWD/sync"; ./mohd-composants ${args}`], {
    cwd: d, encoding: 'utf8', env: { ...process.env, ...env },
  });
  const ok = (args, env) => {
    const r = lancer(args, env);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    return r;
  };
  // Commandes pacman qui modifient la machine
  const changements = () => fichier('appels.txt').split('\n').filter((l) => /^pacman -(S |Rns|Syu)/.test(l));
  return { d, lancer, ok, fichier, changements, appels: () => fichier('appels.txt'), ecrire: (c, x) => writeFileSync(join(d, c), x) };
}

test('liste : état, étiquette, Nouveau, description ; nouveaux et vus', (t) => {
  const m = machine(t);
  m.ecrire('var/composants-vus', 'mohd-wifi\n');
  const r = m.ok('liste', { UID_FAUX: '1000' });
  assert.equal(r.stdout, [
    'mohd-companion\tinstallé\tStable Nouveau\tMOHD : essai mohd-companion',
    'mohd-ia-locale\tdisponible\tBeta Nouveau\tMOHD : essai mohd-ia-locale',
    'mohd-wifi\tdisponible\tStable\tMOHD : essai mohd-wifi', ''].join('\n'));
  for (const a of ['-Sg mohd-composants', '-Sg mohd-beta', '-Qq', '-Si ']) assert.ok(m.appels().includes(`pacman ${a}`), a);
  // Sans les droits : aucune synchronisation
  assert.doesNotMatch(m.appels(), /-Sy/);
  assert.equal(m.ok('nouveaux', { UID_FAUX: '1000' }).stdout, '2\n');
  m.ok('vus');
  assert.equal(m.ok('nouveaux').stdout, '0\n');
  assert.doesNotMatch(m.appels(), /-Sy/);
});

test('dépôt injoignable : message, liste locale ; seul [mohd] est synchronisé', (t) => {
  const m = machine(t);
  const r = m.ok('liste', { SY_CODE: '1' });
  assert.match(r.stderr, /dépôt MOHD injoignable : liste de la dernière mise à jour/);
  assert.equal(r.stdout.trim().split('\n').length, 3);
  assert.equal(m.fichier('conf-sy'), '[options]\nArchitecture = auto\n\n[mohd]\nServer = https://x\n\n');
  assert.match(m.ok('', { SY_CODE: '1', COCHE: 'mohd-companion\\n' }).stderr, /injoignable/);
  assert.match(m.appels(), /^whiptail .*injoignable/m);
});

test('base mohd absente : message, rien de nouveau, sans erreur', (t) => {
  const m = machine(t);
  rmSync(join(m.d, 'sync/mohd.db'));
  const message = /^dépôt MOHD jamais synchronisé : connectez la machine à Internet puis sudo mohd-composants maj$/m;
  for (const [args, env] of [['liste', { UID_FAUX: '1000' }], ['liste', { SY_CODE: '1' }], ['', { SY_CODE: '1' }]]) {
    const r = m.ok(args, env);
    assert.match(r.stderr, message, args);
    assert.doesNotMatch(r.stderr, /injoignable/);
    assert.equal(r.stdout, '');
  }
  assert.doesNotMatch(m.appels(), /^whiptail/m);
  const n = m.ok('nouveaux', { UID_FAUX: '1000' });
  assert.equal(n.stdout, '0\n');
  assert.equal(n.stderr, '');
  assert.match(m.lancer('installer mohd-wifi', { SY_CODE: '1' }).stderr, message);
  m.ok('maj');
  assert.deepEqual(m.changements(), ['pacman -Syu']);
});

test('menu : coché → installé, décoché → retiré (et son conteneur), liste vue mise à jour', (t) => {
  const m = machine(t);
  m.ok('', { COCHE: 'mohd-wifi\\n' });
  assert.deepEqual(m.changements(), ['pacman -S --needed mohd-wifi', 'pacman -Rns mohd-companion']);
  assert.match(m.appels(), /^docker compose --profile companion rm -sf companion$/m);
  assert.match(m.appels(), /whiptail .*--checklist .*mohd-companion .*essai mohd-companion \[Nouveau\] ON/);
  assert.match(m.appels(), /essai mohd-ia-locale \[Beta\] \[Nouveau\] OFF/);
  assert.match(m.appels(), /^mohd-maj ecran$/m);
  assert.equal(m.fichier('var/composants-vus'), 'mohd-companion\nmohd-ia-locale\nmohd-wifi\n');
});

test('menu annulé : rien n\'est changé ; « Tout mettre à jour » coché : pacman -Syu d\'abord', (t) => {
  const m = machine(t);
  m.ok('', { MENU_CODE: '1' });
  assert.deepEqual(m.changements(), []);
  assert.equal(m.fichier('var/composants-vus'), 'mohd-companion\nmohd-ia-locale\nmohd-wifi\n');
  assert.match(m.appels(), /^whiptail .*--checklist .* 22 78 14 /m);
  m.ok('', { COCHE: 'maj\\nmohd-companion\\nmohd-wifi\\n' });
  assert.deepEqual(m.changements(), ['pacman -Syu', 'pacman -S --needed mohd-wifi']);
});

test('menu en erreur (ni 0 ni 1) : message, rien changé ni marqué vu', (t) => {
  const m = machine(t);
  const r = m.lancer('', { MENU_CODE: '255', COCHE: 'mohd-wifi\\n' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /rien n'a été changé/);
  assert.deepEqual(m.changements(), []);
  assert.equal(m.fichier('var/composants-vus'), '');
});

test('IA locale : confirmation « hors direct » ; refusée, le reste est installé', (t) => {
  const m = machine(t);
  m.ok('installer mohd-ia-locale mohd-wifi', { OUI: '1' });
  assert.match(m.appels(), /^whiptail .*--yesno .*À faire hors direct/m);
  assert.deepEqual(m.changements(), ['pacman -S --needed mohd-wifi']);
  m.ecrire('appels.txt', '');
  m.ok('installer mohd-ia-locale');
  assert.deepEqual(m.changements(), ['pacman -S --needed mohd-ia-locale']);
});

test('installer, retirer, maj : droits requis, seuls les composants sont acceptés', (t) => {
  const m = machine(t);
  for (const a of ['', 'installer mohd-wifi', 'retirer mohd-companion', 'maj', 'vus']) {
    const r = m.lancer(a, { UID_FAUX: '1000' });
    assert.equal(r.status, 1, a);
    assert.match(r.stderr, /sudo mohd-composants/, a);
  }
  for (const a of ['retirer mohd-base', 'installer autre', 'installer']) assert.equal(m.lancer(a).status, 1, a);
  assert.deepEqual(m.changements(), []);
  m.ok('retirer mohd-companion');
  m.ok('maj');
  assert.deepEqual(m.changements(), ['pacman -Rns mohd-companion', 'pacman -Syu']);
});

test('écran de connexion : ligne des nouveaux composants seulement quand il y en a', (t) => {
  const m = machine(t);
  mkdirSync(join(m.d, 'oh/scripts'));
  m.ecrire('oh/scripts/lib-env.sh', lire('scripts/lib-env.sh'));
  m.ecrire('mohd-maj', lire('mohd/paquets/mohd-base/mohd-maj'));
  const ecran = (nombre) => {
    for (const [nom, corps] of [['mohd-composants', `echo ${nombre}`], ['docker', ':'], ['ip', ':'], ['agetty', ':'], ['busctl', 'exit 1']]) {
      m.ecrire(`bin/${nom}`, `#!/usr/bin/env bash\n${corps}\n`);
      chmodSync(join(m.d, 'bin', nom), 0o755);
    }
    const r = spawnSync(BASH, ['-c', 'export PATH="$PWD/bin:$PATH" MOHD_OH="$PWD/oh" MOHD_ETC="$PWD/etc" MOHD_ISSUE="$PWD/issue"; bash ./mohd-maj ecran'], { cwd: m.d, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return m.fichier('issue');
  };
  assert.match(ecran(2), /^2 nouveaux composants : sudo mohd-composants$/m);
  assert.match(ecran(1), /^1 nouveau composant : sudo mohd-composants$/m);
  assert.doesNotMatch(ecran(0), /composant/);
});

test('chaque composant : mohd-composants et exactement une étiquette ; les autres paquets hors groupes', () => {
  const groupes = (n) => lire(`mohd/paquets/mohd-${n}/PKGBUILD`).match(/^groups=.*$/m)?.[0];
  for (const n of ['wifi', 'companion', 'ontime', 'ndi-discovery', 'debit', 'mdns', 'heure', 'parefeu']) assert.equal(groupes(n), "groups=('mohd-composants' 'mohd-stable')", n);
  assert.equal(groupes('ia-beta'), "groups=('mohd-composants' 'mohd-beta')");
  for (const n of ['base', 'overlayhub', 'mode-solo', 'mode-association']) assert.equal(groupes(n), undefined, n);
});
