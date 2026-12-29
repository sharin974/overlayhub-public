// Style du kit (mignon / corporate / gaming), positions réglées des éléments et polices de la DA.
// Rien ne touche au DOM à l'import (fonctions pures testées sous Node).

// « classique » = rendu d'origine (overlay.css seul) : pas de feuille de style en plus
export const KIT_STYLES = ['mignon', 'corporate', 'gaming'];

// Éléments déplaçables (même liste que POSITION_KEYS côté api) ; « screen » : bloc de texte des écrans
export const POSITION_KEYS = [
  'logo', 'clock', 'scoreboard', 'lower', 'sponsors', 'cta', 'quiz', 'challenge', 'timer', 'topic', 'audience', 'chat', 'screen',
];

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

// { x, y, scale } → transform CSS ; entrée absente ou invalide → 'none'
export function positionTransform(entry) {
  if (!entry || !finite(entry.x) || !finite(entry.y) || !finite(entry.scale) || entry.scale <= 0) return 'none';
  return `translate(${entry.x}px, ${entry.y}px) scale(${entry.scale})`;
}

const family = (f) => `"${String(f).replace(/"/g, '')}", system-ui, sans-serif`;

// Valeurs de --font / --font-body : fichier de la DA, sinon nom de police, sinon null (défaut de la feuille CSS)
export function fontStack(theme) {
  const t = theme || {};
  const font = t.fontUrl ? family('oh-font') : t.font ? family(t.font) : null;
  const fontBody = t.fontBodyUrl ? family('oh-font-body') : t.fontBody ? family(t.fontBody) : font;
  return { font, fontBody };
}

// Polices de la DA : une FontFace par famille, rechargée seulement si l'adresse change
const loaded = new Map(); // famille → { url, face }
export function loadDaFonts(theme) {
  if (typeof FontFace === 'undefined' || !document.fonts) return;
  for (const [fam, url] of [['oh-font', theme?.fontUrl], ['oh-font-body', theme?.fontBodyUrl]]) {
    const prev = loaded.get(fam);
    if ((prev?.url || '') === (url || '')) continue;
    if (prev) document.fonts.delete(prev.face);
    loaded.delete(fam);
    if (!url) continue;
    const face = new FontFace(fam, `url("${String(url).replace(/["\\]/g, '')}")`);
    document.fonts.add(face);
    face.load().catch(() => console.warn(`Police de la DA illisible : ${url}`));
    loaded.set(fam, { url, face });
  }
}

// html[data-kit="<style>"] + un seul <link id="kit-style"> vers /o/styles/<style>.css
export function applyKitStyle(style) {
  const kit = KIT_STYLES.includes(style) ? style : 'classique';
  document.documentElement.dataset.kit = kit;
  let link = document.getElementById('kit-style');
  if (kit === 'classique') {
    link?.remove();
    return;
  }
  const href = `/o/styles/${kit}.css`;
  if (!link) {
    link = Object.assign(document.createElement('link'), { id: 'kit-style', rel: 'stylesheet' });
    document.head.appendChild(link);
  }
  if (link.getAttribute('href') !== href) link.setAttribute('href', href);
}

// Enveloppe d'un élément déplaçable : son transform vient de --pos-<clé> (posée par applyLayout).
// Attention (feuilles de style des kits) : une enveloppe dont la position est réglée a un transform, elle devient
// donc un contexte d'empilement et le bloc conteneur de ses descendants (z-index, position: fixed restent dedans).
export function positionWrapper(stage, key) {
  const wrap = document.createElement('div');
  wrap.className = 'pos';
  wrap.dataset.pos = key;
  wrap.style.transform = `var(--pos-${key}, none)`;
  stage.appendChild(wrap);
  return wrap;
}

// ---------- Origine de l'échelle : centre de la boîte affichée, au repos ----------
// On mesure des boîtes de mise en page (offset*), pas des rectangles à l'écran : le transform de
// l'enveloppe n'y entre pas, et celui de chaque élément est pris à sa valeur d'ARRIVÉE (fin de la
// transition en cours). Ainsi l'animation d'entrée ou de sortie d'un calque ne déplace pas l'origine.

