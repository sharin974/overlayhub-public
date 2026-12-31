#!/usr/bin/env bash
# Publie MOHD sur le serveur web (LXC) : dépôt pacman signé, ISO et page Télécharger.
#   mohd/publier-mohd.sh <tag OverlayHub> [--depot-seul] [--sortie DOSSIER]     (défaut : mohd/sortie/)
# --depot-seul : paquets seulement (correctif d'un composant), ni ISO ni page.
# MOHD_LXC (compte@machine), MOHD_LXC_CLE (clé SSH), MOHD_LXC_DOSSIER (dossier du site), MOHD_GNUPG (~/.gnupg).
set -euo pipefail
shopt -s inherit_errexit

ICI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LXC="${MOHD_LXC:-mohd-publie@192.168.10.210}"
CLE="${MOHD_LXC_CLE:-$HOME/.ssh/id_ed25519_mohd_lxc}"
DOSSIER="${MOHD_LXC_DOSSIER:-/var/www/html/mohd}"
DOSSIER="${DOSSIER%/}"
SITE=https://mohd.makeyourclutch.re
DEBUT='<!-- miroir-serveur:debut -->'
FIN='<!-- miroir-serveur:fin -->'

echec() { echo "ERREUR : $*" >&2; exit 1; }
usage() { echo "usage : publier-mohd.sh <tag OverlayHub> [--depot-seul] [--sortie DOSSIER]" >&2; exit 2; }

TAG="" SEUL="" SORTIE="$ICI/sortie"
while (($#)); do
  case "$1" in
    --sortie) [[ -n "${2:-}" ]] || usage; SORTIE="$2"; shift 2 ;;
    --depot-seul) SEUL=--depot-seul; shift ;;
    -*) usage ;;
    *) [[ -z "$TAG" ]] || usage; TAG="$1"; shift ;;
  esac
done
[[ "$TAG" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || usage
[[ "$DOSSIER" =~ ^/[A-Za-z0-9._/-]+$ ]] || echec "MOHD_LXC_DOSSIER doit être un chemin absolu, sans espace."
[[ "${MOHD_SANS_SIGNATURE:-}" != 1 ]] || echec "MOHD_SANS_SIGNATURE=1 : un essai sans signature ne se publie pas."

# Tout ce qui peut manquer est vérifié avant la fabrication, qui est longue
gpg --homedir "${MOHD_GNUPG:-$HOME/.gnupg}" --batch --list-secret-keys "=MOHD (Make Your Clutch)" > /dev/null 2>&1 ||
  echec "clé privée MOHD absente du trousseau (voir mohd/cle-depot.sh et MOHD_GNUPG)."
ssh -i "$CLE" -o BatchMode=yes -o ConnectTimeout=10 "$LXC" true ||
  echec "connexion au LXC impossible : vérifiez MOHD_LXC et MOHD_LXC_CLE"

mkdir -p "$SORTIE"
SORTIE="$(cd "$SORTIE" && pwd)"
TMP_PUB="$(mktemp -d "$SORTIE/.publication.XXXXXX")"
trap 'rm -rf "$TMP_PUB"' EXIT

# envoyer <options rsync…> <source…> <destination> : fichiers réels (-L, liens de repo-add), lisibles par Apache
envoyer() { rsync -e "ssh -i '$CLE' -o BatchMode=yes" -rtpL --chmod=D755,F644 --delay-updates "$@"; }

# Page Télécharger du LXC, avec ses deux marqueurs (sinon on n'y touche pas)
lire_page() {
  envoyer "$LXC:$DOSSIER/telecharger.html" "$TMP_PUB/page" || echec "page ${DOSSIER}/telecharger.html illisible sur le LXC."
  awk -v d="$DEBUT" -v f="$FIN" 'index($0, d) { nd++; ld = NR } index($0, f) { nf++; lf = NR }
    END { exit !(nd == 1 && nf == 1 && ld < lf) }' "$TMP_PUB/page" ||
    echec "marqueurs miroir-serveur absents ou en désordre dans ${DOSSIER}/telecharger.html (copiez la page à jour de docs/mohd/)."
}
[[ -n "$SEUL" ]] || lire_page

D="$SORTIE/depot/x86_64"
rm -rf "$D"   # un reste d'essai ne doit jamais être publié
bash "$ICI/fabriquer-iso.sh" "$TAG" --sortie "$SORTIE" $SEUL

for f in "$D"/*.pkg.tar.zst "$D"/mohd.db "$D"/mohd.files; do
  [[ -s "$f" && -s "$f.sig" ]] || echec "signature absente pour ${f} : rien n'est publié."
done
if [[ -z "$SEUL" ]]; then
  ISO="$(ls -t "$SORTIE"/mohd-*-"$TAG".iso | head -n 1)" || echec "ISO introuvable dans ${SORTIE}."
  NOM="${ISO##*/}"
  (cd "$SORTIE" && sha256sum --quiet -c "$NOM.sha256") || echec "somme SHA-256 incorrecte pour ${NOM}."
  SOMME="$(awk '{ print $1; exit }' "$ISO.sha256")"
fi

ssh -i "$CLE" -o BatchMode=yes "$LXC" "mkdir -p '$DOSSIER/depot/x86_64' '$DOSSIER/iso'"
# Les paquets d'abord : la base ne doit jamais annoncer un fichier absent
envoyer "$D"/*.pkg.tar.zst* "$LXC:$DOSSIER/depot/x86_64/"
envoyer "$D"/mohd.db* "$D"/mohd.files* "$LXC:$DOSSIER/depot/x86_64/"
echo "Dépôt publié : ${SITE}/depot/x86_64/"
[[ -z "$SEUL" ]] || exit 0

envoyer "$ISO" "$ISO.sha256" "$LXC:$DOSSIER/iso/"

lire_page   # relue : elle a pu changer pendant la fabrication
# NOM et SOMME sont passés par l'environnement : awk ne les interprète pas (TAG est limité à [A-Za-z0-9._-])
BLOC="    <tr>
      <th scope=\"row\">Serveur web de l'association</th>
      <td><a href=\"$SITE/iso/$NOM\">Télécharger</a></td>
      <td><code>$NOM</code></td>
      <td><code>$SOMME</code></td>
    </tr>" awk -v d="$DEBUT" -v f="$FIN" 'index($0, f) { dedans = 0 }
  !dedans { print }
  index($0, d) { print ENVIRON["BLOC"]; dedans = 1 }' "$TMP_PUB/page" > "$TMP_PUB/telecharger.html"
envoyer "$TMP_PUB/telecharger.html" "$LXC:$DOSSIER/telecharger.html"
echo "ISO publiée : ${SITE}/iso/${NOM} (page Télécharger à jour)"
