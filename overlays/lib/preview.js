// Mode aperçu (?preview=<style>&type=<type>&scene=<scène>[&focus=<élément>]) : données de démonstration, aucun WebSocket.
// Sert à l'assistant et aux curseurs de position du panel (iframe de même origine).
// previewParams, demoState, applyFocus et clearFocus ne touchent pas au DOM (testés sous Node).

const TYPES = ['jeux-irl', 'talkshow', 'libre'];
const SCENES = ['live', 'announce', 'ranking'];
// Éléments qu'on peut mettre en avant (focus) : ceux dont la position se règle (POSITION_KEYS de l'api)
export const FOCUS_KEYS = [
  'logo', 'clock', 'scoreboard', 'lower', 'sponsors', 'cta', 'quiz', 'challenge', 'timer', 'topic', 'audience', 'chat', 'screen',
];

export function previewParams(search) {
  const q = new URLSearchParams(search || '');
  const style = q.get('preview');
  if (!style) return null;
  const type = TYPES.includes(q.get('type')) ? q.get('type') : 'jeux-irl';
  const scene = SCENES.includes(q.get('scene')) ? q.get('scene') : 'live';
  const focus = FOCUS_KEYS.includes(q.get('focus')) ? q.get('focus') : null;
  return focus ? { style, type, scene, focus } : { style, type, scene };
}

// Réglages par défaut des assets (copie de ASSET_DEFAULTS de l'api, utile à l'aperçu seulement)
const ASSET_CONFIG = {
  logo: { position: 'top-right', height: 96, margin: 40, width: 560, share: 65, style: 'metal', bgOpacity: 100 },
  sponsors: { mode: 'bug', effect: 'flip-up', interval: 6, speed: 60, label: '' },
  clock: { live: true, liveLabel: 'EN DIRECT', seconds: false, position: 'top-left' },
  lower: { current: null, duration: 0, shownAt: 0 },
  quiz: { current: null, mode: 'cash', reveal: false },
  cta: {
    text: 'Suivez-nous sur', duration: 7, every: 0, position: 'bottom-left',
    twitch: '', tiktok: '', youtube: '', instagram: '', x: '', kick: '',
  },
  scoreboard: {
    label: '', rounds: 3, names: 'short', showPoints: true, showRounds: true, winImage: '', loseImage: '',
    participants: 'teams',
  },
  challenge: { current: null, showNumber: true, showPoints: true },
  announce: { hold: 4, showNumber: true, showPoints: true, seeThrough: false, current: null, shownAt: 0 },
  timer: { label: '', mode: 'down', duration: 60, running: false, startedAt: 0, elapsed: 0 },
  ranking: { title: 'Classement' },
  topic: { label: 'Sujet', text: '' },
  audience: { label: 'Question du public', current: null },
  chat: { label: 'Message du chat', current: null },
};

const SCREEN_BASE = {
  eyebrow: '', title: '', subtitle: '', doneText: '',
  showLogo: true, showCountdown: false, showSponsors: true, sponsorStyle: 'frame', showTeams: false,
};

const DEMO = '/o/styles/demo';

// État de démonstration, même forme que fullState de l'api
export function demoState({ style, type = 'jeux-irl', scene = 'live', focus = null, styles = {}, now = Date.now() }) {
  const irl = type !== 'talkshow';
  const assets = {};
  for (const [key, config] of Object.entries(ASSET_CONFIG)) {
    assets[key] = { key, kind: key, visible: false, url: null, config: structuredClone(config) };
  }
  const show = (key, config = {}) => Object.assign(assets[key], { visible: true }, { config: { ...assets[key].config, ...config } });

  assets.logo.url = `${DEMO}/logo.svg`;
  show('logo');
  show('sponsors');

  const lowerthird = irl
    ? { id: 1, kind: 'text', template: 'default', title: 'Léa Payet', subtitle: 'Candidate · équipe Rouges', social: '' }
    : { id: 1, kind: 'text', template: 'default', title: 'Marc Hoarau', subtitle: 'Producteur, invité', social: '' };
  show('lower', { current: 1, shownAt: now });

  const challenges = irl
    ? [{ id: 1, name: 'Quiz', points: 2 }, { id: 2, name: 'Réflexe', points: 3 }, { id: 3, name: 'Finale', points: 5 }]
      .map((c, i) => ({ ...c, number: i + 1 }))
    : [];
  const teams = irl
    ? [
      { id: 1, name: 'Rouges', short: 'ROU', color: '#e5484d', points: 12, rounds: ['win', 'lose', 'win'], logo: null },
      { id: 2, name: 'Bleus', short: 'BLE', color: '#3b82f6', points: 9, rounds: ['lose', 'win', 'lose'], logo: null },
    ]
    : [];
  const audience = irl ? [] : [{ id: 1, author: 'Nadia', text: 'Où trouver les producteurs près de chez soi ?' }];

  if (irl) {
    show('scoreboard');
    show('challenge', { current: 2 });
    show('timer', { label: 'Temps restant', elapsed: 15000 }); // en pause à 0:45
    if (scene === 'announce') show('announce', { current: 2, shownAt: now });
    if (scene === 'ranking') show('ranking');
  } else {
    show('topic', { text: 'Les circuits courts à La Réunion' });
    show('audience', { current: 1 });
  }

  const countdownTo = new Date(now + 5 * 60000).toISOString();
  const name = irl ? 'Soirée quiz' : 'Le talk';
  const screen = (kind, extra) => ({
    kind, ...SCREEN_BASE, ...extra, countdownTo, background: null, backgroundType: null,
  });

  const state = {
    serverTime: now,
    event: {
      id: 0, name, slug: 'apercu', demo: true, type, style,
      theme: structuredClone(styles[style]?.theme ?? {}),
      layout: {},
    },
    assets,
    sponsors: [1, 2, 3].map((i) => ({ id: i, name: `Partenaire ${i}`, active: true, url: `${DEMO}/sponsor-${i}.svg` })),
    lowerthirds: [lowerthird],
    lowerthird,
    screens: {
      intro: screen('intro', { eyebrow: 'Le direct commence bientôt', title: name, showCountdown: true, doneText: 'Le direct va commencer', showTeams: irl }),
      pause: screen('pause', { title: 'Petite pause', doneText: 'On reprend dans un instant', showCountdown: true, showTeams: irl }),
      end: screen('end', { title: 'Merci d’avoir suivi', showTeams: irl }),
    },
    quiz: { visible: false, mode: 'cash', reveal: false, question: null },
    teams,
    challenges,
    audience,
    chat: [],
  };
  if (focus) applyFocus(state, focus);
  return state;
}

