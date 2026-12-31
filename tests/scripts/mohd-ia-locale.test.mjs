// mohd-ia-locale : faux lspci, nvidia-smi, chwd, pacman, docker, nvidia-ctk en tête du PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const PAQUET = join(RACINE, 'mohd/paquets/mohd-ia-locale');
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lf = (chemin) => readFileSync(chemin, 'utf8').replaceAll('\r\n', '\n');

const LOG = (nom) => `echo "${nom} $*" >> "$APPELS"`;
const NVIDIA = '01:00.0 VGA compatible controller [0300]: NVIDIA Corporation GA106 [10de:2503] (rev a1)';
const INTEL = `00:02.0 VGA compatible controller [0300]: Intel Corporation UHD [8086:9a60]
01:00.1 Audio device [0403]: NVIDIA Corporation [10de:228e]`;
const ENV = 'ADMIN_USER=admin\nCOMPOSE_PROFILES=companion';   // sans retour à la ligne final

function machine(t, { carte = NVIDIA, env = ENV } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-ia-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 'etc', 'oh/scripts']) mkdirSync(join(d, s), { recursive: true });
  const executable = (chemin, contenu) => { writeFileSync(join(d, chemin), contenu); chmodSync(join(d, chemin), 0o755); };
  const faux = {
    id: 'echo "${QUI:-0}"',
    lspci: 'cat carte.txt',
    // pilote en service seulement si le fichier « memoire » existe
    'nvidia-smi': '[ -f memoire ] || exit 9; cat memoire',
    chwd: `${LOG('chwd')}; [ -z "$APRES_CHWD" ] || echo "$APRES_CHWD" > memoire`,
    pacman: LOG('pacman'),
    'nvidia-ctk': LOG('nvidia-ctk'),
    systemctl: LOG('systemctl'),
    whiptail: '[ "${NON:-0}" = 0 ]',
    docker: `${LOG('docker')}
case "$*" in *" pull "*) [ -z "$PULL_KO" ] ;; *" ps "*) echo running ;; esac`,
  };
  for (const [nom, corps] of Object.entries(faux)) executable(`bin/${nom}`, `#!/usr/bin/env bash\n${corps}\n`);
  executable('bin/mohd-ia-locale', lf(join(PAQUET, 'mohd-ia-locale')));
  for (const f of ['docker-compose.yml', '.env.example', 'scripts/lib-env.sh']) writeFileSync(join(d, 'oh', f), lf(join(RACINE, f)));
  cpSync(join(PAQUET, 'mohd-ia-locale.install'), join(d, 'i'));
  writeFileSync(join(d, 'carte.txt'), `${carte}\n`);
  if (env !== null) writeFileSync(join(d, 'oh/.env'), env);
  const fichier = (chemin) => (existsSync(join(d, chemin)) ? readFileSync(join(d, chemin), 'utf8') : '');
  const lancer = (commande, plus = {}) => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" MOHD_ETC="$PWD/etc" MOHD_OH="$PWD/oh"; ${commande}`], {
      cwd: d, encoding: 'utf8', env: { ...process.env, ...plus },
    });
    return { ...r, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const ok = (commande, plus) => { const r = lancer(commande, plus); assert.equal(r.status, 0, r.sortie); return r; };
  const memoire = (mio) => writeFileSync(join(d, 'memoire'), `${mio}\n`);
  const intacte = () => {
    assert.equal(fichier('oh/.env'), env ?? '');
    assert.equal(fichier('appels.txt'), '');
    assert.equal(existsSync(join(d, 'etc/composants.d/ollama')), false);
  };
  return { d, lancer, ok, memoire, fichier, intacte, appels: () => fichier('appels.txt') };
}

test('sans carte NVIDIA : etat le dit, preparer refuse sans rien modifier', (t) => {
  const m = machine(t, { carte: INTEL });
  assert.match(m.ok('mohd-ia-locale etat').stdout, /aucune carte NVIDIA/);
  const r = m.lancer('mohd-ia-locale preparer');
  assert.notEqual(r.status, 0);
  assert.match(r.sortie, /aucune carte NVIDIA/);
  m.intacte();
});

