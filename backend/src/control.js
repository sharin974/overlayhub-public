// Routes de pilotage Companion / Stream Deck (/api/control/<clé de contrôle>/...) : une clé par projet, POST.
// GET (module Generic HTTP « GET ») seulement si CONTROL_ALLOW_GET=true dans .env : une requête GET
// qui change l'antenne peut être rejouée par un proxy, un outil de supervision ou un préchargement.
import { config } from './config.js';
import { tooMany } from './auth.js';
import { projectByControlKey } from './access.js';
import { createFailureLimiter } from './ratelimit.js';

const GET_REFUSED = 'GET désactivé : utilisez POST dans Companion (ou CONTROL_ALLOW_GET=true dans .env)';

// Clés inconnues : 20 échecs par minute => 5 min de blocage de l'adresse IP
const keyLimiter = createFailureLimiter({ max: 20, windowMs: 60 * 1000, blockMs: 5 * 60 * 1000 });

// preHandler : pose req.project d'après la clé. La bonne clé passe toujours, même pendant un blocage.
export async function loadControlProject(req, reply) {
  const project = projectByControlKey(req.params.ckey);
  if (project) {
    req.project = project;
    return;
  }
  const wait = keyLimiter.blockedFor(req.ip);
  if (wait) return tooMany(reply, wait);
  keyLimiter.fail(req.ip);
  // Sans l'adresse demandée : elle contient la clé essayée
  req.log.warn({ ip: req.ip }, 'Clé de contrôle invalide');
  return reply.code(401).send({ error: 'Clé de contrôle invalide' });
}

// suffix : chemin après la clé, par exemple '/:key/:action'
export function controlRoute(app, suffix, handler) {
  const url = `/api/control/:ckey${suffix}`;
  app.post(url, { preHandler: loadControlProject }, handler);
  if (config.controlAllowGet) {
    // Pas de route HEAD implicite : un HEAD (sonde, préchargement) exécuterait l'action
    app.get(url, { preHandler: loadControlProject, exposeHeadRoute: false }, handler);
  } else {
    app.get(url, async (req, reply) => reply.code(405).header('Allow', 'POST').send({ error: GET_REFUSED }));
  }
}
