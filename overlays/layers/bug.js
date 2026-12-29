// Cadre du live : logo de l'événement | séparateur | partenaires qui tournent (mode « bug »).
// Largeurs explicites et animées : ajouter / retirer les partenaires élargit / rétrécit le cadre en douceur.
// Apparition seulement une fois le logo chargé ; masquage en un seul fondu (le contenu reste en place).
// Style de kit sans logo : le nom du projet (.bug-wordmark) tient lieu de logo. En classique, rien ne change.
import { el, img } from '../lib/client.js';
import { createRotator } from '../lib/rotator.js';
import { KIT_STYLES } from '../lib/kit.js';

const PAD = 32;      // marge intérieure gauche / droite
const SEP = 3 + 56;  // séparateur + ses marges
const LOGO_MAX = 260;

export function createBug(stage) {
  const box = el('div', 'layer-bug');
  const logo = el('div', 'bug-logo');
  const sep = el('div', 'bug-sep');
  const slot = el('div', 'bug-sponsors');
  box.append(logo, sep, slot);
  stage.appendChild(box);
  const rotate = createRotator(slot);

  let logoAsset = null;
  let sponsorsAsset = null;
  let sponsors = [];
  let clearTimer = null;
  let token = 0;
  let maxWidth = 1400; // plafond posé par live.js (scores affichés en haut)
  let name = '';

  // Nom du projet à la place du logo : style de kit actif, logo affiché mais sans image
  const wordmark = () => !!(logoAsset?.visible && !logoAsset.url && name
    && KIT_STYLES.includes(document.documentElement.dataset.kit));
  // Police de la DA chargée après la mesure du nom : on remesure
  document.fonts?.addEventListener?.('loadingdone', () => { if (wordmark()) render(); });

  // Charge (si besoin) l'image du logo et renvoie sa largeur affichée pour la hauteur du cadre
  async function logoWidth(url, h) {
    let im = logo.querySelector('img');
    if (!im || im.getAttribute('src') !== url) {
      im = img(url, 'Logo');
      try { await im.decode(); } catch { /* image illisible : largeur par défaut */ }
      logo.replaceChildren(im);
    }
    const ratio = im.naturalWidth && im.naturalHeight ? im.naturalWidth / im.naturalHeight : 2;
    return Math.min(LOGO_MAX, Math.round(h * 0.72 * ratio));
  }

  // Place le nom du projet et renvoie sa largeur (plafonnée, points de suspension au-delà)
  function wordmarkWidth() {
    let w = logo.querySelector('.bug-wordmark');
    if (!w) {
      w = el('div', 'bug-wordmark');
      logo.replaceChildren(w);
    }
    w.textContent = name;
    return Math.min(LOGO_MAX, Math.ceil(w.scrollWidth));
  }

  async function render() {
    const my = ++token;
    const cfg = logoAsset?.config || {};
    const h = Number(cfg.height) || 96;
    box.dataset.pos = cfg.position || 'top-right';
    box.dataset.style = cfg.style || 'metal';
    box.style.setProperty('--bug-h', `${h}px`);
    box.style.setProperty('--bug-m', `${cfg.margin ?? 40}px`);
    box.style.setProperty('--bug-bg', String(Math.min(100, Math.max(0, cfg.bgOpacity ?? 100)) / 100));

    const named = wordmark();
    const showLogo = !!(logoAsset?.visible && logoAsset.url) || named;
    const list = sponsors.filter((s) => s.active && s.url);
    const sc = sponsorsAsset?.config || {};
    const showSponsors = !!(sponsorsAsset?.visible && sc.mode === 'bug' && list.length);

    // Tout masqué : un seul fondu, sans toucher au contenu
    if (!showLogo && !showSponsors) {
      box.classList.remove('is-visible');
      return;
    }

    const lw = named ? wordmarkWidth() : showLogo ? await logoWidth(logoAsset.url, h) : 0;
    if (my !== token) return; // un autre rendu a pris le relais pendant le chargement

    clearTimeout(clearTimer);
    if (showSponsors) rotate(list, { effect: sc.effect, interval: sc.interval });
    else clearTimer = setTimeout(() => rotate([], {}), 800); // vidé après la fermeture

    // Largeurs : le logo garde la même taille seul ou avec les partenaires (sa largeur naturelle,
    // plafonnée par la part qui lui revient) ; les partenaires prennent le reste de la largeur réglée
    const total = Math.min(maxWidth, Math.max(250, Number(cfg.width) || 560)) - 2 * PAD;
    const share = Math.min(85, Math.max(40, Number(cfg.share) || 65)) / 100;
    // Nom du projet : jusqu'à 60 % de la largeur (un nom tronqué se lit mal), les partenaires ont le reste
    const logoPart = named ? 0.6 : 1 - share;
    const logoW = showLogo ? Math.min(lw, Math.round((total - SEP) * logoPart)) : 0;
    let spW = 0;
    if (showSponsors) spW = showLogo ? total - SEP - logoW : Math.round(total * share);

    const wasVisible = box.classList.contains('is-visible');
    if (!wasVisible) box.classList.add('no-anim'); // première apparition : pas d'animation de largeur
    box.classList.toggle('has-logo', showLogo);
    box.classList.toggle('has-sponsors', showSponsors);
    box.classList.toggle('is-split', showLogo && showSponsors);
    box.style.setProperty('--logo-w', `${logoW}px`);
    box.style.setProperty('--sp-w', `${spW}px`);
    box.style.width = `${2 * PAD + logoW + spW + (showLogo && showSponsors ? SEP : 0)}px`;

    if (!wasVisible) {
      void box.offsetWidth; // applique les largeurs avant de réactiver les transitions
      box.classList.remove('no-anim');
      requestAnimationFrame(() => box.classList.add('is-visible'));
    }
  }

  return {
    // Infos pour le placement des autres calques (live.js)
    info: () => ({
      visible: !!((logoAsset?.visible && logoAsset.url) || wordmark() || (sponsorsAsset?.visible && sponsorsAsset.config?.mode === 'bug')),
      pos: logoAsset?.config?.position || 'top-right',
      margin: logoAsset?.config?.margin ?? 40,
      height: Number(logoAsset?.config?.height) || 96,
    }),
    setMaxWidth: (w) => { if (w !== maxWidth) { maxWidth = w; render(); } },
    setLogo: (a) => { logoAsset = a; render(); },
    setName: (n) => { name = n || ''; render(); },
    setSponsorsAsset: (a) => { sponsorsAsset = a; render(); },
    setSponsors: (l) => { sponsors = l || []; render(); },
  };
}
