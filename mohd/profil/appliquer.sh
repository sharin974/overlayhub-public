#!/usr/bin/env bash
# Surcharges MOHD sur une copie neuve du profil CachyOS-Live-ISO (mohd/CACHYOS_ISO_COMMIT), avant mkarchiso.
#   appliquer.sh <dossier archiso de la copie> <dépôt MOHD construit (mohd.db et paquets)>
# Le chemin du dépôt est écrit dans pacman.conf : le donner tel que mkarchiso le verra (dans le conteneur).
set -euo pipefail
shopt -s inherit_errexit

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOHD="$(dirname "$ICI")"
A="${1:?usage : appliquer.sh <archiso> <depot>}"
DEPOT="$(cd "${2:?usage : appliquer.sh <archiso> <depot>}" && pwd)"

echec() { echo "ERREUR : $*" >&2; exit 1; }
# Remplacement qui échoue si le profil ne contient plus le motif attendu
remplacer() {
  local motif="$1" script="$2" f
  shift 2
  for f; do
    grep -q "$motif" "$f" || echec "« ${motif} » introuvable dans ${f} (profil modifié ?)"
    sed -i "$script" "$f"
  done
}

[[ -f "$A/profiledef.sh" && -f "$A/packages_desktop.x86_64" ]] || echec "${A} n'est pas un profil archiso de CachyOS"
[[ ! -e "$A/airootfs/usr/share/mohd" ]] || echec "surcharges déjà appliquées : repartir d'une copie neuve du profil"
compgen -G "$DEPOT/mohd.db*" > /dev/null || echec "base mohd.db absente de ${DEPOT}"

cp -r "$ICI/airootfs/." "$A/airootfs/"
mkdir -p "$A/airootfs/usr/share/mohd/calamares" "$A/airootfs/opt/mohd-repo"
cp -r "$MOHD/calamares/." "$A/airootfs/usr/share/mohd/calamares/"
cp -r "$DEPOT/." "$A/airootfs/opt/mohd-repo/"

# Paquets du live
while read -r p; do [[ -z "$p" ]] || sed -i "/^${p}\$/d" "$A/packages_desktop.x86_64"; done < "$ICI/paquets-retires.x86_64"
[[ -z "$(tail -c1 "$A/packages_desktop.x86_64")" ]] || echo >> "$A/packages_desktop.x86_64"
cat "$ICI/paquets-ajoutes.x86_64" >> "$A/packages_desktop.x86_64"

# [mohd] avant le premier dépôt
awk -v depot="$DEPOT" '!fait && /^\[/ && !/^\[options\]/ { print "[mohd]\nSigLevel = Optional TrustAll\nServer = file://" depot "\n"; fait = 1 } { print }' \
  "$A/pacman.conf" > "$A/pacman.conf.mohd"
mv "$A/pacman.conf.mohd" "$A/pacman.conf"

# Pas de SSH dans la session d'essai
rm -f "$A/airootfs/etc/systemd/system/multi-user.target.wants/sshd.service"

# Configuration MOHD posée après la réinstallation de cachyos-calamares
# shellcheck disable=SC2016
remplacer 'settings_${mode}.conf' '/settings_\${mode}\.conf/a\    sudo cp -r /usr/share/mohd/calamares/. /etc/calamares/' \
  "$A/airootfs/usr/local/bin/calamares-online.sh"

# Chargeurs du live : espace d'écriture, titres, thème
CFG=("$A/grub/grub.cfg" "$A/grub/loopback.cfg" "$A/syslinux/archiso_sys-linux.cfg")
remplacer 'cow_spacesize=' 's/cow_spacesize=[0-9]*[GM]/cow_spacesize=16G/g' "${CFG[@]}"
sed -i 's/CachyOS/MOHD/g' "${CFG[@]}" "$A/syslinux/archiso_head.cfg"
remplacer 'MENU BACKGROUND' '/^MENU BACKGROUND/d' "$A/syslinux/archiso_head.cfg"
rm -f "$A/syslinux/"splash*.png "$A/grub/splash.png"
mkdir -p "$A/grub/themes/mohd"
cp "$MOHD/branding/grub/theme.txt" "$MOHD/branding/logo-myc.png" "$A/grub/themes/mohd/"
mv "$A/grub/themes/mohd/logo-myc.png" "$A/grub/themes/mohd/logo.png"
# shellcheck disable=SC2016
remplacer '^timeout_style=' '/^timeout_style=/a\insmod png\nset theme="${prefix}/themes/mohd/theme.txt"\nexport theme' "$A/grub/grub.cfg"

# Nom du live (os-release : hook de mohd-base, les hooks CachyOS le réécrivent pendant la construction)
echo mohd > "$A/airootfs/etc/hostname"
cat >> "$A/profiledef.sh" << 'FIN'

# MOHD (iso_name gardé : buildiso.sh renomme le fichier « cachyos-… »)
iso_publisher="MOHD"
iso_application="MOHD Live (basée sur CachyOS)"
file_permissions+=(["/etc/skel/Desktop/mohd-installer.desktop"]="0:0:755")
FIN
echo "Surcharges MOHD appliquées à ${A}."
