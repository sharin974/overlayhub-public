// Appel à l'action (bas de l'écran) : sort du bas, enchaîne les chaînes (Twitch, TikTok…), puis redescend.
// L'état « en cours » vient du serveur (visible) ; le déroulé est fait ici.
import { el } from '../lib/client.js';
import { NETWORKS } from '../lib/networks.js';

const ORDER = ['twitch', 'tiktok', 'youtube', 'instagram', 'x', 'kick'];

export function createCta(stage) {
  const root = el('div', 'layer-cta');
  const card = el('div', 'cta-card');
  root.append(card);
  stage.appendChild(root);

  let timers = [];
  let playing = false;
  const clear = () => { timers.forEach(clearTimeout); timers = []; };

  function slide(cfg, net, handle) {
    const n = NETWORKS[net];
    const s = el('div', 'cta-slide');
    const icon = el('div', 'cta-icon');
    icon.style.background = n.color;
    icon.innerHTML = n.icon; // SVG fixe défini dans networks.js (pas de donnée utilisateur)
    const text = el('div', 'cta-text');
    const line = el('div', 'cta-line');
    line.append(document.createTextNode(`${cfg.text || 'Suivez-nous sur'} `), el('strong', '', n.name));
    text.append(line, el('div', 'cta-handle', n.handle(handle.replace(/^@/, ''))));
    s.append(icon, text);
    return s;
  }

  function play(cfg) {
    clear();
    const list = ORDER.filter((n) => String(cfg[n] || '').trim()).map((n) => [n, String(cfg[n]).trim()]);
    if (!list.length) return;
    const per = Math.min(60, Math.max(2, Number(cfg.duration) || 7)) * 1000;
    root.dataset.pos = cfg.position || 'bottom-left';
    card.replaceChildren();

    list.forEach(([net, handle], i) => {
      timers.push(setTimeout(() => {
        const next = slide(cfg, net, handle);
        const prev = card.querySelector('.cta-slide.is-active');
        card.append(next);
        requestAnimationFrame(() => requestAnimationFrame(() => next.classList.add('is-active')));
        if (prev) {
          prev.classList.remove('is-active');
          prev.classList.add('is-leaving');
          timers.push(setTimeout(() => prev.remove(), 700));
        }
        if (i === 0) root.classList.add('is-visible');
      }, i * per));
    });
    // Sortie après la dernière chaîne
    timers.push(setTimeout(() => root.classList.remove('is-visible'), list.length * per));
  }

  function stop() {
    clear();
    root.classList.remove('is-visible');
  }

  // a = asset « cta »
  return (a) => {
    if (a.visible && !playing) play(a.config);
    else if (!a.visible && playing) stop();
    playing = a.visible;
  };
}
