// Jeux IRL : épreuve du carton, annonce plein écran (masquée seule après la tenue, un minuteur par
// projet) et points d'une épreuve donnés à une équipe
import { db } from './db/index.js';
import { getAsset, listChallenges, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';
import { addPoints } from './routes/teams.js';

// Masquage de l'annonce en attente, par projet
const announceTimers = new Map();

function save(projectId, key, patch, visible) {
  const asset = getAsset(projectId, key);
  if (!asset) return null;
  const updated = saveAssetConfig(projectId, key, { ...asset.config, ...patch }, visible);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}

const findChallenge = (projectId, id) => listChallenges(projectId).find((c) => c.id === Number(id)) || null;

// Épreuve courante du carton, sinon la première ; null s'il n'y en a aucune
function currentChallenge(projectId) {
  const list = listChallenges(projectId);
  const current = getAsset(projectId, 'challenge')?.config.current;
  return list.find((c) => c.id === current) || list[0] || null;
}

// ---------- Carton ----------

export function showChallenge(projectId, id) {
  const c = findChallenge(projectId, id);
  return c ? save(projectId, 'challenge', { current: c.id }, true) : null;
}

// ---------- Annonce plein écran ----------

export function announceChallenge(projectId, id) {
  const c = findChallenge(projectId, id);
  if (!c) return null;
  const asset = save(projectId, 'announce', { current: c.id, shownAt: Date.now() }, true);
  armAnnounce(projectId, asset);
  return asset;
}

function hideAnnounce(projectId) {
  forgetAnnounce(projectId);
  return save(projectId, 'announce', {}, false);
}

// Masquage après « hold » secondes, compté depuis shownAt (stocké en base)
function armAnnounce(projectId, asset) {
  forgetAnnounce(projectId);
  if (!asset?.visible) return;
  const remaining = Number(asset.config.shownAt) + Number(asset.config.hold) * 1000 - Date.now();
  if (remaining <= 0) hideAnnounce(projectId);
  else announceTimers.set(projectId, setTimeout(() => hideAnnounce(projectId), remaining));
}

// Redémarrage de l'api pendant une annonce : minuteur réarmé, ou annonce masquée si la tenue est passée
export function restoreAnnounce() {
  try {
    const ids = db.prepare("SELECT event_id FROM assets WHERE key = 'announce' AND visible = 1").pluck().all();
    for (const id of ids) armAnnounce(id, getAsset(id, 'announce'));
  } catch { /* base indisponible : rien à faire */ }
}

// Projet supprimé ou annonce retirée : le masquage en attente tombe
export function forgetAnnounce(projectId) {
  clearTimeout(announceTimers.get(projectId));
  announceTimers.delete(projectId);
}

// Arrêt de l'application
export function cancelAllAnnounce() {
  for (const t of announceTimers.values()) clearTimeout(t);
  announceTimers.clear();
}

// ---------- Suivante, points, suppression ----------

// L'épreuve après la courante (boucle), sinon la première ; elle devient la courante du carton.
// what : « show » (carton) ou « announce » (annonce)
export function nextChallenge(projectId, what) {
  const list = listChallenges(projectId);
  if (!list.length) return null;
  const current = getAsset(projectId, 'challenge').config.current;
  const next = list[(list.findIndex((c) => c.id === current) + 1) % list.length];
  if (what === 'show') return showChallenge(projectId, next.id);
  save(projectId, 'challenge', { current: next.id });
  return announceChallenge(projectId, next.id);
}

export function awardChallenge(projectId, id, teamId) {
  const c = findChallenge(projectId, id);
  return c ? addPoints(projectId, teamId, c.points) : null;
}

// Épreuve supprimée : le carton et l'annonce qui la montraient sont masqués
export function dropChallenge(projectId, id) {
  if (getAsset(projectId, 'challenge').config.current === id) save(projectId, 'challenge', { current: null }, false);
  if (getAsset(projectId, 'announce').config.current === id) {
    forgetAnnounce(projectId);
    save(projectId, 'announce', { current: null }, false);
  }
}

// ---------- Actions Companion / panel ----------

export function challengeAction(projectId, action) {
  switch (action) {
    case 'next': return nextChallenge(projectId, 'show');
    case 'show': {
      const c = currentChallenge(projectId);
      return c ? showChallenge(projectId, c.id) : null;
    }
    case 'hide': return save(projectId, 'challenge', {}, false);
    case 'toggle': return challengeAction(projectId, getAsset(projectId, 'challenge')?.visible ? 'hide' : 'show');
    default: return undefined;
  }
}

export function announceAction(projectId, action) {
  if (action === 'hide') return hideAnnounce(projectId);
  if (action !== 'show') return undefined;
  const c = currentChallenge(projectId);
  return c ? announceChallenge(projectId, c.id) : null;
}