// ---------- Élément mis en avant (réglage des positions) ----------
// La démo d'un type reste sobre (vitrine de l'assistant) : l'horloge, l'appel à l'action, le quiz… n'y sont pas.
// Le panel, pendant le réglage d'un élément, le met en avant : il est forcé visible, avec un contenu d'exemple.

const SAMPLE_TEAMS = [
  { id: 1, name: 'Rouges', short: 'ROU', color: '#e5484d', points: 12, rounds: ['win', 'lose', 'win'], logo: null },
  { id: 2, name: 'Bleus', short: 'BLE', color: '#3b82f6', points: 9, rounds: ['lose', 'win', 'lose'], logo: null },
];
const SAMPLE_CHALLENGES = [{ id: 1, number: 1, name: 'Réflexe', points: 3 }];
const SAMPLE_AUDIENCE = [{ id: 1, author: 'Nadia', text: 'Où trouver les producteurs près de chez soi ?' }];
const SAMPLE_CHAT = [{ id: 1, platform: 'youtube', author: 'Marie', text: 'Bravo à toute l’équipe !' }];
// Quiz en mode carré : les quatre réponses, sans la bonne (comme le serveur avant la révélation)
const SAMPLE_QUIZ = {
  visible: true, mode: 'carre', reveal: false,
  question: {
    id: -1,
    text: 'Quel est le point culminant de La Réunion ?',
    answers: ['Le Piton des Neiges', 'Le Piton de la Fournaise', 'Le Grand Bénare', 'Le Maïdo']
      .map((text, i) => ({ letter: 'ABCD'[i], text })),
  },
};
// Appel à l'action : toutes les chaînes, durée maximale (6 × 60 s à l'écran avant sa sortie)
const SAMPLE_CTA = {
  duration: 60, twitch: 'overlayhub', tiktok: 'overlayhub', youtube: 'overlayhub',
  instagram: 'overlayhub', x: 'overlayhub', kick: 'overlayhub',
};

// Force l'élément visible (avec un contenu d'exemple s'il manque) ; renvoie les parties de l'état changées :
// 'asset:<clé>', 'quiz', 'teams', 'challenges', 'audience', 'chat', 'lowerthird'
export function applyFocus(state, focus) {
  const changed = [];
  const show = (key, config = {}) => {
    const a = state.assets[key];
    state.assets[key] = { ...a, visible: true, config: { ...a.config, ...config } };
    changed.push(`asset:${key}`);
  };
  switch (focus) {
    case 'logo': case 'clock': case 'timer':
      show(focus);
      break;
    case 'sponsors': // la position « sponsors » déplace le carrousel / bandeau, pas les partenaires du cadre logo
      show('sponsors', { mode: 'carousel' });
      break;
    case 'lower':
      show('lower', { current: state.lowerthird.id });
      changed.push('lowerthird');
      break;
    case 'cta':
      show('cta', SAMPLE_CTA);
      break;
    case 'quiz':
      state.quiz = structuredClone(SAMPLE_QUIZ);
      changed.push('quiz');
      break;
    case 'scoreboard':
      if (!state.teams.length) { state.teams = structuredClone(SAMPLE_TEAMS); changed.push('teams'); }
      show('scoreboard');
      break;
    case 'challenge':
      if (!state.challenges.length) { state.challenges = structuredClone(SAMPLE_CHALLENGES); changed.push('challenges'); }
      show('challenge', { current: state.assets.challenge.config.current ?? state.challenges[0].id });
      break;
    case 'topic':
      show('topic', { text: state.assets.topic.config.text || 'Les circuits courts à La Réunion' });
      break;
    case 'audience':
      if (!state.audience.length) { state.audience = structuredClone(SAMPLE_AUDIENCE); changed.push('audience'); }
      show('audience', { current: state.assets.audience.config.current ?? state.audience[0].id });
      break;
    case 'chat':
      if (!state.chat.length) { state.chat = structuredClone(SAMPLE_CHAT); changed.push('chat'); }
      show('chat', { current: state.assets.chat.config.current ?? state.chat[0].id });
      // Même place que la question du public : l'une masque l'autre, comme sur le serveur
      if (state.assets.audience.visible) {
        state.assets.audience = { ...state.assets.audience, visible: false };
        changed.push('asset:audience');
      }
      break;
    default: // 'screen' : la page intro montre déjà le bloc de texte
  }
  return changed;
}

