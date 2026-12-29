// Couleurs : texte lisible sur une couleur libre (couleur d'équipe…), formule de contraste WCAG.

export function luminance(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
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

// Noir ou blanc : celui qui contraste le plus avec le fond (blanc si la couleur est illisible)
export function textOn(bg, dark = '#0b0d12', light = '#ffffff') {
  const cd = contrast(bg, dark);
  const cl = contrast(bg, light);
  if (cd == null || cl == null) return light;
  return cd >= cl ? dark : light;
}
