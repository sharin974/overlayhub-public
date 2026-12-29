// Côté serveur des fichiers .ohub : dossiers, verrou, tickets de téléchargement, archives gardées un mois
// et ménage. data/exports/ : fichiers d'un Export, le temps de les télécharger. data/archives/ :
// <id>.ohub et sa fiche <id>.json (hors sauvegardes : update.sh et backup.sh ne copient que base et médias).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { HttpError } from '../errors.js';

export const ARCHIVE_DAYS = 30;
export const TICKET_MS = 60 * 1000;
const DAY = 24 * 3600 * 1000;

export const archivesDir = path.join(config.dataDir, 'archives');
export const exportsDir = path.join(config.dataDir, 'exports');

// Remplaçables par les tests
export const clock = { now: Date.now };
export function realFree() {
  try {
    const s = fs.statfsSync(config.dataDir);
    return s.bavail * s.bsize;
  } catch {
    return null; // inconnu : pas de contrôle, l'écriture échouera d'elle-même
  }
}
export const disk = { free: realFree };

// ---------- Une seule opération d'archive à la fois ----------

let locked = false;
export const busy = () => locked;

export async function withLock(operation) {
  if (locked) throw new HttpError(409, 'Une autre archive est en cours, réessayez dans un instant');
  locked = true;
  try {
    return await operation();
  } finally {
    locked = false;
  }
}

// ---------- Place libre ----------

const size = (bytes) => {
  const [value, unit] = bytes >= 1024 ** 3 ? [bytes / 1024 ** 3, 'Go']
    : bytes >= 1024 ** 2 ? [bytes / 1024 ** 2, 'Mo'] : [bytes / 1024, 'Ko'];
  return `${(Math.ceil(value * 10) / 10).toLocaleString('fr-FR', { useGrouping: false })} ${unit}`;
};

// estimate : octets à écrire ; marge de 10 %
export function requireSpace(estimate, purpose = 'écrire l\'archive') {
  const free = disk.free();
  const missing = free === null ? 0 : Math.ceil(estimate * 1.1) - free;
  if (missing > 0) throw new HttpError(409, `Espace disque insuffisant : il manque ${size(missing)} pour ${purpose}`);
}

// ---------- Tickets de téléchargement ----------

const tickets = new Map(); // ticket -> { file, name, temporary, expiresAt, timer }
const sending = new Set(); // fichiers d'export en cours d'envoi

export const removeFile = (file) => {
  try {
    fs.rmSync(file, { force: true });
  } catch (err) {
    console.error(`Archives : suppression impossible (${err.code ?? err.message})`);
  }
};

// Un ticket oublié (ou expiré) : son fichier temporaire part avec lui
function drop(ticket) {
  const entry = tickets.get(ticket);
  if (!entry) return;
  tickets.delete(ticket);
  clearTimeout(entry.timer);
  if (entry.temporary) removeFile(entry.file);
}

// Aléatoire, valable TICKET_MS, une seule fois ; ne jamais le journaliser
export function createTicket({ file, name, temporary = false }) {
  const ticket = crypto.randomBytes(32).toString('base64url');
  const timer = setTimeout(drop, TICKET_MS, ticket);
  timer.unref();
  tickets.set(ticket, { file, name, temporary, expiresAt: clock.now() + TICKET_MS, timer });
  return ticket;
}

// Consomme le ticket ; null s'il est inconnu ou expiré. done() : à appeler quand l'envoi est fini ou coupé
export function takeTicket(ticket) {
  const entry = tickets.get(ticket);
  if (!entry) return null;
  if (clock.now() >= entry.expiresAt) {
    drop(ticket);
    return null;
  }
  tickets.delete(ticket);
  clearTimeout(entry.timer);
  if (entry.temporary) sending.add(entry.file);
  return {
    file: entry.file,
    name: entry.name,
    done: () => {
      if (sending.delete(entry.file)) removeFile(entry.file);
    },
  };
}

