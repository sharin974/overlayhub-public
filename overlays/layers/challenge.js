// Carton d'épreuve (Jeux IRL) : « Épreuve 2 · 3 points en jeu » au-dessus du nom de l'épreuve courante.
import { el } from '../lib/client.js';

// Ligne au-dessus du nom ; '' si rien à afficher (aussi utilisée par l'annonce plein écran)
export function challengeLabel(challenge, { showNumber, showPoints } = {}) {
  const parts = [];
  if (showNumber && challenge?.number) parts.push(`Épreuve ${challenge.number}`);
  const p = Number(challenge?.points) || 0;
  if (showPoints && p > 0) parts.push(`${p} point${p > 1 ? 's' : ''} en jeu`);
  return parts.join(' · ');
}

export function createChallenge(stage) {
  const box = el('div', 'layer-challenge');
  const label = el('div', 'challenge-label');
  const name = el('div', 'challenge-name');
  box.append(label, name);
  stage.appendChild(box);
  let asset = null;
  let list = [];

  function render() {
    const cfg = asset?.config || {};
    const c = list.find((x) => x.id === cfg.current);
    // Masqué : le contenu reste en place pendant le fondu de sortie
    if (c) {
      label.textContent = challengeLabel(c, cfg);
      label.hidden = !label.textContent;
      name.textContent = c.name;
    }
    box.classList.toggle('is-visible', !!(asset?.visible && c));
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setChallenges: (l) => { list = l || []; render(); },
    element: box,
  };
}
