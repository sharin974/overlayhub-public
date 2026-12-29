// Lower thirds : un seul à l'antenne par projet, file d'attente = ordre de la bibliothèque
import { db } from './db/index.js';
import { getAsset, getLowerthird, listLowerthirds, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';

// Masquage automatique en attente, par projet
const autoHideTimers = new Map();

function saveLower(projectId, visible, current, extra = {}) {
  const lower = getAsset(projectId, 'lower');
  const updated = saveAssetConfig(projectId, 'lower', { ...lower.config, current, ...extra }, visible);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}

export function showLowerthird(projectId, id) {
  const lt = getLowerthird(projectId, id);
  if (!lt) return null;
  const lower = saveLower(projectId, true, lt.id, { shownAt: Date.now() });
  broadcast(projectId, 'lowerthird:show', lt);
  armAutoHide(projectId, lower);
  return { lowerthird: lt, asset: lower };
}

// Masquage automatique après « duration » secondes, compté depuis shownAt (stocké en base)
function armAutoHide(projectId, lower) {
  cancelAutoHide(projectId);
  const duration = Number(lower?.config.duration) || 0;
  if (!lower?.visible || duration <= 0) return;
  const shownAt = Number(lower.config.shownAt) || Date.now();
  const remaining = shownAt + duration * 1000 - Date.now();
  if (remaining <= 0) hideLowerthird(projectId);
  else autoHideTimers.set(projectId, setTimeout(() => hideLowerthird(projectId), remaining));
}

// Redémarrage de l'api pendant un affichage : les minuteurs en mémoire sont perdus, on les réarme pour
// chaque projet dont le lower third est visible (ou on masque tout de suite si le délai est dépassé)
export function restoreAutoHide() {
  try {
    const ids = db.prepare("SELECT event_id FROM assets WHERE key = 'lower' AND visible = 1").pluck().all();
    for (const id of ids) armAutoHide(id, getAsset(id, 'lower'));
  } catch { /* base indisponible : rien à faire */ }
}

// Projet supprimé : le masquage automatique en attente ne doit plus le toucher
export function cancelAutoHide(projectId) {
  clearTimeout(autoHideTimers.get(projectId));
  autoHideTimers.delete(projectId);
}

// Arrêt de l'application : tous les minuteurs tombent (comme à l'arrêt du processus)
export function cancelAllAutoHide() {
  for (const t of autoHideTimers.values()) clearTimeout(t);
  autoHideTimers.clear();
}

export function hideLowerthird(projectId) {
  cancelAutoHide(projectId);
  const lower = getAsset(projectId, 'lower');
  const updated = saveLower(projectId, false, lower.config.current);
  broadcast(projectId, 'lowerthird:hide', null);
  return { lowerthird: null, asset: updated };
}

// Suivant / précédent dans la bibliothèque (boucle). Sans courant : le premier.
function step(projectId, dir) {
  const list = listLowerthirds(projectId);
  if (!list.length) return null;
  const current = getAsset(projectId, 'lower').config.current;
  const i = list.findIndex((l) => l.id === current);
  const next = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
  return showLowerthird(projectId, list[next].id);
}

// Actions Companion / panel sur la clé « lower »
export function lowerAction(projectId, action) {
  const lower = getAsset(projectId, 'lower');
  switch (action) {
    case 'next': return step(projectId, 1);
    case 'prev': return step(projectId, -1);
    case 'hide': return hideLowerthird(projectId);
    case 'show': {
      const current = lower.config.current && getLowerthird(projectId, lower.config.current);
      return current ? showLowerthird(projectId, current.id) : step(projectId, 1);
    }
    case 'toggle': return lower.visible ? hideLowerthird(projectId) : lowerAction(projectId, 'show');
    default: return undefined;
  }
}
