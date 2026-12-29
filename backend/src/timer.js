// Chrono : le serveur garde le départ (startedAt) et le temps cumulé (elapsed), en millisecondes ;
// l'overlay calcule l'affichage à partir de serverTime
import { getAsset, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';

export function timerAction(projectId, action) {
  const timer = getAsset(projectId, 'timer');
  if (!timer) return null;
  const { config } = timer;
  let patch = {};
  let { visible } = timer;
  switch (action) {
    case 'start':
      // Déjà lancé : le départ ne change pas
      if (!config.running) patch = { running: true, startedAt: Date.now() };
      visible = true;
      break;
    case 'pause':
      if (config.running) patch = { running: false, startedAt: 0, elapsed: config.elapsed + Date.now() - config.startedAt };
      break;
    case 'reset': patch = { running: false, startedAt: 0, elapsed: 0 }; break;
    case 'show': visible = true; break;
    case 'hide': visible = false; break;
    case 'toggle': visible = !visible; break;
    default: return undefined;
  }
  const updated = saveAssetConfig(projectId, 'timer', { ...config, ...patch }, visible);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}
