// mohd-demarrage et mohd-maj : docker, git, systemctl, ip et uname sont des faux binaires en tête du PATH.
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
  docker: `echo "docker $*" >> "$APPELS"
case "$1 $2" in
  "image inspect") if [ "$3" = -f ]; then echo "sha-$5"; else grep -qxF "$3" "$PRESENTES" 2> /dev/null; fi ;;
  "load -i") tar -xOf "$3" manifest.json | sed 's/.*"RepoTags":\\["//;s/".*/\\n/' >> "$PRESENTES" ;;
  "run --rm") echo "password: hache" ;;
  "compose up") exit "\${UP_CODE:-0}" ;;
  "compose config") printf 'overlayhub-api\\noverlayhub-nginx\\n' ;;
  "compose ps") if [ "$3" = -aq ]; then cat "$CONTENEURS" 2> /dev/null || echo c1; exit 0; fi; printf 'api running\\nnginx running\\ndozzle exited\\n' ;;
esac`,
  git: `echo "git $*" >> "$APPELS"
case "$1" in
  rev-parse) echo aaaaaaa ;;
  ls-remote) [ "\${GIT_CODE:-0}" = 0 ] || exit "$GIT_CODE"; printf '%b' "\${TAGS:-}" ;;
esac`,
  systemctl: 'echo "systemctl $*" >> "$APPELS"',
  'nvidia-smi': 'exit "${NVIDIA_CODE:-0}"',
  agetty: 'echo "agetty $*" >> "$APPELS"',
  uname: 'echo mohd',
  busctl: 'exit 1',
  ip: `echo "2: enp1s0    inet 192.168.1.20/24 brd 192.168.1.255 scope global enp1s0"
echo "3: docker0    inet 172.17.0.1/16 scope global docker0"`,
};

