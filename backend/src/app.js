// Construction de l'application Fastify (sans écoute réseau) : utilisée par server.js et par les tests
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import multipart from '@fastify/multipart';
import { config } from './config.js';
import { bootstrapAdmin } from './db/index.js';
import { fullState, projectIdByPublicKey } from './state.js';
import { loginHandler, logoutHandler } from './auth.js';
import { loadProject } from './access.js';
import { wsRoutes, WS_MAX_PAYLOAD } from './ws/hub.js';
import { restoreAutoHide, cancelAllAutoHide } from './lower.js';
import { startCta } from './cta.js';
import { restoreAnnounce, cancelAllAnnounce } from './challenges.js';
import { assetRoutes } from './routes/assets.js';
import { pilotRoutes } from './routes/pilot.js';
import { sponsorRoutes } from './routes/sponsors.js';
import { lowerthirdRoutes } from './routes/lowerthirds.js';
import { screenRoutes } from './routes/screens.js';
import { quizRoutes } from './routes/quiz.js';
import { teamRoutes } from './routes/teams.js';
import { challengeRoutes } from './routes/challenges.js';
import { audienceRoutes } from './routes/audience.js';
import { chatRoutes } from './routes/chat.js';
import { eventRoutes } from './routes/event.js';
import { projectRoutes } from './routes/projects.js';
import { lookRoutes } from './routes/look.js';
import { streamRoutes } from './routes/streams.js';
import { userRoutes } from './routes/users.js';
import { orgRoutes } from './routes/orgs.js';
import { healthRoutes } from './routes/health.js';
import { archiveRoutes } from './routes/archives.js';
import { jobRoutes } from './routes/jobs.js';
import { aiRoutes } from './routes/ai.js';
import { removePartialSources, startJobRelay } from './jobs.js';
import { startRunRelay } from './ai/run.js';
import { startCleanup } from './ohub/store.js';
import { startHealth, stopHealth, currentHealth } from './health.js';

// Journaux : la clé de contrôle (routes Companion) et le ticket de téléchargement, dans l'adresse, sont masqués
const maskSecrets = (url) => url.replace(/(\/api\/(?:control|download)\/)[^/?#]+/i, '$1***');

// Mêmes champs que le sérialiseur de requête par défaut de Fastify
const serializeReq = (req) => ({
  method: req.method,
  url: maskSecrets(req.url),
  version: req.headers?.['accept-version'],
  host: req.host,
  remoteAddress: req.ip,
  remotePort: req.socket?.remotePort,
});

// health : options de startHealth (true = défauts) ; absent = pas de relevé (tests)
export async function buildApp({ logger = { level: 'info' }, health = false } = {}) {
  // Adresse réelle du client : les TRUST_PROXY derniers proxies sont crus (voir nginx/proxy.conf).
  // Sous forme de fonction : Fastify 5 ne croit plus aucun proxy quand on lui donne un simple nombre.
  // Le port 3000 n'est pas publié : personne ne peut parler à l'api sans passer par nginx.
  const hops = config.trustProxy;
  const app = Fastify({
    logger: logger && { ...logger, serializers: { ...logger.serializers, req: serializeReq } },
    trustProxy: (address, hop) => hop < hops,
  });

  // Route inconnue : le gestionnaire par défaut de Fastify écrit l'adresse en clair dans le journal
  app.setNotFoundHandler(async (req, reply) => reply.code(404).send({ error: 'Route introuvable' }));

  // Erreurs : toujours { error: "message lisible" }
  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status === 500) req.log.error(err);
    // expose : message écrit pour l'utilisateur, montré même en 500
    reply.code(status).send({ error: status === 500 && !err.expose ? 'Erreur serveur' : err.message });
  });

  // JSON : un corps vide est accepté (Companion envoie Content-Type: application/json sans corps)
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    if (!body || !body.trim()) return done(null, {});
    try {
      done(null, JSON.parse(body));
    } catch {
      const err = new Error('JSON invalide');
      err.statusCode = 400;
      done(err);
    }
  });

  // Routes de projet (/api/projects/:…) relevées à l'enregistrement, avec la présence de
  // loadProject dans leur preHandler : test/isolation.test.js les parcourt toutes (et vérifie que
  // le paramètre s'appelle bien :pid, celui que lit loadProject)
  const guardedRoutes = [];
  app.decorate('projectRoutes', guardedRoutes);
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/projects/:')) return;
    const guarded = [route.preHandler].flat().includes(loadProject);
    for (const method of [route.method].flat()) guardedRoutes.push({ method, url: route.url, guarded });
  });

  await bootstrapAdmin(); // avant les routes : aucune requête sans compte

  await app.register(websocket, { options: { maxPayload: WS_MAX_PAYLOAD } });
  await app.register(multipart);
  await app.register(wsRoutes);
  await app.register(assetRoutes);
  await app.register(pilotRoutes);
  await app.register(sponsorRoutes);
  await app.register(lowerthirdRoutes);
  await app.register(screenRoutes);
  await app.register(quizRoutes);
  await app.register(teamRoutes);
  await app.register(challengeRoutes);
  await app.register(audienceRoutes);
  await app.register(chatRoutes);
  await app.register(eventRoutes);
  await app.register(projectRoutes);
  await app.register(lookRoutes);
  await app.register(streamRoutes);
  await app.register(userRoutes);
  await app.register(orgRoutes);
  await app.register(healthRoutes);
  await app.register(archiveRoutes);
  await app.register(jobRoutes);
  await app.register(aiRoutes);

  // Public et sans détail ; 200 tant que l'API répond (contrôle de santé Docker et update.sh)
  app.get('/api/health', async () => ({ ok: true, status: currentHealth().status }));

  // État public d'un projet, lecture seule, sans authentification (overlays, debug)
  app.get('/api/state/:publicKey', async (req, reply) => {
    const projectId = projectIdByPublicKey(req.params.publicKey);
    if (!projectId) return reply.code(404).send({ error: 'Projet introuvable' });
    return fullState(projectId);
  });

  app.post('/api/auth/login', loginHandler);
  app.post('/api/auth/logout', logoutHandler);

  // Minuteurs de tous les projets : masquages automatiques réarmés, appels à l'action remis à zéro
  // et relance automatique ; arrêtés avec l'application
  restoreAutoHide();
  restoreAnnounce();
  const stopCta = startCta();
  removePartialSources();
  // Avancement des conversions, écrit en base par le worker
  const stopJobRelay = startJobRelay();
  // Générations IA : interrompues par l'arrêt précédent, puis suivi de leur conversion
  const stopRunRelay = startRunRelay();
  // Archives de plus de 30 jours et fichiers temporaires orphelins : au démarrage puis chaque jour
  const stopCleanup = startCleanup();
  app.addHook('onClose', async () => { stopCleanup(); stopRunRelay(); stopJobRelay(); stopCta(); cancelAllAutoHide(); cancelAllAnnounce(); stopHealth(); });

  // Relevé du tableau d'état, sans retarder le démarrage
  if (health) startHealth(health === true ? {} : health);

  return app;
}
