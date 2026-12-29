// WebSocket /ws?p=<clé publique> : state:full du projet à la connexion, puis diffusion de ses changements
// (diffusion seule). Chaque connexion est rattachée à un projet : une action sur un projet n'atteint
// que les overlays de ce projet.
// - clé absente ou inconnue : 404 « Projet introuvable » avant la mise à niveau
// - Origin vérifiée : absente (vMix, outils) ou identique à l'hôte, ou listée dans WS_ORIGINS
// - aucun message entrant attendu : trame reçue => fermeture ; trames limitées à 1 Ko (maxPayload)
// - « ping » applicatif toutes les 10 s, envoyé à tous : les overlays détectent une connexion figée
// - « &panel=1 » : connexion d'un panel, non comptée dans les sorties ; à chaque sortie qui se
//   connecte ou se coupe, « clients:update { count } » est diffusé au projet
// - « &pilot=1 » : téléphone de pilotage, non compté lui non plus ; fermé (4401) quand la clé de
//   pilotage du projet est régénérée
// - « &essai=1 » : overlay ouvert depuis le panel (« Voir l'écran ») : servi comme les autres, jamais compté
//   dans les sorties ni dans les pertes
// - « &page=<page>&nom=<nom> » : identité d'une sortie (page, nom, IP), pour le tableau d'état. Les
//   sorties perdues sont gardées en mémoire et lues par les routes health, jamais diffusées ici.
import { fullState, projectIdByPublicKey } from '../state.js';
import { config } from '../config.js';
import { forgetCompanionCall } from '../control.js';

export const WS_MAX_PAYLOAD = 1024;
const HEARTBEAT_MS = 10000;
const LOST_AFTER_MS = 5000; // un input rechargé dans vMix revient avant : pas de fausse alerte
const MAX_LOST = 100; // par projet : des noms inventés à la chaîne ne remplissent pas la mémoire

// socket -> { projectId, panel, pilot, essai ; pour une sortie : page, name, ip, since, opened, seen, covers }
const clients = new Map();
// projectId -> [{ identity, id, label, since }]
const lostOutputs = new Map();
// Ordre des ouvertures et des signes de vie (l'horloge ne départage pas deux évènements de la même ms)
let sequence = 0;
let clock = Date.now;

// Tests du délai de grâce
export function setClock(fn) {
  clock = fn;
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(msg);
}

// Diffusion aux seules connexions du projet
export function broadcast(projectId, type, data) {
  const msg = JSON.stringify({ type, data });
  for (const [ws, c] of clients) if (c.projectId === projectId) send(ws, msg);
}

function broadcastAll(type, data) {
  const msg = JSON.stringify({ type, data });
  for (const ws of clients.keys()) send(ws, msg);
}

// Une sortie : un overlay, ni panel, ni téléphone de pilotage, ni essai depuis le panel
const isOutput = (c) => !c.panel && !c.pilot && !c.essai;

// Nombre de sorties d'un projet
export function clientCount(projectId) {
  let n = 0;
  for (const c of clients.values()) if (c.projectId === projectId && isOutput(c)) n += 1;
  return n;
}

const cleanPage = (page) => (typeof page === 'string' && /^[a-z]{1,20}$/.test(page) ? page : '?');
// Nom choisi dans l'adresse de l'input (?nom=) : lettres, chiffres, espaces, - et _, 40 caractères
function cleanName(name) {
  if (typeof name !== 'string') return null;
  const clean = name.normalize('NFC').replace(/[^\p{L}\p{N} _-]/gu, '').trim();
  return [...clean].slice(0, 40).join('').trim() || null;
}

// Sans socket (WebSocket injecté par les tests), req.ip lève une erreur
const ipOf = (req) => (req.raw.socket ? req.ip : '?');
const identityOf = (c) => `${c.page}|${c.name ?? ''}|${c.ip}`;
const labelOf = (c) => c.name ?? `${c.page}, ${c.ip}`;

// Une sortie revient : une perte de la même identité est retirée
function recover(output) {
  const list = lostOutputs.get(output.projectId);
  const i = list?.findIndex((l) => l.identity === identityOf(output)) ?? -1;
  if (i < 0) return;
  list.splice(i, 1);
  output.covers = true;
}

// Une sortie s'en va : perdue, sauf si une connexion de même identité, ouverte après son dernier signe
// de vie, l'a déjà remplacée (reconnexion arrivée avant que l'ancienne soit déclarée morte). Une
// nouvelle connexion ne couvre qu'une ancienne.
function markLost(output) {
  const identity = identityOf(output);
  for (const other of clients.values()) {
    if (other.projectId !== output.projectId || !isOutput(other) || other.covers) continue;
    if (identityOf(other) !== identity || other.opened < output.seen) continue;
    other.covers = true;
    return;
  }
  const since = clock();
  const list = lostOutputs.get(output.projectId) ?? [];
  list.push({ identity, id: `${since.toString(36)}-${++sequence}`, label: labelOf(output), since });
  if (list.length > MAX_LOST) list.shift();
  lostOutputs.set(output.projectId, list);
}

