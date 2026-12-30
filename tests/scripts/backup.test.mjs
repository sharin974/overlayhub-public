// scripts/backup.sh : sauvegarde à la demande ou par cron, sans jamais arrêter l'API ; et la part commune
// avec update.sh (lib-backup.sh). Docker et rsync sont de faux binaires placés en tête du PATH, qui notent
// leurs appels : rien ne touche à la machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
// Sous Windows, « bash » seul peut désigner celui de WSL : préférer Git Bash
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
// Fins de ligne LF même si le dépôt a été extrait avec core.autocrlf
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');

// API en service (identifiant « abc ») ; DOCKER_CAS : « echec » = copie à chaud impossible, « sans-api »
const DOCKER = `#!/usr/bin/env bash
echo "docker $*" >> appels.txt
case "$*" in
  *service=ffmpeg-worker*) [[ -n "\${SANS_WORKER:-}" ]] || echo wrk ;;
  # La base ne porte « figée » qu'entre l'arrêt et la relance du worker
  "stop -t 20 wrk") [[ -z "\${ECRIT:-}" ]] || echo "base figée" > data/db.sqlite ;;
  "start wrk") [[ -z "\${ECRIT:-}" ]] || echo "base réécrite par le worker" > data/db.sqlite ;;
  "compose build"*) exit "\${BUILD_CODE:-0}" ;;
  "ps -q"*) [[ "\${DOCKER_CAS:-}" == sans-api ]] || echo abc ;;
  "exec abc node"*) [[ "\${DOCKER_CAS:-}" != echec ]] || exit 1 ;;
  "cp abc:"*) echo "copie de la base" > "$3" ;;
  "compose ps -q api") echo abc ;;
  "inspect --format"*) echo healthy ;;
  "inspect -f {{.State.Status}}"*) echo exited ;;
  "run --rm amir20/dozzle"*) echo "password: factice" ;;
esac
`;
const RSYNC = `#!/usr/bin/env bash
echo "rsync $*" >> appels.txt
if [[ "$1" == --list-only ]]; then
  [[ -z "\${LISTE_ERREUR:-}" ]] || echo "$LISTE_ERREUR" >&2
  exit "\${LISTE_CODE:-0}"
fi
exit "\${RSYNC_CODE:-0}"
`;

const SCRIPTS = ['lib-env', 'lib-backup', 'backup', 'update'];
const SECRET = 'motdepasse-a-ne-pas-montrer';

function ecrire(dossier, fichiers) {
  for (const [nom, contenu] of Object.entries(fichiers)) {
    mkdirSync(dirname(join(dossier, nom)), { recursive: true });
    writeFileSync(join(dossier, nom), contenu);
  }
}

// Installation factice : scripts, .env, base et un média
function montage(t, env = '') {
  const d = mkdtempSync(join(tmpdir(), 'oh-backup-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  ecrire(d, {
    ...Object.fromEntries(SCRIPTS.map((n) => [`scripts/${n}.sh`, lire(`scripts/${n}.sh`)])),
    '.env': `ADMIN_PASSWORD=${SECRET}\nDATA_DIR=./data\n${env}`,
    'data/db.sqlite': 'base en service',
    'data/media/logo.png': 'image',
    'bin/docker': DOCKER,
    'bin/rsync': RSYNC,
    'appels.txt': '',
  });
  for (const n of ['docker', 'rsync']) chmodSync(join(d, 'bin', n), 0o755);
  return d;
}

const lancer = (d, commande, env = {}) =>
  spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH"; ${commande}`], { cwd: d, encoding: 'utf8',
    // Git Bash prendrait « refs/tags/v1:.env.example » pour une liste de chemins
    env: { ...process.env, MSYS2_ARG_CONV_EXCL: 'refs/', ...env } });
const sauvegarder = (d, env) => lancer(d, 'bash scripts/backup.sh', env);
const reussir = (r) => {
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  return r;
};
const appels = (d) => readFileSync(join(d, 'appels.txt'), 'utf8').split('\n').filter(Boolean);
const automatiques = (d) => (existsSync(join(d, 'backups/auto')) ? readdirSync(join(d, 'backups/auto')).sort() : []);
const DATE = /^\d{4}-\d{2}-\d{2}-\d{6}$/;

