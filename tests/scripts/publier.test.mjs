// scripts/publier.sh : préparation d'une version dans un clone local du dépôt public.
// Tout est factice et local (dépôt privé, dépôt public et « GitHub » nu dans un dossier temporaire) :
// aucun accès au réseau, et le script ne doit jamais pousser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
// Sous Windows, « bash » seul peut désigner celui de WSL : préférer Git Bash
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const SCRIPT = readFileSync(join(RACINE, 'scripts/publier.sh'), 'utf8').replaceAll('\r\n', '\n');

const PRIVES = ['CLAUDE.md', 'docs/REPRISE.md', 'docs/audits/audit.md', 'docs/superpowers/plans/plan.md'];

const FICHIERS = {
  'scripts/publier.sh': SCRIPT,
  'scripts/install.sh': '#!/usr/bin/env bash\necho installation\n',
  'docs/public/README.md': '# README public\n',
  'docs/guide/index.html': '<p>livret</p>\n',
  'README.md': '# Notes internes\n',
  'LICENSE': 'licence factice\n',
  '.env.example': 'TZ=Indian/Reunion\nOVERLAYHUB_MODE=complet\nADMIN_USER=admin\n',
  '.gitignore': '.env\nCLAUDE.md\n*.log\n',
  'app/code.js': 'export const a = 1;\n',
  'app/avec espace.txt': 'accentué\n',
  'app/suivi malgre gitignore.log': 'suivi\n',
  ...Object.fromEntries(PRIVES.map((c) => [c, `privé : ${c}\n`])),
};

function ecrire(dossier, fichiers) {
  for (const [nom, contenu] of Object.entries(fichiers)) {
    mkdirSync(dirname(join(dossier, nom)), { recursive: true });
    writeFileSync(join(dossier, nom), contenu);
  }
}

