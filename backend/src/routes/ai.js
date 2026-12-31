// IA (Beta, AI_BETA=true) : thème sans clé (aucune écriture) et génération des fonds avec Magnific,
// appliquée au projet seulement par « Appliquer »
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { loadProject } from '../access.js';
import { requireUser } from '../auth.js';
import { localAvailable, localGenerate } from '../ai/local.js';
import { getProject } from '../state.js';
import { db } from '../db/index.js';
import { getKey } from '../ai/keys.js';
import { startRun, currentRun, ownRun, markApplied, removeRun } from '../ai/run.js';
import { applyTheme } from './projects.js';
import { setBackgrounds } from './screens.js';
import { buildThemePrompt, parseAiAnswer, EMBEDDED_FONTS } from '../ai/theme.js';

// Après loadProject : un projet inaccessible reste « Projet introuvable »
async function aiEnabled() {
  if (!config.aiBeta) throw new HttpError(404, 'Fonction désactivée');
}

const field = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

const FONTS = [['font', 'police des titres'], ['fontBody', 'police du texte']];

// Réponse d'IA lue et validée ; une police importée par le client n'est jamais remplacée
function readAnswer(text, projectId) {
  const { theme } = getProject(projectId);
  const result = parseAiAnswer(text, theme);
  for (const [key, label] of FONTS) {
    if (result.theme[key] && theme[`${key}Url`]) {
      delete result.theme[key];
      result.rejected.push(`${label} imposée par la police importée`);
    }
  }
  return result;
}

// Projets dont une génération locale est en cours : une seule à la fois par projet
const generating = new Set();

export async function aiRoutes(app) {
  const beta = { preHandler: [loadProject, aiEnabled] };

  app.get('/api/ai/local', { preHandler: requireUser }, async () => {
    const disponible = await localAvailable();
    return { disponible, modele: disponible ? config.ollamaModel : null };
  });

  app.post('/api/projects/:pid/ai/local', beta, async (req) => {
    const prompt = req.body?.prompt;
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 20000) {
      throw new HttpError(400, 'Prompt attendu : 20 000 caractères au maximum');
    }
    const pid = req.project.id;
    if (generating.has(pid)) throw new HttpError(409, 'L\'IA locale génère déjà une réponse pour ce projet');
    generating.add(pid);
    try {
      return { reponse: await localGenerate(prompt) };
    } finally {
      generating.delete(pid);
    }
  });

  app.post('/api/projects/:pid/ai/prompt', beta, async (req) => {
    const { id, type, style } = req.project;
    const { theme } = getProject(id);
    return {
      prompt: buildThemePrompt({
        pitch: field(req.body?.pitch, 5000),
        mood: field(req.body?.mood, 300),
        type,
        style,
        fonts: EMBEDDED_FONTS,
        // Police importée du client : gardée
        lockedFont: theme.fontUrl ? theme.font || 'police importée' : '',
        lockedBodyFont: theme.fontBodyUrl ? theme.fontBody || 'police importée' : '',
      }),
    };
  });

  app.post('/api/projects/:pid/ai/parse', beta, async (req) => {
    const text = req.body?.text;
    // Borne aussi le coût de la recherche du JSON
    if (typeof text !== 'string' || text.length > 20000) {
      throw new HttpError(400, 'Réponse attendue : 20 000 caractères au maximum');
    }
    return readAnswer(text, req.project.id);
  });

  // { theme, backgrounds, videoPrompt } : l'aperçu validé, revalidé comme une réponse d'IA
  app.post('/api/projects/:pid/ai/runs', beta, async (req) => {
    if (!getKey(req.user.id, 'magnific')) throw new HttpError(400, 'Ajoutez votre clé Magnific dans Mon compte');
    const { theme, backgrounds, videoPrompt } = readAnswer(JSON.stringify(req.body ?? {}), req.project.id);
    if (Object.values(backgrounds).some((d) => !d.trim())) {
      throw new HttpError(400, 'Descriptions des trois fonds attendues (début, pause, fin)');
    }
    return { run: startRun(req.project.id, req.user.id, { theme, backgrounds, videoPrompt }) };
  });

  app.get('/api/projects/:pid/ai/runs/current', beta, async (req) => ({ run: currentRun(req.project.id) }));

  app.post('/api/projects/:pid/ai/runs/:id/apply', beta, async (req) => {
    const pid = req.project.id;
    const row = ownRun(pid, Number(req.params.id), req.user.id);
    const { theme, backgrounds } = req.body ?? {};
    if (theme !== true && backgrounds !== true) throw new HttpError(400, 'Cochez le thème ou les fonds');
    if (row.step !== 'ready' && row.step !== 'applied') throw new HttpError(409, 'La génération n\'est pas prête');
    let media;
    if (backgrounds === true) {
      const { images, video } = row.result;
      const find = db.prepare('SELECT id FROM media WHERE filename = ? AND event_id = ?');
      media = Object.fromEntries(Object.entries({ intro: video, pause: images.pause, end: images.end })
        .map(([kind, filename]) => [kind, find.get(filename ?? null, pid)?.id]));
      if (!Object.values(media).every(Boolean)) {
        throw new HttpError(409, 'Un fond généré a été supprimé : relancez la génération');
      }
    }
    if (theme === true) {
      const patch = { ...row.input.theme };
      // Police importée après le lancement : gardée elle aussi
      const { theme: current } = getProject(pid);
      for (const [key] of FONTS) if (current[`${key}Url`]) delete patch[key];
      applyTheme(pid, req.project.style, patch);
    }
    if (media) setBackgrounds(pid, media);
    return { run: markApplied(pid, row.id) };
  });

  app.delete('/api/projects/:pid/ai/runs/:id', beta, async (req) => {
    const pid = req.project.id;
    // Prête, en échec ou en conversion (worker arrêté) : l'abandon n'engage plus de crédit, un auteur absent
    // ne bloque pas le projet
    return { run: removeRun(pid, ownRun(pid, Number(req.params.id), req.user.id, ['convert', 'ready', 'failed'])) };
  });
}
