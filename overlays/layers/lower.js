// Calque lower third : charge le gabarit overlays/templates/lower/<nom>.html,
// remplit les champs data-field, anime l'entrée (classe is-in) et la sortie.
const cache = new Map();

async function loadTemplate(name) {
  if (!cache.has(name)) {
    cache.set(name, fetch(`/o/templates/lower/${encodeURIComponent(name)}.html`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
      .then((html) => {
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        // Styles du gabarit injectés une seule fois dans <head>
        tpl.content.querySelectorAll('style, link[rel="stylesheet"]').forEach((s) => document.head.appendChild(s));
        return tpl;
      })
      .catch((err) => { cache.delete(name); throw err; }));
  }
  return cache.get(name);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createLower(stage) {
  const layer = document.createElement('div');
  layer.className = 'layer-lower';
  stage.appendChild(layer);

  let shown = null;          // { id, el }
  let queue = Promise.resolve();

  async function out() {
    if (!shown) return;
    const { el } = shown;
    shown = null;
    el.classList.remove('is-in');
    el.classList.add('is-out');
    await wait(Number(el.dataset.outMs || 500));
    el.remove();
  }

  async function show(lt) {
    let tpl;
    try {
      tpl = await loadTemplate(lt.template || 'default');
    } catch {
      tpl = await loadTemplate('default');
    }
    const root = tpl.content.firstElementChild.cloneNode(true);
    root.dataset.kind = lt.kind || 'text';
    root.dataset.network = lt.socialNetwork || '';
    // Texte uniquement (jamais de HTML injecté)
    root.querySelectorAll('[data-field]').forEach((f) => {
      const v = lt[f.dataset.field] ?? '';
      f.textContent = v;
      f.hidden = !v;
    });
    if (shown?.id === lt.id) {
      // Même lower third modifié : remplacement du texte sans animation
      shown.el.replaceChildren(...root.childNodes);
      shown.el.dataset.kind = root.dataset.kind;
      shown.el.dataset.network = root.dataset.network;
      return;
    }
    await out();
    layer.appendChild(root);
    root.getBoundingClientRect(); // force le rendu avant l'animation
    root.classList.add('is-in');
    shown = { id: lt.id, el: root };
  }

  // Les ordres s'enchaînent dans l'ordre reçu
  const enqueue = (fn) => { queue = queue.then(fn, fn); };

  return {
    show: (lt) => enqueue(() => (lt ? show(lt) : out())),
    hide: () => enqueue(out),
  };
}
