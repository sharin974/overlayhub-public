// Appels API du panel + état temps réel (WebSocket)
import { computed, onUnmounted, reactive, ref } from 'vue';
import { route, go, PILOT_KEY } from './router.js';
import { regieRequest } from './regieRoutes.js';
import { thenBump } from './archives.js';
import { clearBetaStates } from './beta.js';
import { timerMs, formatTimer } from './kits.js';
import { THEMES, applyTheme, resolveTheme, storedTheme, storeTheme, watchSystemTheme } from './theme.js';

// Jeton de session : sessionStorage (propre à l'onglet, effacé à sa fermeture) plutôt que localStorage.
// Le serveur le fait aussi expirer (SESSION_HOURS sans activité, SESSION_MAX_HOURS au plus) ; un 401 ramène au login.
const TOKEN_KEY = 'overlayhub-token';
localStorage.removeItem(TOKEN_KEY); // ancien emplacement (versions précédentes)

export const session = reactive({ token: sessionStorage.getItem(TOKEN_KEY) || '', expired: false, user: null });

// Contenu temps réel du projet ouvert (remis à zéro à chaque changement de projet)
const emptyLive = () => ({
  connected: false,
  clients: 0,        // sorties (overlays) connectées au projet, poussé par le serveur
  event: null,
  assets: {},
  sponsors: [],
  lowerthirds: [],
  lowerthird: null, // à l'antenne
  screens: {},
  questions: [],
  quiz: { visible: false, mode: 'cash', reveal: false, question: null },
  teams: [],
  challenges: [],    // épreuves (Jeux IRL), dans l'ordre ; « number » = rang
  audience: [],      // questions du public (Talkshow), dans l'ordre
  chat: [],          // messages du chat, plus récent d'abord
  job: null,         // dernière conversion vidéo annoncée (job:progress)
  aiRun: null,       // dernière avancée de génération annoncée (ai:progress : numéro et étape)
});
export const live = reactive({ clockOffset: 0, ...emptyLive() });

// Thème : préférence gardée en mémoire (même si localStorage est bloqué) et thème réellement affiché.
// theme-init.js a posé le thème initial ; ici on suit le compte et, en mode « system », l'appareil.
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
export const theme = reactive({ pref: storedTheme(), effective: 'day' });
function showTheme(systemDark = darkQuery.matches) {
  theme.effective = resolveTheme(theme.pref, systemDark);
  applyTheme(theme.effective);
}
showTheme();
watchSystemTheme(showTheme);

function useTheme(pref) {
  theme.pref = pref;
  storeTheme(pref);
  showTheme();
}

// Préférence du compte : prioritaire une fois connecté. Compte sans choix : celui de l'appareil est gardé.
function applyAccountTheme() {
  const pref = session.user?.prefs?.theme;
  if (THEMES.includes(pref)) useTheme(pref);
}

// Choix fait dans le panel : appliqué tout de suite, puis enregistré sur le compte si connecté
export async function setThemePref(pref) {
  useTheme(pref);
  if (session.user) session.user.prefs = { ...session.user.prefs, theme: pref };
  if (!session.token || pilot.key) return; // en pilotage, le choix reste sur l'appareil
  try {
    await request('PATCH', '/api/me', { prefs: { theme: pref } });
  } catch (e) {
    if (session.token) ui.error = `Thème non enregistré sur le compte (${e.message})`;
  }
}

// Projet ouvert dans le panel (propre à l'onglet, comme la session) ; id null : liste des projets
const PROJECT_KEY = 'overlayhub-project';
// type, style, layers : format projet des kits (layers null = tous les calques, [] = aucun, voir kits.js)
const noProject = () => ({
  id: null, name: '', publicKey: '', controlKey: '', urls: {}, space: null, type: '', style: '', layers: null,
});
export const currentProject = reactive(noProject());

// Pilotage par téléphone (#/pilote/<clé>) : « key » non nulle = mode pilote. Pas de compte : la Régie passe par
// les routes Companion (/api/control/<clé>/...), sans jeton.
// state : idle (hors pilotage), loading, ready, expired (clé refusée), invalid (hors format), deleted
export const PILOT_STORAGE_KEY = 'overlayhub-pilot-key';
export const pilot = reactive({ key: null, state: 'idle' });

// État de l'interface : dernière erreur (en-tête collant), actions en cours (par bouton), envoi de vidéo,
// dernière modification de réglage (annulable)
export const ui = reactive({
  error: '',
  notice: '',        // message qui reste affiché sur la liste des projets (projet perdu)
  pending: {},       // clé d'action → nombre d'appels en cours : seul le bouton concerné est désactivé
  upload: null,      // { name, pct } pendant un gros envoi
  lastChange: null,  // { label, undo } : dernier réglage envoyé en direct
  report: null,      // { title, notes, warnings, projectId? } : bilan d'un export, archivage ou import (accueil)
  revision: 0,       // avance à la fin d'un archivage, d'une restauration ou d'un import : listes à relire
});

// Délai maximal d'une requête : au-delà, on abandonne et on le dit (réseau du NUC qui décroche…)
export const REQUEST_TIMEOUT_MS = 10000;
const UPLOAD_TIMEOUT_MS = 120000; // images (20 Mo max) : plus long sur un Wi-Fi faible
const ARCHIVE_TIMEOUT_MS = 30 * 60 * 1000; // fichiers .ohub : même délai que nginx

