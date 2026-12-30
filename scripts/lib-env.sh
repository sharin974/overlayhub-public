#!/usr/bin/env bash
# Fonctions communes à install.sh et update.sh (à sourcer depuis la racine du dépôt)
# Debian, WSL2 et macOS : rester compatible Bash 3.2 et outils BSD (tests/scripts/).
#
# CONTRAT MOHD : mohd-base (jamais mis à jour sur les machines installées) source ce fichier dans la version
# d'OverlayHub en service. Ne pas renommer ni changer les arguments de (tests/scripts/mohd-contrat.test.mjs) :
#   completer_env <exemple>   modifier_env <script sed>   valeur_env <CLÉ>   chemin_absolu <chemin>
#   normaliser_env   verifier_secrets   charger_env   generer_dozzle_users

# Secrets générés automatiquement (jamais la valeur d'exemple du dépôt)
SECRETS=(ADMIN_PASSWORD MTX_PUBLISH_PASS DOZZLE_PASSWORD)

# Clés ajoutées à .env par le dernier completer_env (update.sh en tire la liste « À refaire »)
AJOUTS=()

# (tr retire aussi les retours à la ligne que base64 insère ou non selon le système)
gen() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-24; }

# AI_SECRET : 32 octets en hexadécimal (chiffrement des clés API)
gen_hex() { head -c 32 /dev/urandom | od -An -v -tx1 | tr -dc '0-9a-f'; }

est_secret() {
  local k
  for k in "${SECRETS[@]}"; do [[ "$k" == "$1" ]] && return 0; done
  return 1
}

# Valeur d'une clé de .env, lue sans grep (ne renvoie jamais d'erreur ; vide si absente)
valeur_env() {
  local l
  while IFS= read -r l || [[ -n "$l" ]]; do
    if [[ "$l" == "$1="* ]]; then
      l="${l#*=}"
      printf '%s' "${l%$'\r'}"
      return 0
    fi
  done < .env
  return 0
}

# Remplacement dans .env : « sed -i » n'a pas la même syntaxe sous GNU et BSD, un suffixe collé vaut pour les deux
modifier_env() {
  sed -i.tmp-overlayhub "$1" .env
  rm -f .env.tmp-overlayhub
}

# macOS : Docker Desktop ne partage que certains dossiers (pas /opt). Un chemin absolu proposé par le fichier
# d'exemple (/opt/dozzle) devient ./data/<dernier dossier>. Ne filtre que l'exemple, jamais .env ; ailleurs, copie.
adapter_exemple() {
  if [[ "$(uname -s)" == Darwin ]]; then
    sed 's|^\([A-Z_]*\)=/.*/\([^/[:cntrl:]]*\)|\1=./data/\2|'
  else
    cat
  fi
}

# Crée .env s'il manque, puis ajoute les réglages apparus dans le fichier d'exemple depuis la dernière fois.
#   completer_env [fichier d'exemple]   (par défaut .env.example ; update.sh passe celui de la version visée)
# Les valeurs existantes ne sont jamais modifiées ; les nouveaux secrets sont générés.
completer_env() {
  local exemple="${1:-.env.example}" line key
  AJOUTS=()
  if [[ ! -f .env ]]; then
    adapter_exemple < "$exemple" > .env
    chmod 600 .env
    for key in "${SECRETS[@]}"; do modifier_env "s/^${key}=.*/${key}=$(gen)/"; done
    echo ".env créé : secrets générés (voir .env)."
  fi
  # Dernière ligne sans retour à la ligne : sinon le premier ajout se collerait à elle
  if [[ -s .env && -n "$(tail -c1 .env)" ]]; then echo >> .env; fi
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[A-Z_]+= ]] || continue
    key="${line%%=*}"
    grep -q "^${key}=" .env && continue
    if est_secret "$key"; then
      echo "${key}=$(gen)" >> .env
    else
      adapter_exemple <<< "$line" >> .env
    fi
    AJOUTS+=("$key")
    echo "Ajouté à .env : ${key}"
  done < "$exemple"
  # Hors SECRETS (facultatif, format différent) : généré tant qu'il est vide
  if grep -q '^AI_SECRET=' .env && [[ -z "$(valeur_env AI_SECRET)" ]]; then
    modifier_env "s/^AI_SECRET=.*/AI_SECRET=$(gen_hex)/"
  fi
  chmod 600 .env
}

