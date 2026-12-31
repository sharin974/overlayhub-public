#!/usr/bin/env bash
# Partie de fabriquer-iso.sh exécutée dans le conteneur archlinux (--privileged).
#   interieur.sh <nom de l'ISO>     /depot (lecture seule), /sortie, /travail/sources
#   /gnupg (lecture seule) : trousseau de signature, sauf MOHD_SANS_SIGNATURE=1
#   MOHD_DEPOT_SEUL=1 : s'arrête après le dépôt signé, sans ISO
set -euo pipefail
shopt -s inherit_errexit

NOM="${1:?usage : interieur.sh <nom de l ISO>}"
SRC="${MOHD_SRC:-/depot}"
SORTIE="${MOHD_SORTIE:-/sortie}"
TRAVAIL="${MOHD_TRAVAIL:-/travail}"
ETC="${MOHD_SYSTEME:-/etc}"
W="$TRAVAIL/conteneur"
COMMIT="$(tr -d '\r\n' < "$SRC/mohd/CACHYOS_ISO_COMMIT")"
CLE=F3B607488DB35A47   # clé des paquets CachyOS (.github/workflows/build.yml du profil)

ASC="$SRC/mohd/paquets/mohd-base/mohd-depot.asc"
if [[ "${MOHD_SANS_SIGNATURE:-}" != 1 && ! -s "$ASC" ]]; then
  echo "ERREUR : clé de signature absente (${ASC}), voir mohd/cle-depot.sh" >&2
  exit 1
fi

# Miroirs en HTTPS seulement
https_seul() { sed -i '/^[[:space:]]*Server[[:space:]]*=[[:space:]]*http:/d' "$1"; }

# Outils et clé CachyOS (le profil tire ses paquets de leur dépôt)
https_seul "$ETC/pacman.d/mirrorlist"
pacman-key --init
pacman-key --populate archlinux
pacman-key --recv-keys "$CLE" --keyserver hkps://keyserver.ubuntu.com
pacman-key --lsign-key "$CLE"
sed -i '/^\[core\]$/i [cachyos]\nServer = https://mirror.cachyos.org/repo/$arch/$repo\n' "$ETC/pacman.conf"
grep -q '^\[cachyos\]$' "$ETC/pacman.conf" || { echo "ERREUR : dépôt CachyOS non ajouté à ${ETC}/pacman.conf" >&2; exit 1; }
pacman -Syu --noconfirm --needed archiso mkinitcpio-archiso base-devel git curl grub squashfs-tools cachyos-keyring

# Dossier de travail sur le volume de sortie (la place vérifiée), retiré même en cas d'échec : il est à root
G=""   # trousseau de signature temporaire, dans le conteneur
trap 'rm -rf --one-file-system "$W" ${G:+"$G"}' EXIT
mkdir -p "$W/mohd" "$W/depot" "$W/build" "$W/out"
cp -r "$SRC/mohd/paquets" "$SRC/mohd/branding" "$W/mohd/"
rm -rf "$W/mohd/paquets/modele"   # à copier pour créer un composant, jamais compilé
# Sans signature, la machine installée ne doit pas déclarer le dépôt en ligne : paquet sans clé
[[ "${MOHD_SANS_SIGNATURE:-}" != 1 ]] || : > "$W/mohd/paquets/mohd-base/mohd-depot.asc"

# Versions, sur la copie de travail seulement : sans numéro qui monte, pacman ne verrait jamais un correctif.
# pkgrel horodaté, commun à la fabrication ; mohd-overlayhub suit le tag (OverlayHub se met à jour par mohd-maj).
version="${NOM#mohd-*-}"
version="${version%.iso}"
version="${version#v}"
horodatage="$(date -u +%Y%m%d%H%M)"
for p in "$W"/mohd/paquets/*/; do
  if [[ "$p" == */mohd-overlayhub/ ]]; then
    sed -i -e "s/^pkgver=.*/pkgver=${version//-/.}/" -e 's/^pkgrel=.*/pkgrel=1/' "${p}PKGBUILD"
  else
    sed -i "s/^pkgrel=.*/pkgrel=$horodatage/" "${p}PKGBUILD"
  fi
done

