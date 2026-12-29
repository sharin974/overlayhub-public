// Fichiers .ohub : un ZIP avec manifest.json, projet.json et medias/<nom simple>
// Écriture et lecture en flux (yazl / yauzl) ; ZIP64 géré par les deux bibliothèques
import fs from 'node:fs';
import { finished, pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { HttpError } from '../errors.js';

const INVALID = 'Fichier .ohub invalide';
const FORBIDDEN = 'Chemin interdit dans le fichier .ohub';
const TOO_BIG = 'Fichier .ohub trop volumineux une fois décompressé';
const TOO_MANY = 'Fichier .ohub : trop de fichiers';
// manifest.json et projet.json sont lus en mémoire : plafond propre, même sans plafond global
const MAX_JSON_BYTES = 10 * 1024 * 1024;

const JSON_NAMES = ['manifest.json', 'projet.json'];
// Nom simple : ni séparateur, ni « : » (lecteur ou flux NTFS), ni caractère de contrôle
const MEDIA_NAME = /^(?!\.\.?$)[^/\\:\x00-\x1f]+$/;
const MEDIA_PREFIX = 'medias/';

// Écrit l'archive dans outStream (médias stockés tels quels, JSON compressés).
// En cas d'échec, outStream est détruit : à l'appelant de supprimer le fichier partiel.
export async function writeOhub(outStream, { manifest, project, medias }) {
  const zip = new yazl.ZipFile();
  let source = null;
  let piped = false;
  try {
    const files = [];
    for (const { name, path } of medias) {
      if (!MEDIA_NAME.test(name)) throw new Error(`Nom de média interdit : ${name}`);
      // Tailles connues d'avance : un média absent échoue avant d'écrire quoi que ce soit
      files.push({ name, path, size: (await fs.promises.stat(path)).size });
    }

    zip.on('error', (err) => zip.outputStream.destroy(err));
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'manifest.json', { compress: true });
    zip.addBuffer(Buffer.from(JSON.stringify(project, null, 2)), 'projet.json', { compress: true });
    for (const { name, path, size } of files) {
      // Un seul fichier ouvert à la fois, refermé si l'écriture échoue
      zip.addReadStreamLazy(MEDIA_PREFIX + name, { compress: false, size }, (cb) => {
        source = fs.createReadStream(path);
        source.on('error', (err) => zip.emit('error', err));
        cb(null, source);
      });
    }
    zip.end();
    piped = true;
    await pipeline(zip.outputStream, outStream);
  } catch (err) {
    source?.destroy();
    if (!piped) {
      outStream.destroy();
      await finished(outStream).catch(() => {});
    }
    throw err;
  }
}

// Erreurs de contenu → 400 ; les erreurs système (disque, droits) restent telles quelles
function toOhubError(err) {
  if (err instanceof HttpError || err.syscall) return err;
  const badPath = /^(invalid relative path|absolute path|invalid characters in fileName)/.test(err.message);
  return new HttpError(400, badPath ? FORBIDDEN : INVALID);
}

async function checkHeader(file) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    if (buffer.toString('latin1') !== 'PK\x03\x04') throw new HttpError(400, INVALID);
  } finally {
    await handle.close();
  }
}

// Refuse tout ce qui n'est pas un fichier ordinaire à l'un des trois emplacements
function checkEntry(entry) {
  const name = entry.fileName;
  const media = name.startsWith(MEDIA_PREFIX) && MEDIA_NAME.test(name.slice(MEDIA_PREFIX.length));
  // Type Unix dans les attributs (lien, dossier, périphérique…) : 0 ou fichier ordinaire seulement
  const type = (entry.externalFileAttributes >>> 16) & 0o170000;
  if ((!media && !JSON_NAMES.includes(name)) || (type !== 0 && type !== 0o100000)) {
    throw new HttpError(400, FORBIDDEN);
  }
  if (entry.isEncrypted() || !entry.canDecodeFileData()) throw new HttpError(400, INVALID);
}

async function readJson(zip, entry) {
  if (!entry) throw new HttpError(400, INVALID);
  if (entry.uncompressedSize > MAX_JSON_BYTES) throw new HttpError(400, TOO_BIG);
  // yauzl interrompt le flux si la taille réelle diffère de la taille annoncée
  const chunks = [];
  for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk);
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, INVALID);
  return value;
}

// Média à extraire plus tard : l'archive est rouverte à chaque fois, aucun descripteur ne reste ouvert
function lazyMedia(file, entry, fileDataStart) {
  const { compressedSize, uncompressedSize, compressionMethod } = entry;
  return {
    size: uncompressedSize,
    // Écrit le média dans dest (qui ne doit pas exister) ; rien ne reste en cas d'échec
    async extractTo(dest) {
      const handle = await fs.promises.open(dest, 'wx');
      let zip;
      try {
        zip = await yauzl.openPromise(file, { autoClose: false });
        // Version à callback : openReadStreamLowLevelPromise est cassée dans yauzl 3.4.0
        const source = await new Promise((resolve, reject) => {
          zip.openReadStreamLowLevel(
            fileDataStart, compressedSize, 0, compressedSize, compressionMethod === 8, uncompressedSize,
            (err, stream) => (err ? reject(err) : resolve(stream)),
          );
        });
        await pipeline(source, handle.createWriteStream());
      } catch (err) {
        await handle.close().catch(() => {});
        await fs.promises.rm(dest, { force: true });
        throw toOhubError(err);
      } finally {
        zip?.close();
      }
    },
  };
}

// Contrôle toute l'archive sans rien écrire et renvoie son contenu.
// maxTotalBytes borne la somme des tailles annoncées ; chaque flux est ensuite borné par la sienne.
export async function readOhub(file, { maxTotalBytes, maxEntries }) {
  if (!(maxTotalBytes >= 0 && maxEntries >= 0)) throw new TypeError('readOhub : plafonds obligatoires');
  await checkHeader(file);
  let zip;
  try {
    zip = await yauzl.openPromise(file, { autoClose: false, strictFileNames: true });
    if (zip.entryCount > maxEntries) throw new HttpError(400, TOO_MANY);

    const entries = new Map();
    const seen = new Set();
    let total = 0;
    for await (const entry of zip.eachEntry()) {
      checkEntry(entry);
      // À la casse près : sous Windows et macOS les deux noms désigneraient le même fichier
      const key = entry.fileName.toLowerCase();
      if (seen.has(key)) throw new HttpError(400, INVALID);
      seen.add(key);
      total += entry.uncompressedSize;
      if (total > maxTotalBytes) throw new HttpError(400, TOO_BIG);
      entries.set(entry.fileName, entry);
    }

    const manifest = await readJson(zip, entries.get('manifest.json'));
    const project = await readJson(zip, entries.get('projet.json'));
    const medias = new Map();
    for (const [name, entry] of entries) {
      if (!name.startsWith(MEDIA_PREFIX)) continue;
      const { fileDataStart } = await zip.readLocalFileHeaderPromise(entry, { minimal: true });
      medias.set(name.slice(MEDIA_PREFIX.length), lazyMedia(file, entry, fileDataStart));
    }
    return { manifest, project, medias };
  } catch (err) {
    throw toOhubError(err);
  } finally {
    zip?.close();
  }
}
