// Écran plein cadre (intro / pause / fin) : fond, gros logo, textes, équipes, compte à rebours, partenaires.
// Style néon : fond animé en CSS (sol quadrillé, halos, pixels) sous l'image / la vidéo éventuelle.
import { connect, applyTheme, serverNow, el, img } from '../lib/client.js';
import { contrast } from '../lib/color.js';
import { applyKitStyle, applyLayout, positionWrapper } from '../lib/kit.js';

// Fond animé : sol quadrillé en perspective, deux halos, pixels qui montent, lignes de balayage.
// Allégé (charge du PC vMix) : 14 pixels ; thème « Animations : réduites / aucune » pour couper le reste (CSS).
function animatedBackground() {
  const fx = el('div', 'screen-fx');
  const pixels = el('div', 'fx-pixels');
  const tints = ['var(--primary)', 'var(--secondary)', 'var(--highlight)'];
  for (let i = 0; i < 14; i++) {
    const p = el('i');
    const size = 3 + Math.round(Math.random() * 5);
    p.style.cssText = `left:${(Math.random() * 100).toFixed(1)}%;width:${size}px;height:${size}px;`
      + `--c:${tints[i % 3]};animation-duration:${(9 + Math.random() * 12).toFixed(1)}s;animation-delay:-${(Math.random() * 20).toFixed(1)}s`;
    pixels.appendChild(p);
  }
  fx.append(el('div', 'fx-glow fx-glow--a'), el('div', 'fx-glow fx-glow--b'), el('div', 'fx-grid'), el('div', 'fx-floor'), pixels);
  return fx;
}

// Score d'une équipe : points, sinon manches gagnées
function scores(teams) {
  const byPoints = teams.some((t) => t.points);
  return teams.map((t) => (byPoints ? t.points : t.rounds.filter((r) => r === 'win').length));
}

