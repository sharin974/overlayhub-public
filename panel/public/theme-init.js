// Pose le thème avant le premier affichage (script classique : la CSP interdit les scripts en ligne).
(function () {
  var pref = null;
  try { pref = localStorage.getItem('overlayhub-theme'); } catch (e) { /* stockage bloqué */ }
  // Même règle que resolveTheme (src/theme.js) : choix explicite, sinon réglage de l'appareil
  var theme = pref === 'day' || pref === 'night' ? pref
    : matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day';
  document.documentElement.dataset.theme = theme;
  var meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = theme === 'night' ? 'dark' : 'light';
})();
