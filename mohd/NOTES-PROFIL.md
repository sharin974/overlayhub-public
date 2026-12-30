# Relevé du profil CachyOS (MOHD)

Relevé du 2026-12-30. Profil figé : `github.com/CachyOS/CachyOS-Live-ISO`, branche par défaut, commit
`8881bd4bea1f00efdfc27152e2ad44307de808df` (2026-12-24, « pacman.conf: Sync with pacman 7.1 … (#132) »).
Sauf mention, les chemins sont relatifs à la racine de ce dépôt. `airootfs/` désigne `archiso/airootfs/`.

## 0. À savoir avant tout

1. **Le commit ne fige que le profil.** Les paquets (dont Calamares et sa configuration) viennent des dépôts
   CachyOS / Arch en continu. Deux fabrications à des dates différentes ne donnent pas la même ISO.
2. **Installation en ligne = `pacstrap`, pas de copie du live.** Rien de `airootfs/` n'arrive sur la machine
   installée, sauf la liste `postInstallFiles` de `pacstrap.conf`. Tout ce que MOHD installe doit passer par des
   paquets (dépôt local, rubrique 9) ou par une étape Calamares.
3. **La configuration Calamares n'est pas dans le profil** : dépôt `CachyOS/cachyos-calamares`, livrée par le
   paquet `cachyos-calamares` (rubrique 4). Le lanceur du live **réinstalle ce paquet avant chaque installation**
   et écrase `/etc/calamares/`.
4. **Mot de passe** : lisible (rubrique 7), sauf certains caractères dont `€` ; 16 caractères exigés.

Fabrication (hors rubriques) : `buildiso.sh -p desktop` (`util-iso.sh`) copie `packages_desktop.x86_64` en
`packages.x86_64`, télécharge `airootfs/etc/pacman.d/cachyos-mirrorlist`, crée
`airootfs/etc/systemd/system/display-manager.service` -> `plasmalogin.service`, écrit `motd`, `environment`,
`version-tag`, `edition-tag`, masque `cachyos-rate-mirrors.timer` (live), **modifie `/usr/bin/mkarchiso` de
l'hôte** (dans le conteneur, sans effet ailleurs), puis lance `mkarchiso`. Il appelle `sudo` et renomme un fichier
`cachyos-AAAA.MM.JJ-x86_64.iso` : si `iso_name` de `profiledef.sh` change, ce `mv` échoue. Pour MOHD : reproduire
`prepare_profile` puis appeler `mkarchiso` directement, ou garder `iso_name="cachyos"` et renommer après.
Droits des fichiers ajoutés : tableau `file_permissions` de `archiso/profiledef.sh` (tout script exécutable de
`airootfs/` doit y figurer).

## 1. Paquets du live

- Fichier : `archiso/packages_desktop.x86_64` (un paquet par ligne ; `packages.x86_64` est généré).
- Surcharge : ajouter / retirer des lignes après copie du profil, avant `mkarchiso`.
- Présents : `firefox`, `plasma-desktop`, `plasma-login-manager`, `cachyos-calamares`, `cachyos-hello`,
  `cachyos-kde-settings`, `avahi`, `nss-mdns`, `networkmanager`, `openssh`, `ttf-opensans`.
- Absents : `docker`, `docker-compose`, `git`, `chrony`, `ufw`, `plymouth`.

## 2. Chargeur(s) de démarrage et thème

- `archiso/profiledef.sh` : `bootmodes=('bios.syslinux' 'uefi.grub')`. Le live démarre donc avec **GRUB en UEFI**
  et **syslinux en BIOS**. `archiso/efiboot/` (systemd-boot) n'est **pas utilisé** (ligne commentée).
- UEFI : `archiso/grub/grub.cfg` et `loopback.cfg` (titres « CachyOS », `timeout=10`, `default=cachyos`, menu
  texte : aucun thème ni fond référencé ; `grub/splash.png` présent mais non utilisé par ces `.cfg`).
- BIOS : `archiso/syslinux/archiso_head.cfg` (`MENU TITLE CachyOS`, `MENU BACKGROUND splash.png`, couleurs
  `MENU COLOR`), `archiso_sys-linux.cfg` (entrées), `syslinux/splash.png`.
- Surcharge : remplacer ces fichiers. Pour un thème GRUB : ajouter le thème sous `archiso/grub/` et
  `set theme=` / `background_image` dans `grub.cfg` (à essayer en machine virtuelle, non vérifié ici).
- Pas de Plymouth dans le live (ni paquet ni hook dans `airootfs/etc/mkinitcpio.conf.d/archiso.conf`).
- **Machine installée** : chargeur choisi dans Calamares (`packagechooser_bootloader.conf` : `limine` par défaut,
  `grub`, `refind`, `systemd-boot`) ; `pacstrap/main.py` ajoute les paquets (`grub` -> `cachyos-grub-theme`).
  Plymouth : groupe netinstall « Plymouth » coché par défaut (`plymouth`, `cachyos-plymouth-bootanimation`,
  `cachyos-plymouth-theme`). Le choix « systemd-boot ou GRUB » de la conception est à revoir : le défaut est Limine.

## 3. Connexion automatique et démarrage de session du live

- Gestionnaire : `plasmalogin` (lien créé par `util-iso.sh`, `airootfs/etc/systemd/system/default.target` ->
  `graphical.target`).
- Connexion automatique : `airootfs/etc/plasmalogin.conf` **et** `airootfs/etc/plasmalogin.conf.d/autologin.conf`
  (`User=liveuser`, `Session=plasma.desktop`, `Relogin=false`). Console : `airootfs/etc/systemd/system/
  getty@tty1.service.d/autologin.conf`.
- Compte : `airootfs/etc/{passwd,shadow,group}` (`liveuser`, UID 1000, sans mot de passe) ; sudo sans mot de
  passe (`etc/sudoers.d/g_wheel`), polkit sans mot de passe (`etc/polkit-1/rules.d/49-nopasswd_global.rules`).
- Démarrage de session : pas de script propre au profil. `cachyos-hello` s'ouvre par
  `/etc/skel/.config/autostart/cachyos-hello.desktop` (fourni par le paquet) ; son bouton d'installation
  (affiché si `/run/archiso` existe) lance `/usr/local/bin/calamares-online.sh`.
  `usr/local/bin/prepare-live-desktop.sh` n'est appelé par aucun fichier du profil.
- Surcharge : retirer `cachyos-hello` (rubrique 1) ; ajouter les `.desktop` MOHD (Bienvenue, Firefox sur
  `http://localhost`, « Installer MOHD » -> `calamares-online.sh`) dans `airootfs/etc/xdg/autostart/`
  (propre au live, cf. point 0.2) ; services système : liens dans
  `airootfs/etc/systemd/system/multi-user.target.wants/`.
- À traiter : le live active `sshd` (`multi-user.target.wants/sshd.service`, `ssh/sshd_config.d/10-archiso.conf` :
  `PasswordAuthentication yes`, `PermitRootLogin yes`). Comptes sans mot de passe donc refusés par défaut, mais
  MOHD devrait retirer ce lien.

## 4. Configuration Calamares

Dépôt `github.com/CachyOS/cachyos-calamares`, branche `cachyos` (tête lue :
`8e5e818ee16b410e669dee00ee4d60594e88b768`, 2026-12-18). Paquet réellement publié au relevé :
`cachyos-calamares 3.4.2-10` (construit le 2026-11-24), ouvert et comparé. `CachyOS/calamares-config` est
abandonné (2022). La PKGBUILD du dossier `cachyos-calamares/` de `CachyOS-PKGBUILDS` construit aujourd'hui la
variante `-next` (branche `cachyos-dev`), qui n'est **pas** celle de l'ISO.

| Élément | Dans le dépôt | Sur le live |
|---|---|---|
| Déroulé en ligne | `settings_online.conf` | `/usr/share/calamares/settings_online.conf`, copié en `/etc/calamares/settings.conf` |
| Déroulé hors ligne | `settings_offline.conf` | `/usr/share/calamares/settings_offline.conf` (non lancé) |
| Modules (`*.conf`) | `src/modules/<m>/*.conf` | `/etc/calamares/modules/` |
| Composants | `src/modules/netinstall/netinstall.{conf,yaml}` | `/etc/calamares/modules/` |
| Habillage | `src/branding/cachyos/` (`branding.desc`, `show.qml`, `slide*.jxl`, `stylesheet.qss`, `calamares-sidebar.qml`, images) | `/usr/share/calamares/branding/cachyos/` |
| Scripts, images | `src/scripts/`, `src/images/` | `/etc/calamares/scripts/`, `/etc/calamares/images/` |

Séquence en ligne : `welcome@online, locale, keyboard, packagechooser@bootloader, partition,
packagechooser@desktop, netinstall, users, summary` puis `exec` : `partition, zfs, mount, gucc@modify_mk_hook,
shellprocess@initialize_pacman, shellprocess@before-online, pacstrap, machineid, users, locale, keyboard,
localecfg, chwd, packages@online, …, displaymanager, …, bootloader, …, services-systemd, shellprocess,
gucc@enable_ufw, shellprocess@greetd, gucc@btrfs_snapshot, shellprocess@cleanup_calamares, umount`.

**Surcharge.** `airootfs/usr/local/bin/calamares-online.sh` (fichier du profil) exécute
`pacman -Sy --noconfirm cachyos-calamares cachyos-installer-libs` puis copie `settings_online.conf`. Le paquet n'a
aucun `backup=` : tout `/etc/calamares/` livré est réécrit. Recommandé : ranger les fichiers MOHD dans
`airootfs/usr/share/mohd/calamares/` et, dans `calamares-online.sh`, **après** ces deux lignes,
`sudo cp -r /usr/share/mohd/calamares/. /etc/calamares/` (settings.conf MOHD compris). Les fichiers aux noms
propres à MOHD (branding `/etc/calamares/branding/mohd/`, modules) ne sont pas touchés par la réinstallation.

**netinstall.** `netinstall.conf` : `groupsUrl` lit **d'abord GitHub**
(`raw.githubusercontent.com/CachyOS/cachyos-calamares/cachyos/…/netinstall.yaml`), le fichier local n'est que le
repli. MOHD doit ne laisser que `file:///etc/calamares/modules/netinstall.yaml`. Format du groupe :
`name, description, selected, critical, hidden, immutable, expanded, platform, packages, subgroups`
(`critical: false` = un paquet introuvable n'arrête pas l'installation). Cases MOHD = un groupe `MOHD` avec
sous-groupes, à ajouter à une copie figée du `netinstall.yaml` **du paquet**. Retirer `cachyos-hello` du groupe
« CachyOS Packages » si on n'en veut pas sur la machine installée.

**Bureau.** `packagechooser_desktop.conf` : `method: netinstall-select`, `default: KDE-Desktop`, l'`id` de chaque
entrée est le nom d'un groupe netinstall. L'entrée « No Desktop » (`id: ""`) **existe déjà** : il suffit de la
renommer « Aucun bureau (machine dédiée) ».

**Mode OverlayHub.** Une instance `packagechooser@mohdmode` (`instances:` de `settings.conf`, entrée dans `show`),
`mode: required`, `method: netinstall-add` (chaque `item` porte une clé `netinstall:` avec un groupe et son paquet
`mohd-mode-…`) ; ou `method: legacy`, qui met l'`id` choisi dans la clé globale `packagechooser_mohdmode`.
Avec `netinstall-add`, le groupe n'est ajouté qu'à l'ouverture de la page netinstall (`NetInstallPage.cpp:88-95`) :
`packagechooser@mohdmode` doit venir **avant** `netinstall` dans `show`, et le groupe ajouté apparaît sur cette page
où il reste modifiable sauf s'il est `hidden`.

**Branding.** `branding.desc` : `componentName` (= nom du dossier), `strings.*` (`productName`,
`bootloaderEntryName`…), `images.*`, `style.*`, `slideshow`, `uploadServer` (paste.cachyos.org : à retirer).
`settings.conf` : `branding: mohd`. `welcome_online.conf` : `requiredRam`, `internetCheckUrl`
(`https://wiki.cachyos.org`), liens d'aide.

**Modules maison.** `settings.conf` : `modules-search: [ local ]` = `/usr/lib/calamares/modules/`. Un module
Python = `/usr/lib/calamares/modules/<nom>/{module.desc,main.py}` (+ `.conf` dans `/etc/calamares/modules/`) ;
`module.desc` : `type: "job"`, `interface: "python"`, `script: "main.py"`.

**Autre habillage à retirer sur la machine installée** : le paquet `cachyos-hooks` réécrit `/etc/os-release`,
`lsb-release`, `issue` au nom CachyOS à chaque mise à jour de `filesystem`
(`/usr/share/libalpm/hooks/cachyos-branding.hook`, `os-release.hook`). Il faudra un hook MOHD qui passe après
(nom trié après) ; garder `ID=cachyos` pour ne pas dérouter les outils CachyOS. Même chose pour
`airootfs/etc/os-release` sur le live.

## 5. Installation en ligne / hors ligne et choix du bureau

- Seul le mode **en ligne** est lancé : `calamares-online.sh` force `mode="online"`. `settings_offline.conf`
  existe (module `unpackfs`) mais sans netinstall ni choix du bureau, et rien ne le lance.
- Étapes du lanceur : réinitialise le trousseau pacman, met à jour les trousseaux et Calamares (Internet
  obligatoire), copie le `settings`, lance `calamares -D6 >> /home/liveuser/cachy-install.log`.
- Bureau : `packagechooser@desktop` puis `netinstall` (rubrique 4). Paquets : `pacstrap`
  (`/etc/calamares/modules/pacstrap.conf`, `basePackages`, `postInstallFiles`) pour la base, puis
  `packages@online` (chroot, `update_system: true`, `needed_only: true`) pour les groupes netinstall.
- Services : `services-systemd.conf` (`units: - name, action: enable|disable, mandatory, user`). Étapes libres :
  `shellprocess` (variables `${ROOT}`, `${USER}` ; `dontChroot`).

## 6. Espace d'écriture live (`cow_spacesize`)

- Paramètre du noyau (hook `archiso`), tmpfs, **`cow_spacesize=10G`** partout (défaut d'archiso : 256M), avec
  `copytoram=auto` (`n` dans le repli UEFI non utilisé).
- Emplacements actifs : `archiso/grub/grub.cfg` (4 lignes `linux`), `grub/loopback.cfg` (2),
  `syslinux/archiso_sys-linux.cfg` (2). Ceux de `efiboot/loader/entries/` ne servent pas (rubrique 2).
  Les fichiers `syslinux/archiso_pxe-linux.cfg` n'en ont pas.
- Surcharge : `sed` sur ces trois fichiers. 10G est un plafond, pris sur la RAM : déjà large pour 8 Go.
  Le tmpfs de `/var/lib/docker` est un montage distinct, à ajouter par MOHD (unité `.mount` dans `airootfs/`).

## 7. Mot de passe saisi dans « Utilisateurs » : lisible en fin d'installation

**Possible, mais pas pour tous les caractères** (voir « Caractères non récupérables »), par le stockage global, clé `password`, **masqué mais réversible** (pas un chiffrement).

- `src/modules/users/Config.cpp`, `Config::finalizeGlobalStorage()` (appelée en quittant la page) :
  `gs->insert("password", Calamares::String::obscure(userPassword()));`. L'identifiant est dans `username`.
- `src/libcalamares/utils/String.cpp`, `obscure()` : tout caractère `> U+0021` devient `0x1001F - c` (unités
  UTF-16), les autres restent. La fonction est son propre inverse.
- Documenté dans `users.conf` (« password (obscured) »). `SetPasswordJob` ne garde que l'empreinte côté système.
- `.so` publié (3.4.2-10) non désassemblé : le comportement est lu dans la source de la branche `cachyos`. À
  confirmer au premier essai réel.

Module Python (à placer dans `exec` après `users`, avant `umount` ; il tourne sur l'hôte, la cible est
`globalstorage.value("rootMountPoint")`) :

```python
import libcalamares

def run():
    gs = libcalamares.globalstorage
    masque = gs.value("password") or ""
    clair = "".join(c if ord(c) <= 0x21 else chr(0x1001F - ord(c)) for c in masque)
    # n'accepter que l'ASCII imprimable et le Latin-1 : tout autre résultat n'est pas fiable
    fiable = len(clair) >= 16 and all(" " <= c <= "~" or "\u00a0" <= c <= "\u00ff" for c in clair)
    if not fiable:
        clair = None  # repli : mot de passe généré, affiché une seule fois
    identifiant = gs.value("username")
    racine = gs.value("rootMountPoint")
    # écrire sous racine, fichier root 0600 ; ne jamais passer `clair` à libcalamares.utils.debug ni en argument
```

Ne **pas** utiliser `shellprocess` avec `${gs[password]}` : la commande est journalisée (`cachy-install.log`,
`-D6`).

**Caractères non récupérables.** `obscure()` envoie les caractères U+2020 à U+281F (`€` soit AltGr+E sur un
clavier français, `†`, `‰`, `™`…) sur des demi-codets UTF-16 isolés. Python reçoit la valeur par
`variant.toString().toStdString()` (`src/libcalamares/python/Variant.cpp:98`), conversion UTF-8 qui ne peut pas
porter un demi-codet isolé : le mot de passe retrouvé est **faux, sans erreur**. Règle : accepter la valeur
seulement si **chaque caractère** est de l'ASCII imprimable ou du Latin-1 (U+0020..U+007E, U+00A0..U+00FF), sinon
repli. Chercher seulement `?` ou U+FFFD dans la valeur ne suffit pas (`"` se masque légitimement en U+FFFD). La
source de Qt 6.9 et 6.11 remplace le demi-codet par `?`, qui se démasque en U+FFE0 et est donc bien rejeté ; si une
version de Qt mettait U+FFFD, il se démasquerait en `"` : à vérifier au premier essai réel avec un `€`.

**Décision (tâche M5).** La page « Utilisateurs » impose **16 caractères** (`users.conf`,
`passwordRequirements.minLength: 16`, au lieu de 4), la règle d'OverlayHub pour `ADMIN_PASSWORD`
(`backend/src/config.js`, `verifier_secrets` de `scripts/lib-env.sh`). Le mot de passe retrouvé devient
directement `ADMIN_PASSWORD`. Repli quand la valeur n'est pas fiable : mot de passe généré, affiché une seule fois.
À soigner en écrivant `.env` : protéger la valeur contre l'interpolation de Compose (`$`, `#`, espaces, guillemets ;
`valeur_env` de `lib-env.sh` ne retire pas les guillemets), et vérifier l'identifiant (`ADMIN_USER` :
`^[a-z0-9._-]{3,32}$`).

## 8. Mises à jour automatiques et notifications (machine installée)

| Quoi | D'où | Neutraliser |
|---|---|---|
| `arch-update.timer` (utilisateur, activé globalement) | paquet `cachy-update`, activé par `services-systemd.conf` | retirer l'entrée de `services-systemd.conf` |
| Icône de notification `/etc/xdg/autostart/arch-update-tray.desktop` | paquet `cachy-update` (groupes netinstall « KDE-Desktop » et « GNOME-Desktop » seulement) | retirer `cachy-update` de ces deux groupes de `netinstall.yaml` |
| `cachyos-rate-mirrors.timer` (tous les 10 jours : classe les miroirs, ne met rien à jour) | paquet `cachyos-rate-mirrors`, activé à l'installation | `systemctl disable` si on veut zéro réseau planifié |
| Message « redémarrage conseillé » après mise à jour | hook `cachyos-reboot-required.hook` (`cachyos-hooks`) | rien : seulement après un `pacman -Syu` manuel |
| `shelly` (gestionnaire de paquets graphique) | groupe « Base-devel + Common packages » | paquet inspecté : ni unité ni autostart ; comportement à l'ouverture non vérifié |

Aucune unité n'installe seule des mises à jour du système. Non vérifié : comportement de `fwupd`
(`fwupd-refresh.timer`) et des autres bureaux que Plasma.

## 9. Dépôt de paquets local

Trois `pacman.conf`, trois usages :

| Fichier | Sert à |
|---|---|
| `archiso/pacman.conf` | fabrication de l'ISO (`pacman_conf` de `profiledef.sh`) |
| `airootfs/etc/pacman.conf` | le live |
| `airootfs/etc/pacman-more.conf` | copié en `/etc/pacman.conf` de la **cible** par `shellprocess-before-online.conf` |

```ini
[mohd]
SigLevel = Optional TrustAll
Server = file:///opt/mohd-repo
```

(base créée avec `repo-add /opt/mohd-repo/mohd.db.tar.zst *.pkg.tar.zst` ; placer `[mohd]` avant `[cachyos]`.)

- Fabrication : ajouter la section à `archiso/pacman.conf` avec le chemin du dépôt **dans le conteneur**.
- Installation : `pacstrap_calamares` fait `pacman --sysroot <cible> -Sy` et `packages@online` tourne en chroot :
  `file://` est résolu **dans la cible**. Il faut donc un `shellprocess` (`dontChroot: true`) **avant
  `pacstrap`** qui copie `/opt/mohd-repo` du live vers `${ROOT}/opt/mohd-repo`, et la section `[mohd]` dans
  `pacman-more.conf`. En fin d'installation, retirer la section et le dossier (ou les garder volontairement).
  `DownloadUser = alpm` : le dossier doit être lisible par tous.

## Sources

- https://github.com/CachyOS/CachyOS-Live-ISO/tree/8881bd4bea1f00efdfc27152e2ad44307de808df
- https://github.com/CachyOS/cachyos-calamares/tree/8e5e818ee16b410e669dee00ee4d60594e88b768
- https://github.com/CachyOS/CachyOS-PKGBUILDS (`7b95b9cda0408763223cda54ebb18ba963724a42`)
- https://github.com/CachyOS/CachyOS-Welcome (branche `develop`, `src/installer.rs`, `data/preferences.json`)
- https://github.com/qt/qtbase (`v6.9.0`, `v6.11.0` : `src/corelib/text/qstringconverter.cpp`)
- https://mirror.cachyos.org/repo/x86_64/cachyos/ (`cachyos.db`, paquets `cachyos-calamares`, `cachyos-hooks`,
  `cachyos-hello`, `cachyos-settings`, `cachyos-kde-settings`, `cachy-update`, `shelly`, `cachyos-rate-mirrors`)
- https://gitlab.archlinux.org/archlinux/mkinitcpio/mkinitcpio-archiso/-/raw/master/docs/README.bootparams
- https://gitlab.archlinux.org/archlinux/archiso/-/raw/master/docs/README.profile.rst
