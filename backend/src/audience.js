// Talkshow : question du public à l'antenne
import { getAsset, listAudience, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';
import { hideChat } from './chat.js';

function save(projectId, patch, visible) {
  const asset = getAsset(projectId, 'audience');
  if (!asset) return null;
  const updated = saveAssetConfig(projectId, 'audience', { ...asset.config, ...patch }, visible);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}

export function showAudienceQuestion(projectId, id) {
  const q = listAudience(projectId).find((x) => x.id === Number(id));
  if (!q) return null;
  if (getAsset(projectId, 'chat')?.visible) hideChat(projectId);
  return save(projectId, { current: q.id }, true);
}

// La question après la courante (boucle), sinon la première
export function nextAudienceQuestion(projectId) {
  const list = listAudience(projectId);
  if (!list.length) return null;
  const current = getAsset(projectId, 'audience').config.current;
  const next = list[(list.findIndex((q) => q.id === current) + 1) % list.length];
  return showAudienceQuestion(projectId, next.id);
}

// Question supprimée : masquée si c'était la courante
export function dropAudienceQuestion(projectId, id) {
  if (getAsset(projectId, 'audience').config.current === id) save(projectId, { current: null }, false);
}

// Actions Companion / panel
export function audienceAction(projectId, action) {
  switch (action) {
    case 'next': return nextAudienceQuestion(projectId);
    case 'hide': return save(projectId, {}, false);
    case 'toggle': {
      const asset = getAsset(projectId, 'audience');
      if (asset?.visible) return save(projectId, {}, false);
      // Réaffiche la question courante, sinon la première
      return showAudienceQuestion(projectId, asset?.config.current) || nextAudienceQuestion(projectId);
    }
    default: return undefined;
  }
}
