// Thème par IA, sans clé : prompt à coller dans l'IA de son choix, lecture de sa réponse (aucune écriture)
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { isColor } from '../validate.js';

// Familles présentes dans overlays/fonts (« Inter-400-ext.woff2 » -> « Inter »)
export const EMBEDDED_FONTS = [...new Set(fs.readdirSync(path.join(config.overlaysDir, 'fonts'))
  .filter((f) => f.endsWith('.woff2'))
  .map((f) => f.split(/[-.]/)[0]))].sort();

const COLOR_KEYS = ['primary', 'secondary', 'bg', 'text', 'panel', 'panelText', 'highlight'];
const FONT_KEYS = ['font', 'fontBody'];
const BACKGROUNDS = ['intro', 'pause', 'end'];
const TYPE_LABELS = { libre: 'événement libre', talkshow: 'Talkshow', 'jeux-irl': 'Jeux IRL' };

export function buildThemePrompt({ pitch, mood, type, style, fonts, lockedFont, lockedBodyFont }) {
  return `Tu es directeur artistique. Propose l'habillage d'un événement diffusé en direct (écran 1920 × 1080).

Contexte :
- Type d'émission : ${TYPE_LABELS[type] ?? type}
- Style : ${style}
- Pitch : ${pitch || '(non précisé, ou voir le document joint)'}
- Ambiance souhaitée : ${mood || '(libre)'}

Contraintes :
- Couleurs au format #rrggbb.
- Contraste d'au moins 4,5:1 entre "text" et "bg", et entre "panelText" et "panel".
- Polices à choisir uniquement dans cette liste : ${fonts.join(', ')}.${lockedFont ? `
- La police des titres est imposée par le client (${lockedFont}) : elle doit être gardée. Laisse "font" vide.` : ''}${lockedBodyFont ? `
- La police des textes est imposée par le client (${lockedBodyFont}) : elle doit être gardée. Laisse "fontBody" vide.` : ''}
- "backgrounds" décrit les fonds des écrans de début, de pause et de fin, sans logo ni texte dans l'image.

Réponds uniquement avec un objet JSON de ce format exact :
{
  "theme": {
    "primary": "#rrggbb",
    "secondary": "#rrggbb",
    "bg": "#rrggbb",
    "text": "#rrggbb",
    "panel": "#rrggbb",
    "panelText": "#rrggbb",
    "highlight": "#rrggbb",
    "font": "police des titres",
    "fontBody": "police des textes"
  },
  "backgrounds": { "intro": "description", "pause": "description", "end": "description" },
  "videoPrompt": "une phrase : mouvement lent et bouclable à donner au fond de début"
}`;
}

// Position de l'accolade qui ferme celle de « start » (chaînes JSON ignorées), -1 sinon
function closingBrace(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

// Premier objet JSON du texte, sinon null
function firstObject(text) {
  // 50 essais ratés au plus : sinon 20 000 accolades bloquent le serveur plusieurs secondes
  let tries = 0;
  for (let i = text.indexOf('{'); i !== -1 && tries < 50; i = text.indexOf('{', i + 1), tries++) {
    const end = closingBrace(text, i);
    if (end === -1) continue;
    // Bloc invalide : sauté en entier, pour ne pas prendre un de ses sous-objets pour la réponse
    try { return JSON.parse(text.slice(i, end + 1)); } catch { i = end; }
  }
  return null;
}

// Contraste WCAG (l'image de l'api ne contient pas overlays/lib/color.js)
function contrast(a, b) {
  const lum = (hex) => [[1, 0.2126], [3, 0.7152], [5, 0.0722]].reduce((sum, [at, weight]) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return sum + weight * (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0.05);
  const [low, high] = [lum(a), lum(b)].sort((x, y) => x - y);
  return high / low;
}

const str = (v) => (typeof v === 'string' ? v.slice(0, 1000) : '');

// { theme, backgrounds, videoPrompt, rejected, warnings } : seules les clés valides sont gardées (rejected :
// clés écartées ; warnings : couleurs gardées mais peu lisibles). current : thème du projet, pour les paires incomplètes
export function parseAiAnswer(text, current = {}) {
  const data = firstObject(String(text ?? ''));
  const theme = {};
  const rejected = [];
  if (!data) rejected.push('Aucun objet JSON valide trouvé dans la réponse');
  for (const k of COLOR_KEYS) {
    const v = data?.theme?.[k];
    if (v === undefined) continue;
    if (isColor(v)) theme[k] = v;
    else rejected.push(`${k} : couleur invalide (format #rrggbb attendu)`);
  }
  for (const k of FONT_KEYS) {
    const v = data?.theme?.[k];
    if (v === undefined || v === '') continue;
    const font = typeof v === 'string' && EMBEDDED_FONTS.find((f) => f.toLowerCase() === v.trim().toLowerCase());
    if (font) theme[k] = font;
    else rejected.push(`${k} : police inconnue`);
  }
  if (data && !Object.keys(theme).length) rejected.push('Aucune couleur ni police reconnue (clé "theme" attendue)');
  const warnings = [];
  for (const [fg, bg, label] of [['text', 'bg', 'texte / fond'], ['panelText', 'panel', 'texte / cadre']]) {
    // Paire absente de la réponse : rien à signaler, le thème ne change pas
    if (!theme[fg] && !theme[bg]) continue;
    const [a, b] = [theme[fg] ?? current[fg], theme[bg] ?? current[bg]];
    if (isColor(a) && isColor(b) && contrast(a, b) < 4.5) warnings.push(`Contraste ${label} insuffisant (moins de 4,5:1)`);
  }
  return {
    theme,
    backgrounds: Object.fromEntries(BACKGROUNDS.map((k) => [k, str(data?.backgrounds?.[k])])),
    videoPrompt: str(data?.videoPrompt),
    rejected,
    warnings,
  };
}