test('backup.sh : base copiée par l\'api en service et médias dans backups/auto/<date>', (t) => {
  const d = montage(t);
  const r = reussir(sauvegarder(d));
  const [nom, ...autres] = automatiques(d);
  assert.match(nom, DATE);
  assert.equal(autres.length, 0);
  assert.equal(readFileSync(join(d, 'backups/auto', nom, 'db.sqlite'), 'utf8'), 'copie de la base\n');
  assert.equal(readFileSync(join(d, 'backups/auto', nom, 'media/logo.png'), 'utf8'), 'image');
  assert.doesNotMatch(appels(d).join('\n'), /docker (stop|start|restart|compose)/);
  assert.doesNotMatch(appels(d).join('\n'), /rsync/, 'BACKUP_DEST absent : pas de copie');
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
});

test('backup.sh : copie à chaud impossible, échec sans arrêter l\'api ni rien laisser', (t) => {
  const d = montage(t, 'BACKUP_DEST=/mnt/nas\nBACKUP_KEEP=1\n');
  ecrire(d, { 'backups/auto/2000-01-01-000000/db.sqlite': 'ancienne' });
  const r = sauvegarder(d, { DOCKER_CAS: 'echec' });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /ERREUR/);
  assert.doesNotMatch(appels(d).join('\n'), /docker stop|rsync/);
  assert.deepEqual(automatiques(d), ['2000-01-01-000000'], 'ni sauvegarde partielle, ni rotation');
});

test('backup.sh : api arrêtée, copie directe ; aucune base, échec', (t) => {
  const d = montage(t);
  reussir(sauvegarder(d, { DOCKER_CAS: 'sans-api' }));
  const [nom] = automatiques(d);
  assert.equal(readFileSync(join(d, 'backups/auto', nom, 'db.sqlite'), 'utf8'), 'base en service');

  const vide = montage(t);
  rmSync(join(vide, 'data/db.sqlite'));
  const r = sauvegarder(vide, { DOCKER_CAS: 'sans-api' });
  assert.notEqual(r.status, 0, r.stdout);
  assert.deepEqual(automatiques(vide), []);
});

test('backup.sh : rotation à BACKUP_KEEP (7 par défaut), autres dossiers intacts', (t) => {
  for (const [env, garder] of [['', 7], ['BACKUP_KEEP=3\n', 3]]) {
    const d = montage(t, env);
    const anciennes = Array.from({ length: 9 }, (_, i) => `2000-01-0${i + 1}-000000`);
    for (const n of [...anciennes, 'a-moi']) ecrire(d, { [`backups/auto/${n}/db.sqlite`]: n });
    ecrire(d, { 'backups/2000-01-01-000000/db.sqlite': 'avant mise à jour' });
    reussir(sauvegarder(d));
    const restantes = automatiques(d).filter((n) => DATE.test(n));
    assert.equal(restantes.length, garder);
    assert.deepEqual(restantes.slice(0, -1), anciennes.slice(anciennes.length - (garder - 1)));
    assert.ok(automatiques(d).includes('a-moi'), 'dossier inconnu gardé');
    assert.ok(existsSync(join(d, 'backups/2000-01-01-000000/db.sqlite')), 'sauvegardes de update.sh intactes');
  }
});

test('backup.sh : horloge reculée, la sauvegarde qu\'on vient de faire n\'est jamais supprimée', (t) => {
  for (const garder of [1, 3]) {
    const d = montage(t, `BACKUP_KEEP=${garder}\n`);
    const futures = ['2999-01-01-000000', '2999-01-02-000000', '2999-01-03-000000'];
    for (const n of futures) ecrire(d, { [`backups/auto/${n}/db.sqlite`]: n });
    const r = reussir(sauvegarder(d));
    const nom = /Sauvegarde : backups\/auto\/(\S+)/.exec(r.stdout)[1];
    assert.equal(readFileSync(join(d, 'backups/auto', nom, 'db.sqlite'), 'utf8'), 'copie de la base\n');
    assert.deepEqual(automatiques(d), [nom, ...futures.slice(futures.length - (garder - 1) || futures.length)]);
  }
});

test('backup.sh : BACKUP_KEEP invalide, refus avant toute sauvegarde', (t) => {
  for (const valeur of ['0', 'beaucoup', '-1']) {
    const d = montage(t, `BACKUP_KEEP=${valeur}\n`);
    const r = sauvegarder(d);
    assert.notEqual(r.status, 0, valeur);
    assert.match(r.stderr, /BACKUP_KEEP/);
    assert.deepEqual(automatiques(d), []);
  }
});