function machine(t) {
  const d = mkdtempSync(join(tmpdir(), 'mohd-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  for (const s of ['bin', 'oh/scripts', 'etc/composants.d', 'images', 'mohd']) mkdirSync(join(d, s), { recursive: true });
  for (const [nom, corps] of Object.entries(FAUX)) {
    writeFileSync(join(d, 'bin', nom), `#!/usr/bin/env bash\n${corps}\n`);
    chmodSync(join(d, 'bin', nom), 0o755);
  }
  for (const n of ['mohd-demarrage', 'mohd-maj', 'mohd-bienvenue']) {
    writeFileSync(join(d, 'mohd', n), lire(`mohd/paquets/mohd-base/${n}`));
    chmodSync(join(d, 'mohd', n), 0o755);
  }
  writeFileSync(join(d, 'oh/scripts/lib-env.sh'), lire('scripts/lib-env.sh'));
  writeFileSync(join(d, 'oh/scripts/update.sh'), 'echo "update.sh $*" >> "$APPELS"\n[ -z "$RECREE" ] || echo c2 > "$CONTENEURS"\nexit "${MAJ_CODE:-0}"\n');
  // /opt/dozzle n'existe pas sur le poste de test
  writeFileSync(join(d, 'oh/.env.example'), lire('.env.example').replace('DOZZLE_DATA=/opt/dozzle', 'DOZZLE_DATA=./data/dozzle'));

  const fichier = (chemin) => (existsSync(join(d, chemin)) ? readFileSync(join(d, chemin), 'utf8') : '');
  const lancer = (commande, env = {}) => {
    const r = spawnSync(BASH, ['-c', `export PATH="$PWD/bin:$PATH" APPELS="$PWD/appels.txt" PRESENTES="$PWD/presentes.txt" CONTENEURS="$PWD/conteneurs.txt" MOHD_OH="$PWD/oh" MOHD_ETC="$PWD/etc" MOHD_IMAGES="$PWD/images" MOHD_ISSUE="$PWD/run/mohd.issue" MOHD_RUN="$PWD/run"; bash mohd/${commande}`], {
      cwd: d, encoding: 'utf8', env: { ...process.env, ...env },
    });
    return { ...r, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const ok = (commande, env) => {
    const r = lancer(commande, env);
    assert.equal(r.status, 0, r.sortie);
    return r;
  };
  const ecrire = (chemin, contenu) => writeFileSync(join(d, chemin), contenu);
  const valeur = (cle) => fichier('oh/.env').match(new RegExp(`^${cle}=(.*)$`, 'm'))?.[1];
  const appels = () => fichier('appels.txt');
  return { d, lancer, ok, ecrire, fichier, valeur, appels };
}

test('premier démarrage : .env créé, mode lu, compte repris puis supprimé', (t) => {
  const m = machine(t);
  const mdp = 'Pa$$w0rd #1 "secret" $HOME';
  m.ecrire('etc/mode', 'complet\n');
  m.ecrire('etc/compte', `ADMIN_USER=Jean\nADMIN_PASSWORD=${mdp}\n`);
  const r = m.ok('mohd-demarrage');
  assert.equal(m.valeur('OVERLAYHUB_MODE'), 'complet');
  assert.equal(m.valeur('ADMIN_USER'), 'jean');
  assert.equal(m.valeur('ADMIN_PASSWORD'), `'${mdp}'`);
  assert.equal(m.fichier('oh/.env').match(/^ADMIN_PASSWORD=/gm).length, 1);
  assert.notEqual(m.valeur('DOZZLE_PASSWORD'), 'change-moi');
  assert.equal(existsSync(join(m.d, 'etc/compte')), false);
  assert.equal(m.fichier('oh/backups/version-en-service.txt'), 'aaaaaaa\n');
  assert.ok(!r.sortie.includes('w0rd') && !m.appels().includes('w0rd'));
  // Bash relit la valeur à la lettre
  const lu = spawnSync(BASH, ['-c', 'set -u; source oh/.env; printf %s "$ADMIN_PASSWORD"'], { cwd: m.d, encoding: 'utf8' });
  assert.equal(lu.stdout, mdp);

  // Démarrages suivants : les secrets et le mode restent
  const avant = m.valeur('MTX_PUBLISH_PASS');
  m.ecrire('etc/mode', 'solo\n');
  m.ok('mohd-demarrage');
  assert.equal(m.valeur('MTX_PUBLISH_PASS'), avant);
  assert.equal(m.valeur('OVERLAYHUB_MODE'), 'complet');
  assert.equal(m.valeur('ADMIN_PASSWORD'), `'${mdp}'`);
});

test('compte refusé par l\'api : mot de passe généré gardé, fichier supprimé', (t) => {
  for (const [user, mdp] of [['jm', 'court'], ['jm', 'apostrophe \' et assez long'], ['jm', 'finit par une barre oblique \\']]) {
    const m = machine(t);
    m.ecrire('etc/compte', `ADMIN_USER=${user}\nADMIN_PASSWORD=${mdp}\n`);
    const r = m.ok('mohd-demarrage');
    assert.equal(m.valeur('ADMIN_USER'), 'admin');
    assert.match(m.valeur('ADMIN_PASSWORD'), /^[A-Za-z0-9]{16,}$/, mdp);
    assert.equal(existsSync(join(m.d, 'etc/compte')), false);
    assert.match(r.sortie, /refusé/);
    assert.ok(!r.sortie.includes(mdp));
  }
});

test('mode absent ou invalide : solo', (t) => {
  for (const mode of [undefined, '', 'association\n', 'solo complet\n']) {
    const m = machine(t);
    if (mode !== undefined) m.ecrire('etc/mode', mode);
    m.ok('mohd-demarrage');
    assert.equal(m.valeur('OVERLAYHUB_MODE'), 'solo', String(mode));
  }
});

test('images chargées une seule fois', (t) => {
  const m = machine(t);
  m.ecrire('images/manifest.json', '[{"Config":"c","RepoTags":["overlayhub-api:latest"],"Layers":[]}]');
  assert.equal(spawnSync(BASH, ['-c', 'cd images && tar -cf api.tar manifest.json && rm manifest.json'], { cwd: m.d }).status, 0);
  m.ok('mohd-demarrage');
  m.ok('mohd-demarrage');
  assert.equal(m.appels().match(/^docker load /gm).length, 1);
});

test('COMPOSE_PROFILES depuis composants.d (vide si dossier vide)', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  assert.equal(m.valeur('COMPOSE_PROFILES'), '');
  m.ecrire('etc/composants.d/companion', '');
  m.ecrire('etc/composants.d/ontime', '');
  m.ok('mohd-demarrage');
  assert.equal(m.valeur('COMPOSE_PROFILES'), 'companion,ontime');
});

test('AI_BETA suit la présence de /etc/mohd/ia-beta', (t) => {
  const m = machine(t);
  m.ecrire('etc/ia-beta', '');
  m.ok('mohd-demarrage');
  assert.equal(m.valeur('AI_BETA'), 'true');
  rmSync(join(m.d, 'etc/ia-beta'));
  m.ok('mohd-demarrage');
  assert.equal(m.valeur('AI_BETA'), 'false');
});

test('up -d --no-build, jamais build ni pull', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  assert.match(m.appels(), /^docker compose up -d --no-build --pull never$/m);
  assert.doesNotMatch(m.appels(), /^docker (compose )?(build|pull)/m);
  assert.match(m.appels(), /^agetty --reload$/m);
  assert.match(m.appels(), /^systemctl start --no-block mohd-maj-fond\.service$/m);
});

test('up en échec : écran écrit quand même, code non nul', (t) => {
  const m = machine(t);
  assert.notEqual(m.lancer('mohd-demarrage', { UP_CODE: '1' }).status, 0);
  assert.match(m.fichier('run/mohd.issue'), /^Panel +: identifiant admin$/m);
});

test('étape en échec avant up : écran écrit quand même, code conservé', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  rmSync(join(m.d, 'run'), { recursive: true });
  m.ecrire('oh/.env', m.fichier('oh/.env').replace(/^MTX_PUBLISH_PASS=.*$/m, 'MTX_PUBLISH_PASS=court'));
  assert.equal(m.lancer('mohd-demarrage').status, 1);
  assert.match(m.fichier('run/mohd.issue'), /^Panel +: identifiant admin$/m);
});

test('mohd-maj on/off sans les droits : message clair', (t) => {
  const m = machine(t);
  mkdirSync(join(m.d, 'etc/maj-auto'));
  const r = m.lancer('mohd-maj off');
  assert.equal(r.status, 1);
  assert.equal(r.stderr.trim(), 'Droits insuffisants : lancez « sudo mohd-maj off ».');
});

test('--live : OVERLAYHUB_LIVE=true, mode solo, aucune mise à jour', (t) => {
  const m = machine(t);
  m.ecrire('etc/mode', 'complet\n');
  m.ok('mohd-demarrage --live');
  assert.equal(m.valeur('OVERLAYHUB_LIVE'), 'true');
  assert.equal(m.valeur('OVERLAYHUB_MODE'), 'solo');
  assert.doesNotMatch(m.appels(), /systemctl|ls-remote|update\.sh/);
});

test('maj-auto off : mohd-maj-fond jamais lancé', (t) => {
  const m = machine(t);
  m.ok('mohd-maj off');
  assert.equal(m.fichier('etc/maj-auto'), 'off\n');
  m.ok('mohd-demarrage');
  m.ok('mohd-maj fond', { TAGS: 'bbbbbbbbbb\\trefs/tags/v9.0.0\\n' });
  assert.doesNotMatch(m.appels(), /systemctl|ls-remote|update\.sh/);
  assert.match(m.ok('mohd-maj on').stdout, /activée/);
  assert.equal(m.fichier('etc/maj-auto'), 'on\n');
});

test('mohd-maj fond : hors ligne → code 0, update.sh non appelé', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  const r = m.ok('mohd-maj fond', { GIT_CODE: '128' });
  assert.match(r.sortie, /hors ligne/);
  assert.doesNotMatch(m.appels(), /update\.sh/);
});