// Boîte { left, top, right, bottom } transformée par une matrice 2D { a, b, c, d, e, f } autour de
// l'origine { x, y } (repère de la boîte) : boîte englobante des quatre coins
export function transformBox(box, m, origin) {
  const pts = [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]]
    .map(([x, y]) => {
      const dx = x - origin.x;
      const dy = y - origin.y;
      return [origin.x + m.a * dx + m.c * dy + m.e, origin.y + m.b * dx + m.d * dy + m.f];
    });
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

// Union des boîtes non vides ; null s'il n'y en a aucune
export function unionBox(boxes) {
  let u = null;
  for (const b of boxes) {
    if (!b || !(b.right - b.left > 0.5) || !(b.bottom - b.top > 0.5)) continue;
    u = u
      ? { left: Math.min(u.left, b.left), top: Math.min(u.top, b.top), right: Math.max(u.right, b.right), bottom: Math.max(u.bottom, b.bottom) }
      : { ...b };
  }
  return u;
}

// Conteneur qui couvre toute la scène (ex. .layer-lower) : on regarde ce qu'il contient
export const coversStage = (box, w, h) => box.right - box.left >= w - 1 && box.bottom - box.top >= h - 1;

// Mutations qui ne changent que du texte (horloge, compte à rebours) : pas de remesure
export const textOnly = (record) => record.type === 'childList'
  && [...record.addedNodes, ...record.removedNodes].every((n) => n.nodeType === 3);

// Valeur d'arrivée d'une propriété : fin de la transition CSS en cours, sinon valeur calculée
function target(el, prop) {
  for (const a of el.getAnimations?.() ?? []) {
    if (a.transitionProperty !== prop) continue;
    const frames = a.effect?.getKeyframes?.() ?? [];
    const last = frames[frames.length - 1]?.[prop];
    if (last !== undefined) return last;
  }
  return getComputedStyle(el)[prop];
}

// Pourcentages des translate() → px (ils se rapportent à la boîte de l'élément : largeur en x, hauteur en y).
// Une image clé de transition n'est pas résolue (« translate(-50%) ») et DOMMatrix refuse les %.
export function resolvePercents(transform, w, h) {
  return transform.replace(/\b(translate(?:X|Y|3d)?)\(([^()]*)\)/g, (all, fn, args) => {
    const parts = args.split(',').map((a) => a.trim());
    const axis = (i) => (fn === 'translateX' ? 'x' : fn === 'translateY' ? 'y' : i === 0 ? 'x' : i === 1 ? 'y' : 'z');
    const px = parts.map((a, i) => {
      const m = /^(-?[\d.]+)%$/.exec(a);
      if (!m) return a;
      const size = axis(i) === 'x' ? w : axis(i) === 'y' ? h : 0;
      return `${(Number(m[1]) * size) / 100}px`;
    });
    return `${fn}(${px.join(', ')})`;
  });
}

const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const parseMatrix = (t) => {
  if (!t || t === 'none') return IDENTITY;
  try { return new DOMMatrixReadOnly(t); } catch { return null; }
};
// Transform d'arrivée de l'élément ; si sa valeur reste illisible, la valeur calculée (toujours une matrice)
function targetMatrix(el) {
  return parseMatrix(resolvePercents(target(el, 'transform') || 'none', el.offsetWidth, el.offsetHeight))
    ?? parseMatrix(getComputedStyle(el).transform)
    ?? IDENTITY;
}

// Boîte de l'élément dans le repère de l'enveloppe, transforms d'arrivée compris ; null hors du rendu.
// Hypothèse : la chaîne des offsetParent mène à l'enveloppe (.pos est positionnée, les calques et les
// conteneurs plein cadre aussi). Le transform d'un ancêtre non positionné, sauté par cette chaîne,
// n'est pas compté (aucun calque actuel n'en a).
function boxIn(wrap, el) {
  let box = { left: 0, top: 0, right: el.offsetWidth, bottom: el.offsetHeight };
  for (let n = el; n && n !== wrap; n = n.offsetParent) {
    const m = targetMatrix(n);
    const [ox, oy] = getComputedStyle(n).transformOrigin.split(' ').map(parseFloat);
    box = transformBox(box, m, { x: ox || 0, y: oy || 0 });
    box = { left: box.left + n.offsetLeft, top: box.top + n.offsetTop, right: box.right + n.offsetLeft, bottom: box.bottom + n.offsetTop };
    if (!n.offsetParent) return null; // hors du rendu
  }
  return box;
}

