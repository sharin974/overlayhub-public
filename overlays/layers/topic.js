// Carton de sujet (talkshow) : petit intitulé (« Sujet ») au-dessus du sujet en cours.
import { el } from '../lib/client.js';

export function createTopic(stage) {
  const box = el('div', 'layer-topic');
  const label = el('div', 'topic-label');
  const text = el('div', 'topic-text');
  box.append(label, text);
  stage.appendChild(box);

  return {
    setAsset: (a) => {
      const cfg = a?.config || {};
      const t = String(cfg.text || '').trim();
      if (t) {
        label.textContent = cfg.label || '';
        label.hidden = !label.textContent;
        text.textContent = t;
      }
      box.classList.toggle('is-visible', !!(a?.visible && t));
    },
  };
}
