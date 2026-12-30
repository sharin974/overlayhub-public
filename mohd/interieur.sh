#!/usr/bin/env bash
# Partie de fabriquer-iso.sh exécutée dans le conteneur archlinux (--privileged).
#   interieur.sh <nom de l'ISO>     /depot (lecture seule), /sortie, /travail/sources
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
trap 'rm -rf --one-file-system "$W"' EXIT
mkdir -p "$W/mohd" "$W/depot" "$W/build" "$W/out"
cp -r "$SRC/mohd/paquets" "$SRC/mohd/branding" "$W/mohd/"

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
chown "${PROPRIETAIRE:-0:0}" "$SORTIE/$NOM" "$SORTIE/$NOM.sha256"
