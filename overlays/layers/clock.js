// Horloge + « EN DIRECT ». Heure locale du PC qui affiche l'overlay, corrigée sur le serveur.
import { serverNow } from '../lib/client.js';

export function createClock(stage) {
  const el = document.createElement('div');
  el.className = 'layer-clock';
  el.innerHTML = '<span class="clock-live"><i></i><b></b></span><span class="clock-time"></span>';
  stage.appendChild(el);
  const live = el.querySelector('.clock-live');
  const label = el.querySelector('.clock-live b');
  const time = el.querySelector('.clock-time');
  let cfg = {};

  function tick() {
    const d = new Date(serverNow());
    const pad = (n) => String(n).padStart(2, '0');
    time.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}${cfg.seconds ? `:${pad(d.getSeconds())}` : ''}`;
  }
  setInterval(tick, 1000);

  return function update(asset) {
    if (!asset) return;
    cfg = asset.config || {};
    el.dataset.pos = cfg.position || 'top-left';
    label.textContent = cfg.liveLabel || 'EN DIRECT';
    live.hidden = !cfg.live;
    tick();
    el.classList.toggle('is-visible', asset.visible);
  };
}
