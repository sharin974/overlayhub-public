#!/usr/bin/env bash
# Clé de signature du dépôt MOHD, dans le trousseau GnuPG de l'utilisateur courant (GNUPGHOME ou ~/.gnupg).
#   mohd/cle-depot.sh creer               créer la clé (une seule fois)
#   mohd/cle-depot.sh exporter <dossier>  clé publique dans le paquet mohd-base, clé privée dans <dossier>
#   mohd/cle-depot.sh empreinte           afficher l'empreinte
set -euo pipefail
shopt -s inherit_errexit

NOM="MOHD (Make Your Clutch)"
ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echec() { echo "ERREUR : $*" >&2; exit 1; }
usage() { echo "usage : cle-depot.sh creer|exporter <dossier>|empreinte" >&2; exit 2; }
# Empreinte de la clé privée MOHD, vide s'il n'y en a pas
empreinte() {
  { gpg --batch --with-colons --list-secret-keys "=$NOM" 2> /dev/null || true; } |
    awk -F: '$1 == "fpr" { print $10; exit }'
}

case "${1:-}" in
  creer)
    [[ -z "$(empreinte)" ]] || echec "la clé « ${NOM} » existe déjà ($(empreinte))."
    # Sans phrase de passe : la publication se fait sans saisie
    gpg --batch --pinentry-mode loopback --passphrase '' --quick-generate-key "$NOM" ed25519 sign 5y
    echo "Clé créée : $(empreinte). Sauvegardez-la : cle-depot.sh exporter <dossier>."
    ;;
  exporter)
    dossier="${2:-}"
    [[ -n "$dossier" ]] || usage
    [[ -d "$dossier" ]] || echec "dossier introuvable : ${dossier}"
    command -v git > /dev/null || echec "git introuvable : impossible de vérifier que le dossier est hors d'un dépôt."
    ! git -C "$dossier" rev-parse > /dev/null 2>&1 ||
      echec "${dossier} est dans un dépôt Git : la clé privée n'y va jamais. Choisissez un autre dossier."
    fpr="$(empreinte)"
    [[ -n "$fpr" ]] || echec "aucune clé « ${NOM} » : lancez d'abord cle-depot.sh creer."
    privee="$dossier/mohd-depot-PRIVEE.asc" publique="$ICI/paquets/mohd-base/mohd-depot.asc"
    (
      umask 077
      rm -f "$privee"
      gpg --batch --armor --export-secret-keys "$fpr" > "$privee"
    )
    chmod 600 "$privee"
    gpg --batch --armor --export "$fpr" > "$publique.nouvelle"
    chmod 644 "$publique.nouvelle"
    mv "$publique.nouvelle" "$publique"
    echo "Clé publique : ${publique} (à commiter)."
    echo "Clé PRIVÉE : ${privee} — à ranger sur le NAS, jamais dans Git, puis à effacer d'ici."
    ;;
  empreinte)
    fpr="$(empreinte)"
    [[ -n "$fpr" ]] || echec "aucune clé « ${NOM} » dans ce trousseau."
    echo "$fpr"
    ;;
  *) usage ;;
esac
