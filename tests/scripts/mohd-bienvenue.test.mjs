// mohd-bienvenue : docker, ip, uname, pkexec et firefox sont des faux binaires en tête du PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lire = (chemin) => readFileSync(join(RACINE, chemin), 'utf8').replaceAll('\r\n', '\n');
const BRANDING = join(RACINE, 'mohd/branding').replaceAll('\\', '/');

const FAUX = {
  docker: "printf 'api running\\nnginx running\\ndozzle exited\\n'",
  uname: 'echo regie',
  ip: `echo "2: enp1s0    inet 192.168.1.20/24 scope global enp1s0"
echo "3: docker0    inet 172.17.0.1/16 scope global docker0"`,
  pkexec: 'echo "pkexec $2" >> "$APPELS"; bash "$@"',
  firefox: 'echo "firefox $*" >> "$APPELS"',
  sleep: ':',
  busctl: 'exit 1',
};
const MDP = 'Pa$w0rd & <secret> "long" $HOME';

function machine(t, env = '') {
  const d = mkdtempSync(join(tmpdir(), 'mohd-bienvenue-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 'oh/scripts', 'etc', 'home']) mkdirSync(join(d, s), { recursive: true });
  const executable = (chemin, contenu) => { writeFileSync(join(d, chemin), contenu); chmodSync(join(d, chemin), 0o755); };
  for (const [nom, corps] of Object.entries(FAUX)) executable(`bin/${nom}`, `#!/usr/bin/env bash\n${corps}\n`);
  executable('mohd-bienvenue', lire('mohd/paquets/mohd-base/mohd-bienvenue'));
  executable('mohd-maj', lire('mohd/paquets/mohd-base/mohd-maj'));
  writeFileSync(join(d, 'oh/scripts/lib-env.sh'), lire('scripts/lib-env.sh'));
  writeFileSync(join(d, 'oh/.env'), `ADMIN_USER=jean\nADMIN_PASSWORD='${MDP}'\n${env}`);
  const fichier = (chemin) => (existsSync(join(d, chemin)) ? readFileSync(join(d, chemin), 'utf8') : '');
  const lancer = (args = '') => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" MOHD_ISSUE="$PWD/run/mohd.issue" MOHD_OH="$PWD/oh" MOHD_ETC="$PWD/etc" MOHD_RUN="$PWD/run" MOHD_POLICES="${BRANDING}/polices" MOHD_SHARE="${BRANDING}" MOHD_ARCHISO="$PWD/archiso" MOHD_ATTENTE=2 HOME="$PWD/home"; unset XDG_CONFIG_HOME; bash ./mohd-bienvenue ${args}`], { cwd: d, encoding: 'utf8' });
    return { ...r, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const ok = (args) => { const r = lancer(args); assert.equal(r.status, 0, r.sortie); return r; };
  return { d, ok, lancer, fichier, appels: () => fichier('appels.txt') };
}

const HTML_MDP = 'Pa$w0rd &amp; &lt;secret&gt; &quot;long&quot; $HOME';

test('page : autonome, charte, adresses, identifiant et services, sans mot de passe', (t) => {
  const m = machine(t);
  const r = m.ok();
  const page = m.fichier('run/bienvenue.html');
  // Seules adresses : la machine elle-même et le réseau local ; polices et logo intégrés
  for (const url of page.match(/https?:\/\/[^"'<\s)]+/g)) assert.match(url, /^http:\/\/(localhost|regie\.local|192\.168\.1\.20)$/);
  assert.doesNotMatch(page, /src="(?!data:)|url\((?!data:)|<link|<script|@import/);
  assert.equal(page.match(/@font-face/g).length, 3);
  assert.match(page, /data:image\/png;base64,/);
  for (const attendu of ['#ec2443', '#030030', 'http://regie.local', '192.168.1.20', 'jean', 'api : en service', 'dozzle : arrêté (exited)']) assert.ok(page.includes(attendu), attendu);
  assert.ok(!page.includes('172.17.0.1'));
  assert.ok(!page.includes('w0rd') && !r.sortie.includes('w0rd'));
  assert.ok(!page.includes("Session d'essai"));
  assert.ok(!page.includes('mohd-composants'));
  writeFileSync(join(m.d, 'bin/mohd-composants'), '#!/usr/bin/env bash\necho 2\n');
  chmodSync(join(m.d, 'bin/mohd-composants'), 0o755);
  m.ok();
  assert.match(m.fichier('run/bienvenue.html'), /Nouveaux composants MOHD : 2\. Pour les voir : <code>sudo mohd-composants<\/code>/);
});

test('--live : avertissement, mot de passe échappé, lanceur', (t) => {
  const m = machine(t, 'OVERLAYHUB_LIVE=true\n');
  const r = m.ok('--live');
  const page = m.fichier('run/bienvenue.html');
  assert.ok(page.includes("Session d'essai : tout disparaît à l'extinction. Pensez à Exporter vos projets."));
  assert.ok(page.includes(HTML_MDP), page.slice(-1500));
  assert.ok(page.includes('Installer MOHD'));
  assert.ok(!r.sortie.includes('w0rd'));
});

test('--live hors session d\'essai : pas de mot de passe', (t) => {
  const m = machine(t);
  m.ok('--live');
  assert.ok(!m.fichier('run/bienvenue.html').includes('w0rd'));
});

test('--premier : mot de passe une seule fois, et seulement s\'il a été généré', (t) => {
  const sans = machine(t);
  sans.ok('--premier');
  assert.ok(!sans.fichier('run/premier.html').includes('w0rd'));

  const m = machine(t);
  writeFileSync(join(m.d, 'etc/compte-genere'), '');
  m.ok(); // la page ordinaire ne le montre pas et ne consomme rien
  assert.ok(!m.fichier('run/bienvenue.html').includes('w0rd'));
  const r = m.ok('--premier');
  assert.ok(m.fichier('run/premier.html').includes(HTML_MDP));
  assert.ok(!r.sortie.includes('w0rd'));
  if (process.platform !== 'win32') assert.equal(statSync(join(m.d, 'run/premier.html')).mode & 0o777, 0o600);
  assert.ok(!existsSync(join(m.d, 'etc/compte-genere')) && existsSync(join(m.d, 'etc/compte-affiche')));
  m.ok('--premier');
  assert.ok(!m.fichier('run/premier.html').includes('w0rd'));
});

test('--session installée : mot de passe généré montré via pkexec, puis plus rien', (t) => {
  const m = machine(t);
  writeFileSync(join(m.d, 'etc/compte-genere'), '');
  m.ok('--session');
  assert.match(m.appels(), /^pkexec --premier$/m);
  assert.match(m.appels(), /^firefox file:\/\/.*\/run\/premier\.html http:\/\/localhost$/m);
  const avant = m.appels();
  m.ok('--session');
  assert.equal(m.appels(), avant);
});

test('--session au premier démarrage : attend la page avant de juger le mot de passe', (t) => {
  const m = machine(t);
  // mohd-demarrage finit pendant l'attente : témoin puis page
  writeFileSync(join(m.d, 'bin/sleep'), '#!/usr/bin/env bash\n: > etc/compte-genere\nmkdir -p run\n: > run/bienvenue.html\n');
  m.ok('--session');
  assert.match(m.appels(), /^pkexec --premier$/m);
  assert.match(m.appels(), /^firefox file:\/\/.*\/run\/premier\.html http:\/\/localhost$/m);
});

test('page : nom publié par Avahi (mohd-2), repli sur uname -n', (t) => {
  const m = machine(t);
  writeFileSync(join(m.d, 'bin/busctl'), '#!/usr/bin/env bash\necho \'s "regie-2"\'\n');
  m.ok();
  assert.ok(m.fichier('run/bienvenue.html').includes('http://regie-2.local'));
  writeFileSync(join(m.d, 'bin/busctl'), '#!/usr/bin/env bash\nexit 1\n');
  m.ok();
  assert.ok(m.fichier('run/bienvenue.html').includes('http://regie.local'));
});

test('--session live : la page et le panel, sans pkexec', (t) => {
  const m = machine(t, 'OVERLAYHUB_LIVE=true\n');
  mkdirSync(join(m.d, 'archiso'));
  m.ok('--live');
  m.ok('--session');
  assert.doesNotMatch(m.appels(), /pkexec/);
  assert.match(m.appels(), /^firefox file:\/\/.*\/run\/bienvenue\.html http:\/\/localhost$/m);
});

test('habillage : polices OFL et licences, Calamares « mohd », aucun logo CachyOS', () => {
  for (const f of ['Poppins-SemiBold.ttf', 'OpenSans-Regular.ttf', 'OpenSans-SemiBold.ttf']) {
    assert.equal(readFileSync(join(BRANDING, 'polices', f)).readUInt32BE(0), 0x00010000, f);
  }
  for (const f of ['OFL-Poppins.txt', 'OFL-OpenSans.txt']) assert.match(lire(`mohd/branding/polices/${f}`), /SIL Open Font License, Version 1\.1/);
  const cal = 'mohd/calamares/branding/mohd';
  const desc = lire(`${cal}/branding.desc`);
  assert.match(desc, /^componentName: +mohd$/m);
  assert.match(desc, /productName: +MOHD$/m);
  assert.doesNotMatch(desc, /uploadServer|CachyOS:/);
  for (const [, image] of desc.matchAll(/(?:product\w+|slideshow): +"([^"]+)"/g)) assert.ok(existsSync(join(RACINE, cal, image)), image);
  const diapos = lire(`${cal}/show.qml`);
  const n = diapos.match(/^ {4}Slide \{/gm).length;
  assert.ok(n >= 4 && n <= 6, `${n} diapositives`);
  for (const mot of ['OverlayHub', 'régie', 'Companion', 'téléphone', 'basée sur CachyOS']) assert.ok(diapos.includes(mot), mot);
});