// Navigateur sans ResizeObserver : seules les mutations et fins d'animation déclenchent une remesure
const Resize = typeof ResizeObserver === 'undefined' ? class { observe() {} unobserve() {} disconnect() {} } : ResizeObserver;
const tracked = new Map(); // enveloppe → { observed, resize, mutation, onEnd, queued }

// Éléments de l'enveloppe : ses enfants, en descendant dans les conteneurs plein cadre. Une boîte vide
// ou qui arrive à opacité 0 (calque masqué ou qui sort) ne compte pas, mais l'élément reste observé.
function shownBoxes(wrap) {
  const w = wrap.offsetWidth;
  const h = wrap.offsetHeight;
  const out = [];
  const visit = (node) => {
    for (const child of node.children) {
      const box = child.offsetWidth && child.offsetHeight ? boxIn(wrap, child) : null;
      if (box && coversStage(box, w, h)) { visit(child); continue; }
      const shown = box && Number(target(child, 'opacity')) > 0;
      out.push({ el: child, box: shown ? box : null });
    }
  };
  visit(wrap);
  return out;
}

function measure(wrap) {
  const t = tracked.get(wrap);
  if (!t) return;
  t.queued = false;
  if (!wrap.isConnected) return;
  const found = shownBoxes(wrap);
  // Les éléments suivis changent (lower third affiché, calque reconstruit) : on observe les nouveaux.
  // Jamais de nouvel observe() sur un élément déjà suivi (il rappellerait aussitôt : boucle).
  const now = new Set(found.map((f) => f.el));
  for (const e of t.observed) if (!now.has(e)) t.resize.unobserve(e);
  for (const e of now) if (!t.observed.has(e)) t.resize.observe(e);
  t.observed = now;
  const u = unionBox(found.map((f) => f.box));
  if (!u) return; // rien d'affiché : l'origine précédente reste
  const round = (v) => Math.round(v * 10) / 10; // pas de remesure pour un écart d'arrondi
  const origin = `${round((u.left + u.right) / 2)}px ${round((u.top + u.bottom) / 2)}px`;
  if (wrap.style.transformOrigin !== origin) wrap.style.transformOrigin = origin;
}

function queue(wrap) {
  const t = tracked.get(wrap);
  if (!t || t.queued) return;
  t.queued = true;
  requestAnimationFrame(() => measure(wrap));
}

// Suivi d'une enveloppe positionnée : taille, contenu, classe d'un calque suivi (apparition : la
// transition démarre, on lit sa valeur d'arrivée), fin d'animation
function track(wrap) {
  let t = tracked.get(wrap);
  if (!t) {
    const again = () => queue(wrap);
    t = {
      queued: false,
      observed: new Set(),
      resize: new Resize(again),
      mutation: new MutationObserver((records) => {
        if (records.some((r) => (r.type === 'attributes' ? t.observed.has(r.target) : !textOnly(r)))) again();
      }),
      onEnd: again,
    };
    t.mutation.observe(wrap, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    wrap.addEventListener('transitionend', again);
    wrap.addEventListener('animationend', again);
    tracked.set(wrap, t);
  }
  queue(wrap);
}

function untrack(wrap) {
  const t = tracked.get(wrap);
  if (t) {
    t.resize.disconnect();
    t.mutation.disconnect();
    wrap.removeEventListener('transitionend', t.onEnd);
    wrap.removeEventListener('animationend', t.onEnd);
    tracked.delete(wrap);
  }
  wrap.style.removeProperty('transform-origin');
}

// Positions réglées → variables --pos-<clé> sur <html>. L'échelle part du centre de la boîte affichée,
// remesurée quand elle change ; rien n'est suivi pour un élément sans position réglée (projet classique).
export function applyLayout(layout) {
  const root = document.documentElement.style;
  for (const key of POSITION_KEYS) {
    const t = positionTransform(layout?.[key]);
    if (t === 'none') root.removeProperty(`--pos-${key}`);
    else root.setProperty(`--pos-${key}`, t);
  }
  for (const wrap of document.querySelectorAll('.pos')) {
    if (positionTransform(layout?.[wrap.dataset.pos]) === 'none') untrack(wrap);
    else track(wrap);
  }
}
