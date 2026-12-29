// Message du chat : réception depuis Social Stream Ninja (&postserver=…/api/control/<clé>/chat/ssn),
// affichage et file (panel, Companion)
import { db } from '../db/index.js';
import { loadProject } from '../access.js';
import { controlRoute } from '../control.js';
import { HttpError } from '../errors.js';
import {
  addChatMessage, chatAction, cleanChatText, clearChat, cut, dropChat, publishChat, showChat,
} from '../chat.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type',
  // Page SSN hébergée sur Internet vers un serveur du réseau local (Chrome)
  'access-control-allow-private-network': 'true',
};

const MAX_PER_SECOND = 10;
const recent = new Map(); // projet -> heures des messages de la dernière seconde

function throttle(projectId) {
  const now = Date.now();
  const times = (recent.get(projectId) ?? []).filter((t) => now - t < 1000);
  if (times.length >= MAX_PER_SECOND) throw new HttpError(429, 'Trop de messages du chat : 10 par seconde au plus');
  times.push(now);
  recent.set(projectId, times);
}

// Champs à la racine, sinon dans « message », sinon dans « content »
const payload = (body) => [body, body?.message, body?.content].find((o) => typeof o?.chatmessage === 'string');

const SSN_URL = '/api/control/:ckey/chat/ssn';

// SSN peut envoyer son JSON en text/plain (sans demande préalable du navigateur)
function parsed(body) {
  if (typeof body !== 'string') return body;
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, 'JSON invalide');
  }
}

export async function chatRoutes(app) {
  // Posés dès l'arrivée de la requête : le navigateur doit pouvoir lire aussi les erreurs émises avant
  // le traitement (clé fausse, clés bloquées, JSON invalide)
  app.addHook('onRequest', async (req, reply) => {
    if (req.routeOptions.url === SSN_URL) reply.headers(CORS);
  });

  // Demande préalable du navigateur : sans contrôle de clé, elle ne fait rien
  app.options(SSN_URL, async (req, reply) => reply.code(204).send());

  controlRoute(app, '/chat/ssn', async (req) => {
    if (!req.project.layers.includes('chat')) throw new HttpError(404, 'Chat désactivé');
    throttle(req.project.id);
    const data = payload(parsed(req.body));
    const text = cleanChatText(data?.chatmessage);
    if (!text) throw new HttpError(400, 'Message vide');
    addChatMessage(req.project.id, {
      platform: String(data.type ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32),
      author: cut(cleanChatText(data.chatname), 60),
      text,
    });
    return { ok: true };
  });

  controlRoute(app, '/chat/latest/show', async (req) => chatAction(req.project.id, 'latest'));
  // Un message précis : la carte « Chat » du téléphone
  controlRoute(app, '/chat/:id/show', async (req) => {
    const asset = showChat(req.project.id, req.params.id);
    if (!asset) throw new HttpError(404, 'Message introuvable');
    return asset;
  });

  // Panel
  const project = { preHandler: loadProject };
  const notFound = () => new HttpError(404, 'Message introuvable');

  app.post('/api/projects/:pid/chat/:id/show', project, async (req) => {
    const asset = showChat(req.project.id, req.params.id);
    if (!asset) throw notFound();
    return asset;
  });

  app.delete('/api/projects/:pid/chat/:id', project, async (req) => {
    const pid = req.project.id;
    const id = Number(req.params.id);
    const { changes } = db.prepare('DELETE FROM chat_messages WHERE id = ? AND event_id = ?').run(id, pid);
    if (!changes) throw notFound();
    dropChat(pid, id);
    return publishChat(pid);
  });

  app.delete('/api/projects/:pid/chat', project, async (req) => clearChat(req.project.id));
}
