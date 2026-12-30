// Scripts d'installation et de mise à jour : comportement et portabilité (Debian, WSL2, macOS).
// macOS est simulé sur la machine de test : base64 sans -w, sed -i sans suffixe refusé, xargs sans -r,
// shopt inherit_errexit inconnu. Docker est remplacé par une fonction factice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const windows = process.platform === 'win32';
// Sous Windows, « bash » seul peut désigner celui de WSL : préférer Git Bash
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (windows && existsSync(gitBash) ? gitBash : 'bash');

// Fins de ligne LF même si le dépôt a été extrait avec core.autocrlf
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');

const BSD = `
base64() { case "\${1:-}" in -w*) echo "base64: invalid option -- w" >&2; return 64;; esac; command base64 "$@"; }
sed() { [[ "\${1:-}" != "-i" ]] || { echo "sed: -i sans suffixe (BSD)" >&2; return 1; }; command sed "$@"; }
xargs() { [[ "\${1:-}" != "-r" ]] || { echo "xargs: illegal option -- r" >&2; return 1; }; command xargs "$@"; }
shopt() { [[ "$*" != *inherit_errexit* ]] || { echo "shopt: inherit_errexit: invalid shell option name" >&2; return 1; }; builtin shopt "$@"; }
docker() {
  case "$*" in
    "run --rm amir20/dozzle"*) echo "password: factice" ;;
    "compose ps -q api") echo abc ;;
    "compose up"*) printf '%s' "\${AI_SECRET-}" > vu-ai-secret ;;
    "inspect --format"*) echo healthy ;;
  esac
}
`;

