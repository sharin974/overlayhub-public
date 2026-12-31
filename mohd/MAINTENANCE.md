# Maintenir MOHD

Tout se fait à la main, avec un terminal. Chaque étape donne la commande à copier, le résultat attendu et quoi faire
si elle échoue. Remplacez ce qui est entre `<…>`, et `vX.Y.Z` par la version voulue.

Trois machines :

- le **NUC** (fabrique et publie, compte `sharin`) ;
- le **LXC** (serveur web `192.168.10.210`, qui sert `https://mohd.makeyourclutch.re/`) ;
- les **machines MOHD** installées.

La même notice est publiée sur le site (page « Maintenir ») : après une modification ici, reportez-la dans
`docs/mohd/maintenir.html` (les tests comparent les titres et les commandes).

## 1. Prérequis

Sur le NUC : Linux x86-64, Docker (compose v2, compte dans le groupe `docker`), `git`, `gpg`, `ssh`, `rsync`,
20 Go libres. La fabrication charge la machine : jamais pendant un événement.

### Le dépôt privé

Publiez depuis un clone séparé de l'installation en service.

```bash
git clone https://github.com/sharin974/overlayhub.git ~/overlayhub-mohd
cd ~/overlayhub-mohd && git switch dev
```

Attendu : le dossier `mohd/` est là. Si GitHub refuse : connectez le compte (`gh auth login`, ou une clé SSH).
Les commandes suivantes se lancent dans ce dossier, à jour (`git pull`).

### La clé de signature GPG (une seule fois)

```bash
mohd/cle-depot.sh creer
mkdir -p ~/mohd-cle-privee
mohd/cle-depot.sh exporter ~/mohd-cle-privee
```

Attendu : « Clé créée », puis la clé publique dans `mohd/paquets/mohd-base/mohd-depot.asc` et la clé privée dans
`~/mohd-cle-privee/mohd-depot-PRIVEE.asc`.

Rangez la clé privée sur le NAS, puis effacez le fichier exporté : `rm ~/mohd-cle-privee/mohd-depot-PRIVEE.asc`. La clé
reste dans le trousseau GnuPG du NUC, qui en a besoin pour publier. Elle ne va jamais dans Git, dans l'ISO ni sur le LXC.
Commitez la clé publique :

```bash
git add mohd/paquets/mohd-base/mohd-depot.asc
git commit -m "MOHD : clé publique du dépôt"
git push
```

Si « la clé existe déjà » : elle est déjà dans le trousseau, ne la recréez pas.

### Reprendre la clé sur une autre machine

Copiez `mohd-depot-PRIVEE.asc` depuis le NAS, puis :

```bash
gpg --import ~/mohd-depot-PRIVEE.asc
mohd/cle-depot.sh empreinte
rm ~/mohd-depot-PRIVEE.asc
```

Attendu : l'empreinte de la clé (40 caractères). Si « aucune clé » : le fichier importé n'est pas le bon.

La clé expire après 5 ans. Avant l'échéance (visible avec `gpg --list-keys`), prolongez-la, exportez-la à nouveau,
commitez la clé publique et publiez :

```bash
gpg --quick-set-expire "$(mohd/cle-depot.sh empreinte)" 5y
mohd/cle-depot.sh exporter ~/mohd-cle-privee
```

Puis, comme à la création : clé privée sur le NAS, clé publique commitée, publication avec `--depot-seul`.

### L'accès au LXC (`mohd-publie`)

Un utilisateur dédié, `mohd-publie`, qui ne peut écrire que dans le dossier du site, avec une clé ed25519 du NUC.
Sur une nouvelle machine de publication, ou un nouveau LXC, recréez-le.

