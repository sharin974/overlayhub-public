// Téléversement d'images (vidéos WebM pour les fonds, polices de la DA) dans data/media/<événement>/ + suppression
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { db } from './db/index.js';
import { config } from './config.js';
import { HttpError } from './errors.js';

export { HttpError };

const IMAGE_TYPES = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
};
const VIDEO_TYPES = { 'video/webm': '.webm' };
const KNOWN_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.webm'];
const MB = 1024 * 1024;

// Pré-filtre sur ce que le client annonce (type MIME, sinon extension : certains navigateurs envoient
// application/octet-stream). Ce n'est qu'un premier tri : le contenu du fichier tranche ensuite.
function announcedOk(file, video) {
  const ext = path.extname(file.filename || '').toLowerCase();
  if (IMAGE_TYPES[file.mimetype]) return true;
  if (video && VIDEO_TYPES[file.mimetype]) return true;
  return KNOWN_EXT.includes(ext) && (video || ext !== '.webm');
}

const startsWith = (buf, bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);
// Prologue XML, commentaires, DOCTYPE (avec ou sans sous-ensemble interne [ … ], cas d'Illustrator) puis <svg
const SVG_RE = /^(\s|<\?xml[^>]*>|<!--[\s\S]*?-->|<!DOCTYPE[^\[>]*(\[[\s\S]*?\])?\s*>)*<svg[\s>]/i;

// Type réel d'après les premiers octets (signatures) ; null si inconnu
export function sniffType(buf) {
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'image', ext: '.png', mime: 'image/png' };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { kind: 'image', ext: '.jpg', mime: 'image/jpeg' };
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return { kind: 'image', ext: '.webp', mime: 'image/webp' };
  // WebM = conteneur EBML (Matroska) dont le DocType est « webm »
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3]) && buf.subarray(0, 64).includes('webm')) return { kind: 'video', ext: '.webm', mime: 'video/webm' };
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (SVG_RE.test(text)) return { kind: 'image', ext: '.svg', mime: 'image/svg+xml' };
  return null;
}

// SVG actif (script, gestionnaires on…=, javascript:, contenus embarqués) : refusé
// (nginx le sert déjà sans script, c'est une seconde barrière)
const SVG_UNSAFE_RE = /<script|<foreignObject|<iframe|<embed|<object|\son[a-z]+\s*=|javascript:/i;
// Entités nommées utiles pour masquer « javascript: » (les autres ne changent rien au contrôle)
const NAMED = { colon: ':', tab: '\t', newline: '\n', lpar: '(', rpar: ')', sol: '/', equals: '=' };
const codePoint = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
function decodeEntities(text) {
  return text
    .replace(/&#x0*([0-9a-f]+);?/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#0*([0-9]+);?/g, (_, d) => codePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED[name.toLowerCase()] ?? m);
}
// Seconde barrière : on cherche aussi après décodage des entités (&#106;avascript:, javascript&colon;…),
// puis sans tabulations / retours à la ligne, que les navigateurs ignorent dans une adresse (java&#9;script:)
export function svgIsUnsafe(text) {
  if (SVG_UNSAFE_RE.test(text)) return true;
  const decoded = decodeEntities(text);
  if (SVG_UNSAFE_RE.test(decoded)) return true;
  return /javascript:/i.test(decoded.replace(/[\t\n\r]/g, ''));
}

export function readHead(file, bytes = 64 * 1024) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    fs.closeSync(fd);
  }
}

// Reçoit un fichier multipart sous un nom provisoire dans le dossier donné ; renvoie { id, tmp }.
// Au-delà de maxBytes, lève tooBig() et ne laisse rien sur le disque.
async function receiveToTemp(file, dir, maxBytes, tooBig, input = file.file) {
  const id = crypto.randomUUID();
  const tmp = path.join(dir, `${id}.part`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await pipeline(input, fs.createWriteStream(tmp));
    if (file.file.truncated) throw tooBig();
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    if (err.statusCode === 413 || err.code === 'FST_REQ_FILE_TOO_LARGE') throw tooBig();
    throw err;
  }
  return { id, tmp };
}

const eventDir = (eventId) => path.join(config.mediaDir, String(eventId));