test('mohd-maj fond : même tag → rien ; nouveau tag → update.sh <tag>', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  // tag annoté : c'est la ligne ^{} qui porte le commit ; v0.9.0 < v0.10.0 ; les autres tags sont ignorés
  const tags = (commit) => ['1111111111\\trefs/tags/v0.9.0', '2222222222\\trefs/tags/v0.10.0',
    `${commit}\\trefs/tags/v0.10.0^{}`, '3333333333\\trefs/tags/v1.0.0-rc1', ''].join('\\n');
  m.ok('mohd-maj fond', { TAGS: tags('aaaaaaa999') });
  assert.doesNotMatch(m.appels(), /update\.sh/);
  m.ok('mohd-maj fond', { TAGS: tags('bbbbbbbbbb') });
  assert.match(m.appels(), /^update\.sh v0\.10\.0$/m);
});

test('mohd-maj fond : échec avant recréation → ancien commit et anciennes images, tag non retenté', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  const tags = (v) => `bbbbbbbbbb\\trefs/tags/${v}\\n`;
  const r = m.ok('mohd-maj fond', { TAGS: tags('v1.0.0'), MAJ_CODE: '1' });
  assert.match(r.sortie, /échoué/);
  const apres = m.appels().split('update.sh v1.0.0\n')[1];
  assert.match(apres, /^git checkout --quiet --detach aaaaaaa$/m);
  assert.match(apres, /^docker tag sha-overlayhub-api overlayhub-api$/m);
  assert.match(apres, /^docker tag sha-overlayhub-nginx overlayhub-nginx$/m);
  assert.match(apres, /^docker compose up -d --no-build --pull never$/m);
  assert.equal(m.fichier('etc/maj-echec'), 'v1.0.0\n');

  // Même tag : pas de nouvelle tentative (ni de sauvegarde) ; un tag plus récent repart
  m.ok('mohd-maj fond', { TAGS: tags('v1.0.0') });
  assert.equal(m.appels().match(/^update\.sh /gm).length, 1);
  m.ok('mohd-maj fond', { TAGS: tags('v1.0.1') });
  assert.match(m.appels(), /^update\.sh v1\.0\.1$/m);
  assert.equal(m.fichier('etc/maj-echec'), '');
});

