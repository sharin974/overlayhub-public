// Valeurs par défaut et valeurs autorisées (réglages des assets, écrans, thème)

// Assets permanents créés pour chaque événement. Le type de chaque valeur fait foi pour la validation.
export const ASSET_DEFAULTS = {
  // Cadre du live : logo de l’événement | séparateur | partenaires
  logo: { position: 'top-right', height: 96, margin: 40, width: 560, share: 65, style: 'metal', bgOpacity: 100 },
  sponsors: { mode: 'bug', effect: 'flip-up', interval: 6, speed: 60, label: '' },
  clock: { live: true, liveLabel: 'EN DIRECT', seconds: false, position: 'top-left' },
  lower: { current: null, duration: 0, shownAt: 0 }, // shownAt : heure d'affichage (ms), pour réarmer le masquage auto
  quiz: { current: null, mode: 'cash', reveal: false },
  // Appel à l'action (« Suivez-nous ») : une chaîne après l'autre, chaînes vides ignorées
  cta: {
    text: 'Suivez-nous sur', duration: 7, every: 0, position: 'bottom-left',
    twitch: '', tiktok: '', youtube: '', instagram: '', x: '', kick: '',
  },
  scoreboard: {
    label: '', rounds: 3, names: 'short', showPoints: true, showRounds: true, winImage: '', loseImage: '',
    participants: 'teams',
  },
  // Jeux IRL : carton d'épreuve, annonce plein écran (masquée seule après « hold » s), chrono, classement
  challenge: { current: null, showNumber: true, showPoints: true },
  announce: { hold: 4, showNumber: true, showPoints: true, seeThrough: false, current: null, shownAt: 0 },
  timer: { label: '', mode: 'down', duration: 60, running: false, startedAt: 0, elapsed: 0 }, // startedAt, elapsed en ms
  ranking: { title: 'Classement' },
  // Talkshow : carton de sujet, question du public à l'antenne
  topic: { label: 'Sujet', text: '' },
  audience: { label: 'Question du public', current: null },
  chat: { label: 'Message du chat', current: null },
};

// Choix possibles pour certaines clés
export const ASSET_ENUMS = {
  logo: { position: ['top-left', 'top-right'], style: ['flat', 'metal'] },
  sponsors: { mode: ['bug', 'carousel', 'ticker'], effect: ['fade', 'flip-up', 'flip-down'] },
  clock: { position: ['top-left', 'top-right'] },
  scoreboard: { names: ['short', 'full'], participants: ['teams', 'players'] },
  timer: { mode: ['down', 'up'] },
  cta: { position: ['bottom-left', 'bottom-right'] },
};

// Clés pilotées par des actions ou des téléversements, jamais par PATCH config
export const ASSET_READONLY = {
  lower: ['current', 'shownAt'],
  quiz: ['current', 'mode', 'reveal'],
  scoreboard: ['winImage', 'loseImage'],
  challenge: ['current'],
  announce: ['current', 'shownAt'],
  timer: ['running', 'startedAt', 'elapsed'],
  audience: ['current'],
  chat: ['current'],
};

// Nombres ramenés dans un intervalle (entiers), en secondes
export const ASSET_LIMITS = {
  announce: { hold: [1, 30] },
  timer: { duration: [1, 5999] },
};

// Textes plus courts que la limite générale, en caractères
export const ASSET_TEXT_LIMITS = {
  topic: { text: 120 },
};

// Emplacements d'image en plus de l'image principale de l'asset
export const ASSET_MEDIA_SLOTS = {
  scoreboard: ['winImage', 'loseImage'],
};

export const SCREEN_KINDS = ['intro', 'pause', 'end'];

const SCREEN_BASE = {
  eyebrow: '', title: '', subtitle: '', doneText: '',
  showLogo: true, showCountdown: false, showSponsors: true,
  sponsorStyle: 'frame', // frame : sur un cadre (lisible pour tous les logos) | color : couleurs d'origine | white : tout en blanc (logos détourés seulement)
  showTeams: false,       // intro : A VS B | pause : scores | fin : vainqueur et score final (à la place du titre)
};
export const SCREEN_ENUMS = { sponsorStyle: ['white', 'color', 'frame'] };
export const SCREEN_DEFAULTS = {
  intro: { ...SCREEN_BASE, eyebrow: 'Le direct commence bientôt', showCountdown: true, doneText: 'Le direct va commencer' },
  pause: { ...SCREEN_BASE, title: 'Petite pause', doneText: 'On reprend dans un instant' },
  end: { ...SCREEN_BASE, title: 'Merci d’avoir suivi' },
};

// Thème de l'événement (variables CSS des overlays)
export const THEME_DEFAULTS = {
  primary: '#e5484d',     // accent (pastilles, barres)
  secondary: '#3b82f6',
  bg: '#0f1218',          // fond des écrans sans image
  text: '#ffffff',
  panel: '#ffffff',       // cadres clairs (logo, partenaires)
  panelText: '#111318',
  countdown: '#ffffff',   // cases du compte à rebours (écrans)
  countdownText: '#111318',
  win: '#30a46c',
  lose: '#e5484d',
  highlight: '#ffc53d',   // « VS », victoire
  font: '',               // titres, scores (vide = police système)
  fontBody: '',           // sous-titres, textes (vide = même police que les titres)
  fontUrl: '',            // police de la DA pour les titres (/media/…, posée par les routes de police)
  fontBodyUrl: '',        // police de la DA pour les textes
  style: 'classic',       // classic | neon (halos, quadrillage, fond animé des écrans)
  glow: 60,               // intensité des halos du style néon, 0-100
  motion: 'full',         // animations continues des overlays : full | reduced | none (charge du PC vMix)
  safe: 'stream',         // marges : stream (48/40 px) | tv (zone titre 96/54 px, écran de salle ou TV)
};
export const THEME_ENUMS = { style: ['classic', 'neon'], motion: ['full', 'reduced', 'none'], safe: ['stream', 'tv'] };
export const THEME_TEXT_KEYS = ['font', 'fontBody', 'fontUrl', 'fontBodyUrl', 'style', 'glow', 'motion', 'safe'];

export const SOCIAL_NETWORKS = ['', 'twitch', 'youtube', 'x', 'instagram', 'tiktok', 'facebook', 'discord', 'kick', 'web'];
