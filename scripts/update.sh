#!/usr/bin/env bash
# Mise à jour du NUC vers une version EXPLICITE (tag conseillé avant un événement, ou branche).
#   ./scripts/update.sh v2026.12.1                    # tag
#   ./scripts/update.sh main                          # tête de la branche main
#   ./scripts/update.sh main --depuis 1a2b3c4         # en précisant la version actuellement en service
# Étapes : version visée récupérée -> .env complété et secrets vérifiés -> sauvegarde (base + médias)
# -> passage à la version -> reconstruction -> attente du healthcheck de l'api -> nettoyage des
# anciennes images seulement si tout va bien -> liste de ce qu'il reste à faire à la main.
# Première mise à jour depuis une version d'avant décembre 2026 : voir le README.
#
# CONTRAT MOHD : mohd-maj (mohd-base, jamais mis à jour) lance « bash scripts/update.sh <tag> » (argument
# unique, sans option) et lit backups/version-en-service.txt (hash du commit). Ne pas renommer ni déplacer.
set -Eeuo pipefail
# Une commande qui échoue dans $(…) arrête aussi le script (absent avant Bash 4.4, donc sur macOS :
# dans une fonction appelée par $(…), prévoir un « || return 1 »)
shopt -s inherit_errexit 2> /dev/null || true
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib-env.sh
source scripts/lib-env.sh
# shellcheck source=scripts/lib-backup.sh
source scripts/lib-backup.sh

GARDER=10                                  # nombre de sauvegardes conservées dans backups/
FICHIER_VERSION=backups/version-en-service.txt  # écrit après chaque mise à jour réussie

usage() {
  echo "Usage : $0 <tag|branche> [--depuis <commit en service>]" >&2
  echo "  ex. $0 v2026.12.1    ou    $0 main --depuis 1a2b3c4" >&2
  echo "Derniers tags :" >&2
  git tag --sort=-creatordate | head -5 >&2 || true
  exit 1
}

ref=""
depuis=""
while (($#)); do
  case "$1" in
    --depuis) [[ $# -ge 2 ]] || usage; depuis="$2"; shift 2 ;;
    --depuis=*) depuis="${1#--depuis=}"; shift ;;
    -h | --help) usage ;;
    -*) echo "Option inconnue : $1" >&2; usage ;;
    *) [[ -z "$ref" ]] || usage; ref="$1"; shift ;;
  esac
done
[[ -n "$ref" ]] || usage

# ---------- 1. Version visée (rien ne change encore dans le dossier) ----------
git fetch --tags --prune origin
if git show-ref --verify --quiet "refs/tags/${ref}"; then
  cible="refs/tags/${ref}"
elif git show-ref --verify --quiet "refs/remotes/origin/${ref}"; then
  cible="refs/remotes/origin/${ref}"
else
  echo "ERREUR : « ${ref} » n'est ni un tag ni une branche de origin." >&2
  exit 1
fi

# Dossier propre. Seule exception : scripts/ déjà pris dans la version visée (première mise à jour,
# « git checkout origin/<branche> -- scripts/ », voir le README)
if [[ -n "$(git status --porcelain --untracked-files=no -- . ':(exclude)scripts')" ]]; then
  echo "ERREUR : modifications locales non commitées, mise à jour annulée (git status)." >&2
  exit 1
fi
scripts_avance=0
if ! git diff --quiet HEAD -- scripts/ || ! git diff --cached --quiet HEAD -- scripts/ ||
  [[ -n "$(git ls-files --others --exclude-standard -- scripts/)" ]]; then
  if git diff --quiet "$cible" -- scripts/; then
    scripts_avance=1
  else
    echo "ERREUR : scripts/ modifié localement et différent de « ${ref} » (git status)." >&2
    exit 1
  fi
fi

# Version actuellement EN SERVICE (pour le retour arrière) : --depuis, sinon celle notée par la
# dernière mise à jour réussie, sinon le commit du dépôt (avec un avertissement)
if [[ -n "$depuis" ]]; then
  if ! precedent="$(git rev-parse --verify --quiet --short "${depuis}^{commit}")"; then
    echo "ERREUR : --depuis « ${depuis} » n'est pas un commit connu (git log --oneline)." >&2
    exit 1
  fi