export function startScreen(kind) {
  const stage = document.getElementById('stage');
  const root = el('div', 'screen');
  const bg = el('div', 'screen-bg');
  const ring = el('div', 'screen-ring');
  const content = el('div', 'screen-content');
  const logo = img('', 'Logo');
  logo.className = 'screen-logo';
  const eyebrow = el('div', 'screen-eyebrow');
  const title = el('h1', 'screen-title');
  const subtitle = el('p', 'screen-subtitle');
  const rule = el('div', 'screen-rule');
  const teamsRow = el('div', 'screen-teams');
  const countdown = el('div', 'screen-countdown');
  const done = el('div', 'screen-done');
  const sponsorsRow = el('div', 'screen-sponsors');
  content.append(logo, eyebrow, title, subtitle, rule, teamsRow, countdown, done);
  root.dataset.kind = kind;
  // Bloc de contenu dans une enveloppe .pos (position réglée dans le panel, clé « screen »)
  root.append(animatedBackground(), bg, ring);
  positionWrapper(root, 'screen').appendChild(content);
  root.append(sponsorsRow, el('div', 'screen-scan'));
  stage.appendChild(root);

  let screen = null;
  let logoUrl = null;
  let sponsors = [];
  let sponsorsVisible = true;
  let teams = [];

  const pad = (n) => String(n).padStart(2, '0');
  const unit = (id, label) => {
    const u = el('div', 'cd-unit');
    u.append(el('div', 'cd-num'), el('div', 'cd-lbl', label));
    u.dataset.unit = id;
    return u;
  };

  function tick() {
    if (!screen) return;
    const target = screen.countdownTo ? new Date(screen.countdownTo).getTime() : null;
    const active = screen.showCountdown && target;
    const left = active ? Math.max(0, target - serverNow()) : 0;
    const running = active && left > 0;
    countdown.hidden = !running;
    done.hidden = !(active && !running && screen.doneText);
    if (!running) return;

    const h = Math.floor(left / 3600000);
    const m = Math.floor((left % 3600000) / 60000);
    const s = Math.floor((left % 60000) / 1000);
    const parts = h > 0 ? [['h', 'Heures', h], ['m', 'Minutes', m], ['s', 'Secondes', s]] : [['m', 'Minutes', m], ['s', 'Secondes', s]];
    const sig = parts.map((p) => p[0]).join('');
    if (countdown.dataset.sig !== sig) {
      countdown.dataset.sig = sig;
      const nodes = [];
      parts.forEach(([id, label], i) => {
        if (i) nodes.push(el('div', 'cd-sep', ':'));
        nodes.push(unit(id, label));
      });
      countdown.replaceChildren(...nodes);
    }
    for (const [id, , v] of parts) countdown.querySelector(`[data-unit="${id}"] .cd-num`).textContent = pad(v);
  }
  // Minuterie seulement pendant un compte à rebours (rien ne tourne pour rien le reste du temps)
  let timer = null;
  function schedule() {
    const need = !!(screen?.showCountdown && screen.countdownTo && new Date(screen.countdownTo).getTime() > serverNow());
    if (need && !timer) timer = setInterval(() => { tick(); if (!screen?.countdownTo || new Date(screen.countdownTo).getTime() <= serverNow()) schedule(); }, 250);
    else if (!need && timer) { clearInterval(timer); timer = null; tick(); }
  }

  // Fond : image CSS ou vidéo WebM en boucle (muette, lancée seule)
  function setBackground(url, type) {
    const video = bg.querySelector('video');
    if (type === 'video') {
      bg.style.backgroundImage = '';
      if (video?.getAttribute('src') === url) return;
      const v = document.createElement('video');
      Object.assign(v, { muted: true, loop: true, autoplay: true, playsInline: true });
      v.setAttribute('src', url);
      bg.replaceChildren(v);
      v.play().catch(() => {});
      return;
    }
    if (video) bg.replaceChildren();
    bg.style.backgroundImage = url ? `url("${url}")` : '';
  }

  function render() {
    if (!screen) return;
    setBackground(screen.background, screen.backgroundType);
    ring.hidden = !!screen.background;
    logo.hidden = !(screen.showLogo && logoUrl);
    if (logoUrl && logo.getAttribute('src') !== logoUrl) logo.src = logoUrl;
    const result = kind === 'end' && screen.showTeams && teams.length > 0;
    let texts = { eyebrow: screen.eyebrow, title: screen.title, subtitle: screen.subtitle };
    title.style.removeProperty('--team');
    if (result) {
      // Fin : le vainqueur remplace le titre
      const sc = scores(teams);
      const best = Math.max(...sc);
      const winners = teams.filter((_, i) => sc[i] === best);
      const tie = winners.length > 1;
      texts = {
        eyebrow: tie ? 'Fin du match' : 'Victoire',
        title: tie ? 'Égalité parfaite' : winners[0].name,
        subtitle: '',
      };
      if (!tie) title.style.setProperty('--team', winners[0].color);
    }
    root.classList.toggle('is-result', result);
    eyebrow.textContent = texts.eyebrow;
    eyebrow.hidden = !texts.eyebrow;
    // « QUIZ|BATTLE » : deux lignes, la seconde dans la couleur principale
    const [t1, t2] = (texts.title || '').split('|').map((t) => t.trim());
    title.replaceChildren(el('span', 'title-a', t1), ...(t2 ? [el('span', 'title-b', t2)] : []));
    const len = Math.max(t1?.length || 0, t2?.length || 0);
    title.dataset.size = len > 16 ? 'l' : len > 10 ? 'm' : 's';
    title.hidden = !texts.title;
    subtitle.textContent = texts.subtitle;
    subtitle.hidden = !texts.subtitle;
    done.textContent = screen.doneText;
    renderTeams(result);

    const list = sponsors.filter((s) => s.active && s.url).slice(0, 8);
    sponsorsRow.hidden = !(screen.showSponsors && sponsorsVisible && list.length);
    sponsorsRow.dataset.style = screen.sponsorStyle || 'frame';
    const sig = list.map((s) => s.url).join('|');
    if (sponsorsRow.dataset.sig !== sig) {
      sponsorsRow.dataset.sig = sig;
      sponsorsRow.replaceChildren(...list.map((s) => img(s.url, s.name)));
    }
    tick();
    schedule();
  }

  // intro : A VS B | pause : A 2 / B 1 | fin : score final
  function renderTeams(result) {
    const show = !!screen.showTeams && teams.length > 0;
    teamsRow.hidden = !show;
    rule.hidden = !show;
    if (!show) return;
    const sc = scores(teams);
    const nodes = [];
    if (result) {
      nodes.push(el('span', 'st-final', 'Score final —'));
      sc.forEach((v, i) => {
        if (i) nodes.push(el('span', 'st-and', teams.length === 2 ? 'à' : '·'));
        const n = el('strong', 'st-num', String(v));
        n.style.setProperty('--team', teams[i].color);
        nodes.push(n);
      });
    } else {
      teams.forEach((t, i) => {
        if (i) nodes.push(el('span', kind === 'intro' ? 'st-vs' : 'st-sep', kind === 'intro' ? 'VS' : '/'));
        const name = el('span', 'st-team', t.name);
        name.style.setProperty('--team', t.color);
        // Couleur d'équipe trop sombre sur le fond de l'écran : texte clair, souligné à la couleur de l'équipe
        const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
        name.classList.toggle('st-dark', (contrast(t.color, bg) ?? 21) < 3);
        if (kind !== 'intro') name.appendChild(el('strong', 'st-num', String(sc[i])));
        nodes.push(name);
      });
    }
    teamsRow.dataset.mode = result ? 'final' : kind;
    teamsRow.replaceChildren(...nodes);
  }

  // Projet : style du kit, thème, puis positions (mesurées une fois le contenu rendu)
  function onEvent(e) {
    applyKitStyle(e.style);
    applyTheme(e.theme);
    requestAnimationFrame(() => applyLayout(e.layout));
  }

  connect({
    'state:full': (s) => {
      onEvent(s.event);
      screen = s.screens[kind];
      logoUrl = s.assets.logo?.url;
      sponsors = s.sponsors;
      teams = s.teams || [];
      render();
    },
    'teams:update': (l) => { teams = l || []; render(); },
    'event:update': onEvent,
    'screens:update': (d) => { screen = d.screens[kind]; render(); },
    'asset:update': (a) => { if (a.key === 'logo') { logoUrl = a.url; render(); } },
    'sponsors:update': (l) => { sponsors = l; render(); },
  });
}