// Renomme le fichier provisoire avec l'extension du type réel et l'inscrit dans les médias
function storeMedia(eventId, { id, tmp }, { kind, ext, mime }, originalName) {
  const { size } = fs.statSync(tmp);
  const rel = path.posix.join(String(eventId), `${id}${ext}`);
  fs.renameSync(tmp, path.join(config.mediaDir, rel));
  const res = db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
    VALUES (?, ?, ?, ?, ?, ?)`).run(eventId, kind, rel, originalName, mime, size);
  return { mediaId: Number(res.lastInsertRowid), url: `/media/${rel}` };
}

// Image reçue d'un générateur : signature PNG / JPEG vérifiée avant de l'inscrire ; renvoie son nom de fichier
export function saveGeneratedImage(eventId, buf, name) {
  const type = sniffType(buf);
  if (type?.ext !== '.png' && type?.ext !== '.jpg') throw new HttpError(415, 'Image générée illisible (PNG ou JPEG attendu)');
  const id = crypto.randomUUID();
  const tmp = path.join(eventDir(eventId), `${id}.part`);
  fs.mkdirSync(eventDir(eventId), { recursive: true });
  fs.writeFileSync(tmp, buf);
  return storeMedia(eventId, { id, tmp }, type, `${name}${type.ext}`).url.slice('/media/'.length);
}

// Lit le fichier d'une requête multipart et l'enregistre ; renvoie { mediaId, kind, fields, originalName }
// video: true accepte aussi le WebM (fonds d'écran), avec sa propre limite de poids
export async function saveImageFromRequest(req, eventId, { video = false } = {}) {
  const maxBytes = video ? Math.max(config.maxVideoBytes, config.maxUploadBytes) : config.maxUploadBytes;
  const file = await req.file({ limits: { fileSize: maxBytes } });
  if (!file) throw new HttpError(400, 'Aucun fichier');
  const refused = () => new HttpError(415, video ? 'Format accepté : PNG, JPEG, WebP, SVG ou vidéo WebM' : 'Format accepté : PNG, JPEG, WebP, SVG');
  if (!announcedOk(file, video)) {
    file.file.resume();
    throw refused();
  }
  const tooBig = (limit) => new HttpError(413, `Fichier trop lourd (${Math.round(limit / MB)} Mo max)`);

  // Écrit sous un nom provisoire, vérifie le contenu, puis renomme avec l'extension du type réel
  const received = await receiveToTemp(file, eventDir(eventId), maxBytes, () => tooBig(maxBytes));
  const { tmp } = received;

  const type = sniffType(readHead(tmp));
  const unsafeSvg = type?.ext === '.svg' && svgIsUnsafe(fs.readFileSync(tmp, 'utf8'));
  if (!type || (type.kind === 'video' && !video) || unsafeSvg) {
    fs.rmSync(tmp, { force: true });
    throw unsafeSvg ? new HttpError(415, 'SVG refusé : il contient du script') : refused();
  }
  const limit = type.kind === 'video' ? config.maxVideoBytes : config.maxUploadBytes;
  const { size } = fs.statSync(tmp);
  if (size > limit) {
    fs.rmSync(tmp, { force: true });
    throw tooBig(limit);
  }
  const { mediaId } = storeMedia(eventId, received, type, file.filename);

  const fields = {};
  for (const [k, v] of Object.entries(file.fields || {})) {
    if (v && typeof v === 'object' && 'value' in v && !v.file) fields[k] = String(v.value);
  }
  return { mediaId, kind: type.kind, fields, originalName: file.filename };
}

// ---------- Vidéos sources à convertir ----------

// Marques « ftyp » qui ne sont pas des vidéos (photos AVIF / HEIF, audio). Liste de refus plutôt que
// d'acceptation : les caméras inventent leurs marques
const NOT_VIDEO_BRANDS = ['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'M4A ', 'M4B '];

// MP4 / MOV (boîte « ftyp ») ou MKV (EBML, DocType « matroska ») ; null sinon
export function sniffSource(buf) {
  if (buf.toString('latin1', 4, 8) === 'ftyp') {
    const brand = buf.toString('latin1', 8, 12);
    if (NOT_VIDEO_BRANDS.includes(brand)) return null;
    return { ext: brand === 'qt  ' ? '.mov' : '.mp4' };
  }
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3]) && buf.subarray(0, 64).includes('matroska')) return { ext: '.mkv' };
  return null;
}

// Signature lue sur le début du flux, avant d'ouvrir le fichier de destination. Refus : le reste de
// l'envoi est lu sans être écrit (le navigateur reçoit la réponse). Renvoie { type, input } où input
// redonne le flux entier
async function peekSource(stream) {
  const chunks = stream[Symbol.asyncIterator]();
  let head = Buffer.alloc(0);
  let next = await chunks.next();
  for (; !next.done; next = await chunks.next()) {
    head = Buffer.concat([head, next.value]);
    if (head.length >= 64) break;
  }
  const type = sniffSource(head.subarray(0, 64));
  if (!type) {
    while (!next.done) next = await chunks.next();
    throw new HttpError(400, 'Format accepté : vidéo MP4, MOV ou MKV');
  }
  async function* input() {
    yield head;
    for (let n = await chunks.next(); !n.done; n = await chunks.next()) yield n.value;
  }
  return { type, input: input() };
}

// Lit une requête multipart (champs avant ou après le fichier) ; la source est écrite dans dir sous un
// nom provisoire, une fois sa signature vérifiée. Renvoie { source: { tmp, ext, name } | null, fields } ; rien ne reste en cas d'erreur
export async function saveVideoSource(req, dir, maxBytes) {
  const tooBig = () => new HttpError(413, `Vidéo trop lourde (${Math.round(maxBytes / MB)} Mo max)`);
  const fields = {};
  let source = null;
  try {
    for await (const part of req.parts({ limits: { fileSize: maxBytes, files: 1, fields: 4 } })) {
      if (part.type !== 'file') {
        fields[part.fieldname] = String(part.value);
        continue;
      }
      const { type, input } = await peekSource(part.file);
      const { tmp } = await receiveToTemp(part, dir, maxBytes, tooBig, input);
      source = { tmp, ext: type.ext, name: part.filename };
    }
  } catch (err) {
    if (source) fs.rmSync(source.tmp, { force: true });
    throw err;
  }
  return { source, fields };
}

// ---------- Polices de la DA ----------

export const MAX_FONT_BYTES = 5 * MB;
const FONT_TYPES = [
  { signature: 'wOF2', ext: '.woff2', mime: 'font/woff2' },
  { signature: '\x00\x01\x00\x00', ext: '.ttf', mime: 'font/ttf' },
  { signature: 'true', ext: '.ttf', mime: 'font/ttf' },
  { signature: 'OTTO', ext: '.otf', mime: 'font/otf' },
];

// Police d'après ses 4 premiers octets ; null si inconnue
export function sniffFont(buf) {
  const signature = buf.toString('latin1', 0, 4);
  const type = FONT_TYPES.find((t) => t.signature === signature);
  return type ? { kind: 'font', ext: type.ext, mime: type.mime } : null;
}

// Lit la police d'une requête multipart et l'enregistre ; renvoie { mediaId, url }
export async function saveFontFromRequest(req, eventId) {
  const file = await req.file({ limits: { fileSize: MAX_FONT_BYTES } });
  if (!file) throw new HttpError(400, 'Aucun fichier');
  const tooBig = () => new HttpError(413, `Police trop lourde (${MAX_FONT_BYTES / MB} Mo max)`);

  const received = await receiveToTemp(file, eventDir(eventId), MAX_FONT_BYTES, tooBig);
  const { tmp } = received;
  const type = sniffFont(readHead(tmp, 4));
  if (!type) {
    fs.rmSync(tmp, { force: true });
    throw new HttpError(415, 'Format de police accepté : WOFF2, TTF, OTF');
  }
  return storeMedia(eventId, received, type, file.filename);
}

// Supprime le fichier d'une police s'il n'est plus cité dans les réglages d'aucun projet
export function deleteFontIfUnused(url) {
  const mediaId = mediaIdFromUrl(url);
  if (!mediaId) return;
  const used = db.prepare('SELECT 1 FROM events WHERE instr(config, ?) > 0 LIMIT 1').get(`"${url}"`);
  if (!used) deleteMediaIfUnused(mediaId);
}

// Média référencé par son URL (/media/…) dans un réglage
export function mediaIdFromUrl(url) {
  if (!url || !url.startsWith('/media/')) return null;
  return db.prepare('SELECT id FROM media WHERE filename = ?').get(url.slice(7))?.id ?? null;
}

export function mediaUrlFromId(mediaId) {
  const m = db.prepare('SELECT filename FROM media WHERE id = ?').get(mediaId);
  return m ? `/media/${m.filename}` : null;
}

// Supprime un média s'il n'est plus utilisé nulle part
export function deleteMediaIfUnused(mediaId) {
  if (!mediaId) return;
  const used = db.prepare(`
    SELECT 1 FROM assets WHERE media_id = @id
    UNION SELECT 1 FROM sponsors WHERE media_id = @id
    UNION SELECT 1 FROM screens WHERE media_id = @id
    UNION SELECT 1 FROM teams WHERE media_id = @id LIMIT 1`).get({ id: mediaId });
  if (used) return;
  const m = db.prepare('SELECT filename FROM media WHERE id = ?').get(mediaId);
  if (!m) return;
  fs.rmSync(path.join(config.mediaDir, m.filename), { force: true });
  db.prepare('DELETE FROM media WHERE id = ?').run(mediaId);
}
