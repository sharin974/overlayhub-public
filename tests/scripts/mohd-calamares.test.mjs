// Installateur MOHD (Calamares) : surcharges de configuration, script mohd-cible (faux pacman), module mohd-compte (faux libcalamares).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, symlinkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const CAL = join(RACINE, 'mohd/calamares');
const PAQUETS = readdirSync(join(RACINE, 'mohd/paquets'));
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');
const lire = (chemin) => readFileSync(join(CAL, chemin), 'utf8').replaceAll('\r\n', '\n');
const PHRASE = 'Ce compte sert aussi à vous connecter au panel OverlayHub (http://<nom de la machine>.local).';

function dossier(t, prefixe) {
  const d = mkdtempSync(join(tmpdir(), prefixe));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

// Liste YAML « - x » sous la clé `cle` d'un bloc (format des fichiers MOHD)
function liste(bloc, cle) {
  const m = bloc.match(new RegExp(`^(\\s*)${cle}:\\s*\\n((?:\\1\\s+- .*\\n?)+)`, 'm'));
  return m ? m[2].trim().split('\n').map((l) => l.trim().slice(2).trim()) : [];
}

// Groupe netinstall de premier niveau par son nom, jusqu'au groupe suivant
function groupe(yaml, nom) {
  const debut = yaml.indexOf(`- name: "${nom}"\n`);
  assert.ok(debut >= 0, `groupe ${nom}`);
  const suite = yaml.slice(debut + 1).search(/^- name:/m);
  return yaml.slice(debut, suite < 0 ? undefined : debut + 1 + suite);
}

test('fichiers YAML : sans tabulation, en-tête de document', () => {
  const fichiers = ['settings.conf', ...readdirSync(join(CAL, 'modules')).map((f) => `modules/${f}`), 'modules-mohd/mohd-compte/module.desc'];
  for (const f of fichiers) {
    const texte = lire(f);
    assert.doesNotMatch(texte, /\t/, f);
    if (f !== 'modules/netinstall.yaml') assert.match(texte, /^---$/m, f);
  }
});

test('settings.conf : pages et étapes MOHD à leur place', () => {
  const s = lire('settings.conf');
  assert.match(s, /^modules-search: \[ local, \/etc\/calamares\/modules-mohd \]$/m);
  assert.match(s, /^branding: mohd$/m);
  for (const [id, module, config] of [['mohdmode', 'packagechooser', 'packagechooser_mohdmode.conf'], ['mohd_depot', 'shellprocess', 'shellprocess_mohd_depot.conf'], ['mohd_fin', 'shellprocess', 'shellprocess_mohd_fin.conf']]) {
    assert.match(s, new RegExp(`- id: +${id}\\n +module: +${module}\\n +config: +${config}\\n`), id);
    assert.ok(existsSync(join(CAL, 'modules', config)), config);
  }
  const [, show, exec] = s.match(/^- show:\n((?:  - .*\n)+)- exec:\n((?:  - .*\n)+)/m);
  const etapes = (bloc) => bloc.trim().split('\n').map((l) => l.trim().slice(2));
  const avant = (l, a, b) => assert.ok(l.indexOf(a) >= 0 && l.indexOf(a) < l.indexOf(b), `${a} avant ${b}`);
  const s1 = etapes(show);
  avant(s1, 'packagechooser@desktop', 'packagechooser@mohdmode');
  avant(s1, 'packagechooser@mohdmode', 'netinstall');
  avant(s1, 'netinstall', 'users');
  const e = etapes(exec);
  avant(e, 'shellprocess@before-online', 'shellprocess@mohd_depot');
  avant(e, 'shellprocess@mohd_depot', 'pacstrap');
  avant(e, 'users', 'mohd-compte');
  avant(e, 'packages@online', 'shellprocess@mohd_fin');
  avant(e, 'mohd-compte', 'umount');
  avant(e, 'shellprocess@mohd_fin', 'umount');
  assert.equal(e.filter((x) => x === 'users').length, 1);
});

test('mode : choix unique, Solo par défaut, paquets de M4', () => {
  const c = lire('modules/packagechooser_mohdmode.conf');
  assert.match(c, /^mode: required$/m);
  assert.match(c, /^method: netinstall-add$/m);
  assert.match(c, /^default: solo$/m);
  const items = c.split(/^ {4}- id: /m).slice(1);
  assert.deepEqual(items.map((i) => i.split('\n')[0]), ['solo', 'association']);
  const [solo, asso] = items;
  assert.match(solo, /^ {6}name: "Lite"$/m);
  assert.match(asso, /^ {6}name: "Complet"$/m);
  for (const [item, paquet] of [[solo, 'mohd-mode-solo'], [asso, 'mohd-mode-association']]) {
    assert.deepEqual(liste(item, 'packages'), [paquet]);
    assert.match(item, /^ {6}description: ".{20,}"$/m);
    assert.ok(item.includes(PHRASE), 'phrase du compte');
    assert.match(item, /hidden: true/);
    assert.match(item, /critical: true/);
    assert.match(item, /selected: true/);
  }
});

test('netinstall : fichier local seulement, composants MOHD, cachy-update retiré', () => {
  const conf = lire('modules/netinstall.conf');
  assert.deepEqual(liste(conf, 'groupsUrl'), ['file:///etc/calamares/modules/netinstall.yaml']);
  assert.doesNotMatch(conf, /https?:\/\//);
  const y = lire('modules/netinstall.yaml');
  assert.doesNotMatch(y.replace(/^#.*\n/gm, ''), /cachy-update/);
  for (const g of ['KDE-Desktop', 'GNOME-Desktop', 'CachyOS required (hidden)']) groupe(y, g);

  const requis = groupe(y, 'MOHD (requis)');
  for (const cle of ['hidden', 'selected', 'critical']) assert.match(requis, new RegExp(`^  ${cle}: true$`, 'm'));
  assert.deepEqual(liste(requis, 'packages'), ['mohd-base', 'mohd-overlayhub']);

  const comp = groupe(y, 'Composants MOHD');
  assert.match(comp, /^  critical: true$/m);
  const sous = comp.split(/^ {6}- name: /m).slice(1).map((b) => ({
    nom: JSON.parse(b.split('\n')[0]),
    description: b.match(/^ {8}description: (".*")$/m)?.[1],
    coche: /^ {8}selected: true$/m.test(b),
    immuable: /^ {8}immutable: true$/m.test(b),
    critique: !/^ {8}critical: false$/m.test(b),
    paquets: liste(b, 'packages'),
  }));
  const paquets = sous.map((s) => { assert.equal(s.paquets.length, 1, s.nom); return s.paquets[0]; });
  assert.deepEqual(paquets, ['mohd-overlayhub', 'mohd-mdns', 'mohd-heure', 'mohd-parefeu', 'mohd-wifi', 'mohd-companion', 'mohd-ontime', 'mohd-ndi-discovery', 'obs-studio', 'mohd-debit', 'mohd-syncthing', 'mohd-wireguard', 'mohd-ia-beta', 'mohd-ia-locale']);
  assert.deepEqual(sous.filter((s) => s.coche).map((s) => s.paquets[0]), ['mohd-overlayhub', 'mohd-mdns', 'mohd-heure', 'mohd-parefeu']);
  assert.deepEqual(sous.filter((s) => s.immuable).map((s) => s.paquets[0]), ['mohd-overlayhub']);
  assert.deepEqual(sous.filter((s) => !s.critique).map((s) => s.paquets[0]), ['obs-studio']);
  for (const s of sous) assert.ok(JSON.parse(s.description).length > 20, `description de ${s.nom}`);
  const par = Object.fromEntries(sous.map((s) => [s.paquets[0], s]));
  assert.equal(par['obs-studio'].nom, 'OBS Studio (nécessite un bureau)');
  assert.equal(par['mohd-ia-beta'].nom, 'Options IA (Beta)');
  for (const mot of ['Magnific', 'Mon compte', 'test']) assert.ok(par['mohd-ia-beta'].description.includes(mot), mot);
});

test('chaque paquet mohd-* cité existe dans mohd/paquets', () => {
  const cites = new Set();
  for (const f of ['modules/netinstall.yaml', 'modules/packagechooser_mohdmode.conf']) {
    for (const m of lire(f).matchAll(/\bmohd-[a-z-]+/g)) cites.add(m[0]);
  }
  assert.ok(cites.size > 0);
  for (const p of cites) assert.ok(PAQUETS.includes(p), p);
});

test('utilisateurs, bureau, services', () => {
  const u = lire('modules/users.conf');
  assert.match(u, /^passwordRequirements:\n(?: *#.*\n)* {4}minLength: 16$/m);
  assert.match(u, /^ {2}template: "mohd"$/m);
  assert.doesNotMatch(lire('modules/services-systemd.conf'), /arch-update|rate-mirrors/);
  assert.match(lire('modules/packagechooser_desktop.conf'), /- id: ""\n(?: +#.*\n)* {6}name: "Aucun bureau \(machine dédiée\)"\n/);
});

// --- mohd-cible : dépôt local sur la cible, retrait d'OBS sans bureau ---
function cible(t) {
  const d = dossier(t, 'mohd-cible-');
  for (const s of ['bin', 'live/opt/mohd-repo', 'root/etc']) mkdirSync(join(d, s), { recursive: true });
  writeFileSync(join(d, 'live/opt/mohd-repo/mohd.db.tar.zst'), 'db');
  writeFileSync(join(d, 'root/etc/pacman.conf'), '[options]\nArchitecture = auto\n\n[cachyos-v3]\nInclude = x\n\n[cachyos]\nInclude = y\n\n[core]\nInclude = z\n');
  mkdirSync(join(d, 'installes'));
  // Faux pacman : journalise ses arguments ; « -Q <paquet> » réussit si installes/<paquet> existe
  writeFileSync(join(d, 'bin/pacman'), '#!/usr/bin/env bash\necho "pacman $*" >> "$APPELS"\n[[ "$*" != *" -Q "* ]] || [[ -e "$INSTALLES/${@: -1}" ]]\n');
  writeFileSync(join(d, 'bin/systemctl'), '#!/usr/bin/env bash\necho "systemctl $*" >> "$APPELS"\n');
  for (const b of ['pacman', 'systemctl']) chmodSync(join(d, 'bin', b), 0o755);
  const lancer = (args, env = {}) => {
    const r = spawnSync(BASH, [join(CAL, 'scripts/mohd-cible'), ...args], {
      cwd: d, encoding: 'utf8',
      env: { ...process.env, PATH: `${join(d, 'bin')}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`, APPELS: join(d, 'appels.txt'), INSTALLES: join(d, 'installes'), MOHD_DEPOT_LIVE: join(d, 'live/opt/mohd-repo'), ...env },
    });
    return { ...r, sortie: `${r.stdout}\n${r.stderr}` };
  };
  const lu = (c) => (existsSync(join(d, c)) ? readFileSync(join(d, c), 'utf8') : '');
  const installer = (...p) => p.forEach((n) => writeFileSync(join(d, 'installes', n), ''));
  return { d, lancer, lu, installer, racine: join(d, 'root').replaceAll('\\', '/') };
}

test('mohd-cible depot : copie le dépôt, [mohd] avant le premier dépôt, une seule fois', (t) => {
  const c = cible(t);
  for (let i = 0; i < 2; i++) assert.equal(c.lancer(['depot', c.racine]).status, 0);
  assert.equal(c.lu('root/opt/mohd-repo/mohd.db.tar.zst'), 'db');
  const conf = c.lu('root/etc/pacman.conf');
  assert.equal(conf.match(/^\[mohd\]$/gm).length, 1);
  assert.match(conf, /\[options\]\nArchitecture = auto\n\n\[mohd\]\nSigLevel = Optional TrustAll\nServer = file:\/\/\/opt\/mohd-repo\n\n\[cachyos-v3\]/);
});

test('mohd-cible depot : lien symbolique de repo-add gardé', (t) => {
  const c = cible(t);
  try { symlinkSync('mohd.db.tar.zst', join(c.d, 'live/opt/mohd-repo/mohd.db')); } catch (e) {
    return t.skip(`liens symboliques indisponibles ici (${e.code})`);
  }
  const r = c.lancer(['depot', c.racine]);
  assert.equal(r.status, 0, r.sortie);
  assert.equal(c.lu('root/opt/mohd-repo/mohd.db'), 'db');
});

test('mohd-cible fin : firewalld et systemd-timesyncd désactivés seulement si ufw / chrony sont là', (t) => {
  const c = cible(t);
  c.installer('firewalld');
  c.lancer(['fin', c.racine]);
  assert.doesNotMatch(c.lu('appels.txt'), /systemctl/);
  c.installer('ufw', 'chrony');
  assert.equal(c.lancer(['fin', c.racine]).status, 0);
  const appels = c.lu('appels.txt');
  assert.ok(appels.includes(`systemctl --root=${c.racine} disable firewalld.service`), appels);
  assert.ok(appels.includes(`systemctl --root=${c.racine} disable systemd-timesyncd.service`), appels);
});

test('mohd-cible fin : Syncthing activé pour l\'utilisateur créé par l\'installateur', (t) => {
  const c = cible(t);
  writeFileSync(join(c.racine, 'etc/passwd'), 'root:x:0:0::/root:/bin/bash\nregie:x:1000:1000::/home/regie:/bin/bash\n');
  assert.equal(c.lancer(['fin', c.racine]).status, 0);
  assert.doesNotMatch(c.lu('appels.txt'), /syncthing@/);
  c.installer('mohd-syncthing');
  assert.equal(c.lancer(['fin', c.racine]).status, 0);
  assert.ok(c.lu('appels.txt').includes(`systemctl --root=${c.racine} enable syncthing@regie.service`), c.lu('appels.txt'));
});

test('mohd-cible depot : dépôt absent du live → échec clair', (t) => {
  const c = cible(t);
  const r = c.lancer(['depot', c.racine], { MOHD_DEPOT_LIVE: join(c.d, 'absent') });
  assert.notEqual(r.status, 0);
  assert.match(r.sortie, /ERREUR/);
  assert.equal(c.lancer(['inconnu', c.racine]).status, 2);
  assert.equal(c.lancer(['depot', '/']).status, 2);
});

test('mohd-cible fin : sans bureau, OBS retiré ; dépôt retiré de la cible', (t) => {
  const c = cible(t);
  c.lancer(['depot', c.racine]);
  c.installer('obs-studio');
  const r = c.lancer(['fin', c.racine]);
  assert.equal(r.status, 0, r.sortie);
  assert.match(c.lu('appels.txt'), new RegExp(`pacman --sysroot ${c.racine} -Rns --noconfirm obs-studio`));
  assert.equal(c.lu('root/etc/pacman.conf'), '[options]\nArchitecture = auto\n\n[cachyos-v3]\nInclude = x\n\n[cachyos]\nInclude = y\n\n[core]\nInclude = z\n');
  assert.ok(!existsSync(join(c.racine, 'opt/mohd-repo')));
});

test('mohd-cible fin : avec un bureau ou sans OBS, rien n\'est désinstallé', (t) => {
  const c = cible(t);
  c.lancer(['fin', c.racine]);
  assert.doesNotMatch(c.lu('appels.txt'), /-R/);
  c.installer('obs-studio');
  mkdirSync(join(c.racine, 'usr/share/wayland-sessions'), { recursive: true });
  writeFileSync(join(c.racine, 'usr/share/wayland-sessions/plasma.desktop'), '');
  assert.equal(c.lancer(['fin', c.racine]).status, 0);
  assert.doesNotMatch(c.lu('appels.txt'), /-R/);
});

// --- mohd-compte : module Python, exécuté contre un faux libcalamares ---
const PYTHON = process.env.PYTHON_BIN || ['python3', 'python'].find((p) => spawnSync(p, ['--version']).status === 0);

// Calamares::String::obscure() : chaque unité UTF-16 > U+0021 devient 0x1001F - c
const masquer = (s) => Array.from({ length: s.length }, (_, i) => s.charCodeAt(i)).map((c) => String.fromCharCode(c <= 0x21 ? c : 0x1001f - c)).join('');

const FAUX = `
import json, os, sys
class _GS:
    def __init__(self, d): self.d = d
    def value(self, k): return self.d.get(k)
class _Utils:
    @staticmethod
    def debug(m): print("DEBUG", m)
    @staticmethod
    def warning(m): print("WARNING", m)
globalstorage = _GS(json.load(open(os.environ["GS"], encoding="utf-8")))
utils = _Utils()
`;
// Les droits demandés sont relevés (os.fchmod / os.fchown) : Windows ne garde pas le mode 0600
const LANCEUR = `
import importlib.util, json, os, sys
sys.path.insert(0, os.path.join(os.getcwd(), "faux"))
droits = []
_fchmod = getattr(os, "fchmod", None)
def fchmod(fd, mode):
    droits.append(["fchmod", mode])
    if _fchmod: _fchmod(fd, mode)
os.fchmod = fchmod
os.fchown = lambda fd, u, g: droits.append(["fchown", u, g])
spec = importlib.util.spec_from_file_location("mohd_compte", sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
print("NOM", m.pretty_name())
r = m.run()
print("RESULTAT", json.dumps(r))
print("DROITS", json.dumps(droits))
`;

function compte(t, gs) {
  const d = dossier(t, 'mohd-compte-');
  mkdirSync(join(d, 'faux/libcalamares'), { recursive: true });
  mkdirSync(join(d, 'cible'));
  writeFileSync(join(d, 'faux/libcalamares/__init__.py'), FAUX);
  writeFileSync(join(d, 'lanceur.py'), LANCEUR);
  writeFileSync(join(d, 'gs.json'), JSON.stringify({ rootMountPoint: join(d, 'cible'), ...gs }));
  const r = spawnSync(PYTHON, ['-I', '-B', 'lanceur.py', join(CAL, 'modules-mohd/mohd-compte/main.py')], {
    cwd: d, encoding: 'utf8', env: { ...process.env, GS: join(d, 'gs.json'), PYTHONIOENCODING: 'utf-8' },
  });
  assert.equal(r.status, 0, r.stderr);
  const fichier = join(d, 'cible/etc/mohd/compte');
  return {
    sortie: `${r.stdout}\n${r.stderr}`,
    resultat: JSON.parse(r.stdout.match(/^RESULTAT (.*)$/m)[1]),
    droits: JSON.parse(r.stdout.match(/^DROITS (.*)$/m)[1]),
    contenu: existsSync(fichier) ? readFileSync(fichier, 'utf8').replaceAll('\r\n', '\n') : null,   // Windows : fd en mode texte
  };
}

const sansPython = PYTHON ? false : 'Python absent du PATH : module mohd-compte non exécuté';

test('module.desc : job Python sans configuration', () => {
  const desc = lire('modules-mohd/mohd-compte/module.desc');
  for (const l of ['type: "job"', 'name: "mohd-compte"', 'interface: "python"', 'script: "main.py"', 'noconfig: true']) assert.ok(desc.includes(l), l);
  assert.doesNotMatch(lire('modules-mohd/mohd-compte/main.py'), /gs\[password\]|shellprocess|subprocess|check_target_env_call/);
});

test('mohd-compte : compte repris, fichier root 0600, mot de passe jamais affiché', { skip: sansPython }, (t) => {
  const mdp = 'Régie très sûre $#"2026';
  const r = compte(t, { username: 'jm.sharin', password: masquer(mdp) });
  assert.equal(r.resultat, null);
  assert.equal(r.contenu, `ADMIN_USER=jm.sharin\nADMIN_PASSWORD=${mdp}\n`);
  assert.deepEqual(r.droits, [['fchmod', 0o600], ['fchown', 0, 0]]);
  assert.ok(!r.sortie.includes(mdp), r.sortie);
  assert.ok(!r.sortie.includes(masquer(mdp)), 'valeur masquée affichée');
});

test('mohd-compte : mot de passe non fiable → identifiant seul (repli : mot de passe généré)', { skip: sansPython }, (t) => {
  for (const mdp of ['trop-court-15ca', 'Mot de passe à 20 €!', "avec l'apostrophe 2026", 'finit par barre \\ x\\', 'caractère hors latin1 ā 2026']) {
    const r = compte(t, { username: 'regie', password: masquer(mdp) });
    assert.equal(r.resultat, null, mdp);
    assert.equal(r.contenu, 'ADMIN_USER=regie\n', mdp);
    assert.ok(!r.sortie.includes(mdp), r.sortie);
  }
  // Demi-codet isolé remplacé par « ? » côté Qt (rubrique 7) : se démasque en U+FFE0, refusé
  const r = compte(t, { username: 'regie', password: masquer('Mot de passe sans euro ') + '?' });
  assert.equal(r.contenu, 'ADMIN_USER=regie\n');
});

test('mohd-compte : identifiant hors règle du panel → rien n\'est écrit', { skip: sansPython }, (t) => {
  for (const username of ['jm', 'Admin', 'a'.repeat(33), '']) {
    const r = compte(t, { username, password: masquer('Un mot de passe bien long') });
    assert.equal(r.resultat, null);
    assert.equal(r.contenu, null, username);
  }
});

test('mohd-compte : sans point de montage de la cible → erreur lisible', { skip: sansPython }, (t) => {
  const r = compte(t, { rootMountPoint: '', username: 'regie', password: '' });
  assert.equal(r.resultat.length, 2);
  assert.match(r.resultat[1], /cible/);
});
