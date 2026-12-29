<script setup>
// Icônes SVG embarquées (aucun CDN) : trait de 2 px, 20 px, couleur du texte.
// Toujours décoratives (aria-hidden) : le nom accessible est porté par le bouton (aria-label).
defineProps({ name: { type: String, required: true } });

const PATHS = {
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',
  minus: 'M5 12h14',
  plus: 'M12 5v14M5 12h14',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  alert: 'M12 4l9 16H3L12 4zM12 10v4M12 17.5v.01',
  wifiOff: 'M3 3l18 18M8.5 16.5a5 5 0 017 0M5 12.5a10 10 0 013.5-2.2M19 12.5a10 10 0 00-5.2-2.8M12 20v.01',
  upload: 'M12 16V4M7 9l5-5 5 5M5 20h14',
  download: 'M12 4v12M7 11l5 5 5-5M5 20h14',
  archive: 'M3 4h18v4H3V4zM5 8v12h14V8M10 12h4',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 019.5 4a8 8 0 1010.500 10.500z',
  user: 'M12 4a4 4 0 100 8 4 4 0 000-8zM4 20a8 8 0 0116 0',
  logout: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  home: 'M4 11l8-7 8 7M6 10v10h12V10',
  settings: 'M4 7h9M17 7h3M15 5v4M4 17h3M11 17h9M9 15v4',
  users: 'M9 5a3.500 3.500 0 100 7 3.500 3.500 0 000-7zM2.500 20a6.500 6.500 0 0113 0M16 5.500a3.500 3.500 0 010 6.500M18 14.500a6.500 6.500 0 013.500 5.500',
  menu: 'M4 6h16M4 12h16M4 18h16',
  folder: 'M3 6h6l2 2h10v11H3V6z',
  film: 'M4 4h16v16H4V4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
  link: 'M10 14a4 4 0 006 .500l3-3a4 4 0 00-5.700-5.700l-1.500 1.500M14 10a4 4 0 00-6-.500l-3 3a4 4 0 005.700 5.700l1.500-1.500',
  play: 'M7 5l12 7-12 7V5z',
  font: 'M5 7V4h14v3M12 4v16M9 20h6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
};
</script>

<template>
  <svg class="icon-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path :d="PATHS[name]" />
  </svg>
</template>
