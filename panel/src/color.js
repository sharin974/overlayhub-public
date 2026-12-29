// Contraste des couleurs (formule WCAG) : alerte « couleur d'équipe trop sombre » dans le panel.
// Même calcul que overlays/lib/color.js (le panel est compilé à part, sans accès aux overlays).

export function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la == null || lb == null) return null;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Fond sombre des scores dans les overlays (rgba(12, 14, 20, .88) ≈ #0c0e14)
export const SCORE_BG = '#0c0e14';

// Couleur d'équipe peu visible sur le fond sombre des scores (trait, pastille, halo) : contraste < 3:1
export const tooDark = (hex) => {
  const c = contrast(hex, SCORE_BG);
  return c != null && c < 3;
};

// Noir ou blanc, le plus lisible sur la couleur donnée (code court sur la pastille d'équipe)
export const textOn = (bg) => ((contrast(bg, '#0b0d12') ?? 0) >= (contrast(bg, '#ffffff') ?? 0) ? '#0b0d12' : '#ffffff');