elif [[ -s "$FICHIER_VERSION" ]]; then
  precedent="$(< "$FICHIER_VERSION")"
  precedent="${precedent%%[[:space:]]*}"
else
  precedent="$(git rev-parse --short HEAD)"
  echo
  echo "ATTENTION : version en service inconnue (première mise à jour avec ce script)."
  echo "  On suppose que c'est le commit actuel du dépôt : ${precedent}."
  echo "  Si « git pull » a été fait depuis le dernier démarrage, c'est FAUX : arrêtez (Ctrl+C) et"
  echo "  relancez avec --depuis <commit> (derniers mouvements du dépôt ci-dessous)."
  git reflog -5 --date=iso || true
  echo "  Suite dans 10 secondes…"
  sleep 10
fi

# ---------- 2. Configuration (avant la sauvegarde et avant de changer de version) ----------
# Réglages apparus dans la version visée (lus dans son .env.example sans changer de version)
exemple_cible="$(mktemp)"
trap 'rm -f "$exemple_cible"' EXIT
git show "${cible}:.env.example" > "$exemple_cible"
completer_env "$exemple_cible"
normaliser_env
verifier_secrets
charger_env
ajouts=()
for cle in ${AJOUTS[@]+"${AJOUTS[@]}"}; do ajouts+=("$cle"); done