// Retire la mise en avant : l'élément revient à son état dans la démo de base (`base`, sans focus).
// L'adresse du logo (envoyée par le panel) est gardée. Renvoie les parties changées, comme applyFocus.
export function clearFocus(state, base, focus) {
  const changed = [];
  const restore = (key) => {
    const { url } = state.assets[key];
    state.assets[key] = { ...structuredClone(base.assets[key]), ...(key === 'logo' ? { url } : {}) };
    changed.push(`asset:${key}`);
  };
  const restoreList = (name) => {
    if (state[name].length !== base[name].length) { state[name] = structuredClone(base[name]); changed.push(name); }
  };
  if (!FOCUS_KEYS.includes(focus) || focus === 'screen') return changed;
  if (focus === 'quiz') { state.quiz = structuredClone(base.quiz); return ['quiz']; }
  restore(focus);
  if (focus === 'scoreboard') restoreList('teams');
  if (focus === 'challenge') restoreList('challenges');
  if (focus === 'audience') restoreList('audience');
  if (focus === 'chat') { restoreList('chat'); restore('audience'); }
  return changed;
}

// Envoie aux calques les parties changées (listes avant les assets qui s'en servent)
function emitChanges(handlers, state, changed) {
  const has = (k) => changed.includes(k);
  if (has('teams')) handlers['teams:update']?.(state.teams);
  if (has('challenges')) handlers['challenges:update']?.(state.challenges);
  if (has('audience')) handlers['audience:update']?.(state.audience);
  if (has('chat')) handlers['chat:update']?.(state.chat);
  for (const c of changed) if (c.startsWith('asset:')) handlers['asset:update']?.(state.assets[c.slice(6)]);
  if (has('quiz')) handlers['quiz:update']?.({ live: state.quiz });
  if (has('lowerthird')) handlers['lowerthird:show']?.(state.lowerthird);
}

// Aperçu en direct : état de démo, puis réglages envoyés par le panel (postMessage de même origine).
// { type: 'preview', theme?, layout?, logo?, focus? } : theme fusionné, logo = URL (null : sans logo),
// focus = élément mis en avant (clé de FOCUS_KEYS, null : aucun), forcé visible avec un contenu d'exemple.
// Contrat : layout est toujours l'objet COMPLET des positions (le panel l'envoie en entier) et remplace
// l'ancien ; ainsi une position retirée ou remise à zéro disparaît bien de l'aperçu.
// Une fois l'écoute en place, la page envoie { type: 'preview:ready' } à la page parente (même origine).
export async function startPreview(handlers, params) {
  let styles = {};
  try {
    const r = await fetch('/o/styles/styles.json', { cache: 'no-cache' });
    if (r.ok) styles = await r.json();
  } catch { /* styles introuvables : thème par défaut */ }
  const now = Date.now();
  const base = demoState({ ...params, focus: null, styles, now }); // démo sans mise en avant
  const state = demoState({ ...params, styles, now });
  let focus = params.focus || null;
  handlers['state:full']?.(state);

  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'preview') return;
    const d = e.data;
    if ('focus' in d) {
      const next = FOCUS_KEYS.includes(d.focus) ? d.focus : null;
      if (next !== focus) {
        if (focus) emitChanges(handlers, state, clearFocus(state, base, focus));
        focus = next;
        if (focus) emitChanges(handlers, state, applyFocus(state, focus));
      }
    }
    if (d.theme && typeof d.theme === 'object') state.event.theme = { ...state.event.theme, ...d.theme };
    if (d.layout && typeof d.layout === 'object') state.event.layout = d.layout;
    if ('logo' in d) {
      state.assets.logo = { ...state.assets.logo, url: d.logo || null };
      handlers['asset:update']?.(state.assets.logo);
    }
    handlers['event:update']?.(state.event);
  });
  // Dans une iframe du panel : prévient que l'écoute est en place (le panel envoie alors ses réglages ;
  // un message parti plus tôt, pendant le chargement de styles.json, serait perdu)
  if (window.parent !== window) window.parent.postMessage({ type: 'preview:ready' }, location.origin);
}
