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
import { fullState, projectIdByPublicKey } from '../state.js';
import { config } from '../config.js';

export const WS_MAX_PAYLOAD = 1024;
const HEARTBEAT_MS = 10000;

// socket -> { projectId, panel, pilot }
const clients = new Map();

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

// Une sortie : un overlay, ni panel ni téléphone de pilotage
const isOutput = (c) => !c.panel && !c.pilot;

// Nombre de connexions : toutes (/api/health), ou les sorties d'un projet
export function clientCount(projectId) {
  if (projectId === undefined) return clients.size;
  let n = 0;
  for (const c of clients.values()) if (c.projectId === projectId && isOutput(c)) n += 1;
  return n;
}

// Retire une connexion (une seule fois) ; une sortie en moins est signalée à son projet
function drop(ws) {
  const c = clients.get(ws);
  if (!c) return;
  clients.delete(ws);
  if (isOutput(c)) notifyCount(c.projectId);
}

function notifyCount(projectId) {
  broadcast(projectId, 'clients:update', { count: clientCount(projectId) });
}

// Projet supprimé : ses overlays sont prévenus puis déconnectés (4404)
export function closeProject(projectId) {
  const msg = JSON.stringify({ type: 'project:deleted', data: { id: projectId } });
  for (const [ws, c] of clients) {
    if (c.projectId !== projectId) continue;
    send(ws, msg);
    ws.close(4404, 'Projet supprimé');
    clients.delete(ws);
  }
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
    const client = { projectId, panel: req.query.panel === '1', pilot: req.query.pilot === '1' };
    clients.set(socket, client);
    socket.isAlive = true;
    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('close', () => drop(socket));
    // Diffusion seule : un client qui parle est fermé (1008 = violation de politique)
    socket.on('message', () => socket.close(1008, 'Diffusion seule'));
    socket.send(JSON.stringify({ type: 'state:full', data: { ...fullState(projectId), clients: clientCount(projectId) } }));
    if (isOutput(client)) notifyCount(projectId);
  });

  // Coupe les connexions mortes (vMix rechargé, réseau coupé)
  const timer = setInterval(() => {
    for (const ws of clients.keys()) {
      if (!ws.isAlive) { ws.terminate(); drop(ws); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 15000);
  // Battement applicatif (le ping de protocole ci-dessus n'est pas visible côté navigateur)
  const heartbeat = setInterval(() => broadcastAll('ping', { serverTime: Date.now() }), HEARTBEAT_MS);
  app.addHook('onClose', async () => { clearInterval(timer); clearInterval(heartbeat); });
}