// Envoi de fichier avec progression (XMLHttpRequest : fetch ne donne pas l'avancement de l'envoi).
// onProgress(pct), facultatif : avancement de 0 à 100, en plus de ui.upload ; fields : autres champs du formulaire
function uploadWithProgress(method, url, file, onProgress, fields) {
  // Projet changé pendant l'envoi : sa progression ne doit pas apparaître dans le nouveau
  const pid = currentProject.id;
  const progress = (value) => {
    if (currentProject.id !== pid) return;
    ui.upload = value;
    if (value) onProgress?.(value.pct);
  };
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    xhr.setRequestHeader('Authorization', `Bearer ${session.token}`);
    progress({ name: file.name, pct: 0 });
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) progress({ name: file.name, pct: Math.round((e.loaded / e.total) * 100) }); };
    xhr.onloadend = () => {
      progress(null);
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* réponse vide ou HTML (nginx) */ }
      if (xhr.status === 401) expire();
      checkLost(url, xhr.status, data);
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || (xhr.status === 413 ? 'Fichier trop lourd' : xhr.status ? `Erreur ${xhr.status}` : 'Envoi interrompu')));
    };
    xhr.send(fileForm(file, fields));
  });
}

// keepSession : un 401 est signalé à l'appelant sans déconnecter le panel (relevé d'état en arrière-plan)
async function request(method, url, body, token = session.token, { keepSession = false, timeoutMs } = {}) {
  // Route de pilotage : la clé de l'adresse fait foi, le jeton du panel n'est jamais joint
  const byKey = url.startsWith('/api/control/');
  // « Pilote » : le serveur ne compte pas l'appel comme venant de Companion
  const headers = byKey ? { 'X-OverlayHub-Pilote': '1' } : { Authorization: `Bearer ${token}` };
  if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const isFile = body instanceof FormData;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs ?? (isFile ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS));
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: isFile ? body : body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Le serveur ne répond pas. Vérifiez le réseau du serveur, puis réessayez.');
    throw new Error('Serveur injoignable. Vérifiez le réseau du serveur, puis réessayez.');
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => ({}));
  const refusedKey = byKey && res.status === 401;
  if (refusedKey) endPilot('expired', url);
  else if (res.status === 401 && url !== '/api/auth/login' && !keepSession) expire();
  if (!res.ok) {
    const err = new Error(data.error || `Erreur ${res.status}`);
    err.status = res.status;
    err.replace = data.replace; // version solo : projet qu'un import ou une restauration remplacerait
    // lost : l'écran dit déjà ce qui se passe, run() n'affiche pas l'erreur en plus
    err.lost = refusedKey || checkLost(url, res.status, data);
    throw err;
  }
  return data;
}

// Le projet ouvert n'est plus accessible (supprimé, ou membre retiré de l'organisation) : retour à la liste
const LOST_MESSAGE = 'Ce projet n’est plus accessible (supprimé, ou accès retiré).';
function checkLost(url, status, data) {
  if (status !== 404 || data.error !== 'Projet introuvable' || !currentProject.id) return false;
  if (url !== projectUrl() && !url.startsWith(projectUrl('/'))) return false;
  loseProject();
  return true;
}

// Projet ouvert perdu ; pas de message pour la suppression qu'on vient de demander soi-même
let deletingId = null;
function loseProject() {
  closeProject(currentProject.id === deletingId ? '' : LOST_MESSAGE);
}

// Adresse d'une route du projet ouvert
function projectUrl(suffix = '') {
  return `/api/projects/${currentProject.id}${suffix}`;
}

// Exécute un appel : seul le bouton de la clé `key` est marqué occupé. L'erreur va dans l'en-tête, ou à
// `report` pour l'afficher près du formulaire concerné.
export async function run(fn, key = 'misc', report = (message) => { ui.error = message; }) {
  ui.error = '';
  ui.pending[key] = (ui.pending[key] || 0) + 1;
  try { return await fn(); } catch (e) { if (!e.lost) report(e.message); } finally {
    ui.pending[key] -= 1;
    if (!ui.pending[key]) delete ui.pending[key];
  }
}

// Vrai pendant qu'une action de cette clé est en cours
export const busy = (key) => !!ui.pending[key];

// Réglage envoyé en direct, avec possibilité d'annuler : `before` = valeurs à remettre
async function applyUndoable(label, send, before) {
  const pid = currentProject.id;
  const done = await run(async () => { await send(); return true; }, `set:${label}`);
  // Projet changé entre-temps : « Annuler » s'appliquerait au mauvais projet
  if (done && before && currentProject.id === pid) {
    ui.lastChange = { label, undo: () => send.revert(before) };
  }
  return done;
}

// Valeurs actuelles des clés modifiées (pour l'annulation)
const pick = (obj, patch) => Object.fromEntries(Object.keys(patch).map((k) => [k, obj?.[k]]));

// Réglage d'un asset (logo, horloge…) appliqué en direct et annulable
export function setAssetConfig(key, patch, label) {
  const before = pick(live.assets[key]?.config, patch);
  const send = () => assetConfig(key, patch);
  send.revert = (b) => assetConfig(key, b);
  return applyUndoable(label, send, before);
}