# Paquets MOHD (makepkg refuse root ; -d : les dépendances sont résolues à l'installation)
useradd -m batisseur
chown -R batisseur "$W/mohd" "$W/depot" "$W/build"
for p in "$W"/mohd/paquets/*/; do
  (
    cd "$p"
    runuser -u batisseur -- env HOME=/home/batisseur PKGDEST="$W/depot" BUILDDIR="$W/build" \
      MOHD_SOURCES="$TRAVAIL/sources" makepkg -d --noconfirm
  )
done
repo-add "$W/depot/mohd.db.tar.zst" "$W"/depot/*.pkg.tar.zst
chmod -R a+rX "$W/depot"

# Dépôt à publier : copie signée. Celui de l'ISO reste sans signatures (le trousseau du live ignore notre clé).
if [[ "${MOHD_SANS_SIGNATURE:-}" != 1 ]]; then
  # /gnupg est en lecture seule : trousseau temporaire avec la seule clé privée utile
  G="$(mktemp -d)"
  gpg --homedir "$G" --batch --quiet --import "$ASC"
  cles="$(gpg --homedir "$G" --batch --with-colons --with-keygrip --list-keys)"
  FPR="$(awk -F: '$1 == "fpr" { print $10; exit }' <<< "$cles")"
  mkdir -p "$G/private-keys-v1.d" "$W/signe"
  for grp in $(awk -F: '$1 == "grp" { print $10 }' <<< "$cles"); do
    f="${MOHD_TROUSSEAU:-/gnupg}/private-keys-v1.d/$grp.key"
    [[ ! -f "$f" ]] || cp "$f" "$G/private-keys-v1.d/"
  done
  # Sans mohd-overlayhub (plusieurs Go) : OverlayHub se met à jour par mohd-maj, pas par le dépôt
  for p in "$W"/depot/*.pkg.tar.zst; do
    [[ "${p##*/}" == mohd-overlayhub-* ]] || cp "$p" "$W/signe/"
  done
  for p in "$W"/signe/*.pkg.tar.zst; do
    gpg --homedir "$G" --batch --local-user "$FPR" --detach-sign "$p"
  done
  GNUPGHOME="$G" repo-add --sign --key "$FPR" "$W/signe/mohd.db.tar.zst" "$W"/signe/*.pkg.tar.zst
  gpgconf --homedir "$G" --kill all || true
fi

# Dépôt signé vers la sortie, à la place du précédent
sortir_depot() {
  chmod -R a+rX "$W/signe"
  mkdir -p "$SORTIE/depot"
  rm -rf "$SORTIE/depot/x86_64"
  mv "$W/signe" "$SORTIE/depot/x86_64"
  chown -R "${PROPRIETAIRE:-0:0}" "$SORTIE/depot"
}
if [[ "${MOHD_DEPOT_SEUL:-}" == 1 ]]; then
  sortir_depot
  exit 0
fi

# Profil CachyOS au commit figé, surcharges MOHD
git clone --quiet https://github.com/CachyOS/CachyOS-Live-ISO.git "$W/iso"
git -C "$W/iso" checkout --quiet "$COMMIT"
bash "$SRC/mohd/profil/appliquer.sh" "$W/iso/archiso" "$W/depot"

# prepare_profile de buildiso.sh, sans son renommage « cachyos-… » (leurs scripts ne supportent pas set -u)
(
  set +u
  shopt -u inherit_errexit   # sinon modify_mkarchiso se croit déjà appliqué (grep en échec dans « $(…) »)
  src_dir="$W/iso"
  # shellcheck disable=SC1091
  source "$src_dir/util-msg.sh"
  import "$src_dir/util.sh"
  import "$src_dir/util-iso.sh"
  profile=desktop
  prepare_profile desktop
  modify_mkarchiso
)
echo "MOHD, basée sur CachyOS." > "$W/iso/archiso/airootfs/etc/motd"   # prepare_profile y met celui de CachyOS
miroirs="$W/iso/archiso/airootfs/etc/pacman.d/cachyos-mirrorlist"
https_seul "$miroirs"
grep -q '^Server = https://' "$miroirs" || { echo "ERREUR : liste des miroirs CachyOS non téléchargée" >&2; exit 1; }

mkarchiso -v -w "$W/work" -o "$W/out" "$W/iso/archiso"

mv "$W"/out/*.iso "$SORTIE/$NOM"
(cd "$SORTIE" && sha256sum "$NOM" > "$NOM.sha256")
[[ ! -d "$W/signe" ]] || sortir_depot
chown "${PROPRIETAIRE:-0:0}" "$SORTIE/$NOM" "$SORTIE/$NOM.sha256"
