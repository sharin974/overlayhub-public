#!/usr/bin/env bash
# Sauvegarde de la base et des médias, à la main ou par cron, sans jamais arrêter l'api.
#   ./scripts/backup.sh
# Résultat dans backups/auto/<date>/ (BACKUP_KEEP gardées, 7 par défaut). Si BACKUP_DEST est réglé dans .env
# (dossier local ou monté, ou cible rsync « hôte:chemin »), backups/auto/ y est recopié en miroir
# (rsync --delete : ce dossier doit être réservé à cette copie). La copie n'a lieu que si ce dossier contient
# le fichier témoin .overlayhub-sauvegardes, à créer une fois à la main. Le fichier .env n'est pas sauvegardé.
# Code de sortie non nul en cas d'échec.
set -Eeuo pipefail
shopt -s inherit_errexit 2> /dev/null || true
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib-env.sh
source scripts/lib-env.sh
# shellcheck source=scripts/lib-backup.sh
source scripts/lib-backup.sh

erreur() {
  echo "ERREUR : $*" >&2
  exit 1
}

[[ $# -eq 0 ]] || erreur "usage : $0 (sans argument ; réglages BACKUP_DEST et BACKUP_KEEP dans .env)"
[[ -f .env ]] || erreur ".env absent : lancez d'abord ./scripts/install.sh"
charger_env
garder="${BACKUP_KEEP:-7}"
garder="${garder%$'\r'}"
# « 10# » : « 08 » ne doit pas être lu comme un nombre octal
if ! [[ "$garder" =~ ^[0-9]+$ ]] || ((10#$garder < 1)); then
  erreur "BACKUP_KEEP doit être un nombre entier d'au moins 1 (dans .env)."
fi
garder=$((10#$garder))
copie="${BACKUP_DEST:-}"
copie="${copie%$'\r'}"
docker ps -q > /dev/null || erreur "Docker ne répond pas : sauvegarde impossible."

dest="backups/auto/$(date +%F-%H%M%S)"
[[ ! -e "$dest" ]] || erreur "${dest} existe déjà : une autre sauvegarde vient d'être lancée."
# Une sauvegarde incomplète ne doit compter ni dans la rotation ni dans la copie
complete=0
nettoyer() { ((complete)) || rm -rf "${dest:?}"; }
trap nettoyer EXIT
sauvegarder "$dest" 0
[[ -f "${dest}/db.sqlite" ]] || erreur "aucune base à sauvegarder dans ${DATA} (vérifier DATA_DIR dans .env)."
complete=1
echo "Sauvegarde : ${dest}"

# Rotation : seuls les dossiers datés comptent ; leurs noms se trient dans l'ordre chronologique
# Celle qu'on vient de faire est mise à part : une horloge qui a reculé (NUC sans Internet) lui donnerait le nom
# le plus ancien
anciennes=()
for dossier in backups/auto/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]/; do
  [[ "$dossier" == "${dest}/" ]] || anciennes+=("$dossier")
done
for ((i = 0; i < ${#anciennes[@]} - (garder - 1); i++)); do
  rm -rf "${anciennes[i]:?}"
done

if [[ -n "$copie" ]]; then
  command -v rsync > /dev/null || erreur "rsync est absent : sauvegarde faite, mais pas copiée vers BACKUP_DEST."
  # « hôte: » seul désigne le dossier personnel distant : lui ajouter « / » viserait la racine
  [[ "$copie" == *[/:] ]] || copie="${copie}/"
  # Témoin : sans lui, --delete effacerait les fichiers d'un dossier mal désigné, et un NAS non monté ferait
  # remplir le disque local. Cible distante (« : » avant tout « / ») : vérifiée par rsync.
  temoin=.overlayhub-sauvegardes
  present=0
  reponse=""
  creer="touch \"${copie}${temoin}\""
  if [[ "${copie%%/*}" == *:* ]]; then
    # La sortie d'erreur est gardée : clé SSH refusée ou hôte injoignable ne sont pas un témoin absent
    if reponse="$(rsync --list-only "${copie}${temoin}" 2>&1 > /dev/null)"; then present=1; fi
    if [[ "$copie" == rsync://* || "$copie" == *::* ]]; then
      creer="le fichier ${temoin} dans le dossier de destination, sur le serveur rsync"
    else
      chemin="${copie#*:}"
      # « ~/ » : ssh part déjà du dossier personnel, et les apostrophes empêcheraient son expansion
      creer="ssh ${copie%%:*} \"touch '${chemin#\~/}${temoin}'\""
    fi
  else
    [[ ! -f "${copie}${temoin}" ]] || present=1
  fi
  ((present)) ||
    erreur "BACKUP_DEST ne contient pas le fichier témoin ${temoin} : copie annulée (créez-le avec ${creer}, après avoir vérifié que la destination est montée ou joignable). La sauvegarde reste dans ${dest}.${reponse:+ Réponse de rsync : ${reponse}}"
  # -H : garde les liens physiques (médias non dupliqués) ; témoin exclu pour que --delete ne l'efface pas
  rsync -a -H --delete --exclude="/${temoin}" backups/auto/ "$copie" ||
    erreur "la copie vers BACKUP_DEST a échoué (rsync) ; la sauvegarde reste dans ${dest}."
  echo "Copie : backups/auto/ recopié vers BACKUP_DEST."
fi
