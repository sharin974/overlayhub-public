#!/usr/bin/env bash
# Première installation sur le NUC : .env avec secrets aléatoires, dossiers de données, démarrage
set -euo pipefail
shopt -s inherit_errexit 2> /dev/null || true  # absent avant Bash 4.4 (macOS)
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib-env.sh
source scripts/lib-env.sh

completer_env
normaliser_env
verifier_secrets
charger_env
mkdir -p "${DATA_DIR:-./data}/media"
generer_dozzle_users

docker compose pull docker-proxy dozzle mediamtx
docker compose up -d --build
docker compose ps
# Version en service (update.sh s'en sert pour le retour arrière)
mkdir -p backups
git rev-parse --short HEAD > backups/version-en-service.txt

echo
echo "Secrets dans .env (chmod 600) : ADMIN_USER / ADMIN_PASSWORD (panel),"
echo "MTX_PUBLISH_USER / MTX_PUBLISH_PASS (caméras), DOZZLE_USER / DOZZLE_PASSWORD (Dozzle)."