test('modèle selon la mémoire de la plus grande carte', (t) => {
  const m = machine(t);
  for (const [mio, modele] of [[8192, 'qwen3:8b'], [10239, 'qwen3:8b'], [10240, 'qwen3:14b'], [16376, 'qwen3:14b'],
    [20480, 'qwen3:32b'], [24564, 'qwen3:32b'], ['8192\n24564', 'qwen3:32b']]) {
    m.memoire(mio);
    assert.equal(m.ok('mohd-ia-locale modele').stdout.trim(), modele, `${mio} Mio`);
  }
});

test('preparer : pilote présent, .env complété une seule fois, ordre des étapes', (t) => {
  const m = machine(t);
  m.memoire(16376);
  m.ok('mohd-ia-locale preparer');
  const premier = m.fichier('oh/.env');
  m.ok('mohd-ia-locale preparer');
  assert.equal(m.fichier('oh/.env'), premier);
  const version = /^OLLAMA_VERSION=.+$/m.exec(lf(join(RACINE, '.env.example')))[0];
  assert.equal(premier, `ADMIN_USER=admin\nCOMPOSE_PROFILES=companion,ollama\n${version}\nOLLAMA_URL=http://ollama:11434\nOLLAMA_MODEL=qwen3:14b\n`);
  assert.equal(existsSync(join(m.d, 'etc/composants.d/ollama')), true);
  const appels = m.appels();
  assert.doesNotMatch(appels, /^chwd/m);
  const ordre = ['pacman -S --needed --noconfirm nvidia-container-toolkit', 'nvidia-ctk runtime configure --runtime=docker',
    'systemctl restart docker', 'docker compose --profile ollama up -d ollama',
    'docker compose --profile ollama exec -T ollama ollama pull qwen3:14b',
    'docker compose --profile ollama up -d --no-build --pull never api'].map((a) => appels.indexOf(a));
  assert.ok(ordre.every((p, i) => p >= 0 && (i === 0 || p > ordre[i - 1])), appels);
  const etat = m.ok('mohd-ia-locale etat').stdout;
  for (const mot of ['16376 Mio', 'qwen3:14b', 'running']) assert.ok(etat.includes(mot), etat);
});

test('preparer : pilote absent → chwd, puis redémarrage demandé si la carte ne répond pas encore', (t) => {
  const m = machine(t);
  const r = m.lancer('mohd-ia-locale preparer');
  assert.notEqual(r.status, 0);
  assert.match(r.sortie, /Redémarrez/);
  assert.equal(m.appels(), 'chwd -a\n');
  assert.equal(m.fichier('oh/.env'), ENV);
  m.ok('mohd-ia-locale preparer', { APRES_CHWD: '8192' });
  assert.match(m.fichier('oh/.env'), /^OLLAMA_MODEL=qwen3:8b$/m);
});

test('preparer : refus, abandon ou téléchargement raté ne touchent pas .env', (t) => {
  const m = machine(t);
  m.memoire(8192);
  m.ok('mohd-ia-locale preparer', { NON: '1' });
  m.intacte();
  assert.notEqual(m.lancer('mohd-ia-locale preparer', { QUI: '1000' }).status, 0);
  m.intacte();
  assert.notEqual(m.lancer('mohd-ia-locale preparer', { PULL_KO: '1' }).status, 0);
  // modèle raté : seule la version figée a été ajoutée, rien n'est activé
  assert.equal(m.fichier('oh/.env'), `${ENV}\nOLLAMA_VERSION=${/^OLLAMA_VERSION=(.+)$/m.exec(lf(join(RACINE, '.env.example')))[1]}\n`);
  assert.equal(existsSync(join(m.d, 'etc/composants.d/ollama')), false);

  const sans = machine(t, { env: null });
  sans.memoire(8192);
  assert.notEqual(sans.lancer('mohd-ia-locale preparer').status, 0);
  sans.intacte();
});

test('retrait du paquet : conteneur arrêté, .env nettoyé, modèles gardés', (t) => {
  const m = machine(t);
  m.memoire(8192);
  m.ok('mohd-ia-locale preparer');
  const r = m.ok('set -e; source ./i; pre_remove');
  assert.match(r.stdout, /Modèles gardés/);
  assert.match(m.appels(), /docker compose --profile ollama rm -sf ollama/);
  assert.match(m.fichier('oh/.env'), /^COMPOSE_PROFILES=companion$/m);
  assert.match(m.fichier('oh/.env'), /^OLLAMA_URL=$/m);
  assert.equal(existsSync(join(m.d, 'etc/composants.d/ollama')), false);
  assert.match(m.ok('source ./i; post_install').stdout, /sudo mohd-ia-locale preparer/);
});
