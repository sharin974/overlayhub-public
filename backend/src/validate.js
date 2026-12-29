// Fusion contrôlée de réglages : clés connues, même type que la valeur par défaut, choix limités
import { THEME_DEFAULTS, THEME_ENUMS, THEME_TEXT_KEYS } from './db/index.js';
import { HttpError } from './media.js';

const COLOR_RE = /^#[0-9a-f]{6}$/i;

export function mergeSettings(defaults, current, body, { enums = {}, readonly = [], colors = [], maxText = 200 } = {}) {
  const out = { ...current };
  for (const [k, v] of Object.entries(body || {})) {
    if (!(k in defaults) || readonly.includes(k)) continue;
    const def = defaults[k];
    if (def !== null && typeof v !== typeof def) throw new HttpError(400, `Valeur invalide pour ${k}`);
    if (enums[k] && !enums[k].includes(v)) throw new HttpError(400, `Choix invalide pour ${k}`);
    if (colors.includes(k) && !COLOR_RE.test(v)) throw new HttpError(400, `Couleur invalide pour ${k}`);
    if (typeof v === 'number' && !Number.isFinite(v)) throw new HttpError(400, `Nombre invalide pour ${k}`);
    out[k] = typeof v === 'string' ? v.slice(0, maxText) : v;
  }
  return out;
}

// Ordre d'une liste : { ids: [3, 1, 2] }
export function orderIds(body) {
  const ids = body?.ids;
  if (!Array.isArray(ids) || !ids.every(Number.isInteger)) throw new HttpError(400, 'ids attendu');
  return ids;
}

export const isColor = (v) => typeof v === 'string' && COLOR_RE.test(v);

// ---------- Thème d'un projet ----------

const THEME_COLOR_KEYS = Object.keys(THEME_DEFAULTS).filter((k) => !THEME_TEXT_KEYS.includes(k));
const FONT_RE = /^[\p{L}\p{N} ,'"-]*$/u;

// Polices sans caractères spéciaux, couleurs et choix contrôlés, halo 0-100 ; base : thème du style
export function mergeTheme(base, current, patch) {
  for (const k of ['font', 'fontBody']) {
    if (typeof patch?.[k] === 'string' && !FONT_RE.test(patch[k])) throw new HttpError(400, 'Police invalide');
  }
  // fontUrl / fontBodyUrl : seules les routes de police les changent
  const merged = mergeSettings(base, current, patch, {
    colors: THEME_COLOR_KEYS, enums: THEME_ENUMS, readonly: ['fontUrl', 'fontBodyUrl'], maxText: 80,
  });
  merged.glow = Math.round(Math.min(100, Math.max(0, merged.glow)));
  return merged;
}

// ---------- Position d'un élément ----------

// Décalage en pixels (écran 1920 × 1080) et échelle arrondie à 2 décimales
export function cleanPosition(body) {
  const { x, y, scale } = body ?? {};
  const offset = (v, max) => Number.isInteger(v) && Math.abs(v) <= max;
  if (!offset(x, 960) || !offset(y, 540) || !Number.isFinite(scale) || scale < 0.5 || scale > 2) {
    throw new HttpError(400, 'Position invalide');
  }
  return { x, y, scale: Math.round(scale * 100) / 100 };
}
