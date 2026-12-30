#!/usr/bin/env bash
# Fabrique l'ISO MOHD sur une machine Linux x86_64 avec Docker (compose v2) et git.
#   mohd/fabriquer-iso.sh <tag OverlayHub> [--sortie DOSSIER]     (défaut : mohd/sortie/)
# Produit mohd-<date>-<tag>.iso et .sha256. MOHD_DEPOT : dépôt Git d'OverlayHub (https seulement).
set -euo pipefail
shopt -s inherit_errexit
umask 022   # ce qui entre dans l'ISO doit rester lisible

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RACINE="$(dirname "$ICI")"
DEPOT="${MOHD_DEPOT:-https://github.com/sharin974/overlayhub-public.git}"

echec() { echo "ERREUR : $*" >&2; exit 1; }
usage() { echo "usage : fabriquer-iso.sh <tag OverlayHub> [--sortie DOSSIER]" >&2; exit 2; }

TAG="" SORTIE="$ICI/sortie"
while (($#)); do
  case "$1" in
    --sortie) [[ -n "${2:-}" ]] || usage; SORTIE="$2"; shift 2 ;;
    -*) usage ;;
    *) [[ -z "$TAG" ]] || usage; TAG="$1"; shift ;;
  esac
done
[[ "$TAG" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || usage   # sert aussi de nom de fichier

[[ "$(uname -s)" == Linux ]] || echec "l'ISO se fabrique sous Linux seulement (pas sous Windows ni macOS)."
[[ "$(uname -m)" == x86_64 ]] || echec "machine x86_64 requise (les images embarquées doivent l'être)."
docker info > /dev/null 2>&1 || echec "Docker introuvable ou inaccessible (service démarré ? utilisateur dans le groupe docker ?)."
[[ "$DEPOT" == https://* ]] || echec "MOHD_DEPOT doit commencer par https://."
# L'adresse est copiée dans .git/config de l'ISO publiée (jamais affichée ici)
[[ ! "$DEPOT" =~ ^https://[^/?#]*@ ]] ||
  echec "MOHD_DEPOT contient un identifiant (utilisateur@ ou utilisateur:motdepasse@) : il serait copié dans l'ISO. Donnez une adresse publique."
mkdir -p "$SORTIE"
SORTIE="$(cd "$SORTIE" && pwd)"
libre="$(df -Pk "$SORTIE" | awk 'NR == 2 { print $4 }')"
((libre >= 20 * 1024 * 1024)) || echec "moins de 20 Go libres dans ${SORTIE} ($((libre / 1024 / 1024)) Go) : voir --sortie."

NOM="mohd-$(date +%Y.%m.%d)-${TAG}.iso"
TRAVAIL="$(mktemp -d "$SORTIE/.travail.XXXXXX")"
trap 'rm -rf "$TRAVAIL" || echo "ATTENTION : à supprimer à la main : ${TRAVAIL}" >&2' EXIT
chmod 755 "$TRAVAIL"   # lu par l'utilisateur de makepkg dans le conteneur
mkdir -p "$TRAVAIL/sources/images"

# OverlayHub : clone (pas « git archive » : scripts/update.sh exige un dépôt git sur la machine installée)
git clone --depth 1 --branch "$TAG" "$DEPOT" "$TRAVAIL/clone"
grep -q '^OVERLAYHUB_LIVE=' "$TRAVAIL/clone/.env.example" ||
  echec "le tag ${TAG} ne contient pas encore ce dont MOHD a besoin : publiez une version plus récente."
tar -C "$TRAVAIL/clone" -cf "$TRAVAIL/sources/overlayhub.tar" .

# Images : construites ou tirées avec les versions et les noms de .env.example (ceux du premier démarrage)
(
  cd "$TRAVAIL/clone"
  compose=(docker compose -p overlayhub --env-file .env.example --profile companion --profile ontime)
  images="$("${compose[@]}" config --images | sort -u)"
  [[ -n "$images" ]] || echec "aucune image dans docker-compose.yml."
  # build et pull déplacent les tags : un OverlayHub en service sur cette machine les reprendrait au prochain
  # « up -d », sans sauvegarde. Chaque image déjà là retrouve son tag, même en cas d'échec.
  avant=()
  while read -r image; do
    if id="$(docker image inspect -f '{{.Id}}' "$image" 2> /dev/null)"; then avant+=("$id $image"); fi
  done <<< "$images"
  restaurer() {
    local a
    for a in ${avant[@]+"${avant[@]}"}; do
      docker tag "${a%% *}" "${a#* }" || echo "ATTENTION : à remettre à la main : docker tag ${a}" >&2
    done
  }
  trap restaurer EXIT
  "${compose[@]}" build --pull
  "${compose[@]}" pull --ignore-buildable
  # Une archive par image : mohd-demarrage les charge une à une
  while read -r image; do
    docker save -o "$TRAVAIL/sources/images/${image//[\/:]/_}.tar" "$image"
  done <<< "$images"
)
chmod -R a+rX "$TRAVAIL/sources"   # docker save crée des fichiers 0600

docker run --rm --privileged \
  -v "$RACINE:/depot:ro" -v "$SORTIE:/sortie" -v "$TRAVAIL:/travail" \
  -e "PROPRIETAIRE=$(id -u):$(id -g)" \
  archlinux:latest bash /depot/mohd/interieur.sh "$NOM"

echo "ISO : ${SORTIE}/${NOM} (et .sha256)"
