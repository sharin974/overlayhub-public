// Thème jour / nuit du panel. Rien ne touche au navigateur à l'import (testé sous Node).
// La règle de resolveTheme est recopiée dans public/theme-init.js (avant le premier affichage).

export const THEMES = ['system', 'day', 'night'];
const KEY = 'overlayhub-theme';

// Préférence inconnue ou absente = système
export function resolveTheme(pref, systemDark) {
  if (pref === 'day' || pref === 'night') return pref;
  return systemDark ? 'night' : 'day';
}

// Le bouton de la barre bascule le thème réellement affiché
export const nextTheme = (effective) => (effective === 'night' ? 'day' : 'night');

export function applyTheme(effective) {
  document.documentElement.dataset.theme = effective;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = effective === 'night' ? 'dark' : 'light';
}

// Suit le réglage de l'appareil ; renvoie la fonction d'arrêt
export function watchSystemTheme(onChange) {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = (e) => onChange(e.matches);
  media.addEventListener('change', listener);
  return () => media.removeEventListener('change', listener);
}

// Le stockage peut être bloqué (navigation privée, réglages) : on retombe sur le système
export function storedTheme() {
  try {
    const pref = localStorage.getItem(KEY);
    return THEMES.includes(pref) ? pref : 'system';
  } catch {
    return 'system';
  }
}

export function storeTheme(pref) {
  try {
    localStorage.setItem(KEY, pref);
  } catch { /* choix non mémorisé */ }
}