// Thème du projet, annulable
export function setTheme(patch, label = 'Thème') {
  const before = pick(live.event?.theme, patch);
  const send = () => updateEvent({ theme: patch });
  send.revert = (b) => updateEvent({ theme: b });
  return applyUndoable(label, send, before);
}

// Thème par IA (onglet Beta) : le serveur fabrique le prompt et lit la réponse, sans rien écrire
export const aiPrompt = (pitch, mood) => request('POST', projectUrl('/ai/prompt'), { pitch, mood });
export const aiParse = (text) => request('POST', projectUrl('/ai/parse'), { text });
// IA locale (Ollama) : la génération prend jusqu'à 5 min côté api
export const aiLocal = () => request('GET', '/api/ai/local');
export const aiLocalGenerate = (prompt) => request('POST', projectUrl('/ai/local'), { prompt }, session.token, { timeoutMs: 310_000 });
// Génération des fonds avec Magnific
export const aiCurrentRun = () => request('GET', projectUrl('/ai/runs/current'));
export const aiStartRun = (body) => request('POST', projectUrl('/ai/runs'), body);
export const aiApplyRun = (id, body) => request('POST', projectUrl(`/ai/runs/${id}/apply`), body);
export const aiDeleteRun = (id) => request('DELETE', projectUrl(`/ai/runs/${id}`));

// Réglage d'un écran (intro / pause / fin), annulable
export function setScreen(kind, patch, label) {
  const before = pick(live.screens[kind], patch);
  const send = () => updateScreen(kind, patch);
  send.revert = (b) => updateScreen(kind, b);
  return applyUndoable(label, send, before);
}

// Annule le dernier réglage envoyé
export async function undoLastChange() {
  const c = ui.lastChange;
  if (!c) return;
  ui.lastChange = null;
  await run(c.undo, 'undo');
}

// Session refusée par le serveur (expirée ou révoquée) : retour au login avec un message
function expire() {
  if (session.token) session.expired = true;
  setToken('');
}

function setToken(token) {
  session.token = token;
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else {
    sessionStorage.removeItem(TOKEN_KEY);
    session.user = null;
    clearBetaStates();
    ui.report = null; // le bilan d'un import ne passe pas au compte suivant
    if (!pilot.key) closeProject(); // une réponse tardive du panel ne coupe pas le pilotage
  }
}

export async function login(username, password) {
  const { token, user } = await request('POST', '/api/auth/login', { username, password });
  // La réponse de connexion ne porte pas « edition » : compte relu avant d'ouvrir le panel, sinon une version
  // solo s'afficherait comme complète jusqu'au rechargement de la page
  const me = await request('GET', '/api/me', undefined, token).catch(() => null);
  session.expired = false;
  session.user = me;
  setToken(token);
  if (me) applyAccountTheme();
  else loadUser(); // échec passager : relu comme au rechargement
}

// Page rechargée : on relit le compte (le projet est rouvert d'après l'adresse, voir enterProject)
export async function restoreSession() {
  await loadUser();
}

async function loadUser() {
  if (!session.token || session.user || pilot.key) return; // en pilotage, aucun appel avec le jeton
  try {
    session.user = await request('GET', '/api/me');
    applyAccountTheme();
  } catch (e) {
    if (!session.token) return; // 401 : retour au login
    ui.error = e.message;
    setTimeout(loadUser, 5000);
  }
}

// ---------- Projet ouvert ----------

let stopLive = null;

function resetProjectState() {
  stopLive?.();
  stopLive = null;
  clearTimeout(questionsRetry);
  questionsRetry = null;
  Object.assign(live, emptyLive());
  Object.assign(ui, { error: '', notice: '', upload: null, lastChange: null });
}

function openProject(project) {
  leavePilot();
  resetProjectState();
  Object.assign(currentProject, noProject(), project);
  sessionStorage.setItem(PROJECT_KEY, JSON.stringify(project));
  stopLive = connectLive(project.publicKey);
}

function closeProject(notice = '') {
  resetProjectState();
  Object.assign(currentProject, noProject());
  sessionStorage.removeItem(PROJECT_KEY);
  ui.notice = notice;
}

// Ouvre le projet désigné par l'adresse. Rechargement de la page : repris de l'onglet sans attendre le
// serveur ; sinon lu sur le serveur. Projet inaccessible : accueil et message.
const ENTER_RETRY_MS = 5000;
let enterRetry = null;
let enterError = ''; // dernier message d'échec affiché : pas réannoncé à chaque nouvel essai s'il n'a pas changé
// L'adresse demande-t-elle toujours ce projet (réponse tardive, session fermée) ?
const stillWanted = (id) => !!session.token && route.name === 'project' && route.id === id && currentProject.id !== id;

// Fin des nouveaux essais (projet ouvert, autre projet, page quittée) : leur message n'a plus d'objet
function stopEnterRetry() {
  clearTimeout(enterRetry);
  if (enterError && ui.error === enterError) ui.error = '';
  enterError = '';
}

// L'adresse ne désigne plus de projet
export function leaveProject() {
  stopEnterRetry();
  if (currentProject.id) closeProject();
}

