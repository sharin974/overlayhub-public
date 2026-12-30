// Clés API des membres : chiffrées en AES-256-GCM avec AI_SECRET, relues par le serveur seulement
import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { config } from '../config.js';
import { HttpError } from '../errors.js';

export const PROVIDERS = ['magnific'];
// La clé part dans un en-tête HTTP : caractères imprimables, sans espace
const KEY_RE = /^[\x21-\x7e]{8,512}$/;

const upsert = db.prepare(`INSERT INTO user_ai_keys (user_id, provider, key_enc, iv, tag) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (user_id, provider) DO UPDATE SET
    key_enc = excluded.key_enc, iv = excluded.iv, tag = excluded.tag, updated_at = datetime('now')`);
const one = db.prepare('SELECT * FROM user_ai_keys WHERE user_id = ? AND provider = ?');
const all = db.prepare('SELECT * FROM user_ai_keys WHERE user_id = ? ORDER BY provider');
const remove = db.prepare('DELETE FROM user_ai_keys WHERE user_id = ? AND provider = ?');

function checkProvider(provider) {
  if (!PROVIDERS.includes(provider)) throw new HttpError(400, 'Fournisseur inconnu');
}

// Le compte et le fournisseur sont authentifiés avec la clé : une ligne recopiée ailleurs ne se déchiffre pas
const aad = (userId, provider) => Buffer.from(`${userId}:${provider}`);

// null : AI_SECRET absent ou changé, ou ligne altérée
function decrypt(row) {
  if (!config.aiSecret) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', config.aiSecret, row.iv, { authTagLength: 16 });
    d.setAAD(aad(row.user_id, row.provider));
    d.setAuthTag(row.tag);
    return Buffer.concat([d.update(row.key_enc), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function saveKey(userId, provider, key) {
  checkProvider(provider);
  const clean = typeof key === 'string' ? key.trim() : '';
  if (!KEY_RE.test(clean)) throw new HttpError(400, 'Clé invalide (8 à 512 caractères, sans espace)');
  if (!config.aiSecret) throw Object.assign(new HttpError(500, 'AI_SECRET manquant dans .env (relancer ./scripts/update.sh <version en service>)'), { expose: true });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.aiSecret, iv);
  c.setAAD(aad(userId, provider));
  const enc = Buffer.concat([c.update(clean, 'utf8'), c.final()]);
  upsert.run(userId, provider, enc, iv, c.getAuthTag());
}

export function getKey(userId, provider) {
  const row = one.get(userId, provider);
  return row ? decrypt(row) : null;
}

// Pour le panel : jamais la clé ; « unreadable » : à ressaisir
export function listKeys(userId) {
  return all.all(userId).map((row) => {
    const key = decrypt(row);
    return {
      provider: row.provider,
      last4: key?.slice(-4) ?? null,
      updatedAt: `${row.updated_at.replace(' ', 'T')}Z`,
      ...(key === null && { unreadable: true }),
    };
  });
}

export function deleteKey(userId, provider) {
  checkProvider(provider);
  remove.run(userId, provider);
}
