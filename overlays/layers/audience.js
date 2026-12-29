// Question du public à l'antenne (talkshow) : intitulé, question, auteur.
import { el } from '../lib/client.js';

export function createAudience(stage) {
  const box = el('div', 'layer-audience');
  const label = el('div', 'audience-label');
  const text = el('div', 'audience-text');
  const author = el('div', 'audience-author');
  box.append(label, text, author);
  stage.appendChild(box);
  let asset = null;
  let list = [];

  function render() {
    const cfg = asset?.config || {};
    const q = list.find((x) => x.id === cfg.current);
    if (q) {
      label.textContent = cfg.label || '';
      label.hidden = !label.textContent;
      text.textContent = q.text;
      author.textContent = q.author ? `— ${q.author}` : '';
      author.hidden = !q.author;
    }
    box.classList.toggle('is-visible', !!(asset?.visible && q));
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setQuestions: (l) => { list = l || []; render(); },
  };
}
