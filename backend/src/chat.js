// Message du chat : nettoyage du texte reçu de Social Stream Ninja, file des 50 derniers messages et affichage
import { db } from './db/index.js';
import { getAsset, listChat, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';
import { HttpError } from './errors.js';
import { audienceAction } from './audience.js';

const QUEUE = 50;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };
// Balise complète, « > » compris dans les attributs entre guillemets (emotes en <img>)
const TAG = /<[a-z/!](?:[^<>"']|"[^"]*"|'[^']*')*>/gi;
// Balise coupée en fin de texte (seulement quand l'entrée a été tronquée)
const CUT_TAG = /<(?:[a-z/!](?:[^<>"']|"[^"]*"|'[^']*')*(?:"[^"]*|'[^']*)?)?$/i;
const MAX_INPUT = 10000; // borne le travail sur un corps démesuré

function decodeEntity(match, name) {
  if (name[0] !== '#') return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : match;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
}

// Coupe sans casser un emoji en deux
export const cut = (s, max) => [...s].slice(0, max).join('');

// HTML du chat -> texte brut (affiché ensuite par textContent / {{ }} uniquement)
export function cleanChatText(html) {
  const input = String(html ?? '');
  let stripped = input.slice(0, MAX_INPUT).replace(/<br\s*\/?>/gi, ' ').replace(TAG, '');
  if (input.length > MAX_INPUT) stripped = stripped.replace(CUT_TAG, '');
  const text = stripped
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, decodeEntity)
    .replace(/\s+/g, ' ')
    .trim();
  return cut(text, 280).trim();
}

// Ajoute un message, expulse les plus anciens (jamais celui à l'antenne) et diffuse la file
export function addChatMessage(projectId, { platform, author, text }) {
  const current = getAsset(projectId, 'chat')?.config.current ?? null;
  db.transaction(() => {
    db.prepare('INSERT INTO chat_messages (event_id, platform, author, text, received_at) VALUES (?, ?, ?, ?, ?)')
      .run(projectId, platform, author, text, Date.now());
    db.prepare(`DELETE FROM chat_messages WHERE event_id = ? AND id NOT IN (
      SELECT id FROM chat_messages WHERE event_id = ? ORDER BY id IS ? DESC, id DESC LIMIT ${QUEUE})`)
      .run(projectId, projectId, current);
  })();
  return publishChat(projectId);
}

export function publishChat(projectId) {
  const list = listChat(projectId);
  broadcast(projectId, 'chat:update', list);
  return list;
}

function save(projectId, patch, visible) {
  const asset = getAsset(projectId, 'chat');
  if (!asset) return null;
  const updated = saveAssetConfig(projectId, 'chat', { ...asset.config, ...patch }, visible);
  broadcast(projectId, 'asset:update', updated);
  return updated;
}

// Un message du chat et une question du public ne sont jamais à l'antenne ensemble
export function showChat(projectId, id) {
  const message = listChat(projectId).find((m) => m.id === Number(id));
  if (!message) return null;
  if (getAsset(projectId, 'audience')?.visible) audienceAction(projectId, 'hide');
  return save(projectId, { current: message.id }, true);
}

export const hideChat = (projectId) => save(projectId, {}, false);

// Message supprimé : masqué si c'était celui à l'antenne
export function dropChat(projectId, id) {
  if (getAsset(projectId, 'chat')?.config.current === id) save(projectId, { current: null }, false);
}

// File vidée
export function clearChat(projectId) {
  db.prepare('DELETE FROM chat_messages WHERE event_id = ?').run(projectId);
  save(projectId, { current: null }, false);
  return publishChat(projectId);
}

function showLatest(projectId) {
  const [latest] = listChat(projectId);
  if (!latest) throw new HttpError(404, 'Aucun message');
  return showChat(projectId, latest.id);
}

// Actions Companion / panel
export function chatAction(projectId, action) {
  switch (action) {
    case 'latest': return showLatest(projectId);
    case 'hide': return hideChat(projectId);
    case 'toggle': {
      const asset = getAsset(projectId, 'chat');
      if (asset?.visible) return hideChat(projectId);
      // Réaffiche le message courant, sinon le plus récent
      return showChat(projectId, asset?.config.current) || showLatest(projectId);
    }
    default: return undefined;
  }
}