export async function enterProject(id, { retry = false } = {}) {
  leavePilot();
  if (retry) clearTimeout(enterRetry);
  else stopEnterRetry();
  if (currentProject.id === id) return;
  let stored = null;
  try { stored = JSON.parse(sessionStorage.getItem(PROJECT_KEY)); } catch { /* valeur illisible */ }
  if (stored?.id === id && stored.publicKey) {
    openProject(stored);
    refreshProject();
    return;
  }
  if (!retry) closeProject(); // nouvel essai : rien d'ouvert, et le message affiché reste en place
  try {
    const project = await request('GET', `/api/projects/${id}`);
    if (stillWanted(id)) openProject(project);
  } catch (e) {
    if (!stillWanted(id)) return;
    if (e.status === 404) {
      closeProject(LOST_MESSAGE);
      go({ name: 'home' }, { replace: true });
    } else {
      const message = `Projet non chargé (${e.message}) Nouvel essai dans ${ENTER_RETRY_MS / 1000} s.`;
      if (message !== enterError) { // message fermé à la main : il ne revient pas tant que la cause est la même
        enterError = message;
        ui.error = message;
      }
      enterRetry = setTimeout(() => { if (stillWanted(id)) enterProject(id, { retry: true }); }, ENTER_RETRY_MS);
    }
  }
}

// Projet que l'on vient de créer (assistant) : ouvert tout de suite, avant que l'adresse ne le désigne,
// pour y importer la DA. Arrivé sur sa page, enterProject le trouve déjà ouvert.
export function openCreatedProject(project) {
  stopEnterRetry();
  if (currentProject.id !== project.id) openProject(project);
}

// Relit le projet ouvert (nom, adresses) ; un 404 ramène à la liste.
// Jamais sur minuterie : la requête prolongerait la session d'un panel laissé sans surveillance.
export async function refreshProject() {
  const pid = currentProject.id;
  if (!pid || !session.token) return;
  try {
    const project = await request('GET', projectUrl());
    if (currentProject.id === pid) Object.assign(currentProject, project);
  } catch { /* serveur injoignable : le bandeau « Hors ligne » le dit déjà */ }
}

// Questions du quiz (avec les bonnes réponses) : lues en HTTP authentifié, jamais dans l'état public du WebSocket
// Erreur autre que 401 (réseau, serveur qui redémarre) : message dans l'en-tête et nouvelle tentative.
const QUESTIONS_RETRY_MS = 5000;
let questionsRetry = null;
export async function refreshQuestions() {
  if (pilot.key) return readPilotSession();
  clearTimeout(questionsRetry);
  questionsRetry = null;
  const pid = currentProject.id;
  if (!session.token || !pid) return;
  try {
    const questions = await request('GET', projectUrl('/quiz/questions'));
    if (currentProject.id === pid) live.questions = questions;
  } catch (e) {
    // 401 ou projet perdu : request s'en est chargé ; projet changé : réponse sans objet
    if (!session.token || currentProject.id !== pid) return;
    ui.error = `Questions du quiz non chargées (${e.message}) Nouvel essai dans ${QUESTIONS_RETRY_MS / 1000} s.`;
    questionsRetry = setTimeout(refreshQuestions, QUESTIONS_RETRY_MS);
  }
}

// ---------- Pilotage par téléphone ----------

// Le stockage peut être bloqué (navigation privée) : le lien n'est alors pas mémorisé
function rememberPilotKey(key) {
  try { localStorage.setItem(PILOT_STORAGE_KEY, key); } catch { /* lien non mémorisé */ }
}
function forgetPilotKey(key) {
  try {
    if (localStorage.getItem(PILOT_STORAGE_KEY) === key) localStorage.removeItem(PILOT_STORAGE_KEY);
  } catch { /* rien n'avait été mémorisé */ }
}

const pilotUrl = (key) => `/api/control/${encodeURIComponent(key)}`;
const pilotActive = () => pilot.state === 'loading' || pilot.state === 'ready';

// Fin du pilotage (clé refusée, projet supprimé) : clé oubliée, plus rien de l'antenne à l'écran.
// pilot.key reste posée : aucune action ne doit repartir vers les routes du projet.
// url : adresse refusée ; la réponse tardive d'une autre clé est ignorée.
function endPilot(state, url) {
  const { key } = pilot;
  if (!key || (url && !url.startsWith(`${pilotUrl(key)}/`))) return;
  forgetPilotKey(key);
  resetProjectState();
  Object.assign(currentProject, noProject());
  pilot.state = state;
}

// Session de pilotage : projet et questions du quiz (sans réponses). Relue à chaque (re)connexion du temps
// réel ; la première lecture réussie l'ouvre. Erreur autre que 401 : message et nouvelle tentative.
let pilotError = '';
async function readPilotSession() {
  clearTimeout(questionsRetry);
  questionsRetry = null;
  const { key } = pilot;
  if (!key || !pilotActive()) return;
  try {
    const { project, questions } = await request('POST', `${pilotUrl(key)}/session`);
    if (pilot.key !== key || !pilotActive()) return;
    if (pilotError && ui.error === pilotError) ui.error = '';
    Object.assign(currentProject, noProject(), project);
    live.questions = questions;
    if (pilot.state === 'ready') return;
    pilot.state = 'ready';
    rememberPilotKey(key);
    stopLive = connectLive(project.publicKey, {
      flag: 'pilot',
      onLost: () => endPilot('deleted'),
      onRevoked: readPilotSession, // la session répond alors 401 : « expiré »
    });
  } catch (e) {
    if (e.status === 401 || pilot.key !== key || !pilotActive()) return;
    pilotError = `Session de pilotage non chargée (${e.message}) Nouvel essai dans ${QUESTIONS_RETRY_MS / 1000} s.`;
    ui.error = pilotError;
    questionsRetry = setTimeout(readPilotSession, QUESTIONS_RETRY_MS);
  }
}

