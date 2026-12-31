// mohd/publier-mohd.sh : gpg, ssh, rsync et fabriquer-iso.sh sont faux ; le LXC est un dossier local.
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
const PAGE = lire('docs/mohd/telecharger.html');
const DEBUT = '<!-- miroir-serveur:debut -->';
const FIN = '<!-- miroir-serveur:fin -->';

// Faux LXC : « compte@machine:/chemin » devient lxc/chemin
const RSYNC = `args=()
while (($#)); do
  case "$1" in -e) shift ;; -*) ;; *) args+=("\${1/#*@*:/$PWD/lxc}") ;; esac
  shift
done
dest="\${args[-1]}"; unset 'args[-1]'
cp "\${args[@]}" "$dest"`;

const FABRIQUER = `[[ -z "\${CODE_FAB:-}" ]] || exit "$CODE_FAB"
tag="$1"; shift; seul="" s=""
while (($#)); do case "$1" in --sortie) s="$2"; shift ;; --depot-seul) seul=1 ;; esac; shift; done
d="$s/depot/x86_64"; mkdir -p "$d"
for f in mohd-a-1-any.pkg.tar.zst mohd.db mohd.files; do echo p > "$d/$f"; [[ "$f" == "\${SANS_SIG:-}" ]] || echo s > "$d/$f.sig"; done
[[ -n "$seul" ]] || { echo iso > "$s/mohd-2026.12.31-$tag.iso"; (cd "$s" && sha256sum "mohd-2026.12.31-$tag.iso" > "mohd-2026.12.31-$tag.iso.sha256"); }`;

function machine(t, page = PAGE) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-pub-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 'mohd/paquets/mohd-base', 'gnupg', 'lxc/var/www/html/mohd', 'lxc/autre']) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, 'mohd/publier-mohd.sh'), lire('mohd/publier-mohd.sh'));
  writeFileSync(join(d, 'mohd/paquets/mohd-base/mohd-depot.asc'), 'clé publique');
  writeFileSync(join(d, 'mohd/fabriquer-iso.sh'), `echo "fabriquer $*" >> "$APPELS"\n${FABRIQUER}\n`);
  writeFileSync(join(d, 'lxc/var/www/html/mohd/telecharger.html'), page);
  writeFileSync(join(d, 'lxc/autre/telecharger.html'), page);
  for (const [nom, corps] of Object.entries({ gpg: 'exit "${SANS_CLE:-0}"', ssh: 'exit "${CODE_SSH:-0}"', rsync: RSYNC })) {
    writeFileSync(join(d, 'bin', nom), `#!/usr/bin/env bash\necho "${nom} $*" >> "$APPELS"\n${corps}\n`);
    chmodSync(join(d, 'bin', nom), 0o755);
  }
  // Le faux LXC range les sous-dossiers que « ssh mkdir » créerait
  for (const s of ['depot/x86_64', 'iso']) {
    mkdirSync(join(d, 'lxc/var/www/html/mohd', s), { recursive: true });
    mkdirSync(join(d, 'lxc/autre', s), { recursive: true });
  }
  const lancer = (args = 'v1.0.0 --sortie out', env = {}) => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" MOHD_GNUPG="$PWD/gnupg"; bash mohd/publier-mohd.sh ${args}`], {
      cwd: d, encoding: 'utf8', env: { ...process.env, MOHD_SANS_SIGNATURE: '', MOHD_LXC: '', MOHD_LXC_CLE: '', MOHD_LXC_DOSSIER: '', ...env },
    });
    const appels = existsSync(join(d, 'appels.txt')) ? readFileSync(join(d, 'appels.txt'), 'utf8') : '';
    return { ...r, appels, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const lu = (chemin) => readFileSync(join(d, chemin), 'utf8');
  return { d, lancer, lu };
}
const lignes = (r, debut) => r.appels.split('\n').filter((l) => l.startsWith(debut));
const envois = (r) => lignes(r, 'rsync').filter((l) => / \S+@\S+:\S+$/.test(l));
const refus = (r, message) => {
  assert.notEqual(r.status, 0, r.sortie);
  assert.match(r.stderr, message);
  assert.deepEqual(envois(r), [], r.appels);
};

test('publier-mohd.sh : usage, sans clé GPG, sans signature, sans SSH : rien n\'est fabriqué', (t) => {
  for (const [args, env, message] of [
    ['', {}, /usage : publier-mohd\.sh/],
    ["'../x'", {}, /usage/],
    ['v1 --sortie out', { SANS_CLE: '2' }, /clé privée/],
    ['v1 --sortie out', { MOHD_SANS_SIGNATURE: '1' }, /MOHD_SANS_SIGNATURE/],
    ['v1 --sortie out', { CODE_SSH: '255' }, /ERREUR : connexion au LXC impossible : vérifiez MOHD_LXC et MOHD_LXC_CLE\n/],
  ]) {
    const r = machine(t).lancer(args, env);
    refus(r, message);
    assert.doesNotMatch(r.appels, /fabriquer/);
  }
});

