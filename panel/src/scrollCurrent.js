// Petit écran : l'onglet et la section choisis restent visibles dans leur rangée défilante
export function scrollCurrentIntoView() {
  for (const el of document.querySelectorAll('.tabs [aria-selected="true"], .tabs [aria-current="page"], .subsections [aria-current="page"]')) {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}
