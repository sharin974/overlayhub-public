// Styles et kits : thème de base de chaque style, calques proposés selon le type de projet et
// contenus de départ d'un nouveau projet
import fs from 'node:fs';
import path from 'node:path';
import { db, THEME_DEFAULTS } from './db/index.js';
import { config } from './config.js';

// « classique » est le rendu d'origine : THEME_DEFAULTS et overlay.css, sans entrée dans styles.json
export const KIT_STYLES = JSON.parse(fs.readFileSync(path.join(config.overlaysDir, 'styles/styles.json'), 'utf8'));
export const STYLE_KEYS = ['classique', 'mignon', 'corporate', 'gaming'];

export const baseTheme = (style) => ({ ...THEME_DEFAULTS, ...(KIT_STYLES[style]?.theme ?? {}) });

// Seuls les écarts au thème du style sont enregistrés : la DA suit quand le style change
export function themeOverrides(theme, style) {
  const base = baseTheme(style);
  return Object.fromEntries(Object.entries(theme ?? {}).filter(([k, v]) => base[k] !== v));
}

export const LAYER_KEYS = [
  'lower', 'quiz', 'scoreboard', 'logo', 'sponsors', 'clock', 'cta',
  'challenge', 'announce', 'timer', 'ranking', 'topic', 'audience', 'chat',
];

// Éléments dont la position se règle ; « screen » : bloc de texte des écrans intro / pause / fin
// (l'annonce et le classement, plein écran, ne se déplacent pas)
export const POSITION_KEYS = [
  'logo', 'clock', 'scoreboard', 'lower', 'sponsors', 'cta', 'quiz', 'challenge', 'timer', 'topic', 'audience', 'chat', 'screen',
];

export const KITS = {
  libre: { layers: LAYER_KEYS },
  talkshow: { layers: ['lower', 'logo', 'sponsors', 'clock', 'cta', 'topic', 'audience', 'chat'] },
  'jeux-irl': { layers: ['lower', 'quiz', 'scoreboard', 'logo', 'sponsors', 'clock', 'cta', 'challenge', 'announce', 'timer', 'ranking', 'chat'] },
};

// Éléments d'un projet : sa liste enregistrée (colonne layers, éventuellement vide), sinon ceux de son type
export const layersOf = (row) => (row.layers != null ? JSON.parse(row.layers) : (KITS[row.type] ?? KITS.libre).layers);

// Ajoute des valeurs à la colonne config (JSON) d'un asset ou d'un écran du projet
function patchConfig(table, column, projectId, key, values) {
  const row = db.prepare(`SELECT id, config FROM ${table} WHERE event_id = ? AND ${column} = ?`).get(projectId, key);
  db.prepare(`UPDATE ${table} SET config = ? WHERE id = ?`)
    .run(JSON.stringify({ ...JSON.parse(row.config || '{}'), ...values }), row.id);
}
const patchAsset = (projectId, key, values) => patchConfig('assets', 'key', projectId, key, values);
const patchScreen = (projectId, kind, values) => patchConfig('screens', 'kind', projectId, kind, values);

function addLowerthirds(projectId, items) {
  const ins = db.prepare(`INSERT INTO lowerthirds (event_id, kind, title, subtitle, template, data, position)
    VALUES (?, 'text', ?, ?, 'default', '{}', ?)`);
  items.forEach(([title, subtitle], position) => ins.run(projectId, title, subtitle, position));
}

// Contenus de départ d'un projet neuf (après ensureEventAssets) ; aucun pour un projet libre
export function applyKit(projectId, type, name) {
  if (type !== 'talkshow' && type !== 'jeux-irl') return;
  const lowerthirds = [['Prénom Nom', 'Animation']];
  patchScreen(projectId, 'intro', { title: name, showCountdown: true });

  if (type === 'talkshow') {
    lowerthirds.push(['Invité·e', 'Fonction']);
    patchAsset(projectId, 'topic', { text: 'Sujet du jour' });
  } else {
    const team = db.prepare('INSERT INTO teams (event_id, name, short, color, position) VALUES (?, ?, ?, ?, ?)');
    [['Équipe rouge', 'ROU', '#e5484d'], ['Équipe bleue', 'BLE', '#3b82f6']]
      .forEach((t, position) => team.run(projectId, ...t, position));
    const challenge = db.prepare('INSERT INTO challenges (event_id, name, points, position) VALUES (?, ?, ?, ?)');
    [['Quiz', 3], ['Réflexe', 2], ['Finale', 5]]
      .forEach((c, position) => challenge.run(projectId, ...c, position));
    patchAsset(projectId, 'scoreboard', { showPoints: true, showRounds: false });
    patchScreen(projectId, 'end', { showTeams: true });
  }
  addLowerthirds(projectId, lowerthirds);
}
