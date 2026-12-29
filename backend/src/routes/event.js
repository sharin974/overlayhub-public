// Exemples d'un projet (logo, partenaires, lower thirds, questions, équipes) : charger / retirer.
// Le nom et le thème se règlent par PATCH /api/projects/:pid (routes/projects.js, validation dans validate.js).
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { fullState } from '../state.js';
import { loadDemo, removeDemo } from '../demo.js';

export async function eventRoutes(app) {
  const project = { preHandler: loadProject };

  app.post('/api/projects/:pid/demo', project, async (req) => {
    const { id } = req.project;
    loadDemo(id);
    broadcast(id, 'state:full', fullState(id));
    return { ok: true };
  });

  app.delete('/api/projects/:pid/demo', project, async (req) => {
    const { id } = req.project;
    removeDemo(id);
    broadcast(id, 'state:full', fullState(id));
    return { ok: true };
  });
}