test('mohd-maj fond : échec après recréation → rien n\'est remis en arrière', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  m.ok('mohd-maj fond', { TAGS: 'bbbbbbbbbb\\trefs/tags/v1.0.0\\n', MAJ_CODE: '1', RECREE: '1' });
  const apres = m.appels().split('update.sh v1.0.0\n')[1];
  assert.doesNotMatch(apres, /git checkout|docker tag|docker compose up/);
  // Échec mémorisé et annoncé, y compris au démarrage suivant
  assert.equal(m.fichier('etc/maj-echec'), 'v1.0.0\n');
  for (const etape of ['maj', 'redémarrage']) {
    if (etape === 'redémarrage') m.ok('mohd-demarrage');
    for (const f of ['run/mohd.issue', 'run/bienvenue.html']) {
      assert.match(m.fichier(f), /Mise à jour vers v1\.0\.0 (ÉCHOUÉE|échouée)/, `${etape} : ${f}`);
      assert.ok(m.fichier(f).includes('journalctl -u mohd-maj-fond'), f);
    }
  }
});

test('écran de connexion : identifiant présent, mot de passe absent, état de la mise à jour', (t) => {
  const m = machine(t);
  m.ecrire('etc/compte', 'ADMIN_USER=sharin\nADMIN_PASSWORD=motdepasse-tres-secret\n');
  m.ok('mohd-demarrage');
  let ecran = m.fichier('run/mohd.issue');
  for (const attendu of ['sharin', 'http://mohd.local', '192.168.1.20', 'api running', 'activée']) assert.ok(ecran.includes(attendu), attendu);
  assert.ok(!ecran.includes('motdepasse-tres-secret') && !ecran.includes('172.17.0.1'));
  assert.ok(!ecran.includes('\\'), 'agetty interprète les barres obliques inverses');
  assert.ok(ecran.trimEnd().split('\n').length <= 24);
  m.ok('mohd-maj off');
  ecran = m.fichier('run/mohd.issue');
  assert.match(ecran, /coupée \(sudo mohd-maj on\)/);
});

