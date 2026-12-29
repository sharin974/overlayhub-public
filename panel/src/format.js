// Mises en forme partagées du panel

// Taille lisible (octets)
export function formatSize(b) {
  if (!b) return '0 Ko';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} Ko`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0).replace('.', ',')} Mo`;
  return `${(b / 1024 ** 3).toFixed(1).replace('.', ',')} Go`;
}

// Date SQLite « AAAA-MM-JJ HH:MM:SS », en UTC sans suffixe
export const formatDay = (sql) => new Date(`${String(sql).replace(' ', 'T')}Z`)
  .toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