// Entre en mode pilote avec la clé de l'adresse (ou celle mémorisée)
export async function enterPilot(key) {
  if (key && pilot.key === key && pilotActive()) return;
  stopEnterRetry();
  resetProjectState();
  Object.assign(currentProject, noProject());
  if (!PILOT_KEY.test(key || '')) {
    Object.assign(pilot, { key: null, state: 'invalid' });
    return;
  }
  Object.assign(pilot, { key, state: 'loading' });
  await readPilotSession();
}

// Quitte le mode pilote ; sans effet hors pilotage (un projet ouvert entre-temps reste ouvert)
export function leavePilot() {
  if (!pilot.key && pilot.state === 'idle') return;
  Object.assign(pilot, { key: null, state: 'idle' });
  closeProject();
  loadUser(); // compte du panel non lu pendant le pilotage
}

// « Oublier ce lien »
export function forgetPilot() {
  forgetPilotKey(pilot.key);
  leavePilot();
}

export async function logout() {
  await request('POST', '/api/auth/logout').catch(() => {});
  setToken('');
}

const fileForm = (file, fields = {}) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v); // champs avant le fichier
  form.append('file', file);
  return form;
};

// Comptes et projets
export const listProjects = () => request('GET', '/api/projects');
export const createProject = (body) => request('POST', '/api/projects', body);
export const renameProject = (id, name) => request('PATCH', `/api/projects/${id}`, { name });
// Le projet ouvert n'est quitté qu'une fois la suppression acceptée
export async function deleteProject(id) {
  deletingId = id;
  try {
    await request('DELETE', `/api/projects/${id}`);
    if (currentProject.id === id) closeProject();
  } finally {
    deletingId = null;
  }
}
export const transferProject = (id, orgId) => request('POST', `/api/projects/${id}/transfer`, { orgId });
// Nouvelle clé de contrôle (Companion) du projet ouvert : l'ancienne cesse aussitôt de marcher
export async function regenerateControlKey() {
  const pid = currentProject.id;
  const project = await request('POST', projectUrl('/control-key'));
  if (currentProject.id !== pid) return;
  Object.assign(currentProject, project);
  sessionStorage.setItem(PROJECT_KEY, JSON.stringify(project)); // relu au rechargement de la page
}

// Fichiers du projet ouvert
export const listMedia = () => request('GET', projectUrl('/media'));

// Conversion vidéo : le MP4 envoyé est supprimé à la fin de la tâche, seul le WebM rejoint les fichiers
export const convertVideo = (file, profile, loop) => uploadWithProgress(
  'POST', projectUrl('/media/convert'), file, undefined, { profile, loop: loop ? '1' : '' });
export const listJobs = () => request('GET', projectUrl('/jobs'));
export const cancelJob = (id) => request('DELETE', projectUrl(`/jobs/${id}`));
export const useAsScreenBg = (kind, mediaId) => request('PUT', projectUrl(`/screens/${kind}/media/${mediaId}`));
export const deleteMedia = (id) => request('DELETE', projectUrl(`/media/${id}`));

// Projet ouvert : nom, thème, exemples
export const updateEvent = (patch) => request('PATCH', projectUrl(), patch);
// Style du kit : le serveur remet les positions à zéro et garde les couleurs et polices choisies
export async function setProjectStyle(style) {
  const pid = currentProject.id;
  const project = await request('PATCH', projectUrl(), { style });
  if (currentProject.id !== pid) return;
  ui.lastChange = null; // « Annuler » viserait un réglage pris sur l'ancien style
  Object.assign(currentProject, { style: project.style });
  sessionStorage.setItem(PROJECT_KEY, JSON.stringify({ ...currentProject }));
}
// Éléments de l'overlay (page Paramètres) ; null : revenir à ceux du type de projet
export async function setProjectLayers(layers) {
  const pid = currentProject.id;
  const project = await request('PATCH', projectUrl(), { layers });
  if (currentProject.id !== pid) return;
  currentProject.layers = project.layers;
  sessionStorage.setItem(PROJECT_KEY, JSON.stringify({ ...currentProject }));
}
// Retour aux couleurs et polices du style (les polices de la DA envoyées sont retirées)
export async function resetThemeToStyle() {
  await request('PATCH', projectUrl(), { theme: null });
  ui.lastChange = null; // le réglage précédent ne s'annule plus : le thème vient d'être remis à zéro
}
// Positions des éléments : { x, y, scale } = décalage par rapport à la position du style.
// La réponse met tout de suite live.event.layout à jour (event:update suit, avec la même valeur).
// pid : projet visé, capturé par l'appelant au début du réglage (par défaut le projet ouvert)
async function saveLayout(method, path, body, pid = currentProject.id) {
  const { layout } = await request(method, `/api/projects/${pid}${path}`, body);
  if (currentProject.id === pid && live.event && layout) live.event.layout = layout;
  return layout;
}
export const setPosition = (key, { x, y, scale }, pid) => saveLayout('PUT', `/layout/${key}`, { x, y, scale }, pid);
export const resetPosition = (key, pid) => saveLayout('DELETE', `/layout/${key}`, undefined, pid);
export const resetAllPositions = () => saveLayout('DELETE', '/layout');
// Police de la DA : slot « font » (titres) ou « fontBody » (texte)
export const uploadThemeFont = (slot, file) => request('PUT', projectUrl(`/theme/font/${slot}`), fileForm(file));
export const deleteThemeFont = (slot) => request('DELETE', projectUrl(`/theme/font/${slot}`));
export const FONT_ACCEPT = '.woff2,.ttf,.otf';
export const loadDemo = () => request('POST', projectUrl('/demo'));
export const removeDemo = () => request('DELETE', projectUrl('/demo'));

