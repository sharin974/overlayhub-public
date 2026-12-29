# OverlayHub

Habillage HTML pour vos directs avec vMix : logo, bandeaux avec le nom des invités (« lower thirds »),
partenaires, scores, chrono, quiz, écrans d'attente. Tout se règle depuis un navigateur, et l'antenne se pilote
depuis le panel, un téléphone ou un Stream Deck (Bitfocus Companion). OverlayHub s'installe chez vous avec
Docker et fonctionne sans Internet pendant l'émission.

![La Régie d'OverlayHub : les boutons des éléments à l'antenne, les lower thirds, le quiz et les scores](docs/guide/img/regie.webp)

## Installation

Le **[livret d'installation](docs/guide/index.html)** détaille chaque étape avec des captures, sans connaissances
en informatique. GitHub n'affiche que le code de cette page : téléchargez le dépôt (bouton « Code », « Download
ZIP »), décompressez-le et ouvrez `docs/guide/index.html` dans votre navigateur. Une fois OverlayHub installé, le
livret est aussi à l'adresse `http://<serveur>/guide/`.

Version courte ci-dessous. Il faut un ordinateur toujours sur le même réseau que vMix, avec 8 Go de mémoire conseillés (4 Go au minimum sous Debian) et
20 Go d'espace libre. Comptez 5 à 15 minutes pour la première installation.

### Debian 12 ou 13

1. Installez Git et Docker en suivant la documentation officielle de Docker (« Install Docker Engine on Debian »),
   paquet `docker-compose-plugin` compris :

   ```bash
   sudo apt update && sudo apt install -y git curl ca-certificates
   ```

2. Autorisez votre compte à utiliser Docker, puis fermez la session et reconnectez-vous :

   ```bash
   sudo usermod -aG docker $USER
   ```

3. Téléchargez et installez OverlayHub :

   ```bash
   cd ~
   git clone https://github.com/sharin974/overlayhub-public.git overlayhub
   cd overlayhub
   ./scripts/install.sh
   ```

4. Notez l'adresse IP du serveur (`hostname -I`) et réservez-la dans votre box (« bail statique »).

### Windows 10 ou 11

1. Dans PowerShell ouvert en administrateur : `wsl --install`, puis redémarrez et créez votre compte Ubuntu.
2. Installez Docker Desktop (option WSL 2), puis dans ses réglages : Resources › WSL Integration › activez Ubuntu.
3. Dans le terminal **Ubuntu** (pas PowerShell) :

   ```bash
   sudo apt update && sudo apt install -y git
   cd ~
   git clone https://github.com/sharin974/overlayhub-public.git overlayhub
   cd overlayhub
   ./scripts/install.sh
   ```

4. Si le port 80 est déjà pris : `sed -i 's/^HTTP_PORT=.*/HTTP_PORT=8080/' .env` puis relancez
   `./scripts/install.sh`.
5. Adresse IP du PC : `ipconfig` dans PowerShell (ligne « Adresse IPv4 », hors « vEthernet (WSL) »). Autorisez
   Docker sur les réseaux privés si le pare-feu le demande.

### macOS

1. Installez Docker Desktop for Mac (puce Apple ou Intel) et lancez-le.
2. Dans le Terminal : `xcode-select --install` (installe Git), puis :

   ```bash
   cd ~
   git clone https://github.com/sharin974/overlayhub-public.git overlayhub
   cd overlayhub
   ./scripts/install.sh
   ```

3. Adresse IP du Mac : `ipconfig getifaddr en0` (Wi-Fi). Empêchez la mise en veille pendant l'émission.

> Les parcours Windows et macOS sont rédigés d'après la documentation de Docker et n'ont pas encore été validés
> sur une vraie machine.

### Premier démarrage

1. Ouvrez `http://<adresse IP>/` dans un navigateur (ajoutez `:8080` si vous avez changé de port).
2. Mot de passe créé à l'installation : `grep ADMIN_PASSWORD .env` dans le dossier `overlayhub`.
3. Connectez-vous avec l'identifiant `admin`, puis changez le mot de passe dans Mon compte.
4. Créez votre overlay avec « Nouvel overlay complet ».

Mise à jour, avec sauvegarde préalable : `./scripts/update.sh main`.

## Version solo ou version complète

Le même logiciel fait les deux ; le réglage `OVERLAYHUB_MODE` du fichier `.env` choisit.

| | Solo (par défaut) | Complète |
|---|---|---|
| Pour qui | Une personne, chez elle ou pour une petite émission | Une association, une équipe, une régie |
| Comptes | Un seul, créé à l'installation | Plusieurs comptes et des organisations |
| Projets | Un seul à la fois | Autant que nécessaire |
| Habillage, vMix, Stream Deck, téléphone | Oui | Oui |

Pour passer en version complète : `OVERLAYHUB_MODE=complet` dans `.env`, puis `docker compose up -d`.

## Licence

Copyright © 2026 sharin974.

OverlayHub est un logiciel libre, sous licence [GNU AGPL-3.0](LICENSE). Si vous le modifiez et le proposez à
d'autres, y compris comme service en ligne, vous devez leur donner accès à votre code source sous la même
licence.

Les polices embarquées gardent leur propre licence (OFL, voir `overlays/fonts/`).