// Dépôt privé, « GitHub » public nu et vide, et son clone local
function montage(t) {
  const base = mkdtempSync(join(tmpdir(), 'oh-publier-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const prive = join(base, 'prive');
  const distant = join(base, 'distant.git');
  const pub = join(base, 'public');
  // core.autocrlf comme sous Git pour Windows : le contenu publié ne doit pas en dépendre
  writeFileSync(join(base, 'gitconfig'), '[user]\n\tname = Testeur\n\temail = test@exemple.invalid\n'
    + '[core]\n\tautocrlf = true\n[init]\n\tdefaultBranch = master\n');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };

  const git = (cwd, ...args) => {
    const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}\n${r.stderr}`);
    return r.stdout.trim();
  };
  const committer = (message) => {
    git(prive, 'add', '-A', '-f', '--', '.', ':(exclude).env', ':(exclude)brouillon.txt');
    git(prive, 'commit', '-q', '-m', message);
  };
  const publier = (args, dossier = pub, plus = {}) => spawnSync(BASH, ['scripts/publier.sh', ...args], {
    cwd: prive, encoding: 'utf8',
    env: { ...env, PUBLIC_REPO_DIR: dossier === null ? '' : dossier.replaceAll('\\', '/'), ...plus },
  });
  const reussir = (version) => {
    const r = publier([version]);
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    return r;
  };
  const refuser = (args, motif, dossier, plus) => {
    const r = publier(args, dossier, plus);
    assert.notEqual(r.status, 0, `accepté : ${args}\n${r.stdout}`);
    assert.match(r.stderr, motif);
  };

  mkdirSync(prive);
  git(prive, 'init', '-q');
  ecrire(prive, FICHIERS);
  git(prive, 'add', '-A', '-f');
  git(prive, 'update-index', '--chmod=+x', 'scripts/publier.sh', 'scripts/install.sh');
  // sous Linux, Git compare aussi les droits sur disque (core.filemode)
  for (const s of ['scripts/publier.sh', 'scripts/install.sh']) chmodSync(join(prive, s), 0o755);
  git(prive, 'commit', '-q', '-m', 'Travail privé');
  ecrire(prive, { '.env': 'ADMIN_PASSWORD=secret\n', 'brouillon.txt': 'non suivi\n' });
  git(base, 'init', '-q', '--bare', distant);
  git(base, 'clone', '-q', distant, pub);

  const suivis = () => git(pub, '-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', 'HEAD').split('\n').sort();
  const contenu = (chemin) => git(pub, 'cat-file', '-p', `HEAD:${chemin}`);
  const mode = (chemin) => git(pub, 'ls-tree', 'HEAD', '--', chemin).slice(0, 6);
  return { base, prive, pub, distant, git, committer, publier, reussir, refuser, suivis, contenu, mode };
}

test('première publication : contenu, exclusions, commit, tag, rien de poussé', (t) => {
  const m = montage(t);
  const r = m.reussir('1.0.0');

  // docs/public/README.md devient README.md : il n'est pas publié une seconde fois (liens relatifs cassés)
  const attendus = Object.keys(FICHIERS).filter((c) => !PRIVES.includes(c) && c !== 'docs/public/README.md').sort();
  assert.deepEqual(m.suivis(), attendus);
  for (const chemin of [...PRIVES, '.env', 'brouillon.txt']) assert.ok(!existsSync(join(m.pub, chemin)), chemin);

  assert.equal(m.contenu('README.md'), '# README public');
  assert.equal(m.contenu('LICENSE'), 'licence factice');
  assert.equal(m.contenu('.env.example'), 'TZ=Indian/Reunion\nOVERLAYHUB_MODE=solo\nADMIN_USER=admin');
  // Les autres fichiers sont identiques à l'octet près (mêmes objets Git, donc fins de ligne LF)
  for (const chemin of ['scripts/publier.sh', 'app/code.js', 'app/avec espace.txt']) {
    assert.equal(m.git(m.pub, 'rev-parse', `HEAD:${chemin}`), m.git(m.prive, 'rev-parse', `HEAD:${chemin}`), chemin);
  }
  assert.equal(m.mode('scripts/install.sh'), '100755');
  assert.equal(m.mode('scripts/publier.sh'), '100755');
  assert.equal(m.mode('app/code.js'), '100644');

  assert.equal(m.git(m.pub, 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.equal(m.git(m.pub, 'log', '--format=%s'), 'Version 1.0.0');
  assert.equal(m.git(m.pub, 'rev-parse', 'v1.0.0^{commit}'), m.git(m.pub, 'rev-parse', 'HEAD'));
  assert.equal(m.git(m.pub, 'status', '--porcelain'), '');

  assert.equal(m.git(m.distant, 'for-each-ref'), '', 'rien ne doit être poussé');
  assert.match(r.stdout, /push --atomic origin main v1\.0\.0/);
  // Le dépôt privé n'est pas touché
  assert.equal(m.git(m.prive, 'status', '--porcelain', '--untracked-files=no'), '');
  assert.equal(m.git(m.prive, 'tag'), '');
});

test('jamais publiés, même ajoutés de force dans le dépôt privé', (t) => {
  const m = montage(t);
  const interdits = ['.env', '.env.production', 'app/.env', 'app/.env.local', '.claude/settings.local.json',
    'app/.claude/notes.md', '.superpowers/sdd/rapport.md', 'app/.superpowers/x.md', 'app/CLAUDE.md',
    'app/sous/claude.md', 'CLAUDE.local.md'];
  ecrire(m.prive, Object.fromEntries([...interdits, 'app/.env.example'].map((c) => [c, `interdit : ${c}\n`])));
  m.git(m.prive, 'add', '-f', '--', ...interdits, 'app/.env.example');
  m.git(m.prive, 'commit', '-q', '-m', 'Ajouts forcés');
  m.reussir('1.0.0');

  const suivis = m.suivis();
  for (const chemin of interdits) {
    assert.ok(!suivis.includes(chemin), chemin);
    assert.ok(!existsSync(join(m.pub, chemin)), chemin);
  }
  assert.ok(suivis.includes('.env.example'));
  assert.ok(suivis.includes('app/.env.example'));
});

test('refus : identité Git seulement devinée (elle partirait dans un commit public)', (t) => {
  const m = montage(t);
  const sansIdentite = join(m.base, 'gitconfig-vide');
  writeFileSync(sansIdentite, '');
  // EMAIL, GIT_AUTHOR_* et GIT_COMMITTER_* seraient des identités explicites : neutralisées
  const plus = { GIT_CONFIG_GLOBAL: sansIdentite, EMAIL: undefined, GIT_AUTHOR_NAME: undefined,
    GIT_AUTHOR_EMAIL: undefined, GIT_COMMITTER_NAME: undefined, GIT_COMMITTER_EMAIL: undefined };
  m.refuser(['1.0.0'], /identité Git/, m.pub, plus);
  assert.equal(m.git(m.pub, 'for-each-ref'), '');
});

test('version suivante : nouveau commit au-dessus, suppressions et droits répercutés', (t) => {
  const m = montage(t);
  m.reussir('1.0.0');
  const premier = m.git(m.pub, 'rev-parse', 'HEAD');

  rmSync(join(m.prive, 'app/avec espace.txt'));
  ecrire(m.prive, { 'app/neuf.js': 'export const b = 2;\n' });
  m.committer('Suite');
  m.git(m.prive, 'update-index', '--chmod=-x', 'scripts/install.sh');
  chmodSync(join(m.prive, 'scripts/install.sh'), 0o644);
  m.git(m.prive, 'commit', '-q', '-m', 'Droits');
  m.reussir('1.1.0');

  assert.ok(!m.suivis().includes('app/avec espace.txt'));
  assert.ok(!existsSync(join(m.pub, 'app/avec espace.txt')));
  assert.ok(m.suivis().includes('app/neuf.js'));
  assert.equal(m.mode('scripts/install.sh'), '100644');
  assert.equal(m.git(m.pub, 'rev-parse', 'HEAD^'), premier);
  assert.equal(m.git(m.pub, 'rev-parse', 'v1.0.0^{commit}'), premier);
  assert.equal(m.git(m.pub, 'log', '-1', '--format=%s'), 'Version 1.1.0');

  // Sans aucun changement : une version reste un nouveau commit avec son tag
  m.reussir('1.1.1');
  assert.equal(m.git(m.pub, 'rev-list', '--count', 'HEAD'), '3');
  assert.equal(m.git(m.distant, 'for-each-ref'), '');
});

test('refus : version, PUBLIC_REPO_DIR et dépôt privé', (t) => {
  const m = montage(t);
  for (const args of [[], ['1.0'], ['v1.0.0'], ['1.0.0-rc1'], ['1.0.0', 'x']]) m.refuser(args, /x\.y\.z/);
  m.refuser(['1.0.0'], /PUBLIC_REPO_DIR/, null);
  m.refuser(['1.0.0'], /PUBLIC_REPO_DIR/, join(m.base, 'absent'));
  const simple = join(m.base, 'simple');
  mkdirSync(simple);
  m.refuser(['1.0.0'], /PUBLIC_REPO_DIR/, simple);
  m.refuser(['1.0.0'], /PUBLIC_REPO_DIR/, m.distant);

  ecrire(m.prive, { 'app/code.js': 'modifié\n' });
  m.refuser(['1.0.0'], /non commitées/);
  m.git(m.prive, 'add', 'app/code.js');
  m.refuser(['1.0.0'], /non commitées/);
  assert.equal(m.git(m.pub, 'for-each-ref'), '');
});

test('refus : ne jamais écraser le dépôt privé ni un clone de celui-ci', (t) => {
  const m = montage(t);
  const copie = join(m.base, 'copie');
  m.git(m.base, 'clone', '-q', m.prive, copie);
  const worktree = join(m.base, 'worktree');
  m.git(m.prive, 'worktree', 'add', '-q', '-b', 'main', worktree);
  m.refuser(['1.0.0'], /dépôt privé/, m.prive);
  m.refuser(['1.0.0'], /dépôt privé/, copie);
  m.refuser(['1.0.0'], /dépôt privé/, worktree);
  m.refuser(['1.0.0'], /racine/, join(m.prive, 'app'));
  for (const d of [m.prive, copie, worktree]) assert.ok(existsSync(join(d, 'CLAUDE.md')), d);
});

test('refus : tag existant, clone public modifié ou sur une autre branche', (t) => {
  const m = montage(t);
  m.reussir('1.0.0');
  const tete = m.git(m.pub, 'rev-parse', 'HEAD');

  m.refuser(['1.0.0'], /v1\.0\.0 existe déjà/);

  // Un fichier ignoré (un .env d'essai, par exemple) serait effacé : refus
  ecrire(m.pub, { '.env': 'essai\n' });
  m.refuser(['1.0.1'], /clone public/);
  assert.equal(readFileSync(join(m.pub, '.env'), 'utf8'), 'essai\n');
  rmSync(join(m.pub, '.env'));
  ecrire(m.pub, { 'note.txt': 'à garder\n' });
  m.refuser(['1.0.1'], /clone public/);
  rmSync(join(m.pub, 'note.txt'));

  m.git(m.pub, 'checkout', '-q', '-b', 'essai');
  m.refuser(['1.0.1'], /main/);
  assert.equal(m.git(m.pub, 'rev-parse', 'HEAD'), tete);
});