// Son propre compte. La préférence affichée est gardée : un changement de thème a pu partir entre-temps.
export async function updateMe(patch) {
  const user = await request('PATCH', '/api/me', patch);
  if (session.user) session.user = { ...user, prefs: session.user.prefs };
  return user;
}

// Clés API du compte (Beta) : le serveur ne renvoie que la date et les 4 derniers caractères
export const listAiKeys = () => request('GET', '/api/me/ai-keys');
export const saveAiKey = (provider, key) => request('PUT', `/api/me/ai-keys/${provider}`, { key });
export const deleteAiKey = (provider) => request('DELETE', `/api/me/ai-keys/${provider}`);

// Organisations et membres
export const listOrgs = () => request('GET', '/api/orgs');
export const renameOrg = (id, name) => request('PATCH', `/api/orgs/${id}`, { name });
export const listMembers = (oid) => request('GET', `/api/orgs/${oid}/members`);
export const addMember = (oid, username, role) => request('POST', `/api/orgs/${oid}/members`, { username, role });
export const setMemberRole = (oid, uid, role) => request('PUT', `/api/orgs/${oid}/members/${uid}`, { role });
export const removeMember = (oid, uid) => request('DELETE', `/api/orgs/${oid}/members/${uid}`);

// Administration du serveur
export const listUsers = () => request('GET', '/api/admin/users');
export const createUser = (body) => request('POST', '/api/admin/users', body);
export const updateUser = (id, patch) => request('PATCH', `/api/admin/users/${id}`, patch);
export const createOrg = (name, adminUserId) => request('POST', '/api/admin/orgs', { name, adminUserId });
export const listAllProjects = () => request('GET', '/api/admin/projects');
export const adminDeleteProject = (id) => request('DELETE', `/api/admin/projects/${id}`);

// Tableau d'état : projet ouvert (Régie), ou sorties perdues seulement (téléphone)
// Session expirée : la Régie reste en place (direct piloté par Companion), la prochaine action déconnecte.
export const getServerHealth = () =>
  request('GET', '/api/admin/health', undefined, session.token, { keepSession: true });
export const getProjectHealth = (pid) =>
  request('GET', `/api/projects/${pid}/health`, undefined, session.token, { keepSession: true });
export const getPilotHealth = () => request('POST', `${pilotUrl(pilot.key)}/health`);
// « Ignorer » une sortie perdue, pour tous les appareils (Régie, ou téléphone par sa clé)
export const ignoreLostOutput = (id) =>
  request('POST', `${pilot.key ? pilotUrl(pilot.key) : projectUrl()}/health/lost/${encodeURIComponent(id)}/ignore`);

// Outils du serveur (administrateur)
export const listStreams = () => request('GET', '/api/streams');
export const kickStream = (sourceType, sourceId) => request('POST', '/api/streams/kick', { sourceType, sourceId });

// Action de la Régie : routes Companion en mode pilote, routes du projet sinon
function regie(action, args) {
  const { method, url, body } = regieRequest(action, args, pilot.key ? { key: pilot.key } : { pid: currentProject.id });
  return request(method, url, body);
}

// Assets
export const assetAction = (key, action) => regie('asset', { key, action });
export const assetConfig = (key, patch) => request('PATCH', projectUrl(`/assets/${key}/config`), patch);
export const uploadAssetImage = (key, file, slot) =>
  request('PUT', projectUrl(`/assets/${key}/media${slot ? `?slot=${slot}` : ''}`), fileForm(file));
export const deleteAssetImage = (key, slot) =>
  request('DELETE', projectUrl(`/assets/${key}/media${slot ? `?slot=${slot}` : ''}`));

// Partenaires
export const addSponsor = (name, file) => request('POST', projectUrl('/sponsors'), fileForm(file, { name }));
export const updateSponsor = (id, patch) => request('PATCH', projectUrl(`/sponsors/${id}`), patch);
export const deleteSponsor = (id) => request('DELETE', projectUrl(`/sponsors/${id}`));
export const replaceSponsorLogo = (id, file) => request('PUT', projectUrl(`/sponsors/${id}/logo`), fileForm(file));
export const orderSponsors = (ids) => request('PUT', projectUrl('/sponsors/order'), { ids });