1. Sur le NUC, créez la clé SSH et affichez sa partie publique :

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519_mohd_lxc
cat ~/.ssh/id_ed25519_mohd_lxc.pub
```

Attendu : une ligne `ssh-ed25519 AAAA…`. Si le fichier existe déjà, répondez `n` et gardez la clé en place.

2. Sur le LXC (Debian, en root), créez l'utilisateur et donnez-lui le dossier du site. Collez la ligne publique à la
place de `<ligne publique>` :

```bash
apt install -y rsync zstd
adduser --disabled-password --gecos "" mohd-publie
install -d -o mohd-publie -g mohd-publie -m 700 /home/mohd-publie/.ssh
echo "<ligne publique>" >> /home/mohd-publie/.ssh/authorized_keys
chown mohd-publie: /home/mohd-publie/.ssh/authorized_keys
chmod 600 /home/mohd-publie/.ssh/authorized_keys
mkdir -p /var/www/html/mohd
chown -R mohd-publie: /var/www/html/mohd
```

3. Sur le NUC, essayez (répondez `yes` à la question sur l'empreinte du LXC, demandée la première fois) :

```bash
ssh -i ~/.ssh/id_ed25519_mohd_lxc mohd-publie@192.168.10.210 true && echo OK
```

Attendu : `OK`. Sinon : vérifiez l'adresse du LXC et le contenu de `authorized_keys`.

Autre adresse, autre clé ou autre dossier : variables `MOHD_LXC`, `MOHD_LXC_CLE`, `MOHD_LXC_DOSSIER`. Autre trousseau
GPG : `MOHD_GNUPG`.

## 2. Publier OverlayHub

MOHD embarque une version **publiée** d'OverlayHub. Publiez-la d'abord, depuis le dépôt privé, tout commité.

Une seule fois, clonez le dépôt public à côté :

```bash
git clone https://github.com/sharin974/overlayhub-public.git ~/overlayhub-public
```

Puis, à chaque version :

```bash
cd ~/overlayhub-mohd && git pull
PUBLIC_REPO_DIR=~/overlayhub-public ./scripts/publier.sh X.Y.Z
```

Attendu : « Version X.Y.Z prête » ; rien n'est encore poussé. Vérifiez le contenu, puis :

```bash
git -C ~/overlayhub-public push --atomic origin main vX.Y.Z
```

Attendu : la branche `main` et le tag `vX.Y.Z` sont envoyés. Les machines MOHD en mise à jour automatique prendront
cette version à leur prochain démarrage.

Si le script refuse : son message dit pourquoi (modifications non commitées, tag existant, clone public modifié).
Corrigez et relancez ; rien n'a été poussé.

## 3. Publier MOHD

### Avant la première publication : la page Télécharger

La publication réécrit la ligne du serveur entre les marqueurs `miroir-serveur` de la page **du LXC**. Recopiez-y la
page à jour :

```bash
scp -i ~/.ssh/id_ed25519_mohd_lxc docs/mohd/telecharger.html mohd-publie@192.168.10.210:/var/www/html/mohd/
```

Pour recopier tout le site et le manuel (sans `--delete` : il effacerait le dépôt et les ISO) :

```bash
rsync -e "ssh -i ~/.ssh/id_ed25519_mohd_lxc" -rt --chmod=D755,F644 docs/mohd/ mohd-publie@192.168.10.210:/var/www/html/mohd/
rsync -e "ssh -i ~/.ssh/id_ed25519_mohd_lxc" -rt --chmod=D755,F644 docs/guide/ mohd-publie@192.168.10.210:/var/www/html/mohd/guide/
```

Attendu : aucune erreur. Si « Permission denied » : sur le LXC, `chown -R mohd-publie: /var/www/html/mohd`.

**Attention** : toute recopie de `docs/mohd/` (entière ou de `telecharger.html`) remet la ligne du serveur à
« à définir » jusqu'à la publication suivante.

### Publier une ISO et le dépôt

```bash
cd ~/overlayhub-mohd && git pull
mohd/publier-mohd.sh vX.Y.Z
```

Attendu, à la fin : « Dépôt publié » puis « ISO publiée », et la page
`https://mohd.makeyourclutch.re/telecharger.html` à jour avec le nom et la somme SHA-256. La fabrication est longue ;
l'ISO reste aussi dans `mohd/sortie/` (autre dossier : `--sortie <dossier>`).

Si ça échoue, le message `ERREUR :` dit où :

| Message | Quoi faire |
|---|---|
| clé privée MOHD absente du trousseau | section 1, reprendre la clé |
| connexion au LXC impossible | section 1, accès au LXC |
| marqueurs miroir-serveur absents | recopier `telecharger.html` (ci-dessus) |
| moins de 20 Go libres | faire de la place, ou `--sortie` sur un autre disque |
| le tag ne contient pas encore ce dont MOHD a besoin | publier une version plus récente (section 2) |

### Publier un correctif de composant (dépôt seul)

```bash
mohd/publier-mohd.sh vX.Y.Z --depot-seul
```