test('publier-mohd.sh : paquets avant la base, puis ISO, puis la page réécrite entre les marqueurs seulement', (t) => {
  const m = machine(t);
  const r = m.lancer();
  assert.equal(r.status, 0, r.sortie);
  const [paquets, base, iso, page] = envois(r);
  assert.equal(envois(r).length, 4, r.appels);
  assert.match(paquets, /mohd-a-1-any\.pkg\.tar\.zst \S+mohd-a-1-any\.pkg\.tar\.zst\.sig mohd-publie@192\.168\.10\.210:\/var\/www\/html\/mohd\/depot\/x86_64\/$/);
  assert.doesNotMatch(paquets, /mohd\.db/);
  assert.match(paquets, / -rtpL /);
  assert.match(paquets, /id_ed25519_mohd_lxc/);
  for (const f of ['mohd.db', 'mohd.db.sig', 'mohd.files', 'mohd.files.sig']) assert.match(base, new RegExp(`/${f.replaceAll('.', '\\.')} `));
  assert.match(iso, /\.iso \S+\.iso\.sha256 \S+:\/var\/www\/html\/mohd\/iso\/$/);
  assert.match(page, /:\/var\/www\/html\/mohd\/telecharger\.html$/);

  const nom = 'mohd-2026.12.31-v1.0.0.iso';
  const somme = m.lu(`out/${nom}.sha256`).split(' ')[0];
  const nouvelle = m.lu('lxc/var/www/html/mohd/telecharger.html');
  const bloc = (s) => s.slice(s.indexOf(DEBUT), s.indexOf(FIN));
  assert.ok(bloc(nouvelle).includes(`<a href="https://mohd.makeyourclutch.re/iso/${nom}">Télécharger</a>`), nouvelle);
  assert.ok(bloc(nouvelle).includes(`<code>${nom}</code>`));
  assert.ok(bloc(nouvelle).includes(`<code>${somme}</code>`));
  assert.equal(nouvelle.replace(bloc(nouvelle), ''), PAGE.replace(bloc(PAGE), ''));
  assert.match(nouvelle.slice(nouvelle.indexOf(FIN)), /Drive de l'association[\s\S]*#lien-a-definir/);
  assert.deepEqual(readdirSync(join(m.d, 'out')).filter((f) => f.startsWith('.')), []);

  // Une deuxième publication remplace le même bloc
  const r2 = m.lancer('v1.0.1 --sortie out');
  assert.equal(r2.status, 0, r2.sortie);
  const encore = m.lu('lxc/var/www/html/mohd/telecharger.html');
  assert.equal(encore, nouvelle.replaceAll(nom, 'mohd-2026.12.31-v1.0.1.iso').replace(somme, m.lu('out/mohd-2026.12.31-v1.0.1.iso.sha256').split(' ')[0]));
});

test('publier-mohd.sh --depot-seul : ni ISO ni page', (t) => {
  const m = machine(t);
  const r = m.lancer('v1 --depot-seul --sortie out');
  assert.equal(r.status, 0, r.sortie);
  assert.match(r.appels, /fabriquer v1 --sortie \S+\/out --depot-seul\n/);
  assert.equal(envois(r).length, 2, r.appels);
  assert.doesNotMatch(envois(r).join(), /iso|telecharger/);
  assert.doesNotMatch(r.appels, /telecharger/);
});

test('publier-mohd.sh : ancien dépôt effacé, paquet ou base sans .sig refusé, échec de fabrication', (t) => {
  for (const env of [{ SANS_SIG: 'mohd-a-1-any.pkg.tar.zst' }, { SANS_SIG: 'mohd.db' }, { SANS_SIG: 'mohd.files' }]) {
    refus(machine(t).lancer(undefined, env), /signature absente/);
  }
  const m = machine(t);
  mkdirSync(join(m.d, 'out/depot/x86_64'), { recursive: true });
  writeFileSync(join(m.d, 'out/depot/x86_64/vieux-1-any.pkg.tar.zst'), 'non signé');
  refus(m.lancer(undefined, { CODE_FAB: '1' }), /^/);
  assert.ok(!existsSync(join(m.d, 'out/depot/x86_64')));
});

test('publier-mohd.sh : marqueurs absents, rien n\'est fabriqué ni envoyé', (t) => {
  for (const page of [PAGE.replace(FIN, ''), PAGE.replace(DEBUT, ''), PAGE.replace(DEBUT, 'x').replace(FIN, DEBUT).replace('x', FIN)]) {
    const m = machine(t, page);
    const r = m.lancer();
    refus(r, /marqueurs miroir-serveur/);
    assert.doesNotMatch(r.appels, /fabriquer/);
    assert.equal(m.lu('lxc/var/www/html/mohd/telecharger.html'), page);
  }
});

test('publier-mohd.sh : variables MOHD_LXC* respectées', (t) => {
  const m = machine(t);
  const r = m.lancer(undefined, { MOHD_LXC: 'moi@exemple', MOHD_LXC_CLE: '/cle/x', MOHD_LXC_DOSSIER: '/autre/' });
  assert.equal(r.status, 0, r.sortie);
  assert.match(lignes(r, 'ssh')[0], /-i \/cle\/x .*moi@exemple true$/);
  for (const l of envois(r)) assert.match(l, /-i '\/cle\/x'.* moi@exemple:\/autre\//);
  assert.doesNotMatch(r.appels, /mohd-publie|var\/www/);
});