const TEMOIN = '.overlayhub-sauvegardes';
const MIROIR = `rsync -a -H --delete --exclude=/${TEMOIN} backups/auto/`;
const copies = (d) => appels(d).filter((l) => l.startsWith('rsync -a'));

test('backup.sh : BACKUP_DEST vide = pas de rsync ; témoin présent = miroir de backups/auto/', (t) => {
  const vide = montage(t, 'BACKUP_DEST=\n');
  reussir(sauvegarder(vide));
  assert.doesNotMatch(appels(vide).join('\n'), /rsync/);

  for (const reglage of ['cible', 'cible/', '"cible"']) {
    const d = montage(t, `BACKUP_DEST=${reglage}\n`);
    ecrire(d, { [`cible/${TEMOIN}`]: '' });
    reussir(sauvegarder(d));
    // Le témoin est exclu : sinon --delete l'effacerait et la copie suivante serait refusée
    assert.deepEqual(copies(d), [`${MIROIR} cible/`], reglage);
  }
});

test('backup.sh : témoin absent ou dossier absent, pas de rsync, sauvegarde locale gardée', (t) => {
  for (const fichiers of [{}, { 'cible/autre.txt': 'à ne pas effacer' }]) {
    const d = montage(t, 'BACKUP_DEST=cible\n');
    ecrire(d, fichiers);
    const r = sauvegarder(d);
    assert.notEqual(r.status, 0, r.stdout);
    assert.match(r.stderr, /BACKUP_DEST ne contient pas le fichier témoin \.overlayhub-sauvegardes : copie annulée/);
    assert.match(r.stderr, /touch/);
    assert.doesNotMatch(appels(d).join('\n'), /rsync/);
    assert.equal(automatiques(d).length, 1);
  }
});

test('backup.sh : cible distante, témoin vérifié par rsync avant toute copie', (t) => {
  for (const [reglage, cible] of [['"nas:sauvegardes/mon dossier"', 'nas:sauvegardes/mon dossier/'], ['nas:', 'nas:']]) {
    const d = montage(t, `BACKUP_DEST=${reglage}\n`);
    reussir(sauvegarder(d));
    assert.deepEqual(appels(d).filter((l) => l.startsWith('rsync')),
      [`rsync --list-only ${cible}${TEMOIN}`, `${MIROIR} ${cible}`]);
  }
  const d = montage(t, 'BACKUP_DEST=nas:sauvegardes\n');
  const r = sauvegarder(d, { LISTE_CODE: '23' });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /témoin/);
  assert.deepEqual(copies(d), []);
  assert.equal(automatiques(d).length, 1);
});

test('backup.sh : cible distante refusée, message de rsync repris et commande ssh proposée', (t) => {
  const panne = 'Permission denied (publickey).';
  for (const [reglage, commande] of [
    ['"nas:sauvegardes/mon dossier"', `ssh nas "touch 'sauvegardes/mon dossier/${TEMOIN}'"`],
    ['moi@nas:', `ssh moi@nas "touch '${TEMOIN}'"`],
    ['"nas:~/copies/"', `ssh nas "touch 'copies/${TEMOIN}'"`],
  ]) {
    const d = montage(t, `BACKUP_DEST=${reglage}\n`);
    const r = sauvegarder(d, { LISTE_CODE: '255', LISTE_ERREUR: panne });
    assert.notEqual(r.status, 0, r.stdout);
    assert.ok(r.stderr.includes(panne), r.stderr);
    assert.ok(r.stderr.includes(commande), r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(SECRET));
    assert.deepEqual(copies(d), []);
  }
  // Démon rsync (« :: » ou rsync://) : pas de shell distant à proposer
  for (const reglage of ['nas::module/copies', 'rsync://nas/module']) {
    const r = sauvegarder(montage(t, `BACKUP_DEST=${reglage}\n`), { LISTE_CODE: '10' });
    assert.notEqual(r.status, 0, r.stdout);
    assert.doesNotMatch(r.stderr, /ssh /);
    assert.match(r.stderr, new RegExp(`créez.*${TEMOIN}`));
  }
});

test('backup.sh : copie en échec, code non nul, la sauvegarde locale reste', (t) => {
  const d = montage(t, 'BACKUP_DEST=cible\n');
  ecrire(d, { [`cible/${TEMOIN}`]: '' });
  const r = sauvegarder(d, { RSYNC_CODE: '12' });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /BACKUP_DEST a échoué/);
  assert.equal(automatiques(d).length, 1);
});