function dossier(t, fichiers = {}) {
  const d = mkdtempSync(join(tmpdir(), 'oh-scripts-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const [nom, contenu] of Object.entries(fichiers)) {
    mkdirSync(dirname(join(d, nom)), { recursive: true });
    writeFileSync(join(d, nom), contenu);
  }
  writeFileSync(join(d, 'bsd.sh'), BSD);
  return d;
}

const scripts = () => Object.fromEntries(['lib-env', 'lib-backup', 'install', 'update', 'backup', 'healthcheck'].map((n) => [`scripts/${n}.sh`, lire(`scripts/${n}.sh`)]));

function lancer(cwd, args) {
  const r = spawnSync(BASH, args, { cwd, encoding: 'utf8', env: {
    ...process.env,
    BASH_ENV: join(cwd, 'bsd.sh').replaceAll('\\', '/'),
    MSYS2_ARG_CONV_EXCL: 'refs/', // Git Bash prendrait « refs/tags/v1:.env.example » pour une liste de chemins
  } });
  assert.equal(r.status, 0, `${args.join(' ')}\n${r.stdout}\n${r.stderr}`);
  return r;
}

const lib = (cwd, commandes) => lancer(cwd, ['-c', `set -euo pipefail; source scripts/lib-env.sh; ${commandes}`]);
const env = (d) => readFileSync(join(d, '.env'), 'utf8');
const valeurs = (d) => Object.fromEntries(env(d).split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const SECRET = /^[A-Za-z0-9]{24}$/;
const SECRETS = ['ADMIN_PASSWORD', 'MTX_PUBLISH_PASS', 'DOZZLE_PASSWORD'];

test('gen : 24 caractères alphanumériques, sans base64 -w', (t) => {
  const d = dossier(t, scripts());
  const tirages = lib(d, 'for i in 1 2 3 4 5 6 7 8 9 10; do gen; done').stdout.trim().split('\n');
  assert.equal(tirages.length, 10);
  for (const s of tirages) assert.match(s, SECRET);
  assert.equal(new Set(tirages).size, 10);
});

test('completer_env : crée .env avec secrets, puis ajoute seulement les clés nouvelles', (t) => {
  const d = dossier(t, {
    ...scripts(),
    'exemple': 'A=1\nADMIN_PASSWORD=change-moi\nMTX_PUBLISH_PASS=change-moi\nDOZZLE_PASSWORD=change-moi\n',
  });
  lib(d, 'completer_env exemple; verifier_secrets');
  const avant = valeurs(d);
  assert.equal(avant.A, '1');
  for (const k of SECRETS) assert.match(avant[k], SECRET, k);
  assert.deepEqual(readdirSync(d).filter((f) => f.startsWith('.env')), ['.env'], 'pas de fichier temporaire laissé');
  if (!windows) assert.equal(statSync(join(d, '.env')).mode & 0o777, 0o600);

  // Valeur modifiée à la main, sans retour à la ligne final, puis nouvelle version de l'exemple
  writeFileSync(join(d, '.env'), env(d).replace('A=1', 'A=perso').trimEnd());
  writeFileSync(join(d, 'exemple'), `${readFileSync(join(d, 'exemple'), 'utf8')}OVERLAYHUB_MODE=complet\nB=2`);
  const r = lib(d, 'completer_env exemple; echo "ajouts:${AJOUTS[*]}"');
  assert.match(r.stdout, /ajouts:OVERLAYHUB_MODE B\n/);
  assert.deepEqual(valeurs(d), { ...avant, A: 'perso', OVERLAYHUB_MODE: 'complet', B: '2' });

  // OVERLAYHUB_MODE déjà choisi : jamais écrasé
  writeFileSync(join(d, '.env'), env(d).replace('OVERLAYHUB_MODE=complet', 'OVERLAYHUB_MODE=solo'));
  lib(d, 'completer_env exemple; ! vient_d_etre_ajoute OVERLAYHUB_MODE');
  assert.equal(valeurs(d).OVERLAYHUB_MODE, 'solo');
});

test('completer_env : AI_SECRET généré (64 hexadécimaux) à la création, à l\'ajout et s\'il est vide, jamais écrasé', (t) => {
  const HEX = /^[0-9a-f]{64}$/;
  const sur = (fichiers) => {
    const d = dossier(t, { ...scripts(), exemple: 'A=1\nAI_SECRET=\n', ...fichiers });
    lib(d, 'completer_env exemple');
    const secret = valeurs(d).AI_SECRET;
    lib(d, 'completer_env exemple');
    assert.equal(valeurs(d).AI_SECRET, secret, 'relancé : inchangé');
    return secret;
  };
  assert.match(sur({}), HEX);
  assert.match(sur({ '.env': 'A=1\n' }), HEX);
  assert.match(sur({ '.env': 'AI_SECRET=\n' }), HEX);
  assert.equal(sur({ '.env': 'AI_SECRET=perso\n' }), 'perso');
});

test('normaliser_env : retire les espaces de MTX_READ_IPS', (t) => {
  const d = dossier(t, { ...scripts(), '.env': 'A=a b\nMTX_READ_IPS=192.168.0.0/16, 10.0.0.0/8\nZ=1\n' });
  lib(d, 'normaliser_env');
  assert.equal(env(d), 'A=a b\nMTX_READ_IPS=192.168.0.0/16,10.0.0.0/8\nZ=1\n');
  assert.deepEqual(readdirSync(d).filter((f) => f.startsWith('.env')), ['.env']);
});

test('completer_env sur macOS : pas de chemin hors du projet proposé, valeurs existantes intactes', (t) => {
  const modele = 'ADMIN_PASSWORD=change-moi\nDATA_DIR=./data\nDOZZLE_DATA=/opt/dozzle\nMTX_READ_IPS=192.168.0.0/16,10.0.0.0/8\n';
  const sur = (systeme, fichiers = {}) => {
    const d = dossier(t, { ...scripts(), exemple: modele, ...fichiers });
    lib(d, `uname() { echo ${systeme}; }; completer_env exemple`);
    return valeurs(d);
  };

  const mac = sur('Darwin');
  assert.equal(mac.DOZZLE_DATA, './data/dozzle');
  assert.equal(mac.DATA_DIR, './data');
  assert.equal(mac.MTX_READ_IPS, '192.168.0.0/16,10.0.0.0/8');
  assert.match(mac.ADMIN_PASSWORD, SECRET);
  // Réglage absent d'un .env existant : même règle à l'ajout ; réglage déjà présent : intact
  assert.equal(sur('Darwin', { '.env': 'A=1\n' }).DOZZLE_DATA, './data/dozzle');
  assert.equal(sur('Darwin', { '.env': 'DOZZLE_DATA=/Volumes/disque/dozzle\n' }).DOZZLE_DATA, '/Volumes/disque/dozzle');
  // NUC et WSL2 : rien ne change
  assert.equal(sur('Linux').DOZZLE_DATA, '/opt/dozzle');
  assert.equal(sur('Linux', { '.env': 'A=1\n' }).DOZZLE_DATA, '/opt/dozzle');
});

// Données de Dozzle dans le dossier temporaire (le défaut /opt/dozzle toucherait la machine de test)
const exemple = () => lire('.env.example').replace(/^DOZZLE_DATA=.*$/m, 'DOZZLE_DATA=./data/dozzle');

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}\n${r.stderr}`);
  return r.stdout.trim();
}

test('install.sh puis update.sh : déroulement complet avec les outils de macOS', (t) => {
  const d = dossier(t);
  const depot = join(d, 'depot');
  const poste = join(d, 'poste');
  mkdirSync(join(depot, 'scripts'), { recursive: true });
  for (const [nom, contenu] of Object.entries(scripts())) writeFileSync(join(depot, nom), contenu);
  writeFileSync(join(depot, '.env.example'), exemple());
  writeFileSync(join(depot, '.gitignore'), '.env\ndata/\nbackups/\n');
  git(depot, 'init', '--quiet', '-b', 'main');
  git(depot, 'add', '-A');
  git(depot, 'commit', '--quiet', '-m', 'v1');
  git(depot, 'tag', 'v1');
  git(d, 'clone', '--quiet', 'depot', 'poste');
  writeFileSync(join(poste, 'bsd.sh'), BSD);
  writeFileSync(join(poste, '.git/info/exclude'), 'bsd.sh\n');

  lancer(poste, ['scripts/install.sh']);
  const avant = env(poste);
  for (const k of SECRETS) assert.match(valeurs(poste)[k], SECRET, k);
  lancer(poste, ['scripts/install.sh']);
  assert.equal(env(poste), avant, 'relancé : .env inchangé');

  // Aucune clé nouvelle (liste des ajouts vide) ; 12 anciennes sauvegardes, 10 dossiers conservés
  for (let i = 10; i < 22; i++) mkdirSync(join(poste, 'backups', `2000-01-${i}`), { recursive: true });
  const r1 = lancer(poste, ['scripts/update.sh', 'v1']);
  assert.match(r1.stdout, /Mise à jour terminée\./);
  assert.equal(env(poste), avant);
  const sauvegardes = readdirSync(join(poste, 'backups'), { withFileTypes: true }).filter((e) => e.isDirectory());
  assert.equal(sauvegardes.length, 10);

  // Version suivante avec un nouveau réglage
  writeFileSync(join(depot, '.env.example'), `${exemple()}NOUVEAU=oui\n`);
  git(depot, 'commit', '--quiet', '-am', 'v2');
  git(depot, 'tag', 'v2');
  const r2 = lancer(poste, ['scripts/update.sh', 'v2']);
  assert.match(r2.stdout, /Mise à jour terminée\./);
  assert.equal(env(poste), `${avant}NOUVEAU=oui\n`);

  // Secret généré par la seule bibliothèque de la version visée : complété dans la même mise à jour
  const bloc = /  # Hors SECRETS[\s\S]*?\n  fi\n/;
  const nouvelleLib = lire('scripts/lib-env.sh');
  assert.match(nouvelleLib, bloc);
  writeFileSync(join(depot, 'scripts/lib-env.sh'), nouvelleLib.replace(bloc, ''));
  writeFileSync(join(depot, '.env.example'), `${exemple().replace(/^AI_SECRET=.*\n/m, '')}NOUVEAU=oui\n`);
  git(depot, 'commit', '--quiet', '-am', 'v3');
  git(depot, 'tag', 'v3');
  writeFileSync(join(depot, 'scripts/lib-env.sh'), nouvelleLib);
  writeFileSync(join(depot, '.env.example'), `${exemple()}NOUVEAU=oui\n`);
  git(depot, 'commit', '--quiet', '-am', 'v4');
  git(depot, 'tag', 'v4');
  writeFileSync(join(poste, '.env'), env(poste).replace(/^AI_SECRET=.*\n/m, ''));
  writeFileSync(join(poste, '.git/info/exclude'), 'bsd.sh\nvu-ai-secret\n');
  lancer(poste, ['scripts/update.sh', 'v3']);
  const r4 = lancer(poste, ['scripts/update.sh', 'v4']);
  assert.match(r4.stdout, /Mise à jour terminée\./);
  assert.match(valeurs(poste).AI_SECRET, /^[0-9a-f]{64}$/);
  // La valeur exportée (vide avant) ne doit pas masquer celle de .env pour Compose
  assert.equal(readFileSync(join(poste, 'vu-ai-secret'), 'utf8'), valeurs(poste).AI_SECRET);
});

// Ce que la machine de test (Bash récent, outils GNU) ne peut pas reproduire
test('scripts : aucune construction absente de Bash 3.2 ou des outils BSD', () => {
  const interdits = {
    'tableau vide sous set -u (Bash < 4.4) : écrire ${T[@]+"${T[@]}"}': /(?<!\+)"\$\{(AJOUTS|ajouts)\[[@*]\]\}"/,
    'base64 -w': /base64\s+-w/,
    'sed -i sans suffixe': /\bsed\s+(-[a-zE]+\s+)*-i(\s|$)/,
    'xargs -r': /xargs\s+-r/,
    'mapfile / readarray': /\b(mapfile|readarray)\b/,
    'tableau associatif': /\b(declare|local)\s+-[a-z]*A/,
    'changement de casse ${v,,}': /\$\{[A-Za-z_]+(,,|\^\^)/,
    'grep -P': /\bgrep\s+-[a-zA-Z]*P/,
    'readlink -f': /readlink\s+-f/,
    'inherit_errexit non protégé': /^\s*shopt -s inherit_errexit(?!.*\|\| true)/,
  };
  for (const [nom, contenu] of Object.entries(scripts())) {
    for (const [i, ligne] of contenu.split('\n').entries()) {
      if (ligne.trimStart().startsWith('#')) continue;
      for (const [motif, re] of Object.entries(interdits)) assert.doesNotMatch(ligne, re, `${nom}:${i + 1} : ${motif}`);
    }
  }
});
