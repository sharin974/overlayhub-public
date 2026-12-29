// Annonce plein écran d'une épreuve (Jeux IRL) : numéro, nom en grand, points en jeu.
// Fond opaque (var(--bg)) ou semi-transparent (« seeThrough »). Entrée / sortie : classes is-in / is-out,
// les animations viennent de la feuille de style. La sortie est décidée par le serveur (visible repasse à faux).
import { el } from '../lib/client.js';
import { textOn } from '../lib/color.js';
import { challengeLabel } from './challenge.js';

export function createAnnounce(stage) {
  const box = el('div', 'layer-announce');
  const content = el('div', 'announce-content');
  const number = el('div', 'announce-number');
  const name = el('div', 'announce-name');
  const points = el('div', 'announce-points');
  content.append(number, name, points);
  box.append(content);
  stage.appendChild(box);
  let asset = null;
  let list = [];
  let shown = false;

  function render() {
    const cfg = asset?.config || {};
    const c = list.find((x) => x.id === cfg.current);
    const visible = !!(asset?.visible && c);
    if (c) {
      number.textContent = challengeLabel(c, { showNumber: cfg.showNumber });
      number.hidden = !number.textContent;
      name.textContent = c.name;
      points.textContent = challengeLabel(c, { showPoints: cfg.showPoints });
      points.hidden = !points.textContent;
    }
    box.classList.toggle('is-see-through', !!cfg.seeThrough);
    if (visible === shown) return;
    shown = visible;
    if (visible) {
      // Texte de la pastille des points lisible sur l'accent du thème (posé avant chaque entrée)
      const primary = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
      box.style.setProperty('--primary-text', textOn(primary));
      box.classList.remove('is-out');
      // Une image à l'état de départ, puis l'entrée (la transition part bien de zéro)
      requestAnimationFrame(() => requestAnimationFrame(() => { if (shown) box.classList.add('is-in'); }));
    } else {
      box.classList.remove('is-in');
      box.classList.add('is-out');
    }
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setChallenges: (l) => { list = l || []; render(); },
  };
}
