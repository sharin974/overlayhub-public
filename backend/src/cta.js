// Appel à l'action : lancé à la demande (panel, Companion) ou automatiquement toutes les X minutes.
// visible = en cours ; l'overlay déroule les chaînes puis le serveur repasse visible à false.
// Minuteurs et dernier passage tenus par projet.
import { db } from './db/index.js';
import { getAsset, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';
import { layersOf } from './kits.js';

export const CTA_NETWORKS = ['twitch', 'tiktok', 'youtube', 'instagram', 'x', 'kick'];
const ANIM_MS = 1600; // entrée + sortie

const endTimers = new Map(); // projet -> fin du passage en cours
const lastPlay = new Map(); // projet -> heure du dernier passage
let startedAt = Date.now(); // sans passage depuis le démarrage : compté depuis le démarrage

const channels = (cfg) => CTA_NETWORKS.filter((n) => String(cfg[n] || '').trim());
const durationMs = (cfg) => channels(cfg).length * Math.min(60, Math.max(2, Number(cfg.duration) || 7)) * 1000 + ANIM_MS;

function setPlaying(projectId, playing) {
  const asset = getAsset(projectId, 'cta');
  if (!asset) return null;
  const updated = saveAssetConfig(projectId, 'cta', asset.config, playing);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}

export function playCta(projectId) {
  const asset = getAsset(projectId, 'cta');
  if (!asset || !channels(asset.config).length) return null;
  clearTimeout(endTimers.get(projectId));
  // Relance pendant un passage : on repart de zéro (masquer puis afficher)
  if (asset.visible) setPlaying(projectId, false);
  lastPlay.set(projectId, Date.now());
  const updated = setPlaying(projectId, true);
  endTimers.set(projectId, setTimeout(() => {
    endTimers.delete(projectId);
    setPlaying(projectId, false);
  }, durationMs(asset.config)));
  return updated;
}

export function stopCta(projectId) {
  clearTimeout(endTimers.get(projectId));
  endTimers.delete(projectId);
  return setPlaying(projectId, false);
}

export function ctaAction(projectId, action) {
  if (action === 'play' || action === 'show') return playCta(projectId);
  if (action === 'stop' || action === 'hide') return stopCta(projectId);
  if (action === 'toggle') return getAsset(projectId, 'cta')?.visible ? stopCta(projectId) : playCta(projectId);
  return undefined;
}

// Projet supprimé : plus de minuteur ni de relance pour lui
export function forgetCta(projectId) {
  clearTimeout(endTimers.get(projectId));
  endTimers.delete(projectId);
  lastPlay.delete(projectId);
}

// Démarrage (appelé par buildApp) : passages interrompus remis à faux, relance automatique vérifiée
// toutes les 10 s pour chaque projet (réglage « every » en minutes, 0 = jamais). Renvoie l'arrêt.
export function startCta() {
  startedAt = Date.now();
  // Un passage interrompu par un redémarrage ne doit pas rester « en cours »
  try {
    const playing = db.prepare("SELECT event_id FROM assets WHERE key = 'cta' AND visible = 1").pluck().all();
    for (const id of playing) setPlaying(id, false);
  } catch { /* rien */ }

  const interval = setInterval(() => {
    try {
      for (const row of db.prepare("SELECT e.id, e.type, e.layers FROM events e JOIN assets a ON a.event_id = e.id AND a.key = 'cta'").all()) {
        if (!layersOf(row).includes('cta')) continue; // élément retiré du projet : pas de relance
        const { id } = row;
        const asset = getAsset(id, 'cta');
        const every = Number(asset?.config.every) || 0;
        if (every > 0 && !asset.visible && Date.now() - (lastPlay.get(id) ?? startedAt) >= every * 60000) playCta(id);
      }
    } catch { /* base indisponible : on réessaiera */ }
  }, 10000);
  interval.unref();

  return () => {
    clearInterval(interval);
    for (const t of endTimers.values()) clearTimeout(t);
    endTimers.clear();
  };
}
