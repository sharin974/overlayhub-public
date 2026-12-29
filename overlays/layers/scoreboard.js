// Scores des équipes : logo, nom, manches (images victoire / défaite ou croix par défaut), points.
// 2 équipes : face-à-face en haut au centre ; sinon liste.
// Mise à jour au plus juste : un « +1 » ne change que le chiffre (petit effet), une manche gagnée n'anime
// que le nouveau marqueur. Le tableau n'est reconstruit que si sa forme change (équipes, réglages).
import { el, img } from '../lib/client.js';
import { textOn } from '../lib/color.js';

// Index des manches dont le résultat vient d'apparaître (ou de changer) : seules elles s'animent
export function newMarks(prev = [], next = []) {
  const out = [];
  for (let i = 0; i < next.length; i++) if (next[i] && next[i] !== prev[i]) out.push(i);
  return out;
}

// Signature de la « forme » du tableau : si elle change, on reconstruit (sans animer les manches déjà jouées)
export function shapeOf(teams, cfg) {
  return JSON.stringify([
    teams.map((t) => [t.id, t.name, t.short, t.color, t.logo]),
    cfg.names, !!cfg.showRounds, cfg.rounds || 0, !!cfg.showPoints, cfg.label || '', cfg.winImage || '', cfg.loseImage || '',
  ]);
}

// Relance une animation CSS de classe `cls` sur l'élément
function replay(node, cls) {
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
}

export function createScoreboard(stage) {
  const box = el('div', 'layer-score');
  stage.appendChild(box);
  let asset = null;
  let teams = [];
  let shape = '';
  let rows = new Map(); // id → { rounds, points, results, value }
  let vsSub = null;

  function marker(result, cfg, animate) {
    const m = el('span', `round round--${result || 'empty'}`);
    const src = result === 'win' ? cfg.winImage : result === 'lose' ? cfg.loseImage : '';
    if (src) m.appendChild(img(src));
    if (animate && result) m.classList.add('is-new');
    return m;
  }

  function markerCount(t, cfg) {
    return cfg.showRounds ? Math.max(cfg.rounds || 0, t.rounds.length) : 0;
  }

  function team(t, cfg, side) {
    const row = el('div', `team team--${side}`);
    row.style.setProperty('--team', t.color);
    row.style.setProperty('--team-text', textOn(t.color));
    const logo = el('div', 'team-logo');
    if (t.logo) logo.appendChild(img(t.logo, t.name));
    else logo.textContent = t.short || t.name.slice(0, 3);
    const name = el('div', 'team-name', cfg.names === 'full' ? t.name : (t.short || t.name));
    const rounds = el('div', 'team-rounds');
    const n = markerCount(t, cfg);
    for (let i = 0; i < n; i++) rounds.appendChild(marker(t.rounds[i], cfg, false));
    const points = el('div', 'team-points', String(t.points));
    points.hidden = !cfg.showPoints;
    row.append(logo, name, rounds, points);
    rows.set(t.id, { rounds, points, results: [...t.rounds], value: t.points });
    return row;
  }

  function roundLabel(cfg) {
    if (cfg.label || !cfg.showRounds || !cfg.rounds) return cfg.label || '';
    const played = Math.max(...teams.map((t) => t.rounds.filter(Boolean).length));
    return `Manche ${Math.min(played + 1, cfg.rounds)} / ${cfg.rounds}`;
  }

  // Bloc central du style néon : « VS » + titre (ou « Manche n / N »)
  function versus(cfg) {
    const b = el('div', 'score-vs');
    vsSub = el('span', '', roundLabel(cfg));
    vsSub.hidden = !vsSub.textContent;
    b.append(el('strong', '', 'VS'), vsSub);
    return b;
  }

  function rebuild(cfg) {
    rows = new Map();
    vsSub = null;
    box.dataset.layout = teams.length === 2 ? 'versus' : 'list';
    const children = [];
    if (cfg.label) children.push(el('div', 'score-label', cfg.label));
    teams.forEach((t, i) => {
      if (teams.length === 2 && i === 1) children.push(versus(cfg));
      children.push(team(t, cfg, teams.length === 2 && i === 1 ? 'right' : 'left'));
    });
    box.replaceChildren(...children);
  }

  // Seuls les points et les manches ont changé
  function patch(cfg) {
    for (const t of teams) {
      const r = rows.get(t.id);
      if (!r) continue;
      if (r.value !== t.points) {
        r.points.textContent = String(t.points);
        replay(r.points, 'is-bump');
        r.value = t.points;
      }
      const n = markerCount(t, cfg);
      const fresh = new Set(newMarks(r.results, t.rounds));
      const nodes = [...r.rounds.children];
      for (let i = 0; i < n; i++) {
        const was = r.results[i] || null;
        const now = t.rounds[i] || null;
        if (nodes[i] && was === now) continue;
        const m = marker(now, cfg, fresh.has(i));
        if (nodes[i]) nodes[i].replaceWith(m);
        else r.rounds.appendChild(m);
      }
      for (let i = n; i < nodes.length; i++) nodes[i].remove();
      r.results = [...t.rounds];
    }
    if (vsSub) {
      vsSub.textContent = roundLabel(cfg);
      vsSub.hidden = !vsSub.textContent;
    }
  }

  function render() {
    const cfg = asset?.config || {};
    box.classList.toggle('is-visible', !!asset?.visible && teams.length > 0);
    const s = shapeOf(teams, cfg);
    if (s !== shape) {
      shape = s;
      rebuild(cfg);
    } else {
      patch(cfg);
    }
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setTeams: (l) => { teams = l || []; render(); },
    element: box,
  };
}
