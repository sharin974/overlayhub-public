// Partenaires hors du cadre : carrousel (bas droite, avec effet) ou ticker (bandeau défilant en bas)
// Bandeau : un changement de liste ou de vitesse attend la fin du tour en cours (pas de saut à l'antenne) ;
// le titre change tout de suite, sans toucher au défilement.
import { el, img } from '../lib/client.js';
import { createRotator } from '../lib/rotator.js';

export function createSponsors(stage) {
  const box = el('div', 'layer-sponsors');
  const label = el('div', 'sponsors-label');
  const viewport = el('div', 'sponsors-viewport');
  box.append(label, viewport);
  stage.appendChild(box);

  let asset = null;
  let sponsors = [];
  let mode = '';
  let trackSig = '';
  let track = null;
  let rotate = null;
  let pending = null; // reconstruction du bandeau en attente de la fin du tour

  function buildTicker(list, speed) {
    const t = el('div', 'sponsors-track');
    for (let k = 0; k < 2; k++) list.forEach((s) => t.appendChild(img(s.url, s.name)));
    viewport.replaceChildren(t);
    track = t;
    Promise.all([...t.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))).then(() => {
      if (track !== t) return;
      t.style.animationDuration = `${Math.max(t.scrollWidth / 2 / (Number(speed) || 60), 5)}s`;
      t.classList.add('is-running');
    });
    // Fin de tour : position identique au départ, on peut appliquer un changement sans saut visible
    t.addEventListener('animationiteration', () => {
      if (pending && track === t) {
        const p = pending;
        pending = null;
        buildTicker(p.list, p.speed);
      }
    });
  }

  function render() {
    const cfg = asset?.config || {};
    const list = sponsors.filter((s) => s.active && s.url);
    const visible = !!asset?.visible && cfg.mode !== 'bug' && list.length > 0;
    const wasVisible = box.classList.contains('is-visible');
    box.classList.toggle('is-visible', visible);
    if (cfg.mode === 'bug') return;

    label.textContent = cfg.label || '';
    label.hidden = !cfg.label;

    if (cfg.mode !== mode) {
      // Changement de mode : reconstruction immédiate
      mode = cfg.mode;
      box.dataset.mode = mode;
      trackSig = '';
      track = null;
      pending = null;
      rotate?.([], {}); // arrête la rotation précédente
      rotate = null;
      viewport.replaceChildren();
      viewport.className = 'sponsors-viewport';
    }

    if (mode === 'ticker') {
      const sig = JSON.stringify([cfg.speed, list.map((s) => s.url)]);
      if (sig === trackSig) return;
      trackSig = sig;
      // À l'antenne et déjà en train de défiler : on attend la fin du tour
      if (track?.classList.contains('is-running') && wasVisible && visible) pending = { list, speed: cfg.speed };
      else { pending = null; buildTicker(list, cfg.speed); }
    } else {
      if (!rotate) rotate = createRotator(viewport);
      rotate(list, { effect: cfg.effect, interval: cfg.interval });
    }
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setSponsors: (l) => { sponsors = l || []; render(); },
    element: box,
    isTicker: () => mode === 'ticker' && box.classList.contains('is-visible'),
  };
}
