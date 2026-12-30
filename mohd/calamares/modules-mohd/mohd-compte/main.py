# MOHD : le compte saisi à l'étape « Utilisateurs » devient le compte du panel OverlayHub.
# Écrit <cible>/etc/mohd/compte (root, 0600), lu puis supprimé par mohd-demarrage au premier démarrage.
# Repli : identifiant seul (ou rien) ; mohd-demarrage garde alors le mot de passe (ou le compte) généré.
# Le mot de passe n'est jamais journalisé ni passé à une commande (Calamares journalise les commandes).
import os
import re

import libcalamares


def pretty_name():
    return "Compte du panel OverlayHub"


def demasquer(masque):
    # Inverse de Calamares::String::obscure(), qui est sa propre inverse (rubrique 7 de mohd/NOTES-PROFIL.md)
    return "".join(c if ord(c) <= 0x21 else chr(0x1001F - ord(c)) for c in masque)


def mot_de_passe_repris(mdp):
    # ASCII imprimable et Latin-1 seulement : les autres caractères (€, ™…) reviennent faux de Calamares.
    # 16 caractères (règle d'ADMIN_PASSWORD), ni apostrophe ni « \ » final (refusés par mohd-demarrage).
    return (len(mdp) >= 16 and "'" not in mdp and not mdp.endswith("\\")
            and all(" " <= c <= "~" or "\u00a0" <= c <= "\u00ff" for c in mdp))


def run():
    gs = libcalamares.globalstorage
    racine = gs.value("rootMountPoint")
    if not racine:
        return ("Compte du panel OverlayHub", "Point de montage de la cible inconnu.")
    identifiant = gs.value("username") or ""
    if not re.fullmatch(r"[a-z0-9._-]{3,32}", identifiant):
        libcalamares.utils.warning("mohd-compte : identifiant hors règle du panel (3 à 32 caractères a-z 0-9 . _ -) :"
                                   " compte généré au premier démarrage.")
        return None
    contenu = "ADMIN_USER=" + identifiant + "\n"
    mdp = demasquer(gs.value("password") or "")
    if mot_de_passe_repris(mdp):
        contenu += "ADMIN_PASSWORD=" + mdp + "\n"
    else:
        libcalamares.utils.warning("mohd-compte : mot de passe non repris pour le panel (caractère non pris en charge,"
                                   " apostrophe ou moins de 16 caractères) : mot de passe généré au premier démarrage.")
    dossier = os.path.join(racine, "etc", "mohd")
    os.makedirs(dossier, mode=0o755, exist_ok=True)
    fd = os.open(os.path.join(dossier, "compte"),
                 os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600)
    try:
        os.fchmod(fd, 0o600)
        os.fchown(fd, 0, 0)
        os.write(fd, contenu.encode("utf-8"))
    finally:
        os.close(fd)
    libcalamares.utils.debug("mohd-compte : /etc/mohd/compte écrit pour " + identifiant)
    return None