// ---------- update.sh : comportement inchangé après l'extraction ----------
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}\n${r.stderr}`);
}

function depot(t) {
  const d = montage(t);
  const secrets = ['ADMIN_PASSWORD', 'MTX_PUBLISH_PASS', 'DOZZLE_PASSWORD'].map((k) => `${k}=${SECRET}\n`).join('');
  writeFileSync(join(d, '.env'), `${secrets}DATA_DIR=./data\nDOZZLE_DATA=./data/dozzle\n`);
  ecrire(d, { '.env.example': 'DATA_DIR=./data\n', '.gitignore': '.env\ndata/\nbackups/\nbin/\nappels.txt\n' });
  const origine = mkdtempSync(join(tmpdir(), 'oh-origine-'));
  t.after(() => rmSync(origine, { recursive: true, force: true }));
  git(origine, 'init', '--quiet', '--bare');
  git(d, 'init', '--quiet', '-b', 'main');
  git(d, 'add', '-A');
  git(d, 'commit', '--quiet', '-m', 'v1');
  git(d, 'tag', 'v1');
  git(d, 'remote', 'add', 'origin', origine.replaceAll('\\', '/'));
  git(d, 'push', '--quiet', 'origin', 'main', 'v1');
  return d;
}

test('update.sh : 10 sauvegardes d\'avant mise à jour, backups/auto/ hors rotation', (t) => {
  const d = depot(t);
  // backups/auto/ créé en premier : le plus ancien, donc le premier visé par une rotation par date
  ecrire(d, { 'backups/auto/2000-01-01-000000/db.sqlite': 'automatique' });
  for (let i = 10; i < 22; i++) mkdirSync(join(d, 'backups', `2000-01-${i}`));
  reussir(lancer(d, 'bash scripts/update.sh v1 --depuis v1'));
  const dossiers = readdirSync(join(d, 'backups'), { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'auto');
  assert.equal(dossiers.length, 10);
  assert.ok(existsSync(join(d, 'backups/auto/2000-01-01-000000/db.sqlite')));
});

test('update.sh : arrêt de secours de l\'api quand la copie à chaud échoue', (t) => {
  const d = depot(t);
  const r = reussir(lancer(d, 'bash scripts/update.sh v1 --depuis v1', { DOCKER_CAS: 'echec' }));
  assert.match(r.stdout, /arrêt de l'api le temps de la copie/);
  assert.ok(appels(d).includes('docker stop -t 20 abc'));
  const nom = readdirSync(join(d, 'backups')).find((n) => DATE.test(n));
  assert.equal(readFileSync(join(d, 'backups', nom, 'db.sqlite'), 'utf8'), 'base en service');
  assert.ok(existsSync(join(d, 'backups', nom, 'version-precedente.txt')));
});

test('copie directe (mise à jour ou api absente) : worker arrêté pendant la copie puis relancé', (t) => {
  for (const [commande, cas, racine] of [
    ['bash scripts/update.sh v1 --depuis v1', 'echec', 'backups'], ['bash scripts/backup.sh', 'sans-api', 'backups/auto']]) {
    const d = depot(t);
    reussir(lancer(d, commande, { DOCKER_CAS: cas, ECRIT: '1' }));
    const liste = appels(d);
    assert.ok(liste.indexOf('docker stop -t 20 wrk') >= 0, cas);
    assert.ok(liste.indexOf('docker start wrk') > liste.indexOf('docker stop -t 20 wrk'), cas);
    const nom = readdirSync(join(d, racine)).find((n) => DATE.test(n));
    assert.equal(readFileSync(join(d, racine, nom, 'db.sqlite'), 'utf8'), 'base figée\n', cas);
  }
});

test('copie directe sans conteneur worker (ancienne installation, solo) : aucune erreur', (t) => {
  const d = depot(t);
  reussir(lancer(d, 'bash scripts/update.sh v1 --depuis v1', { DOCKER_CAS: 'echec', SANS_WORKER: '1' }));
  assert.doesNotMatch(appels(d).join('\n'), /docker (stop -t 20 wrk|start)/);
});

test('update.sh : retour arrière proposé avec --remove-orphans, tout arrêté avant de remettre la base', (t) => {
  const d = depot(t);
  const r = lancer(d, 'bash scripts/update.sh v1 --depuis v1', { BUILD_CODE: '1' });
  assert.notEqual(r.status, 0, r.stdout);
  assert.match(r.stderr, /git checkout \S+ && docker compose up -d --build --remove-orphans/);
  assert.match(r.stderr, /docker compose stop && docker run/);
});
