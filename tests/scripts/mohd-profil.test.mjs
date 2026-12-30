// mohd/ : commit figé du profil CachyOS-Live-ISO et relevé (NOTES-PROFIL.md) dont dépendent les tâches suivantes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = fileURLToPath(new URL('../..', import.meta.url));
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const BASH = process.env.BASH_BIN || (process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash');

const lire = (chemin) => readFileSync(new URL(`../../${chemin}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('CACHYOS_ISO_COMMIT : un seul hash de 40 caractères', () => {
  assert.match(lire('mohd/CACHYOS_ISO_COMMIT'), /^[0-9a-f]{40}\n?$/);
});

test('NOTES-PROFIL.md : les 9 rubriques', () => {
  const notes = lire('mohd/NOTES-PROFIL.md');
  for (let i = 1; i <= 9; i += 1) assert.match(notes, new RegExp(`^## ${i}\\. `, 'm'), `rubrique ${i}`);
});

test('appliquer.sh : surcharges posées sur un profil, refus au second passage', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'mohd-profil-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const ecrire = (chemin, contenu) => { mkdirSync(dirname(join(d, chemin)), { recursive: true }); writeFileSync(join(d, chemin), contenu); };
  const fichier = (chemin) => readFileSync(join(d, chemin), 'utf8');
  ecrire('depot/mohd.db.tar.zst', 'x');
  ecrire('a/profiledef.sh', 'file_permissions=(\n  ["/root"]="0:0:750"\n)\n');
  ecrire('a/packages_desktop.x86_64', 'cachyos-calamares\ncachyos-hello\nfirefox');
  ecrire('a/pacman.conf', '[options]\nX = 1\n[cachyos]\nInclude = y\n');
  ecrire('a/airootfs/etc/systemd/system/multi-user.target.wants/sshd.service', '');
  ecrire('a/airootfs/usr/local/bin/calamares-online.sh', '    sudo cp "/usr/share/calamares/settings_${mode}.conf" /etc/calamares/settings.conf\n    exec calamares\n');
  const linux = 'linux /vmlinuz-linux-cachyos cow_spacesize=10G copytoram=auto\n';
  ecrire('a/grub/grub.cfg', `timeout_style=menu\nmenuentry "CachyOS" --id 'cachyos' {\n${linux}}\n`);
  ecrire('a/grub/loopback.cfg', linux);
  ecrire('a/syslinux/archiso_sys-linux.cfg', `MENU LABEL CachyOS default\n${linux}`);
  ecrire('a/syslinux/archiso_head.cfg', 'MENU TITLE CachyOS\nMENU BACKGROUND splash.png\n');
  const lancer = () => spawnSync(BASH, [RACINE + 'mohd/profil/appliquer.sh', 'a', 'depot'], { cwd: d, encoding: 'utf8' });
  const r = lancer();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fichier('a/packages_desktop.x86_64'), 'cachyos-calamares\nfirefox\nmohd-base\nmohd-overlayhub\nmohd-mode-solo\nmohd-mdns\n');
  assert.match(fichier('a/pacman.conf'), /\[mohd\]\nSigLevel = Optional TrustAll\nServer = file:\/\/\S+\/depot\n\n\[cachyos\]/);
  assert.equal(existsSync(join(d, 'a/airootfs/etc/systemd/system/multi-user.target.wants/sshd.service')), false);
  assert.match(fichier('a/airootfs/usr/local/bin/calamares-online.sh'), /settings\.conf\n {4}sudo cp -r \/usr\/share\/mohd\/calamares\/\. \/etc\/calamares\/\n {4}exec/);
  for (const f of ['a/grub/grub.cfg', 'a/grub/loopback.cfg', 'a/syslinux/archiso_sys-linux.cfg']) assert.match(fichier(f), /cow_spacesize=16G/, f);
  const grub = fichier('a/grub/grub.cfg');
  assert.match(grub, /set theme="\$\{prefix\}\/themes\/mohd\/theme\.txt"/);
  assert.match(grub, /menuentry "MOHD" --id 'cachyos'/);
  assert.match(grub, /vmlinuz-linux-cachyos /);
  assert.doesNotMatch(fichier('a/syslinux/archiso_head.cfg'), /CachyOS|BACKGROUND/);
  assert.match(fichier('a/airootfs/etc/systemd/system/mohd-demarrage.service.d/live.conf'), /^ExecStart=\/usr\/bin\/mohd-demarrage --live$/m);
  for (const s of ['docker', 'containerd']) assert.match(fichier(`a/airootfs/etc/systemd/system/var-lib-${s}.mount`), new RegExp(`^Where=/var/lib/${s}$`, 'm'));
  for (const f of ['a/airootfs/opt/mohd-repo/mohd.db.tar.zst', 'a/airootfs/usr/share/mohd/calamares/settings.conf', 'a/airootfs/usr/share/mohd/calamares/branding/mohd/branding.desc', 'a/airootfs/etc/skel/Desktop/mohd-installer.desktop', 'a/grub/themes/mohd/logo.png']) assert.ok(existsSync(join(d, f)), f);
  assert.notEqual(lancer().status, 0);
});

test('cachyos-hello : retiré du live (et son autostart avec lui), jamais installé sur la cible', () => {
  assert.match(lire('mohd/profil/paquets-retires.x86_64'), /^cachyos-hello$/m);
  for (const f of ['mohd/calamares/modules/netinstall.yaml', 'mohd/profil/paquets-ajoutes.x86_64']) {
    assert.doesNotMatch(lire(f), /cachyos-hello/, f);
  }
  assert.ok(!existsSync(join(RACINE, 'mohd/profil/airootfs/etc/skel/.config/autostart')));
});
