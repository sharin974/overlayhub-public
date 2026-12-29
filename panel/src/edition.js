// Version solo ou complète, d'après le compte lu sur /api/me (testé sous Node). « edition » n'est présent
// qu'en solo ; compte pas encore lu : complet. Le serveur refuse de toute façon ce que le panel masque.
export const isSolo = (user) => user?.edition === 'solo';

// Solo : un seul projet
export const canCreateProject = (user, projects) => !isSolo(user) || projects.length === 0;

// Sections de l'administration (solo : ni comptes, ni organisations, ni liste des projets)
export const adminSections = (user) => (isSolo(user) ? ['etat', 'serveur'] : ['etat', 'comptes', 'orgs', 'projets', 'serveur']);

// Textes qui parlent du nombre de projets : en solo, ne pas en promettre un par émission
export const emptyHomeText = (user) => (isSolo(user)
  ? 'Aucun projet pour l’instant. La version solo gère un projet à la fois : il a ses propres adresses vMix et Companion.'
  : 'Aucun projet pour l’instant. Créez-en un par émission ou événement : chacun a ses propres adresses vMix et Companion.');
export const wizardLead = (user) => (isSolo(user)
  ? 'Votre projet a ses propres adresses vMix et sa clé Companion.'
  : 'Un projet par émission ou événement : il a ses propres adresses vMix et sa clé Companion.');
