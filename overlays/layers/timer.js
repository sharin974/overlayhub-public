// Chrono (compte à rebours ou temps écoulé) piloté par le serveur.
// Rafraîchi par requestAnimationFrame seulement quand il est visible et en marche, et seulement quand
// la seconde affichée change ; rien ne tourne sinon.
import { el, serverNow } from '../lib/client.js';
import { timerMs, formatTimer, nextChangeIn } from '../lib/timer.js';

export function createTimer(stage) {
  const box = el('div', 'layer-timer');
  const label = el('div', 'timer-label');
  const digits = el('div', 'timer-digits', '0:00');
  box.append(label, digits);
  stage.appendChild(box);
  let cfg = {};
  let visible = false;
  let pending = null;
  let frame = 0;

  function stop() {
    clearTimeout(pending);
    cancelAnimationFrame(frame);
    pending = null;
    frame = 0;
  }

  function draw() {
    frame = 0;
    const ms = timerMs(cfg, serverNow());
    const text = formatTimer(ms, cfg.mode);
    if (digits.textContent !== text) digits.textContent = text;
    const done = cfg.mode !== 'up' && ms === 0;
    box.classList.toggle('is-done', done);
    if (!visible || !cfg.running || done) return;
    pending = setTimeout(() => {
      pending = null;
      frame = requestAnimationFrame(draw);
    }, nextChangeIn(ms, cfg.mode));
  }

  return {
    setAsset: (a) => {
      cfg = a?.config || {};
      visible = !!a?.visible;
      label.textContent = cfg.label || '';
      label.hidden = !label.textContent;
      box.classList.toggle('is-visible', visible);
      stop();
      draw();
    },
  };
}