// Lower thirds
export const lowerTemplates = () => request('GET', projectUrl('/lowerthirds/templates'));
export const addLowerthird = (data) => request('POST', projectUrl('/lowerthirds'), data);
export const updateLowerthird = (id, patch) => request('PATCH', projectUrl(`/lowerthirds/${id}`), patch);
export const deleteLowerthird = (id) => request('DELETE', projectUrl(`/lowerthirds/${id}`));
export const orderLowerthirds = (ids) => request('PUT', projectUrl('/lowerthirds/order'), { ids });
export const showLowerthird = (id) => regie('showLowerthird', { id });

// Écrans
export const updateScreen = (kind, patch) => request('PATCH', projectUrl(`/screens/${kind}`), patch);
export const screenCountdown = (kind, body) => request('POST', projectUrl(`/screens/${kind}/countdown`), body);
export const uploadScreenBg = (kind, file, onProgress) => uploadWithProgress('PUT', projectUrl(`/screens/${kind}/media`), file, onProgress);
export const screenBgToAll = (kind) => request('POST', projectUrl(`/screens/${kind}/media/all`));
export const deleteScreenBg = (kind) => request('DELETE', projectUrl(`/screens/${kind}/media`));

// Quiz
export const addQuestion = (q) => request('POST', projectUrl('/quiz/questions'), q);
export const updateQuestion = (id, q) => request('PUT', projectUrl(`/quiz/questions/${id}`), q);
export const deleteQuestion = (id) => request('DELETE', projectUrl(`/quiz/questions/${id}`));
export const orderQuestions = (ids) => request('PUT', projectUrl('/quiz/order'), { ids });
export const showQuestion = (id) => regie('showQuestion', { id });

// Équipes
export const addTeam = (t) => request('POST', projectUrl('/teams'), t);
export const updateTeam = (id, patch) => request('PATCH', projectUrl(`/teams/${id}`), patch);
export const deleteTeam = (id) => request('DELETE', projectUrl(`/teams/${id}`));
export const orderTeams = (ids) => request('PUT', projectUrl('/teams/order'), { ids });
export const uploadTeamLogo = (id, file) => request('PUT', projectUrl(`/teams/${id}/logo`), fileForm(file));
export const teamScore = (id, action) => regie('teamScore', { id, action });
export const resetScores = () => regie('resetScores');
// Ajustement libre des points (entier non nul, ±1000 au plus)
export const adjustTeamPoints = (id, delta) => regie('adjustTeamPoints', { id, delta });

// Épreuves (Jeux IRL)
export const addChallenge = ({ name, points }) => request('POST', projectUrl('/challenges'), { name, points });
export const updateChallenge = (id, patch) => request('PATCH', projectUrl(`/challenges/${id}`), patch);
export const deleteChallenge = (id) => request('DELETE', projectUrl(`/challenges/${id}`));
export const orderChallenges = (ids) => request('PUT', projectUrl('/challenges/order'), { ids });
export const showChallenge = (id) => regie('showChallenge', { id });
export const announceChallenge = (id) => regie('announceChallenge', { id });
export const awardChallenge = (id, teamId) => regie('awardChallenge', { id, teamId });

// Questions du public (Talkshow)
export const addAudience = ({ author, text }) => request('POST', projectUrl('/audience'), { author, text });
export const updateAudience = (id, patch) => request('PATCH', projectUrl(`/audience/${id}`), patch);
export const deleteAudience = (id) => request('DELETE', projectUrl(`/audience/${id}`));
export const orderAudience = (ids) => request('PUT', projectUrl('/audience/order'), { ids });
export const showAudience = (id) => regie('showAudience', { id });

// Messages du chat (Social Stream Ninja)
export const showChat = (id) => regie('showChat', { id });
export const clearChat = () => request('DELETE', projectUrl('/chat'));

// Chrono du projet ouvert, à utiliser dans un composant : temps affiché (« M:SS ») et marche / pause.
// startedAt est une heure du serveur : l'heure locale est corrigée par live.clockOffset (pings du WebSocket).
export function useTimerView() {
  const now = ref(Date.now());
  const tick = setInterval(() => { now.value = Date.now(); }, 250);
  onUnmounted(() => clearInterval(tick));
  const cfg = computed(() => live.assets.timer?.config || null);
  return {
    text: computed(() => (cfg.value ? formatTimer(timerMs(cfg.value, now.value + live.clockOffset), cfg.value.mode) : '')),
    running: computed(() => !!cfg.value?.running),
  };
}

// Déplace l'élément d'index i de dir (-1 / +1) et renvoie la liste d'ids
export function moved(list, i, dir) {
  const ids = list.map((x) => x.id);
  const j = i + dir;
  if (j < 0 || j >= ids.length) return null;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return ids;
}

// Fichier choisi dans un <input type="file"> (et remise à zéro de l'input)
export function pickedFile(e) {
  const file = e.target.files[0];
  e.target.value = '';
  return file;
}

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml';
export const BG_ACCEPT = `${IMAGE_ACCEPT},video/webm,.webm`;

