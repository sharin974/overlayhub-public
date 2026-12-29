// Réseaux sociaux : nom affiché, couleur, adresse affichée et icône (SVG simplifié, blanc)
const svg = (inner, vb = '0 0 24 24') => `<svg viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;

export const NETWORKS = {
  twitch: {
    name: 'Twitch', color: '#9146ff',
    handle: (h) => `twitch.tv/${h}`,
    icon: svg('<path fill="#fff" d="M4.3 2 3 5.4V19h4.6v2.5h2.6L12.7 19h3.7l5-5V2H4.3Zm15.4 11.2-2.9 2.9h-4.6l-2.5 2.5v-2.5H5.8V3.7h13.9v9.5Z"/><path fill="#fff" d="M16.2 6.6h-1.7v5h1.7v-5Zm-4.6 0H9.9v5h1.7v-5Z"/>'),
  },
  tiktok: {
    name: 'TikTok', color: '#010101',
    handle: (h) => `@${h}`,
    icon: svg(`<g transform="translate(-.6 -.4)"><path fill="#25f4ee" d="M16.6 2h-3.3v13.3a2.9 2.9 0 1 1-2.1-2.8V9.1a6.3 6.3 0 1 0 5.4 6.2V8.6a7.6 7.6 0 0 0 4.4 1.4V6.7A4.4 4.4 0 0 1 16.6 2Z"/></g>
      <g transform="translate(.6 .4)"><path fill="#fe2c55" d="M16.6 2h-3.3v13.3a2.9 2.9 0 1 1-2.1-2.8V9.1a6.3 6.3 0 1 0 5.4 6.2V8.6a7.6 7.6 0 0 0 4.4 1.4V6.7A4.4 4.4 0 0 1 16.6 2Z"/></g>
      <path fill="#fff" d="M16.6 2h-3.3v13.3a2.9 2.9 0 1 1-2.1-2.8V9.1a6.3 6.3 0 1 0 5.4 6.2V8.6a7.6 7.6 0 0 0 4.4 1.4V6.7A4.4 4.4 0 0 1 16.6 2Z"/>`),
  },
  youtube: {
    name: 'YouTube', color: '#ff0000',
    handle: (h) => `youtube.com/@${h}`,
    icon: svg('<path fill="#fff" d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .5 12 31 31 0 0 0 1 16.8a3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .5-4.8 31 31 0 0 0-.5-4.8ZM9.7 15V9l5.8 3-5.8 3Z"/>'),
  },
  instagram: {
    name: 'Instagram', color: 'linear-gradient(45deg, #f9ce34, #ee2a7b 50%, #6228d7)',
    handle: (h) => `@${h}`,
    icon: svg('<rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="#fff" stroke-width="2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#fff" stroke-width="2"/><circle cx="17.3" cy="6.7" r="1.3" fill="#fff"/>'),
  },
  x: {
    name: 'X', color: '#000000',
    handle: (h) => `@${h}`,
    icon: svg('<path fill="#fff" d="M17.8 2.5h3.1l-6.8 7.8 8 10.6h-6.3l-4.9-6.4-5.6 6.4H2.2l7.3-8.3L1.8 2.5h6.4l4.4 5.9 5.2-5.9Zm-1.1 16.5h1.7L7.4 4.2H5.6L16.7 19Z"/>'),
  },
  kick: {
    name: 'Kick', color: '#53fc18',
    handle: (h) => `kick.com/${h}`,
    icon: svg('<path fill="#000" d="M3 3h6v4h2V5h2V3h6v6h-2v2h-2v2h2v2h2v6h-6v-2h-2v-2H9v4H3V3Z"/>'),
  },
};
