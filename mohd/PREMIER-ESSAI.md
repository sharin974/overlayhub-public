# MOHD : à vérifier au premier essai

Liste tirée de la relecture finale (2026-12-30). Rien de MOHD n'a encore tourné sur une vraie machine : à cocher au premier essai (QEMU puis vrai PC UEFI, 8 Go de RAM).


1. Démarrage hors ligne en moins d'une minute : attente de `network-online.target` (NetworkManager-wait-online) sans câble.
2. Durée du premier `docker load` sur la machine installée face à `TimeoutStartSec=300` (D18).
3. Live : durée du chargement des images depuis la clé (900 s) et ce qu'on voit pendant ce temps (D2).
4. Live sur 8 Go de RAM : `copytoram=auto` + tmpfs `/var/lib/docker` et `/var/lib/containerd` (75 % chacun) ; si la mémoire
   manque, passer `copytoram=n` dans `appliquer.sh`.
5. Taille de l'ISO (images en double) face à la clé de 8 Go annoncée.
6. Docker 29 (magasin d'images containerd) : images dans le tmpfs `/var/lib/containerd`, lecture de `RepoTags` dans le
   `manifest.json` de `docker save`.
7. `prepare_profile` / `modify_mkarchiso` sourcés sous `set +u`, `mkarchiso` complet, liste des miroirs CachyOS en https.
8. Place nécessaire à la fabrication (20 Go, data-root Docker compris, D11).
9. Insertion de la copie MOHD dans `calamares-online.sh` au bon endroit (après la réinstallation de `cachyos-calamares`).
10. Calamares trouve `branding: mohd` dans `/etc/calamares/branding/` et le module `mohd-compte` dans
    `/etc/calamares/modules-mohd/`.
11. Clé `password` (masquée) et `username` du stockage global dans 3.4.2-10 ; essai avec `€` (D15).
12. `cachy-install.log` (`-D6`) et un éventuel journal copié sur la cible : aucune trace du mot de passe, même masqué.
13. `pacstrap` et `packages@online` résolvent `file:///opt/mohd-repo` dans la cible ; `pacman-more.conf` déjà copié quand
    `mohd_depot` passe.
14. Effet de `gucc@enable_ufw` (après `mohd_fin`) : ufw activé même sans `mohd-parefeu` ? (D14).
15. ufw + Docker sur iptables-nft : ports publiés joignables depuis le réseau local, rejetés depuis une adresse publique,
    règles reposées après `systemctl restart docker`.
16. Clients en IPv6 global vers `<nom>.local` (refusés par ufw) : repli IPv4 rapide (navigateur, vMix, Companion).
17. agetty lit `/run/issue.d/mohd.issue` et `agetty --reload` le rafraîchit.
18. `/etc/os-release` = MOHD sur le live et la machine installée (hook `zz-`).
19. Limine : emplacement de `limine.conf`, couleur de la marque (Minor 1), réécriture éventuelle par l'outil d'entrées de
    CachyOS ; thème GRUB du live ; menu syslinux BIOS ; thème Plymouth `mohd` ; effets de `bootloaderEntryName: MOHD`.
20. Retrait d'OBS détecté par l'absence de fichier de session.
21. Avahi + `nsswitch.conf`, renommage en `mohd-2` en cas de collision (Important 2).
22. Point d'accès Wi-Fi (carte en mode AP, dnsmasq, DHCP à travers ufw).
23. chrony sert l'heure au réseau local (123/udp).
24. NDI : installeur interactif lancé par `sudo mohd-ndi`, serveur sous `DynamicUser`, 5959 joignable.
25. Images Companion v5.1.5 et Ontime v4.16.1 : tirées, lancées en `0:0`, Satellite sur 16622.
26. Live : Firefox ouvre la page Bienvenue et `http://localhost`, fond d'écran appliqué ; machine installée : `pkexec
    --premier`.
27. `update.sh <tag>` sur le clone `--depth 1 --branch <tag>` : `git fetch --tags` récupère bien les nouveaux tags.


## Décisions prises pendant le chantier

- M3 compare des commits, pas des noms : commit du dernier tag vX.Y.Z (git ls-remote, ligne ^{} déréférencée) contre le hash de version-en-service.txt (préfixe) ; mohd-demarrage écrit version-en-service.txt au premier démarrage (git rev-parse --short HEAD) — sinon mise à jour relancée à chaque démarrage.
- overlayhub.tar = tar d'un clone git (avec .git, --depth 1 au tag), pas un git archive — update.sh exige un dépôt git. M7 le fabrique ; M4 l'extrait.
- si M1 dit le mot de passe Calamares illisible (repli M5), mohd-bienvenue gagne --premier : affiche le mot de passe généré une seule fois puis le marque affiché ; sans --premier/--live jamais.
- sources de mohd-overlayhub passées à makepkg par la variable MOHD_SOURCES (dossier), fournie par M7.
- disque D: pour tout temporaire (TEMP=D:/tmp TMP=D:/tmp), consigne utilisateur.
- mot de passe — étape Utilisateurs de Calamares avec longueur minimale 16 (passwordRequirements minLength: 16), texte qui l'explique ; le mot de passe saisi devient ADMIN_PASSWORD — OverlayHub exige 16 car. — coût si faux : mots de passe longs imposés au compte Linux.
- installation en ligne = pacstrap : le dépôt local MOHD est déclaré dans le pacman.conf utilisé par pacstrap (M5/M7) ; rien de MOHD ne passe par airootfs pour la cible.
- calamares-online.sh réinstalle Calamares : la config MOHD est livrée par un paquet (mohd-calamares-config) installé après, ou le script est surchargé (M5 choisit d'après NOTES) ; netinstall lit uniquement le fichier local (pas d'URL GitHub).
- thème GRUB pour le live, Limine pour la machine installée ; sshd désactivé en session live (sécurité) ; paquets non figés par le commit : accepté (mises à jour continues, mitigé par mohd-maj-systeme manuel).
- valeurs écrites dans .env par MOHD (ADMIN_PASSWORD, etc.) protégées entre apostrophes, compatibles avec charger_env et Docker Compose ; M3/M5 le testent avec un mot de passe contenant $ # espace et guillemet — coût si faux : API qui refuse de démarrer ou mot de passe tronqué.
- risque U+FFFD (version de Qt qui ne mettrait pas « ? ») accepté, à vérifier au premier essai réel de l'installateur.
- Companion en Docker sans USB fiable (doc officielle) — on garde le service, on publie le port 16622 de Companion Satellite (route officielle pour un Stream Deck branché ailleurs ou sur la machine via Satellite) ; M8 l'explique — coût si faux : Stream Deck branché sur la machine MOHD demande d'installer Satellite.
- Companion sans mot de passe sur le réseau local = comportement normal de Companion ; le pare-feu MOHD limite au réseau local. Accepté.
- couplage accepté — Satellite doit de toute façon être joignable sur le réseau local, et une interface Companion sans mot de passe ouverte au réseau local est son fonctionnement normal ; une variable de plus pour un cas rare = YAGNI — coût si faux : impossible de fermer l'interface tout en gardant Satellite (ajout d'une variable plus tard).
- compte unique déjà tranché (Calamares minLength 16) ; identifiant Linux hors règle OverlayHub (^[a-z0-9._-]{3,32}$, ex. 2 lettres) → M5 prend le repli (identifiant et mot de passe générés, affichés une fois) ; le comportement de M3 (garder le généré si la valeur est refusée) est le bon repli.
- M7 embarque aussi les images companion et ontime (démarrage hors ligne avec --pull never) — coût : quelques centaines de Mo d'ISO.
- update.sh qui échoue après checkout (fichiers neufs, anciennes images) : comportement existant d'update.sh, hors périmètre, accepté.
- HTTPS forcé (demande utilisateur) → M4 (mohd-base : mirrorlist filtrée, rate-mirrors https, test) ; MOHD_DEPOT doit commencer par https:// (contrôle ajouté en M4 si M3 ne l'a pas) ; plan mis à jour après la fin de M3.
- un échec passager bloque le tag jusqu'au suivant (sens sûr : on reste sur la version qui marche) ; M8 documente comment relancer (supprimer /etc/mohd/maj-echec). Accepté.
- fenêtre au démarrage avant mohd-parefeu.service et sed du plateau non testé — acceptés (fenêtre de quelques secondes au démarrage, réseau local). M7 : origine du clone en https (update.sh lit origin) — à transmettre à M7.
- repli mot de passe = mohd-bienvenue --premier (déjà tranché au pre-flight) : affiché une fois sur la machine installée.
- phrase du compte sur la page « Mode d'OverlayHub » (la page Utilisateurs n'accepte pas de texte libre) — accepté.
- firewalld et systemd-timesyncd encore activés par services-systemd (qui tourne après les paquets) : mohd-cible, placé après services-systemd, désactive firewalld si ufw/mohd-parefeu est installé et systemd-timesyncd si chrony/mohd-heure l'est — à faire dans la passe de corrections de M5.
- brief dit git archive, remplacé par clone .git (ruling l.18) — update.sh exige un dépôt git.
- M7 Important 2 — corriger en mémorisant les ID des images visées avant build/pull puis en remettant les tags d'origine après docker save, plutôt que refuser — le NUC est la machine de fabrication prévue ; coût si faux : un up -d manuel pendant la fabrication déploierait les nouvelles images.
- M7 Minor 4 (contrôle OVERLAYHUB_LIVE dans le tag) joint au tour 1 — sinon une ISO incomplète se construit sans erreur avec v0.3.0 ; coût : 2 lignes.
- M8 Important 1 — ne PAS servir /mohd/ dans nginx (décision utilisateur : site MOHD hébergé sur son LXC Apache/WordPress) ; le lien du livret passera en adresse absolue dès que l'utilisateur donne l'URL (question posée) — coût si faux : lien du livret à reprendre.
- re-review du tour 1 de M8 faite par le contrôleur (1 ligne de texte, sans code) — coût si faux : nul.
- « un truc comme ça » + wildcard lu comme sous-domaine mohd.makeyourclutch.re — coût si faux : une URL à changer.
- Final Imp 4 (update.sh échoue après recréation des conteneurs) — pas de retour automatique (base possiblement migrée, risque de perte de données) ; à la place échec mémorisé dans maj-echec et affiché sur l'écran de connexion et la page Bienvenue avec la commande de retour imprimée par update.sh ; la mise à jour ne tourne qu'au démarrage et se coupe avec mohd-maj off — coût si faux : une version cassée reste en service jusqu'au retour manuel.
- Final Imp 1 — liens du site MOHD vers le livret en absolu vers https://sharin974.github.io/overlayhub-public/guide/ ; livret → https://mohd.makeyourclutch.re/ — coût si faux : URL à changer.
