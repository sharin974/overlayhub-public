// Mots de passe : scrypt (Node), stockés sous la forme scrypt$<sel hex>$<empreinte hex>
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from './errors.js';

const scrypt = promisify(crypto.scrypt);
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const MIN_LENGTH = 10;
const STORED_RE = /^scrypt\$([0-9a-f]{32})\$([0-9a-f]{128})$/;

export function checkPasswordRules(plain) {
  if (typeof plain !== 'string' || plain.length < MIN_LENGTH) {
    throw new HttpError(400, `Mot de passe trop court (${MIN_LENGTH} caractères minimum)`);
  }
}

export async function hashPassword(plain) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const hash = await scrypt(plain, salt, KEY_BYTES);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

// Comparaison en temps constant ; une empreinte illisible est simplement refusée
export async function verifyPassword(plain, stored) {
  const m = STORED_RE.exec(String(stored ?? ''));
  if (!m) return false;
  const hash = await scrypt(String(plain ?? ''), Buffer.from(m[1], 'hex'), KEY_BYTES);
  return crypto.timingSafeEqual(hash, Buffer.from(m[2], 'hex'));
}
