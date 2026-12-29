// Classement plein écran des équipes (Jeux IRL) : rang, équipe, points ou manches gagnées.
import { el, img } from '../lib/client.js';
import { textOn } from '../lib/color.js';

const wins = (t) => (t.rounds || []).filter((r) => r === 'win').length;

// Densité selon le nombre de lignes, pour tenir dans 1080 px : normale jusqu'à 8,
// lignes compactes jusqu'à 14, puis compactes sur deux colonnes
export const RANKING_COMPACT = 8;
export const RANKING_COLUMNS = 14;
export function rankingDensity(count) {
  if (count > RANKING_COLUMNS) return 'columns';
  if (count > RANKING_COMPACT) return 'compact';
  return null;
}

// Points décroissants, ou manches gagnées puis points ; ordre d'origine à égalité (tri stable)
export function rankingOrder(teams, byRounds) {
  return [...(teams || [])].sort((a, b) => (byRounds ? wins(b) - wins(a) : 0) || (b.points || 0) - (a.points || 0));
}

export function createRanking(stage) {
  const box = el('div', 'layer-ranking');
  const panel = el('div', 'ranking-panel');
  const title = el('div', 'ranking-title');
  const rows = el('ol', 'ranking-list');
  panel.append(title, rows);
  box.append(panel);
  stage.appendChild(box);
  let asset = null;
  let teams = [];
  let score = {};

  function row(t, i, byRounds) {
    const li = el('li', 'ranking-row');
    li.style.setProperty('--team', t.color);
    li.style.setProperty('--team-text', textOn(t.color));
    const logo = el('div', 'ranking-logo');
    if (t.logo) logo.appendChild(img(t.logo, t.name));
    else logo.textContent = t.short || t.name.slice(0, 3);
    const value = el('div', 'ranking-value');
    const n = byRounds ? wins(t) : t.points;
    const unit = byRounds ? (n > 1 ? 'manches' : 'manche') : (n > 1 ? 'pts' : 'pt');
    value.append(el('strong', '', String(n)), el('span', '', unit));
    li.append(el('div', 'ranking-rank', String(i + 1)), logo, el('div', 'ranking-name', t.name), value);
    return li;
  }

  function render() {
    const visible = !!(asset?.visible && teams.length);
    if (visible) {
      const byRounds = !!(score.showRounds && !score.showPoints);
      title.textContent = asset.config?.title || 'Classement';
      rows.replaceChildren(...rankingOrder(teams, byRounds).map((t, i) => row(t, i, byRounds)));
      const density = rankingDensity(teams.length);
      if (density) box.dataset.density = density;
      else delete box.dataset.density;
      // Deux colonnes : lecture de haut en bas, la première colonne d'abord
      rows.style.setProperty('--rows', String(density === 'columns' ? Math.ceil(teams.length / 2) : teams.length));
    }
    box.classList.toggle('is-visible', visible);
  }

  return {
    setAsset: (a) => { asset = a; render(); },
    setTeams: (l) => { teams = l || []; render(); },
    // Réglages des scores : classement aux manches si les points ne sont pas affichés
    setScoreboard: (a) => { score = a?.config || {}; render(); },
  };
}