Attendu : « Dépôt publié ». Ni ISO ni page. OverlayHub se met à jour par `mohd-maj`, pas par le dépôt.
C'est quand même long : les images d'OverlayHub sont reconstruites.

### Le Drive de l'association (à la main)

La publication ne touche pas au Drive. Envoyez-y l'ISO et le fichier `.sha256` de `mohd/sortie/`, puis renseignez la
ligne « Drive de l'association » (lien, nom, somme) dans la page du LXC :

```bash
ssh -t -i ~/.ssh/id_ed25519_mohd_lxc mohd-publie@192.168.10.210 nano /var/www/html/mohd/telecharger.html
```

Attendu : la ligne apparaît sur la page Télécharger. Une recopie de `docs/mohd/` l'efface aussi : reportez-la dans
`docs/mohd/telecharger.html` si vous voulez la garder.

### Ménage du LXC

Les anciens paquets et les anciennes ISO s'accumulent. Cette commande garde les paquets cités par la base et les deux
dernières ISO (il faut `zstd` sur le LXC : `apt install zstd`, en root). Jamais pendant une publication. Elle **liste** d'abord, sans rien effacer :

```bash
ssh -i ~/.ssh/id_ed25519_mohd_lxc mohd-publie@192.168.10.210 'bash -s -- lister' <<'FIN'
set -euo pipefail
cd /var/www/html/mohd/depot/x86_64
cites="$(tar -xOf mohd.db --wildcards '*/desc' | grep -A1 -x '%FILENAME%' | grep '\.pkg\.tar\.zst$')"
for f in *.pkg.tar.zst; do
  grep -qxF -- "$f" <<< "$cites" && continue
  echo "$f"
  [[ "$1" != supprimer ]] || rm -f -- "$f" "$f.sig"
done
cd ../../iso
{ ls -t mohd-*.iso 2> /dev/null || true; } | tail -n +3 | while read -r f; do
  echo "$f"
  [[ "$1" != supprimer ]] || rm -f -- "$f" "$f.sha256"
done
FIN
```

Attendu : la liste des fichiers en trop (vide s'il n'y a rien). Relisez-la, puis relancez la même commande avec
`'bash -s -- supprimer'` à la place de `'bash -s -- lister'`. Si la base est illisible, la commande s'arrête sans rien
effacer.

## 4. Ajouter un composant

Un composant est un paquet `mohd-<nom>` du dépôt MOHD. Les machines installées le voient dans `sudo mohd-composants`,
marqué « Nouveau », sans réinstallation. À venir de cette façon, en Beta : QLC+ et VDO.Ninja.

### Copier le modèle

```bash
cp -r mohd/paquets/modele mohd/paquets/mohd-<nom>
mv mohd/paquets/mohd-<nom>/mohd-modele.install mohd/paquets/mohd-<nom>/mohd-<nom>.install
rm mohd/paquets/mohd-<nom>/LISEZMOI.md
```

Attendu : un dossier avec `PKGBUILD` et `mohd-<nom>.install`.

### Remplir les champs

Dans `PKGBUILD`, remplacez « modele » partout et remplissez :

| Champ | Contenu |
|---|---|
| `pkgname` | `mohd-<nom>` |
| `pkgdesc` | la ligne affichée dans le gestionnaire |
| `groups` | `mohd-composants` et un seul de `mohd-stable` ou `mohd-beta` |
| `depends` | les paquets nécessaires, plus `mohd-base` |
| `install` | `mohd-<nom>.install` (ou supprimer la ligne et le fichier) |
| `package()` | les fichiers posés sur la machine |

Ne modifiez jamais `pkgrel` : la fabrication le remplace par la date et l'heure.

Ajoutez `<nom>` (sans le préfixe `mohd-`) à la liste `NOMS` de `tests/scripts/mohd-paquets.test.mjs`. S'il écoute sur le réseau, ouvrez ses
ports dans `mohd/paquets/mohd-parefeu/mohd-parefeu`.

### Exemple complet : Syncthing

`mohd/paquets/mohd-syncthing/PKGBUILD` :

```bash
pkgname=mohd-syncthing
pkgver=1.0.0
pkgrel=1
pkgdesc="MOHD : Syncthing (synchronisation de dossiers entre machines)"
arch=('any')
groups=('mohd-composants' 'mohd-stable')
url='https://github.com/sharin974/overlayhub-public'
license=('AGPL-3.0-or-later')
depends=('syncthing' 'mohd-base')
install=mohd-syncthing.install

package() {
  install -Dm644 /dev/null "$pkgdir/etc/mohd/composants.d/syncthing"
}
```