test('écran : nom publié par Avahi, et commande du mot de passe généré tant qu\'il n\'a pas été montré', (t) => {
  const m = machine(t);
  m.ecrire('bin/busctl', '#!/usr/bin/env bash\necho \'s "mohd-2"\'\n');
  m.ok('mohd-demarrage');
  let ecran = m.fichier('run/mohd.issue');
  assert.match(ecran, /^Adresse  : http:\/\/mohd-2\.local$/m);
  assert.match(ecran, /^Mot de passe du panel : sudo mohd-bienvenue --premier$/m);
  assert.ok(!ecran.includes(m.valeur('ADMIN_PASSWORD')));
  assert.ok(m.fichier('run/bienvenue.html').includes('http://mohd-2.local'));
  m.ok('mohd-bienvenue --premier');
  ecran = m.fichier('run/mohd.issue');
  assert.doesNotMatch(ecran, /--premier/);
});

test('MOHD_DEPOT sans https:// : refusé, aucune mise à jour, OverlayHub démarre quand même', (t) => {
  const m = machine(t);
  const env = { MOHD_DEPOT: 'http://exemple.invalid/depot.git' };
  const r = m.lancer('mohd-demarrage', env);
  assert.equal(r.status, 1, r.sortie);
  assert.match(r.stderr, /https:\/\//);
  assert.match(m.appels(), /^docker compose up /m);
  assert.doesNotMatch(m.appels(), /systemctl/);
  assert.equal(m.lancer('mohd-maj fond', env).status, 1);
  assert.doesNotMatch(m.appels(), /ls-remote|update\.sh/);
});

test('page Bienvenue écrite au démarrage ; --live la montre avec le mot de passe', (t) => {
  const m = machine(t);
  m.ok('mohd-demarrage');
  assert.ok(!m.fichier('run/bienvenue.html').includes(m.valeur('ADMIN_PASSWORD')));
  const l = machine(t);
  l.ok('mohd-demarrage --live');
  assert.ok(l.fichier('run/bienvenue.html').includes(l.valeur('ADMIN_PASSWORD')));
  assert.equal(existsSync(join(l.d, 'etc/compte-genere')), false);
});

test('mot de passe non fourni par l\'installateur : témoin compte-genere au premier démarrage seulement', (t) => {
  const temoin = (m) => existsSync(join(m.d, 'etc/compte-genere'));
  const sans = machine(t);
  sans.ok('mohd-demarrage');
  assert.ok(temoin(sans));
  const refuse = machine(t);
  refuse.ecrire('etc/compte', 'ADMIN_USER=jm\nADMIN_PASSWORD=court\n');
  refuse.ok('mohd-demarrage');
  assert.ok(temoin(refuse));
  const repris = machine(t);
  repris.ecrire('etc/compte', 'ADMIN_USER=jm\nADMIN_PASSWORD=assez long et repris 123\n');
  repris.ok('mohd-demarrage');
  assert.ok(!temoin(repris));
  repris.ok('mohd-demarrage');
  assert.ok(!temoin(repris));
});

test('profil ollama : seulement si nvidia-smi répond ; sinon OverlayHub démarre sans lui', (t) => {
  const m = machine(t);
  for (const n of ['companion', 'ollama']) m.ecrire(`etc/composants.d/${n}`, '');
  m.ok('mohd-demarrage');
  assert.equal(m.valeur('COMPOSE_PROFILES'), 'companion,ollama');
  for (const code of ['9', '127']) {   // pilote en panne, commande absente
    const r = m.ok('mohd-demarrage', { NVIDIA_CODE: code });
    assert.equal(m.valeur('COMPOSE_PROFILES'), 'companion');
    assert.match(r.stderr, /IA locale non démarrée/);
  }
  assert.equal(m.appels().match(/^docker compose up /gm).length, 3);
});
