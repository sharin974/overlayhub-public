// File de conversion d'un projet : dépôt d'une vidéo source (multipart), liste, annulation
import fs from 'node:fs';
import { loadProject, findProject } from '../access.js';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { saveVideoSource } from '../media.js';
import { requireSpace } from '../ohub/store.js';
import { PROFILES, sourcesDir, enqueueJob, listJobs, cancelJob } from '../jobs.js';

export async function jobRoutes(app) {
  const project = { preHandler: loadProject };

  // multipart : file (MP4 / MOV / MKV), profile, loop? (« 1 ») -> 201 tâche
  app.post('/api/projects/:pid/media/convert', project, async (req, reply) => {
    // Sans taille annoncée, on réserve le maximum accepté
    requireSpace(Number(req.headers['content-length']) || config.maxVideoSourceBytes, 'convertir cette vidéo');
    const { source, fields } = await saveVideoSource(req, sourcesDir, config.maxVideoSourceBytes);
    try {
      if (!source) throw new HttpError(400, 'Aucun fichier');
      if (!PROFILES.includes(fields.profile)) throw new HttpError(400, 'Profil inconnu');
      // Droits relus après le long envoi (projet supprimé ou transféré entre-temps)
      findProject(req.user, req.project.id);
      const loop = /^(1|true|on)$/i.test(fields.loop ?? '');
      reply.code(201);
      return enqueueJob(req.project.id, source, { profile: fields.profile, loop });
    } finally {
      if (source) fs.rmSync(source.tmp, { force: true }); // déjà renommé en cas de succès
    }
  });

  app.get('/api/projects/:pid/jobs', project, async (req) => listJobs(req.project.id));

  app.delete('/api/projects/:pid/jobs/:id', project, async (req) => cancelJob(req.project.id, Number(req.params.id)));
}
