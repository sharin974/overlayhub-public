#!/usr/bin/env bash
# Prépare une version dans un clone local du dépôt public : commit « Version x.y.z » et tag vx.y.z.
# Ne pousse JAMAIS : la commande de push est affichée à la fin, à lancer à la main après vérification.
#   PUBLIC_REPO_DIR=../overlayhub-public ./scripts/publier.sh 1.0.0
# Publié : les fichiers suivis du commit courant, sans les notes internes ni les réglages locaux (.env) ;
# docs/public/README.md devient README.md et .env.example passe en version solo.
set -euo pipefail

# Chemins du dépôt privé qui ne sont jamais publiés (les noms exclus à toute profondeur sont plus bas)
EXCLUS=(docs/REPRISE.md docs/audits docs/superpowers)

erreur() {
  echo "ERREUR : $*" >&2
  exit 1
}

[[ $# -eq 1 && "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || erreur "usage : PUBLIC_REPO_DIR=<clone public> $0 x.y.z (ex. 1.0.0)"
version="$1"
tag="v${version}"

[[ -n "${PUBLIC_REPO_DIR:-}" ]] || erreur "PUBLIC_REPO_DIR n'est pas défini (dossier du clone local du dépôt public)."
[[ -d "$PUBLIC_REPO_DIR" ]] || erreur "PUBLIC_REPO_DIR : dossier introuvable ($PUBLIC_REPO_DIR)."
public="$(cd "$PUBLIC_REPO_DIR" && pwd -P)"
cd "$(dirname "$0")/.."
# Des variables héritées (hook Git…) feraient travailler « git -C » sur un autre dépôt
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE

# Git sur le clone public, sans conversion des fins de ligne : les fichiers gardent celles du commit
pub() { git -C "$public" -c core.autocrlf=false -c core.safecrlf=false "$@"; }

# ---------- Vérifications (rien n'est modifié avant la fin de cette partie) ----------
dans="$(pub rev-parse --is-inside-work-tree 2> /dev/null || true)"
[[ "$dans" == true ]] || erreur "PUBLIC_REPO_DIR n'est pas un clone Git ($public)."
sous_dossier="$(pub rev-parse --show-prefix)"
[[ -z "$sous_dossier" ]] || erreur "PUBLIC_REPO_DIR doit désigner la racine du clone public ($public)."

# Le contenu du clone public est remplacé : surtout pas le dépôt privé, un de ses clones ou worktrees
references="$(pub for-each-ref)"
if pub rev-parse -q --verify HEAD > /dev/null; then
  vide=0
  racines="$(pub rev-list --max-parents=0 HEAD)"
  for racine in $racines; do
    if git cat-file -e "${racine}^{commit}" 2> /dev/null; then
      erreur "PUBLIC_REPO_DIR partage l'historique du dépôt privé ($public)."
    fi
  done
  branche="$(pub symbolic-ref -q --short HEAD || true)"
  [[ "$branche" == main ]] || erreur "le clone public doit être sur la branche main."
else
  vide=1
  [[ -z "$references" ]] || erreur "le clone public n'est pas sur la branche main (git -C \"$public\" checkout main)."
fi

etat="$(pub status --porcelain --untracked-files=all --ignored)"
[[ -z "$etat" ]] || erreur "le clone public contient des modifications ou des fichiers non suivis, qui seraient effacés :
$etat"
if pub rev-parse -q --verify "refs/tags/${tag}" > /dev/null; then
  erreur "le tag ${tag} existe déjà dans le clone public."
fi
# useConfigOnly : une identité devinée (utilisateur@machine.local) partirait dans un commit public
for ident in GIT_AUTHOR_IDENT GIT_COMMITTER_IDENT; do
  pub -c user.useConfigOnly=true var "$ident" > /dev/null 2>&1 ||
    erreur "identité Git absente du clone public (git config user.name / user.email)."
done

etat="$(git status --porcelain --untracked-files=no)"
[[ -z "$etat" ]] || erreur "modifications non commitées dans le dépôt privé :
$etat"

# ---------- Contenu à publier : le commit courant, moins les exclusions ----------
tmp="$(mktemp -d)"
remplace=0
nettoyer() {
  rm -rf "$tmp"
  if ((remplace)); then
    echo "La publication a échoué en cours de route : supprimez « $public » et reclonez-le avant de recommencer." >&2
  fi
}
trap nettoyer EXIT
contenu="$tmp/contenu"
mkdir "$contenu"
git -c core.autocrlf=false -c core.eol=lf archive --format=tar HEAD > "$tmp/archive.tar"
tar -xf "$tmp/archive.tar" -C "$contenu"
for chemin in "${EXCLUS[@]}"; do
  rm -rf "${contenu:?}/$chemin"
done
# Même suivis (« git add -f »), jamais publiés, où qu'ils soient : notes de Claude, suivi de travail, .env
find "$contenu" -depth \( -iname CLAUDE.md -o -iname CLAUDE.local.md -o -name .claude -o -name .superpowers \
  -o -name .env -o \( -name '.env.*' ! -name .env.example \) \) -exec rm -rf {} +

for chemin in LICENSE docs/public/README.md .env.example; do
  [[ -f "$contenu/$chemin" ]] || erreur "fichier absent du commit courant : $chemin"
done
# Déplacé et non copié : à son emplacement d'origine, ses liens relatifs seraient cassés
mv "$contenu/docs/public/README.md" "$contenu/README.md"
rmdir "$contenu/docs/public" 2> /dev/null || true
grep -q '^OVERLAYHUB_MODE=' "$contenu/.env.example" || erreur ".env.example n'a pas de ligne OVERLAYHUB_MODE=."
sed 's/^OVERLAYHUB_MODE=.*/OVERLAYHUB_MODE=solo/' "$contenu/.env.example" > "$tmp/env.example"
cat "$tmp/env.example" > "$contenu/.env.example"

# ---------- Remplacement du contenu du clone public, commit et tag ----------
remplace=1
find "$public" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -Rp "$contenu/." "$public/"
if ((vide)); then
  pub symbolic-ref HEAD refs/heads/main
fi
# Index reconstruit de zéro : -f pour les fichiers suivis bien que désignés par un .gitignore
pub read-tree --empty
pub add -A -f
# Sous Windows, Git ne voit pas le droit d'exécution sur le disque : il est repris du commit privé
git ls-tree -r -z HEAD > "$tmp/liste"
while IFS= read -r -d '' ligne; do
  chemin=${ligne#*$'\t'} # sans guillemets : Bash 3.2
  if [[ "$ligne" == 100755\ * && -f "$contenu/$chemin" ]]; then
    pub update-index --chmod=+x -- "$chemin"
  fi
done < "$tmp/liste"
pub commit -q --allow-empty -m "Version ${version}"
pub tag -a "$tag" -m "Version ${version}"
remplace=0

echo "Version ${version} prête dans $public (rien n'a été poussé)."
pub log -1 --format='Commit %h, auteur publié : %an <%ae>'
echo "Vérifiez le contenu, puis publiez à la main :"
echo "  git -C \"$public\" push --atomic origin main ${tag}"
