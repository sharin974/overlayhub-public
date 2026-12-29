// Rotation de logos dans un emplacement : fondu ou rotation 3D vers le haut / le bas
// effect : 'fade' | 'flip-up' | 'flip-down' ; interval en secondes
import { img } from './client.js';

export function createRotator(container) {
  container.classList.add('rot');
  let timer = null;
  let signature = '';

  return function update(items, { effect = 'fade', interval = 6 } = {}) {
    container.dataset.effect = effect;
    const sig = JSON.stringify([items.map((i) => i.url), interval]);
    if (sig === signature) return;
    signature = sig;

    clearInterval(timer);
    container.replaceChildren(...items.map((s) => img(s.url, s.name)));
    const nodes = [...container.children];
    if (!nodes.length) return;
    let i = 0;
    nodes[0].classList.add('is-active');
    if (nodes.length < 2) return;

    timer = setInterval(() => {
      const prev = nodes[i];
      i = (i + 1) % nodes.length;
      prev.classList.replace('is-active', 'is-leaving');
      nodes[i].classList.add('is-active');
      setTimeout(() => prev.classList.remove('is-leaving'), 900);
    }, Math.max(Number(interval) || 6, 2) * 1000);
  };
}