# Vrai si completer_env vient d'ajouter cette clé
vient_d_etre_ajoute() {
  local k
  # Forme ${T[@]+…} : avant Bash 4.4, un tableau vide est « non défini » pour set -u
  for k in ${AJOUTS[@]+"${AJOUTS[@]}"}; do [[ "$k" == "$1" ]] && return 0; done
  return 1
}

# Corrige les valeurs mal saisies : espaces dans MTX_READ_IPS (« a, b » casserait le chargement de .env
# et la liste de MediaMTX)
normaliser_env() {
  local v
  v="$(valeur_env MTX_READ_IPS)"
  [[ "$v" =~ [[:space:]] ]] || return 0
  v="${v//[[:space:]]/}"
  modifier_env "s|^MTX_READ_IPS=.*|MTX_READ_IPS=${v}|"
  echo "MTX_READ_IPS : espaces retirés (${v})."
}

# Refuse de déployer avec un secret d'exemple ou trop court (l'api refuserait de démarrer)
verifier_secrets() {
  local k v ok=0
  for k in "${SECRETS[@]}"; do
    v="$(valeur_env "$k")"
    if [[ -z "$v" || "$v" == "change-moi" || ${#v} -lt 16 ]]; then
      echo "ERREUR : ${k} vide, valeur d'exemple ou moins de 16 caractères dans .env" >&2
      echo "         Supprimez la ligne ${k} de .env puis relancez : un secret sera généré." >&2
      ok=1
    fi
  done
  return "$ok"
}

# Commande sh lancée en root dans un conteneur jetable, dossier hôte $1 monté sur /d (entrée standard
# transmise) : écrire dans un dossier appartenant à root (/opt/dozzle, data/ créé par Docker) sans sudo.
# Image : celle de docker-socket-proxy (Alpine, déjà utilisée par OverlayHub), sinon busybox.
docker_sh() {
  local dossier="$1" script="$2" img
  for img in "tecnativa/docker-socket-proxy:${SOCKET_PROXY_VERSION:-3.4}" "busybox:stable"; do
    docker image inspect "$img" > /dev/null 2>&1 || docker pull -q "$img" > /dev/null 2>&1 || continue
    docker run --rm --user 0:0 --network none --entrypoint sh "$img" -c true > /dev/null 2>&1 || continue
    docker run --rm -i --user 0:0 --network none --entrypoint sh -v "${dossier}:/d" "$img" -c "$script"
    return
  done
  echo "ERREUR : aucune image Docker avec sh disponible pour écrire dans ${dossier}" >&2
  return 1
}

# Chemin absolu (les montages Docker l'exigent) ; relatif = par rapport à la racine du dépôt
chemin_absolu() {
  if [[ "$1" == /* ]]; then printf '%s' "$1"; else printf '%s/%s' "$PWD" "${1#./}"; fi
}

# Compte de connexion Dozzle (users.yml, mot de passe haché bcrypt) à partir de DOZZLE_USER / DOZZLE_PASSWORD
generer_dozzle_users() {
  local dir contenu
  dir="$(chemin_absolu "${DOZZLE_DATA:-./data/dozzle}")"
  contenu="$(docker run --rm "amir20/dozzle:${DOZZLE_VERSION:-v10.6.15}" generate "${DOZZLE_USER:-admin}" \
    --password "${DOZZLE_PASSWORD}" --name "${DOZZLE_USER:-admin}")"
  [[ "$contenu" == *password* ]] || { echo "ERREUR : génération du compte Dozzle impossible" >&2; return 1; }
  if ! { mkdir -p "$dir" && printf '%s\n' "$contenu" > "${dir}/users.yml"; } 2> /dev/null; then
    # Dossier non inscriptible (propriété de root) : écriture par un conteneur jetable, sans sudo
    printf '%s\n' "$contenu" | docker_sh "$dir" 'cat > /d/users.yml && chmod 644 /d/users.yml'
  fi
  echo "Dozzle : compte « ${DOZZLE_USER:-admin} » à jour (${dir}/users.yml)."
}

charger_env() {
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
}
