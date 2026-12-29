// Outils communs aux overlays : WebSocket (reconnexion auto), thème, horloge du serveur
import { fontStack, loadDaFonts } from './kit.js';
import { previewParams, startPreview } from './preview.js';

const WRONG_ADDRESS = "Adresse d'overlay incomplète ou inconnue";

// Clé publique du projet dans l'adresse d'un overlay : /o/<24 caractères>/<page>[.html]
const OVERLAY_PATH = /^\/o\/([A-Za-z0-9_-]{24})\/([a-z]+)(\.html)?$/;
export const projectKeyFromPath = (pathname) => OVERLAY_PATH.exec(pathname)?.[1] ?? null;

// Identité de la sortie (tableau d'état) : sa page, et son nom s'il est dans l'adresse (?nom=).
// ?essai=1 : page ouverte depuis le panel, que le serveur ne compte pas comme une sortie.
function outputQuery(pathname, search) {
  const params = new URLSearchParams(search);
  const name = params.get('nom');
  return `&page=${OVERLAY_PATH.exec(pathname)[2]}${name ? `&nom=${encodeURIComponent(name)}` : ''}`
    + (params.get('essai') === '1' ? '&essai=1' : '');
}

// Voyant de secours (?debug=1, à mettre sur une copie de l'input en preview dans vMix) :
// rouge « Serveur injoignable » tant que la connexion n'est pas (r)établie, vert discret sinon.
function debugLight() {
  if (new URLSearchParams(location.search).get('debug') !== '1') return () => {};
  const light = document.createElement('div');
  light.className = 'debug-light';
  light.setAttribute('role', 'status');
  document.body.appendChild(light);
  return (ok, everConnected, wrongAddress) => {
    light.dataset.state = ok ? 'ok' : 'down';
    light.textContent = wrongAddress ? WRONG_ADDRESS : ok ? 'Serveur OK' : everConnected ? 'Serveur injoignable : dernier état affiché' : 'En attente du serveur…';
  };
}

export function connect(handlers) {
  // Aperçu (panel) : données de démonstration, aucun WebSocket
  const preview = previewParams(location.search);
  if (preview) {
    startPreview(handlers, preview);
    return;
  }
  const key = projectKeyFromPath(location.pathname);
  const setLight = debugLight();
  // Ancienne adresse sans clé : rien à afficher ni à contacter
  if (!key) {
    const stage = document.getElementById('stage');
    if (stage) stage.hidden = true;
    setLight(false, false, true);
    console.warn(`${WRONG_ADDRESS} (attendu : /o/<clé du projet>/<page>)`);
    return;
  }
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?p=${key}${outputQuery(location.pathname, location.search)}`;
  let delay = 500;
  let ws = null;
  let lastMessage = 0;
  let everConnected = false;
  let unknownKey = false;
  let retry = null;
  let watchdog = null;
  setLight(false, false);

  function reconnect() {
    setLight(false, everConnected, unknownKey);
    retry = setTimeout(open, delay);
    delay = Math.min(delay * 2, 5000);
  }

  // Projet supprimé : inutile d'insister, et plus rien à l'antenne
  function stop() {
    clearTimeout(retry);
    clearInterval(watchdog);
    ws.onclose = null;
    ws.onmessage = null;
    ws.close();
    const stage = document.getElementById('stage');
    if (stage) stage.hidden = true;
    setLight(false, everConnected, true);
    console.warn(`${WRONG_ADDRESS} (projet supprimé)`);
  }

  // Refus avant ouverture : le navigateur ne dit pas pourquoi (clé inconnue ou api arrêtée).
  // L'état public du projet tranche, pour le voyant seulement : la reconnexion continue.
  async function checkKey() {
    try {
      const { status } = await fetch(`/api/state/${key}`, { cache: 'no-store' });
      unknownKey = status === 404;
    } catch {
      unknownKey = false;
    }
    if (ws.readyState !== WebSocket.OPEN) setLight(false, everConnected, unknownKey);
  }

  function open() {
    ws = new WebSocket(url);
    lastMessage = Date.now();
    let opened = false;
    ws.onopen = () => { opened = true; unknownKey = false; delay = 500; everConnected = true; setLight(true, true); };
    ws.onmessage = (e) => {
      lastMessage = Date.now();
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.type === 'project:deleted') return stop();
      if (msg.data?.serverTime) syncClock(msg.data.serverTime);
      handlers[msg.type]?.(msg.data);
    };
    ws.onclose = (e) => {
      if (e.code === 4404) return stop();
      reconnect();
      if (!opened && new URLSearchParams(location.search).get('debug') === '1') checkKey();
    };
  }

  // Le serveur envoie un « ping » toutes les 10 s : 30 s de silence = connexion figée (coupure réseau
  // « à moitié ouverte »). On abandonne ce socket sans attendre le délai TCP et on se reconnecte ;
  // l'affichage garde son dernier état en attendant le state:full suivant.
  watchdog = setInterval(() => {
    if (ws?.readyState !== WebSocket.OPEN || Date.now() - lastMessage < 30000) return;
    const dead = ws;
    dead.onclose = null;
    dead.onmessage = null;
    dead.close();
    reconnect();
  }, 5000);

  open();
}

// Décalage entre l'horloge du serveur et celle du PC vMix (comptes à rebours justes)
let clockOffset = 0;
function syncClock(serverTime) { clockOffset = serverTime - Date.now(); }
export const serverNow = () => Date.now() + clockOffset;

// Thème de l'événement → variables CSS + style (html[data-style="neon"])
const VARS = {
  primary: '--primary', secondary: '--secondary', bg: '--bg', text: '--text',
  panel: '--panel', panelText: '--panel-text', countdown: '--countdown', countdownText: '--countdown-text',
  win: '--win', lose: '--lose', highlight: '--highlight',
};
export function applyTheme(theme) {
  if (!theme) return;
  const html = document.documentElement;
  const root = html.style;
  for (const [k, v] of Object.entries(VARS)) if (theme[k]) root.setProperty(v, theme[k]);
  if (theme.primary) root.setProperty('--accent', theme.primary);
  // Police de la DA (fichier) prioritaire sur le nom de police
  loadDaFonts(theme);
  const { font, fontBody } = fontStack(theme);
  if (font) root.setProperty('--font', font);
  else root.removeProperty('--font');
  if (fontBody) root.setProperty('--font-body', fontBody);
  else root.removeProperty('--font-body');
  root.setProperty('--glow', String((theme.glow ?? 60) / 100));
  html.dataset.style = theme.style || 'classic';
  html.dataset.motion = theme.motion || 'full';   // full | reduced | none (animations continues)
  html.dataset.safe = theme.safe || 'stream';     // stream | tv (marges de sécurité)
}

export function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

export const img = (src, alt = '') => Object.assign(document.createElement('img'), { src, alt });