// WebSocket du projet ouvert ; renvoie la fonction qui coupe tout (changement de projet, déconnexion)
// flag : « panel » ou « pilot » (ni l'un ni l'autre n'est compté dans les sorties) ; onLost : projet
// supprimé ; onRevoked : clé de pilotage régénérée (4401), sans reconnexion
function connectLive(publicKey, { flag = 'panel', onLost = loseProject, onRevoked } = {}) {
  const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?p=${encodeURIComponent(publicKey)}&${flag}=1`;
  let delay = 500;
  const handlers = {
    'state:full': (d) => {
      Object.assign(live, d);
      if (d.event) Object.assign(currentProject, { name: d.event.name, ...(d.event.style ? { style: d.event.style } : {}) });
      refreshQuestions();
    },
    'event:update': (e) => { live.event = e; currentProject.name = e.name; if (e.style) currentProject.style = e.style; },
    'project:deleted': () => onLost(),
    'clients:update': (d) => { live.clients = d.count; },
    'asset:update': (a) => { live.assets[a.key] = a; },
    'sponsors:update': (l) => { live.sponsors = l; },
    'lowerthirds:update': (l) => { live.lowerthirds = l; },
    'lowerthird:show': (lt) => { live.lowerthird = lt; },
    'lowerthird:hide': () => { live.lowerthird = null; },
    'screens:update': (d) => { live.screens = d.screens; },
    'quiz:update': (d) => { live.quiz = d.live; if (d.changed) refreshQuestions(); },
    'teams:update': (l) => { live.teams = l; },
    'challenges:update': (l) => { live.challenges = l; },
    'audience:update': (l) => { live.audience = l; },
    'chat:update': (l) => { live.chat = l; },
    'job:progress': (d) => { live.job = d.job; },
    'ai:progress': (d) => { live.aiRun = d.run; },
  };
  let ws = null;
  let retry = null;
  let lastMessage = 0;
  // Plus aucun événement de l'ancien socket ne doit toucher l'état
  const drop = () => {
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.close();
    ws = null;
  };
  const reconnect = () => {
    live.connected = false;
    retry = setTimeout(open, delay);
    delay = Math.min(delay * 2, 5000);
  };
  const open = () => {
    ws = new WebSocket(url);
    lastMessage = Date.now();
    ws.onopen = () => { live.connected = true; delay = 500; lastMessage = Date.now(); };
    ws.onmessage = (e) => {
      lastMessage = Date.now();
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (msg.data?.serverTime) live.clockOffset = msg.data.serverTime - Date.now();
      handlers[msg.type]?.(msg.data);
    };
    ws.onclose = (e) => {
      if (e.code === 4404) return onLost();
      if (e.code === 4401) {
        live.connected = false;
        return onRevoked?.();
      }
      reconnect();
    };
  };
  // Chien de garde (comme overlays/lib/client.js) : le serveur envoie un « ping » toutes les 10 s ;
  // 30 s sans aucun message = connexion figée (Wi-Fi qui décroche sans fermer le socket). On abandonne ce
  // socket, le panel passe « Hors ligne », puis on se reconnecte (state:full remet tout à jour).
  const watchdog = setInterval(() => {
    if (ws?.readyState !== WebSocket.OPEN || Date.now() - lastMessage < 30000) return;
    drop();
    reconnect();
  }, 5000);
  open();
  return () => {
    clearTimeout(retry);
    clearInterval(watchdog);
    drop();
  };
}

// ---------- Export, import et archivage (.ohub) ----------

const long = (method, url, body) => request(method, url, body, session.token, { timeoutMs: ARCHIVE_TIMEOUT_MS });

export const exportProject = (id, keepKeys) => long('POST', `/api/projects/${id}/export`, { keepKeys });
export const archiveProject = (id) => thenBump(() => long('POST', `/api/projects/${id}/archive`), ui);
export const listArchives = () => request('GET', '/api/archives');
export const archiveTicket = (id) => request('POST', `/api/archives/${id}/ticket`);
export const deleteArchive = (id) => request('DELETE', `/api/archives/${id}`);
export const restoreArchive = (id, replace) => thenBump(
  () => long('POST', `/api/archives/${id}/restore`, replace ? { replace: 1 } : {}), ui);

// Lien simple, sans jeton de session : le ticket (60 s, usage unique) fait foi. Ni affiché ni journalisé
export function downloadByTicket(ticket) {
  const link = document.createElement('a');
  link.href = `/api/download/${encodeURIComponent(ticket)}`;
  link.download = ''; // le nom vient du serveur
  document.body.append(link);
  link.click();
  link.remove();
}

// Envoi d'un .ohub (plusieurs Go possibles) : XMLHttpRequest pour l'avancement, sans délai maximal côté panel
export const importOhub = (file, options, onProgress) => thenBump(() => sendOhub(file, options, onProgress), ui);

function sendOhub(file, { space, replace }, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/import');
    xhr.setRequestHeader('Authorization', `Bearer ${session.token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.upload.onload = () => onProgress(100);
    xhr.onloadend = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* réponse vide ou HTML (nginx) */ }
      if (xhr.status === 401) expire();
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
      const err = new Error(data.error || (xhr.status === 413 ? 'Fichier trop lourd' : xhr.status ? `Erreur ${xhr.status}` : 'Envoi interrompu'));
      err.replace = data.replace;
      reject(err);
    };
    const form = new FormData();
    form.append('space', String(space));
    if (replace) form.append('replace', '1');
    form.append('file', file);
    xhr.send(form);
  });
}