// Sorties d'un projet (routes health) : les perdues seulement après le délai de grâce
export function projectOutputs(projectId) {
  const connected = [];
  let pilots = 0;
  for (const c of clients.values()) {
    if (c.projectId !== projectId) continue;
    if (c.pilot) pilots += 1;
    if (!isOutput(c)) continue;
    connected.push({ label: labelOf(c), page: c.page, name: c.name, ip: c.ip, since: c.since });
  }
  const limit = clock() - LOST_AFTER_MS;
  const lost = (lostOutputs.get(projectId) ?? [])
    .filter((l) => l.since <= limit)
    .map(({ id, label, since }) => ({ id, label, since }));
  return { connected, lost, pilots };
}

// « Ignorer » : la perte est retirée pour tous les appareils ; faux si le projet ne la connaît pas.
// Une nouvelle coupure de la même sortie en crée une autre, sous un nouvel identifiant.
export function ignoreLost(projectId, id) {
  const list = lostOutputs.get(projectId);
  const i = list?.findIndex((l) => l.id === id) ?? -1;
  if (i < 0) return false;
  list.splice(i, 1);
  return true;
}

// Retire une connexion (une seule fois) ; une sortie en moins est signalée à son projet
function drop(ws) {
  const c = clients.get(ws);
  if (!c) return;
  clients.delete(ws);
  if (!isOutput(c)) return;
  markLost(c);
  notifyCount(c.projectId);
}

function notifyCount(projectId) {
  broadcast(projectId, 'clients:update', { count: clientCount(projectId) });
}

// Projet supprimé : ses overlays sont prévenus puis déconnectés (4404)
// replaced (import en version solo) : les clés passent au nouveau projet, les clients doivent se
// reconnecter (1012) au lieu de s'arrêter comme à une suppression
export function closeProject(projectId, { replaced = false } = {}) {
  const msg = JSON.stringify({ type: 'project:deleted', data: { id: projectId } });
  for (const [ws, c] of clients) {
    if (c.projectId !== projectId) continue;
    if (replaced) ws.close(1012, 'Projet remplacé');
    else {
      send(ws, msg);
      ws.close(4404, 'Projet supprimé');
    }
    clients.delete(ws);
  }
  lostOutputs.delete(projectId);
  forgetCompanionCall(projectId);
}

// Clé de pilotage régénérée : seuls les téléphones du projet sont déconnectés (4401)
export function closePilots(projectId) {
  for (const [ws, c] of clients) {
    if (c.projectId !== projectId || !c.pilot) continue;
    ws.close(4401, 'Clé de pilotage régénérée');
    clients.delete(ws);
  }
}

// Origin du navigateur : même hôte (nginx transmet Host avec le port) ou origine autorisée dans .env
export function originAllowed(origin, host) {
  if (!origin) return true;
  if (config.wsOrigins.includes(origin)) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// Coupe les connexions mortes (vMix rechargé, réseau coupé) et interroge les autres
export function checkClients() {
  for (const ws of clients.keys()) {
    if (!ws.isAlive) { ws.terminate(); drop(ws); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}

export async function wsRoutes(app) {
  // Avant la mise à niveau : origine, puis projet désigné par sa clé publique
  const checkRequest = async (req, reply) => {
    if (!originAllowed(req.headers.origin, req.headers.host)) {
      req.log.warn({ origin: req.headers.origin, xff: req.headers['x-forwarded-for'] }, 'WebSocket refusé : origine inconnue');
      return reply.code(403).send({ error: 'Origine refusée' });
    }
    const projectId = projectIdByPublicKey(req.query?.p);
    if (!projectId) return reply.code(404).send({ error: 'Projet introuvable' });
    req.wsProjectId = projectId;
  };

  app.get('/ws', { websocket: true, preValidation: checkRequest }, (socket, req) => {
    const projectId = req.wsProjectId;
    const client = {
      projectId, panel: req.query.panel === '1', pilot: req.query.pilot === '1', essai: req.query.essai === '1',
    };
    if (isOutput(client)) {
      const opened = ++sequence;
      Object.assign(client, {
        page: cleanPage(req.query.page), name: cleanName(req.query.nom), ip: ipOf(req),
        since: clock(), opened, seen: opened, covers: false,
      });
      recover(client);
    }
    clients.set(socket, client);
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; client.seen = ++sequence; });
    socket.on('close', () => drop(socket));
    // Diffusion seule : un client qui parle est fermé (1008 = violation de politique)
    socket.on('message', () => socket.close(1008, 'Diffusion seule'));
    socket.send(JSON.stringify({ type: 'state:full', data: { ...fullState(projectId), clients: clientCount(projectId) } }));
    if (isOutput(client)) notifyCount(projectId);
  });

  const timer = setInterval(checkClients, 15000);
  // Battement applicatif (le ping de protocole ci-dessus n'est pas visible côté navigateur)
  const heartbeat = setInterval(() => broadcastAll('ping', { serverTime: Date.now() }), HEARTBEAT_MS);
  app.addHook('onClose', async () => { clearInterval(timer); clearInterval(heartbeat); });
}
