// Export, import et archivage côté panel : textes et droits d'affichage, sans navigateur (testé sous Node).
// Le serveur vérifie les droits de son côté.
import { isSolo } from './edition.js';

export const ARCHIVE_WARNING = 'Téléchargez l\'archive et rangez-la en lieu sûr (disque, NAS) si vous souhaitez la conserver : elle sera supprimée du serveur dans 30 jours.';
export const KEYS_CHANGED = 'Nouvelles adresses : refaites les inputs vMix et les boutons Companion';

const dayNumber = (time) => {
  const d = new Date(time);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
};

// Jours du calendrier avant la suppression de l'archive
export function expiryText(expiresAt, now = Date.now()) {
  const days = dayNumber(expiresAt) - dayNumber(now);
  if (days <= 0) return 'Expire aujourd’hui';
  return `Expire dans ${days} jour${days > 1 ? 's' : ''}`;
}

const outputs = (n) => `${n} sortie${n > 1 ? 's connectées' : ' connectée'}`;

// Confirmation d'Archiver ; onAir vide si le projet n'est pas en direct
export const archiveText = (project) => ({
  intro: `Le projet « ${project.name} » sera retiré.`,
  warning: ARCHIVE_WARNING,
  onAir: project.live > 0 ? `Ce projet est EN DIRECT (${outputs(project.live)}) : ses inputs vMix deviendront vides.` : '',
});

// Export et import sont de grosses copies de fichiers : à éviter pendant un direct
export const liveWarning = (projects) => (projects.some((p) => p.live > 0)
  ? 'Un projet est EN DIRECT : la copie des fichiers charge le serveur, attendez la fin si possible.'
  : '');

export const replaceText = (name) => `Ce projet remplacera « ${name} ». Le projet actuel et ses fichiers seront supprimés ; les adresses vMix et Companion sont gardées.`;

// Version solo : le projet qu'un import ou une restauration remplacera (plusieurs projets : le serveur refuse)
export const replaceableProject = (user, projects) => (isSolo(user) && projects.length === 1 ? projects[0] : null);

export function missingText(missing) {
  if (!missing?.length) return '';
  const s = missing.length > 1 ? 's' : '';
  return `${missing.length} média${s} manquant${s} sur le serveur, absent${s} de l’archive : ${missing.join(', ')}.`;
}

// ownerUsername : envoyé à l'administrateur du serveur pour les archives des espaces personnels
export function spaceLabel({ space, ownerUsername, canDownload }) {
  if (space.kind === 'org') return space.name ?? 'Organisation supprimée';
  return ownerUsername && !canDownload ? `Personnel (${ownerUsername})` : 'Mes projets';
}

// canDelete : droit de supprimer le projet, c'est aussi celui de l'archiver
export const projectActions = (canDelete) => (canDelete ? ['export', 'archive'] : ['export']);

// canDownload : envoyé par le serveur (on pouvait archiver ce projet). Organisation disparue :
// l'administrateur du serveur peut restaurer dans son espace
export function archiveActions(archive, user) {
  const orphan = archive.space.kind === 'org' && archive.space.name === null;
  return [
    ...(archive.canDownload ? ['download'] : []),
    ...(archive.canDownload || (user?.isAdmin && orphan) ? ['restore'] : []),
    'delete',
  ];
}

export const sendingText = (pct) => (pct < 100
  ? `Envoi du fichier : ${pct} %`
  : 'Fichier envoyé. Vérification et import en cours…');

export const spaceHint = (message) => (String(message).startsWith('Espace disque insuffisant')
  ? 'Pendant un import, le serveur a besoin d’environ trois fois la taille du fichier en espace libre.'
  : '');

export const removeArchiveText = (name) => `Supprimer maintenant l’archive « ${name} » ? Sans copie téléchargée, le projet est perdu.`;

// Opération qui change les listes : state.revision avance à sa fin, réussie ou non. L'accueil le surveille :
// la relecture ne dépend pas de la boîte de dialogue, qui peut avoir été fermée entre-temps
export async function thenBump(operation, state) {
  try {
    return await operation();
  } finally {
    state.revision += 1;
  }
}