# ---------- 3. Sauvegarde ----------
stamp="$(date +%F-%H%M%S)"
dest="backups/${stamp}"
mkdir -p "$dest"
echo "$precedent" > "${dest}/version-precedente.txt"
# Base et médias (lib-backup.sh) ; 1 : api arrêtée le temps de la copie si elle ne peut pas la faire
sauvegarder "$dest" 1
echo "Sauvegarde : ${dest}"
# Noms de dossiers maîtrisés (dates) : ls suffit. backups/auto/ (backup.sh) a sa propre rotation
# shellcheck disable=SC2010,SC2012
ls -1dt backups/*/ 2> /dev/null | grep -v '^backups/auto/$' | tail -n +$((GARDER + 1)) |
  while IFS= read -r ancienne; do rm -rf "$ancienne"; done || true

# ---------- 4. Passage à la version demandée ----------
retour_arriere() {
  {
    echo
    echo "Pour revenir à la version précédente (${precedent}) :"
    echo "  cd ${PWD} && git checkout ${precedent} && docker compose up -d --build --remove-orphans"
    if [[ -f "${dest}/db.sqlite" ]]; then
      echo "Si l'ancienne version refuse la base, remettre celle d'avant la mise à jour (${dest}/db.sqlite) :"
      echo "  docker compose stop && docker run --rm --user 0:0 --entrypoint sh -v '${DATA}:/d' -v '${PWD}/${dest}:/b:ro' \\"
      echo "    busybox:stable -c 'cp /b/db.sqlite /d/db.sqlite && rm -f /d/db.sqlite-wal /d/db.sqlite-shm' && docker compose up -d"
    fi
    if ((api_arretee)); then
      echo "L'api a été arrêtée pour la sauvegarde : « docker compose up -d » la relance."
    fi
  } >&2
}
echec() {
  ((BASH_SUBSHELL == 0)) || return 0  # piège hérité par un $(…) : seul le script principal affiche
  echo >&2
  echo "ÉCHEC (ligne $1) : $2" >&2
  retour_arriere
}
trap 'echec "$LINENO" "$BASH_COMMAND"' ERR

if ((scripts_avance)); then
  # Copie anticipée de scripts/ (README) : dossier remis au propre, la version visée la remplace aussitôt
  git reset --quiet HEAD -- scripts/
  git checkout --quiet -- scripts/
  git clean -fq -- scripts/
fi
if [[ "$cible" == refs/tags/* ]]; then
  git checkout --quiet --detach "$cible"
else
  git checkout --quiet "$ref" 2> /dev/null || git checkout --quiet -b "$ref" "origin/${ref}"
  git merge --quiet --ff-only "origin/${ref}"
fi
echo "Version : ${ref} ($(git rev-parse --short HEAD)), précédente : ${precedent}"

# Fonctions de la nouvelle version (AJOUTS conservé : il sert à la liste finale)
# shellcheck source=scripts/lib-env.sh
source scripts/lib-env.sh
# Relancé : complète ce que l'ancienne bibliothèque ne savait pas générer (AI_SECRET), puis recharge
# .env (les valeurs déjà exportées, vides, primeraient sur le fichier pour Compose)
completer_env
normaliser_env
charger_env
for cle in ${ajouts[@]+"${ajouts[@]}"}; do AJOUTS+=("$cle"); done

# ---------- 5. Reconstruction ----------
mkdir -p "${DATA}/media" 2> /dev/null || docker_sh "$DATA" 'mkdir -p /d/media'
generer_dozzle_users
docker compose pull docker-proxy dozzle mediamtx
docker compose build --pull
docker compose up -d --remove-orphans

# ---------- 6. Vérification avant nettoyage ----------
etat=""
for _ in $(seq 1 30); do
  etat="$(docker inspect --format '{{.State.Health.Status}}' "$(docker compose ps -q api)" 2> /dev/null || true)"
  [[ "$etat" == "healthy" ]] && break
  sleep 3
done
docker compose ps
trap - ERR
if [[ "$etat" != "healthy" ]]; then
  echo >&2
  echo "ATTENTION : l'api n'est pas en bonne santé (${etat:-inconnue}). Anciennes images conservées." >&2
  echo "  Journaux : docker compose logs --tail 50 api" >&2
  retour_arriere
  exit 1
fi
git rev-parse --short HEAD > "$FICHIER_VERSION"
docker image prune -f > /dev/null
echo "Mise à jour terminée."

# ---------- 7. À refaire à la main (nouveaux réglages ajoutés à .env par cette mise à jour) ----------
a_refaire() {
  local n=0
  if vient_d_etre_ajoute MTX_PUBLISH_PASS || vient_d_etre_ajoute MTX_PUBLISH_USER; then
    n=$((n + 1))
    echo "${n}. Caméras : l'envoi exige maintenant un identifiant et un mot de passe. Dans chaque Osmo (appli Mimo)"
    echo "   et OBS, recopier l'adresse complète donnée par le panel (onglet Flux, bouton « Copier »)."
    echo "   Noms de flux acceptés : cam1…cam99, live/osmo1…live/osmo99, live/cam1…live/cam99."
  fi
  if vient_d_etre_ajoute MTX_READ_IPS; then
    n=$((n + 1))
    echo "${n}. vMix : lecture des flux sans mot de passe seulement depuis ${MTX_READ_IPS:-?} (MTX_READ_IPS dans .env)."
  fi
  # Passage aux comptes et projets : reconnu aux réglages apparus avec lui
  if vient_d_etre_ajoute ADMIN_USER || vient_d_etre_ajoute TRUST_PROXY; then
    n=$((n + 1))
    echo "${n}. vMix : les anciennes adresses /o/<page> n'affichent plus rien. Repointer chaque input sur"
    echo "   /o/<clé>/<page>, à copier depuis le panel (projet ouvert, onglet Sorties)."
    n=$((n + 1))
    echo "${n}. Companion : les anciens boutons ne marchent plus. Remplacer chaque adresse par /api/control/<clé>/…"
    echo "   en « Generic HTTP » POST (clé de contrôle du projet, onglet Pilotage)."
    n=$((n + 1))
    echo "${n}. Panel : connexion par identifiant « ${ADMIN_USER:-admin} » (ADMIN_USER) avec le mot de passe ADMIN_PASSWORD :"
    echo "   grep ADMIN_PASSWORD .env"
  fi
  if [[ "${CONTROL_ALLOW_GET:-false}" == "true" ]]; then
    n=$((n + 1))
    echo "${n}. Companion : CONTROL_ALLOW_GET=true dans .env. Une fois les boutons en POST, le mettre à false."
  fi
  if vient_d_etre_ajoute DOZZLE_PASSWORD || vient_d_etre_ajoute DOZZLE_USER; then
    n=$((n + 1))
    echo "${n}. Dozzle (port ${DOZZLE_PORT:-8888}) : connexion obligatoire, identifiant « ${DOZZLE_USER:-admin} »,"
    echo "   mot de passe : grep DOZZLE_PASSWORD .env"
  fi
  if ((n)); then
    echo
    echo "Noté aussi dans ${dest}/a-refaire.txt"
  fi
}
liste="$(a_refaire)"
if [[ -n "$liste" ]]; then
  {
    echo
    echo "================ À refaire avant l'événement ================"
    echo "$liste"
  } | tee "${dest}/a-refaire.txt"
fi