// ---------- Archives ----------

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const archiveFile = (id) => path.join(archivesDir, `${id}.ohub`);
const metaFile = (id) => path.join(archivesDir, `${id}.json`);

// Force l'écriture sur le disque : le projet est supprimé juste après, une coupure ne doit rien coûter
export async function flush(file) {
  const handle = await fs.promises.open(file, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function writeMeta(meta) {
  const tmp = `${metaFile(meta.id)}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(meta, null, 2));
  await flush(tmp);
  await fs.promises.rename(tmp, metaFile(meta.id));
  // Entrées du dossier (Linux ; impossible sous Windows, sans conséquence)
  try {
    const dir = await fs.promises.open(archivesDir, 'r');
    try { await dir.sync(); } finally { await dir.close(); }
  } catch {}
}

export function removeArchive(id) {
  removeFile(metaFile(id));
  removeFile(archiveFile(id));
}

const readMeta = (id) => {
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile(id), 'utf8'));
    return meta?.id === id && Number.isFinite(Date.parse(meta.createdAt)) ? meta : null;
  } catch {
    return null;
  }
};

const expiry = (meta) => Date.parse(meta.createdAt) + ARCHIVE_DAYS * DAY;
const withExpiry = (meta) => ({
  ...meta,
  expiresAt: new Date(expiry(meta)).toISOString(),
  daysLeft: Math.ceil((expiry(meta) - clock.now()) / DAY),
});

// Archive disponible (fiche et fichier présents, pas encore expirée), sinon null
export function findArchive(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const meta = readMeta(id);
  return meta && expiry(meta) > clock.now() && fs.existsSync(archiveFile(id)) ? withExpiry(meta) : null;
}

const filesOf = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};

// Les plus récentes d'abord
export function listArchives() {
  return filesOf(archivesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => findArchive(f.slice(0, -5)))
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// ---------- Ménage (au démarrage puis chaque jour) ----------

const IMPORT_DIR_RE = /^import-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function cleanup() {
  // Une opération en cours a ses fichiers, y compris l'archive expirée qu'elle restaure : au prochain passage
  if (locked) return;

  // Archives de plus de 30 jours
  for (const f of filesOf(archivesDir)) {
    if (!f.endsWith('.json')) continue;
    const meta = readMeta(f.slice(0, -5));
    if (meta && expiry(meta) <= clock.now()) removeArchive(meta.id);
  }

  // Fichier sans fiche : écriture interrompue, le projet n'a pas été retiré. Une fiche illisible garde
  // son archive : c'est peut-être la seule copie du projet.
  const files = new Set(filesOf(archivesDir));
  for (const f of files) {
    if (f.endsWith('.tmp') || (f.endsWith('.ohub') && !files.has(`${f.slice(0, -5)}.json`))) {
      removeFile(path.join(archivesDir, f));
    }
  }
  // Exports que plus personne n'attend
  const wanted = new Set([...sending, ...[...tickets.values()].map((t) => t.file)]);
  for (const f of filesOf(exportsDir)) {
    const file = path.join(exportsDir, f);
    if (!wanted.has(file)) removeFile(file);
  }
  // Dossiers laissés par un import interrompu
  for (const f of filesOf(config.dataDir)) {
    if (!IMPORT_DIR_RE.test(f)) continue;
    try {
      fs.rmSync(path.join(config.dataDir, f), { recursive: true, force: true });
    } catch (err) {
      console.error(`Archives : dossier ${f} non supprimé (${err.code ?? err.message})`);
    }
  }
}

// Renvoie la fonction d'arrêt
export function startCleanup() {
  const run = () => {
    try {
      cleanup();
    } catch (err) {
      console.error(`Archives : ménage impossible (${err.code ?? err.message})`);
    }
  };
  run();
  const timer = setInterval(run, DAY);
  timer.unref();
  return () => clearInterval(timer);
}
