// Apparence propre à un projet : position des éléments et polices de la DA
import { db } from '../db/index.js';
import { POSITION_KEYS } from '../kits.js';
import { HttpError } from '../errors.js';
import { loadProject } from '../access.js';
import { cleanPosition } from '../validate.js';
import { saveFontFromRequest, deleteFontIfUnused } from '../media.js';
import { getProject } from '../state.js';
import { broadcast } from '../ws/hub.js';

// Emplacement de police -> réglage du thème
const FONT_SLOTS = { font: 'fontUrl', fontBody: 'fontBodyUrl' };

// Prévient les overlays du projet et renvoie le projet à jour
function publish(id) {
  const event = getProject(id);
  broadcast(id, 'event:update', event);
  return event;
}

function positionKey(req) {
  const { key } = req.params;
  if (!POSITION_KEYS.includes(key)) throw new HttpError(400, 'Position invalide');
  return key;
}

function saveLayout(id, layout) {
  db.prepare('UPDATE events SET layout = ? WHERE id = ?').run(JSON.stringify(layout), id);
  return { layout: publish(id).layout };
}

function fontSetting(req) {
  const { slot } = req.params;
  if (!Object.hasOwn(FONT_SLOTS, slot)) throw new HttpError(400, 'Emplacement inconnu');
  return FONT_SLOTS[slot];
}

// Enregistre l'adresse d'une police ('' : aucune) et supprime le fichier remplacé
function saveFont(id, setting, url) {
  const cfg = JSON.parse(db.prepare('SELECT config FROM events WHERE id = ?').pluck().get(id) || '{}');
  const { [setting]: old, ...theme } = cfg.theme ?? {};
  if (url) theme[setting] = url;
  db.prepare('UPDATE events SET config = ? WHERE id = ?').run(JSON.stringify({ ...cfg, theme }), id);
  deleteFontIfUnused(old);
  return { theme: publish(id).theme };
}

export async function lookRoutes(app) {
  const project = { preHandler: loadProject };

  // { x, y, scale } : décalage par rapport à la position du style
  app.put('/api/projects/:pid/layout/:key', project, async (req) => {
    const key = positionKey(req);
    const position = cleanPosition(req.body);
    const { id } = req.project;
    return saveLayout(id, { ...getProject(id).layout, [key]: position });
  });

  // Retour à la position du style, pour un élément ou pour tous
  app.delete('/api/projects/:pid/layout/:key', project, async (req) => {
    const key = positionKey(req);
    const { id } = req.project;
    const { [key]: _, ...layout } = getProject(id).layout;
    return saveLayout(id, layout);
  });

  app.delete('/api/projects/:pid/layout', project, async (req) => saveLayout(req.project.id, {}));

  // Police de la DA : slot « font » (titres) ou « fontBody » (textes)
  app.put('/api/projects/:pid/theme/font/:slot', project, async (req) => {
    const setting = fontSetting(req);
    const { url } = await saveFontFromRequest(req, req.project.id);
    return saveFont(req.project.id, setting, url);
  });

  app.delete('/api/projects/:pid/theme/font/:slot', project, async (req) =>
    saveFont(req.project.id, fontSetting(req), ''));
}