`syncthing` vient des dépôts CachyOS : MOHD ne le recompile pas. Le fichier `mohd-syncthing.install` active le service
(`post_install`), l'arrête (`pre_remove`) et relance le pare-feu, qui ouvre les ports 22000 et 21027 tant que
`/etc/mohd/composants.d/syncthing` existe.

L'interface de Syncthing n'écoute que sur la machine (`127.0.0.1:8384`). Pour l'ouvrir depuis un autre poste, activez
d'abord SSH sur la machine MOHD (il ne l'est pas d'origine) :

```bash
sudo systemctl enable --now sshd
```

Puis sur l'autre poste, et laissez la commande ouverte :

```bash
ssh -L 8384:127.0.0.1:8384 <utilisateur>@<machine>.local
```

Attendu : `http://127.0.0.1:8384` affiche Syncthing sur ce poste ; protégez-le par un mot de passe. Si la connexion
est refusée : vérifiez le nom de la machine et `systemctl status sshd`.

### Essayer sur une machine de test

Sur une machine MOHD qui ne sert pas en direct. Copiez le dossier (par clé USB, ou par `scp` si SSH y est activé) :

```bash
scp -r mohd/paquets/mohd-<nom> <utilisateur>@<machine>.local:/tmp/
```

Puis sur cette machine :

```bash
sudo pacman -S --needed base-devel
cd /tmp/mohd-<nom> && makepkg -si
```

