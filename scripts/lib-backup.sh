#!/usr/bin/env bash
# Sauvegarde de la base et des médias, commune à update.sh et backup.sh (à sourcer depuis la racine du
# dépôt, après lib-env.sh et charger_env). Même exigence de portabilité : Bash 3.2 et outils BSD.

# Conteneur d'un service visé par ses étiquettes Compose (indépendant du fichier Compose de l'une ou l'autre
# version) ; vide s'il ne tourne pas ou n'existe pas
conteneur_service() {
  local service="$1" id
  id="$(docker ps -q --filter "label=com.docker.compose.project.working_dir=${PWD}" \
    --filter "label=com.docker.compose.service=${service}")" || return 1
  if [[ -z "$id" ]]; then
    id="$(docker ps -q --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:-overlayhub}" \
      --filter "label=com.docker.compose.service=${service}")" || return 1
  fi
  printf '%s' "${id%%$'\n'*}"
}

# Copie d'un fichier du dossier de données (droits root possibles : repli par un conteneur jetable)
copier_donnee() {
  local fichier="$1" dossier="$2"
  [[ -f "${DATA}/${fichier}" ]] || return 0
  cp "${DATA}/${fichier}" "${dossier}/${fichier}" 2> /dev/null ||
    docker_sh "$DATA" "cat '/d/${fichier}'" > "${dossier}/${fichier}"
}

# sauvegarder <dossier> <arret_autorise:0|1>
# Base copiée par l'api en service (ou directement si aucune api ne tourne) et médias, dans <dossier>.
# Copie à chaud impossible : avec 1, l'api est arrêtée le temps de la copie (mise à jour) ; avec 0, la
# sauvegarde échoue et l'api n'est jamais touchée (sauvegarde automatique, peut-être en plein direct).
# Renseigne DATA (dossier des données) et api_arretee (0|1) pour l'appelant.
# À appeler sans « if » ni « || » : sinon set -e ne s'appliquerait plus à l'intérieur.
sauvegarder() {
  local dossier="$1" arret_autorise="$2" api_id worker_id monte js_copie
  api_arretee=0
  api_id="$(conteneur_service api)"
  DATA="$(chemin_absolu "${DATA_DIR:-./data}")"
  if [[ -n "$api_id" ]]; then
    # Dossier réellement monté sur /data dans le conteneur en service
    monte="$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$api_id")"
    [[ -n "$monte" ]] && DATA="$monte"
  fi
  mkdir -p "$dossier"

  js_copie="const D=require('better-sqlite3');new D('/data/db.sqlite',{readonly:true,fileMustExist:true})"
  js_copie+=".backup('/data/.sauvegarde.sqlite').then(()=>process.exit(0),()=>process.exit(1))"
  if [[ -n "$api_id" ]] && docker exec "$api_id" node -e "$js_copie" 2> /dev/null; then
    # Copie cohérente faite par l'api en service (better-sqlite3 .backup), récupérée par docker cp
    docker cp "${api_id}:/data/.sauvegarde.sqlite" "${dossier}/db.sqlite"
    docker exec "$api_id" rm -f /data/.sauvegarde.sqlite || true
    echo "Base : copie cohérente faite par l'api en service."
  else
    if [[ -n "$api_id" ]]; then
      if [[ "$arret_autorise" != 1 ]]; then
        docker exec "$api_id" rm -f /data/.sauvegarde.sqlite 2> /dev/null || true
        echo "ERREUR : l'api en service n'a pas pu copier la base ; sauvegarde abandonnée (l'api n'est pas arrêtée)." >&2
        echo "         Voir : docker compose logs --tail 50 api, et la place libre (df -h)." >&2
        return 1
      fi
      echo "Base : l'api en service ne peut pas faire la copie ; arrêt de l'api le temps de la copie…"
      docker stop -t 20 "$api_id" > /dev/null
      # shellcheck disable=SC2034  # lu par update.sh
      api_arretee=1
      echo "Base : api arrêtée ($(docker inspect -f '{{.State.Status}}' "$api_id")), copie directe des fichiers."
    else
      echo "Base : aucune api en service, copie directe des fichiers."
    fi
    # Le worker de conversion garde la base ouverte et y écrit toutes les 5 s
    worker_id="$(conteneur_service ffmpeg-worker)"
    [[ -z "$worker_id" ]] || docker stop -t 20 "$worker_id" > /dev/null
    copier_donnee db.sqlite "$dossier"
    copier_donnee db.sqlite-wal "$dossier"
    copier_donnee db.sqlite-shm "$dossier"
    [[ -z "$worker_id" ]] || docker start "$worker_id" > /dev/null ||
      echo "ATTENTION : worker de conversion non relancé (« docker compose up -d »)." >&2
  fi
  [[ -f "${dossier}/db.sqlite" ]] || echo "Base : pas encore de base dans ${DATA} (rien à sauvegarder)."

  if [[ -d "${DATA}/media" ]]; then
    # Liens physiques : instantané sans place disque (les médias ne sont jamais modifiés, seulement ajoutés
    # ou supprimés) ; archive si impossible (autre disque, fichiers appartenant à root)
    if ! cp -al "${DATA}/media" "${dossier}/media" 2> /dev/null; then
      rm -rf "${dossier:?}/media"  # copie partielle
      tar -czf "${dossier}/media.tar.gz" -C "$DATA" media 2> /dev/null ||
        docker_sh "$DATA" 'tar -czf - -C /d media' > "${dossier}/media.tar.gz"
    fi
  fi
}
