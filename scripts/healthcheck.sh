#!/usr/bin/env bash
# État d'OverlayHub pour une supervision externe ou cron : interroge /api/health à travers Nginx.
#   ./scripts/healthcheck.sh
# Code de sortie : 0 tout va bien (ok), 1 attention (warn), 2 en panne (down) ou serveur injoignable.
set -euo pipefail
cd "$(dirname "$0")/.." || exit 2
# shellcheck source=scripts/lib-env.sh
source scripts/lib-env.sh || exit 2

port=""
[[ ! -f .env ]] || port="$(valeur_env HTTP_PORT)"
port="${port##*:}"       # forme « interface:port » acceptée par Compose
port="${port//[^0-9]/}"  # guillemets ou espaces éventuels
url="http://127.0.0.1:${port:-80}/api/health"

command -v curl > /dev/null || { echo "ERREUR : curl est absent." >&2; exit 2; }
# --noproxy : un proxy réglé sur la machine ne doit pas détourner une adresse locale
if ! reponse="$(curl -fsS --max-time 5 --noproxy '*' "$url")"; then
  echo "ERREUR : OverlayHub est injoignable (${url})." >&2
  exit 2
fi
motif='"status"[[:space:]]*:[[:space:]]*"(ok|warn|down)"'
if [[ ! "$reponse" =~ $motif ]]; then
  echo "ERREUR : réponse inattendue de ${url} (version d'OverlayHub trop ancienne ?)." >&2
  exit 2
fi
case "${BASH_REMATCH[1]}" in
  ok) echo "OverlayHub : tout va bien (ok)." ;;
  warn) echo "OverlayHub : attention (warn), voir Administration › État du serveur."; exit 1 ;;
  down) echo "OverlayHub : en panne (down), voir Administration › État du serveur."; exit 2 ;;
esac