Attendu : le paquet se construit, s'installe, et le composant fonctionne. Il n'apparaît pas encore dans
`mohd-composants` (il n'est pas dans le dépôt). Essayez aussi le retrait :

```bash
sudo pacman -Rns mohd-<nom>
```

Si `makepkg` échoue : le message nomme le fichier ou la dépendance manquante. Corrigez, recopiez, relancez.

### Publier

Commitez et poussez, puis sur le NUC :

```bash
cd ~/overlayhub-mohd && git pull
mohd/publier-mohd.sh vX.Y.Z --depot-seul
```

Attendu : « Dépôt publié ». Sur une machine MOHD, `sudo mohd-composants` le propose avec « [Nouveau] ».

Pour le proposer aussi dans l'installateur à la prochaine ISO : ajoutez-le à
`mohd/calamares/modules/netinstall.yaml`, à la page `docs/mohd/composants.html` (un titre `<h2>` du même nom) et à la
liste des paquets de `tests/scripts/mohd-calamares.test.mjs`, puis lancez les tests (depuis la racine du dépôt, avec
Node) :

```bash
node --test tests/ui/*.test.mjs tests/scripts/*.test.mjs
```

Attendu : aucun échec.

## 5. Mettre à jour une machine

OverlayHub se met à jour seul au démarrage (`sudo mohd-maj off` avant un événement). Le système et les paquets MOHD
ne se mettent à jour qu'à la main, **jamais la veille d'un événement** :

```bash
sudo mohd-maj-systeme
```

Attendu : la question « Continuer ? », puis la mise à jour de tout le système. Redémarrez ensuite, hors direct.

Ajouter ou retirer des composants (menu à cocher) :

```bash
sudo mohd-composants
```

Sans menu : `mohd-composants liste`, `sudo mohd-composants installer mohd-<nom>`,
`sudo mohd-composants retirer mohd-<nom>`.

Si « dépôt MOHD jamais synchronisé » ou « injoignable » : section 7.

## 6. Revenir en arrière

### Un composant

Sur la machine, l'ancienne version est dans le cache de pacman :

```bash
ls /var/cache/pacman/pkg/mohd-<nom>-*
sudo pacman -U /var/cache/pacman/pkg/<ancien fichier .pkg.tar.zst>
```

Attendu : pacman annonce un retour à une version antérieure. La mise à jour suivante remettrait la version fautive :
corrigez à la source (`git revert <commit>`), gardez ou montez `pkgver` (pacman ne redescend jamais de version) et publiez avec `--depot-seul`. La nouvelle publication porte une date
plus récente et remplace la fautive partout. En attendant : `sudo pacman -Syu --ignore mohd-<nom>`.

Si le cache est vide (nettoyé, ou machine qui n'a jamais eu l'ancienne version) : publiez le correctif.

### Une ISO

Le ménage garde les deux dernières ISO sur le LXC. Listez-les :

```bash
ssh -i ~/.ssh/id_ed25519_mohd_lxc mohd-publie@192.168.10.210 ls -t /var/www/html/mohd/iso
```

Attendu : les noms, la plus récente en premier. Remettez le lien (`href`), le nom et la somme de l'ancienne (fichier `.sha256`) sur la
page Télécharger (commande `nano` de la section 3).

## 7. Dépannage

### Dépôt injoignable

La machine continue de fonctionner : seule la mise à jour attend. Vérifiez :

```bash
curl -I https://mohd.makeyourclutch.re/depot/x86_64/mohd.db
```

Attendu : `200`. Sinon : Internet sur la machine, puis le LXC (Apache démarré) et Nginx Proxy Manager. Si la base
manque sur le LXC : publiez à nouveau (section 3).

Tant que le dépôt MOHD ne répond pas, pacman refuse aussi de mettre à jour le reste du système. S'il faut le faire
malgré tout (hors direct), passez-vous de `[mohd]` le temps d'une commande :

```bash
sed '/^\[mohd\]$/,/^$/d' /etc/pacman.conf > /tmp/sans-mohd.conf && sudo pacman -Syu --config /tmp/sans-mohd.conf
```

Attendu : la mise à jour se déroule sans les paquets MOHD ; `/etc/pacman.conf` n'est pas modifié.

### Signature refusée

```bash
sudo pacman -Syy
```

Attendu : les listes sont retéléchargées sans erreur. Sinon, réimportez la clé livrée avec la machine :

```bash
sudo pacman-key --add /usr/share/mohd/mohd-depot.asc
sudo pacman-key --lsign-key "$(gpg --show-keys --with-colons /usr/share/mohd/mohd-depot.asc | awk -F: '$1 == "fpr" { print $10; exit }')"
```

Si l'erreur reste, la clé du dépôt a changé : voir ci-dessous.

### Clé privée perdue ou compromise

La restaurer depuis le NAS (section 1) suffit si elle est seulement perdue sur le NUC. Si elle est perdue pour de bon,
ou volée, il faut une nouvelle clé, et **chaque machine déjà installée doit l'importer à la main**.

1. Sur le NUC, supprimez l'ancienne si elle est encore dans le trousseau (`gpg` demande confirmation), puis créez la
nouvelle :

```bash
gpg --delete-secret-and-public-key "$(mohd/cle-depot.sh empreinte)"
mohd/cle-depot.sh creer
mohd/cle-depot.sh exporter ~/mohd-cle-privee
mohd/cle-depot.sh empreinte
```

2. Rangez la clé privée sur le NAS, commitez et poussez `mohd-depot.asc`, puis republiez (`mohd-base` part avec la
nouvelle clé) :

```bash
mohd/publier-mohd.sh vX.Y.Z --depot-seul
```

3. Sur chaque machine installée, copiez-y `mohd/paquets/mohd-base/mohd-depot.asc` (clé USB ou `scp`), vérifiez que
son empreinte est celle affichée par le NUC, puis :

```bash
gpg --show-keys mohd-depot.asc
sudo pacman-key --add mohd-depot.asc
sudo pacman-key --lsign-key <empreinte>
sudo pacman -Syy
sudo pacman -Syu
```

Attendu : plus d'erreur de signature, `mohd-base` mis à jour. Clé volée : retirez aussi l'ancienne de chaque machine
avec `sudo pacman-key --delete <ancienne empreinte>`.

4. L'ISO en ligne et celle du Drive portent l'ancienne clé : une nouvelle installation refuserait le dépôt. Publiez une ISO complète :

```bash
mohd/publier-mohd.sh vX.Y.Z
```

Attendu : « ISO publiée ». Puis retirez les anciennes ISO du LXC (toutes sauf la nouvelle, la première de la liste) :

```bash
ssh -i ~/.ssh/id_ed25519_mohd_lxc mohd-publie@192.168.10.210 ls -t /var/www/html/mohd/iso
ssh -i ~/.ssh/id_ed25519_mohd_lxc mohd-publie@192.168.10.210 rm /var/www/html/mohd/iso/<ancienne>.iso /var/www/html/mohd/iso/<ancienne>.iso.sha256
```

Retirez-les aussi du Drive, et mettez-y la nouvelle (section 3, « Le Drive de l'association »).
