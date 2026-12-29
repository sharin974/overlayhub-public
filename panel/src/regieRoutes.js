// Adresses des actions de la Régie (pur : ni Vue ni navigateur, testé sous Node). Avec la clé de pilotage
// (téléphone) : routes Companion ; sinon routes du projet ouvert, avec la session du panel.

// Par action : [suite de l'adresse par clé, suite de l'adresse du projet, corps envoyé aux routes du projet]
const ROUTES = {
  asset: ({ key, action }) => [`/${key}/${action}`, `/assets/${key}/${action}`],
  showLowerthird: ({ id }) => [`/lowerthird/${id}/show`, `/lowerthirds/${id}/show`],
  showQuestion: ({ id }) => [`/question/${id}/show`, `/quiz/questions/${id}/show`],
  teamScore: ({ id, action }) => [`/team/${id}/${action}`, `/teams/${id}/score/${action}`],
  adjustTeamPoints: ({ id, delta }) => [`/team/${id}/add/${delta}`, `/teams/${id}/points`, { delta }],
  resetScores: () => ['/teams/reset', '/teams/reset'],
  showChallenge: ({ id }) => [`/challenge/${id}/show`, `/challenges/${id}/show`],
  announceChallenge: ({ id }) => [`/challenge/${id}/announce`, `/challenges/${id}/announce`],
  awardChallenge: ({ id, teamId }) => [`/challenge/${id}/award/${teamId}`, `/challenges/${id}/award/${teamId}`],
  showAudience: ({ id }) => [`/audience/${id}/show`, `/audience/${id}/show`],
  showChat: ({ id }) => [`/chat/${id}/show`, `/chat/${id}/show`],
};

// target : { key } (clé de pilotage, prioritaire) ou { pid } (projet ouvert)
export function regieRequest(action, args = {}, { pid, key }) {
  if (!Object.hasOwn(ROUTES, action)) throw new Error(`Action inconnue : ${action}`);
  const [byKey, byProject, body] = ROUTES[action](args);
  if (key) return { method: 'POST', url: `/api/control/${encodeURIComponent(key)}${byKey}` };
  return { method: 'POST', url: `/api/projects/${pid}${byProject}`, ...(body ? { body } : {}) };
}
