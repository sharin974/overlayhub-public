// Assets permanents (logo, partenaires, horloge, lower, quiz, scores) : affichage, réglages, images
import { db, ASSET_DEFAULTS, ASSET_ENUMS, ASSET_READONLY, ASSET_MEDIA_SLOTS, ASSET_LIMITS, ASSET_TEXT_LIMITS } from '../db/index.js';
import { getAsset, saveAssetConfig } from '../state.js';
import { broadcast } from '../ws/hub.js';
import { loadProject } from '../access.js';
import { controlRoute } from '../control.js';
import { saveImageFromRequest, deleteMediaIfUnused, mediaIdFromUrl, mediaUrlFromId } from '../media.js';
import { mergeSettings } from '../validate.js';
import { lowerAction, showLowerthird } from '../lower.js';
import { quizAction, showQuestion } from '../quiz.js';
import { ctaAction } from '../cta.js';
import { challengeAction, announceAction } from '../challenges.js';
import { timerAction } from '../timer.js';
import { audienceAction } from '../audience.js';
import { chatAction } from '../chat.js';

const VISIBILITY = ['show', 'hide', 'toggle'];

function setVisible(projectId, key, action) {
  const asset = getAsset(projectId, key);
  if (!asset) return null;
  const visible = action === 'toggle' ? !asset.visible : action === 'show';
  const updated = saveAssetConfig(projectId, key, asset.config, visible);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}

// Actions par clé : certaines clés ont leurs propres actions, les autres show/hide/toggle
export function runAction(projectId, key, action) {
  if (key === 'lower') return lowerAction(projectId, action);
  if (key === 'quiz') return quizAction(projectId, action);
  if (key === 'cta') return ctaAction(projectId, action);
  if (key === 'challenge') return challengeAction(projectId, action);
  if (key === 'announce') return announceAction(projectId, action);
  if (key === 'timer') return timerAction(projectId, action);
  if (key === 'audience') return audienceAction(projectId, action);
  if (key === 'chat') return chatAction(projectId, action);
  return VISIBILITY.includes(action) ? setVisible(projectId, key, action) : undefined;
}

function actionHandler(req, reply) {
  const result = runAction(req.project.id, req.params.key, req.params.action);
  if (result === undefined) return reply.code(400).send({ error: 'Action inconnue' });
  if (result === null) return reply.code(404).send({ error: 'Introuvable' });
  return result;
}

export async function assetRoutes(app) {
  const project = { preHandler: loadProject };

  // Panel
  app.post('/api/projects/:pid/assets/:key/:action', project, actionHandler);

  // Companion / Stream Deck (Generic HTTP : POST ; GET si CONTROL_ALLOW_GET=true) : req.project posé par la clé de pilotage
  controlRoute(app, '/:key/:action', actionHandler);
  controlRoute(app, '/lowerthird/:id/show', async (req, reply) =>
    showLowerthird(req.project.id, Number(req.params.id)) ?? reply.code(404).send({ error: 'Lower third introuvable' }));
  controlRoute(app, '/question/:id/show', async (req, reply) =>
    showQuestion(req.project.id, Number(req.params.id)) ?? reply.code(404).send({ error: 'Question introuvable' }));

  // Réglages
  app.patch('/api/projects/:pid/assets/:key/config', project, async (req, reply) => {
    const { key } = req.params;
    const pid = req.project.id;
    const asset = getAsset(pid, key);
    if (!asset || !ASSET_DEFAULTS[key]) return reply.code(404).send({ error: 'Asset inconnu' });
    const cfg = mergeSettings(ASSET_DEFAULTS[key], asset.config, req.body, {
      enums: ASSET_ENUMS[key], readonly: ASSET_READONLY[key],
    });
    for (const [k, [min, max]] of Object.entries(ASSET_LIMITS[key] || {})) {
      cfg[k] = Math.round(Math.min(max, Math.max(min, cfg[k])));
    }
    for (const [k, max] of Object.entries(ASSET_TEXT_LIMITS[key] || {})) cfg[k] = cfg[k].slice(0, max);
    const updated = saveAssetConfig(pid, key, cfg);
    broadcast(pid, 'asset:update', updated);
    return updated;
  });

  // Image : principale (logo) ou emplacement nommé (?slot=winImage pour les scores)
  app.put('/api/projects/:pid/assets/:key/media', project, async (req, reply) => {
    const pid = req.project.id;
    const { key } = req.params;
    const { slot } = req.query;
    const asset = getAsset(pid, key);
    if (!asset) return reply.code(404).send({ error: 'Asset inconnu' });
    if (slot && !ASSET_MEDIA_SLOTS[key]?.includes(slot)) return reply.code(400).send({ error: 'Emplacement inconnu' });

    const { mediaId } = await saveImageFromRequest(req, pid);
    let updated;
    if (slot) {
      const oldId = mediaIdFromUrl(asset.config[slot]);
      updated = saveAssetConfig(pid, key, { ...asset.config, [slot]: mediaUrlFromId(mediaId) });
      deleteMediaIfUnusedByConfig(oldId);
    } else {
      const old = db.prepare('SELECT media_id FROM assets WHERE event_id = ? AND key = ?').get(pid, key);
      db.prepare('UPDATE assets SET media_id = ? WHERE event_id = ? AND key = ?').run(mediaId, pid, key);
      deleteMediaIfUnused(old?.media_id);
      updated = getAsset(pid, key);
    }
    broadcast(pid, 'asset:update', updated);
    return updated;
  });

  app.delete('/api/projects/:pid/assets/:key/media', project, async (req, reply) => {
    const pid = req.project.id;
    const { key } = req.params;
    const { slot } = req.query;
    const asset = getAsset(pid, key);
    if (!asset) return reply.code(404).send({ error: 'Asset inconnu' });
    let updated;
    if (slot) {
      if (!ASSET_MEDIA_SLOTS[key]?.includes(slot)) return reply.code(400).send({ error: 'Emplacement inconnu' });
      const oldId = mediaIdFromUrl(asset.config[slot]);
      updated = saveAssetConfig(pid, key, { ...asset.config, [slot]: '' });
      deleteMediaIfUnusedByConfig(oldId);
    } else {
      const old = db.prepare('SELECT media_id FROM assets WHERE event_id = ? AND key = ?').get(pid, key);
      db.prepare('UPDATE assets SET media_id = NULL WHERE event_id = ? AND key = ?').run(pid, key);
      deleteMediaIfUnused(old?.media_id);
      updated = getAsset(pid, key);
    }
    broadcast(pid, 'asset:update', updated);
    return updated;
  });
}

// Un média d'emplacement n'est référencé que par son URL dans un réglage : vérifie qu'aucun autre réglage ne l'utilise
function deleteMediaIfUnusedByConfig(mediaId) {
  if (!mediaId) return;
  const url = mediaUrlFromId(mediaId);
  const stillUsed = db.prepare('SELECT 1 FROM assets WHERE instr(config, ?) > 0 LIMIT 1').get(`"${url}"`);
  if (!stillUsed) deleteMediaIfUnused(mediaId);
}
