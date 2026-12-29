// Tableau d'état : dernier relevé en mémoire, sans mesure à la demande.
// La session est lue sans être prolongée : une page laissée ouverte expire comme les autres.
// Jamais par le WebSocket : il est ouvert à quiconque connaît la clé publique d'un overlay.
import { requireServerAdminNoTouch } from '../auth.js';
import { loadProject } from '../access.js';
import { controlRoute, lastCompanionCall } from '../control.js';
import { currentHealth } from '../health.js';
import { db } from '../db/index.js';
import { HttpError } from '../errors.js';
import { ignoreLost, projectOutputs } from '../ws/hub.js';

// Ce qu'un membre voit du serveur : des niveaux, sans mesure ni détail
function serverLevels() {
  const { status, tiles } = currentHealth();
  const level = (key) => tiles.find((t) => t.key === key)?.level ?? 'absent';
  return { status, disk: level('disk'), temperature: level('temperature') };
}

// Pour l'administration : le nombre de sorties de chaque projet, sans libellé ni adresse
function projectsOutputs() {
  return db.prepare('SELECT id, name FROM events ORDER BY created_at DESC, id DESC').all()
    .map(({ id, name }) => ({ id, name, outputs: projectOutputs(id).connected.length }));
}

// « Ignorer » une sortie perdue : retirée pour tous les appareils du projet
async function ignore(req) {
  if (!ignoreLost(req.project.id, req.params.id)) throw new HttpError(404, 'Sortie perdue introuvable');
  return { ok: true };
}

export async function healthRoutes(app) {
  app.get('/api/admin/health', { preHandler: requireServerAdminNoTouch }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { ...currentHealth(), projects: projectsOutputs() };
  });

  app.get('/api/projects/:pid/health', { preHandler: loadProject, config: { noTouch: true } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    // « now » : « since » et « lastCall » sont à l'heure du serveur, le panel en déduit les durées
    return {
      now: Date.now(),
      outputs: projectOutputs(req.project.id),
      companion: { lastCall: lastCompanionCall(req.project.id) },
      server: serverLevels(),
    };
  });

  app.post('/api/projects/:pid/health/lost/:id/ignore', { preHandler: loadProject, config: { noTouch: true } }, ignore);

  // Téléphone de pilotage : les sorties perdues seulement, pour son bandeau
  controlRoute(app, '/health', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { now: Date.now(), lost: projectOutputs(req.project.id).lost };
  }, { pilot: true });
  controlRoute(app, '/health/lost/:id/ignore', ignore, { pilot: true });
}
