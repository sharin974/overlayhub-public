// Fichiers .ohub : Exporter, Archiver, liste des archives, téléchargement par ticket, Importer et Restaurer.
// Une seule opération d'archive à la fois sur le serveur (withLock).
// Archives : accessibles à qui pouvait archiver le projet dans son espace ; l'administrateur du serveur
// les voit toutes et peut les supprimer, sans les télécharger.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { HttpError } from '../errors.js';
import { requireUser } from '../auth.js';
import { canDeleteProject, findProject, loadProject, projectRole, spaceRole } from '../access.js';
import { writeOhub, readOhub } from '../ohub/zip.js';
import { createFromOhub, serializeProject, validateOhub } from '../ohub/project.js';
import * as store from '../ohub/store.js';
import { cleanupProject, deleteProjectRows, memberOrg } from './projects.js';

// manifest.json + projet.json + les médias ; borne haute : 10 000 médias par projet
const MAX_ENTRIES = 10002;
const MB = 1024 * 1024;

const orgName = db.prepare('SELECT name FROM orgs WHERE id = ?').pluck();
const userName = db.prepare('SELECT username FROM users WHERE id = ?').pluck();
const twoProjects = db.prepare('SELECT id, name, org_id AS orgId, owner_user_id AS ownerUserId FROM events LIMIT 2');

const KEPT = 'le projet est conservé';

// Taille approximative de l'archive (médias stockés tels quels) et plus gros média
function sizes(out) {
  let total = Buffer.byteLength(JSON.stringify(out.project)) + 4096;
  let largest = 0;
  for (const m of out.medias) {
    const { size } = fs.statSync(m.path);
    total += size;
    largest = Math.max(largest, size);
  }
  return { total, largest };
}

// Écrit l'archive dans file ; en cas d'échec, rien ne reste
async function write(file, out) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await writeOhub(fs.createWriteStream(file, { flags: 'wx' }), out);
  } catch (err) {
    store.removeFile(file);
    throw err;
  }
}

// Ce qui ne doit pas avoir bougé entre l'écriture de l'archive et le retrait du projet
const snapshot = (out) => JSON.stringify([out.manifest.project, out.project, out.medias.map((m) => m.name), out.missing]);

// Relit l'archive et la contrôle comme le ferait une restauration
async function check(file, out) {
  const parsed = await readOhub(file, {
    maxTotalBytes: Number.MAX_SAFE_INTEGER, // fichier produit par le serveur : pas de plafond global
    maxEntries: Math.min(out.medias.length + 2, MAX_ENTRIES),
  });
  await validateOhub(parsed, { limitSizes: false });
}

async function archive(req) {
  const { id: pid } = req.project;
  const id = crypto.randomUUID();
  const file = store.archiveFile(id);
  const out = serializeProject(pid, { withKeys: true });
  const { total, largest } = sizes(out);
  store.requireSpace(total + largest); // la vérification extrait les médias un par un

  let removed = null;
  try {
    await write(file, out);
    try {
      await check(file, out);
    } catch (err) {
      if (err.syscall) throw err;
      throw new HttpError(422, `Archivage refusé, l'archive ne pourrait pas être restaurée (${err.message}) : ${KEPT}`);
    }
    await store.flush(file);
    const size = fs.statSync(file).size;

    // Droits et espace relus après la longue écriture (projet transféré, rôle retiré, projet supprimé)
    const { project, role } = findProject(req.user, pid);
    if (!canDeleteProject(req.user, project, role)) throw new HttpError(403, `Droit d'archiver retiré : ${KEPT}`);
    await store.writeMeta({
      id,
      name: project.name,
      type: project.type,
      style: project.style,
      orgId: project.orgId,
      ownerUserId: project.ownerUserId,
      createdAt: new Date(store.clock.now()).toISOString(),
      size,
    });
    // Aucune attente entre cette comparaison et la suppression : rien ne peut s'intercaler
    if (snapshot(serializeProject(pid, { withKeys: true })) !== snapshot(out)) {
      throw new HttpError(409, `Projet modifié pendant l'archivage, recommencez : ${KEPT}`);
    }
    removed = deleteProjectRows(pid);
  } catch (err) {
    store.removeArchive(id);
    throw err;
  }
  // Le projet n'est plus en base : l'archive reste, quoi qu'il arrive au ménage
  try {
    cleanupProject(pid, removed);
  } catch (err) {
    req.log.error(`Archivage : ménage du projet ${pid} incomplet (${err.code ?? err.message})`);
  }
  return {
    archiveId: id,
    ticket: store.createTicket({ file, name: out.manifest.project.name }),
    missing: out.missing,
  };
}

async function exportProject(req) {
  const out = serializeProject(req.project.id, { withKeys: req.body?.keepKeys === true });
  store.requireSpace(sizes(out).total);
  const file = path.join(store.exportsDir, `${crypto.randomUUID()}.ohub`);
  await write(file, out);
  return { ticket: store.createTicket({ file, name: out.manifest.project.name, temporary: true }), missing: out.missing };
}

// ---------- Importer et Restaurer ----------

// Projet remplacé par un import ou une restauration : en version solo, l'unique projet, après confirmation
// (replace) ; en version complète, aucun
function replacedProject(user, replace) {
  if (config.edition !== 'solo') return null;
  const [old, second] = twoProjects.all();
  if (second) throw new HttpError(409, 'Version solo : gardez un seul projet avant d\'importer');
  if (!old) return null;
  if (!canDeleteProject(user, old, projectRole(user, old.id))) {
    throw new HttpError(403, 'Remplacement réservé au propriétaire du projet ou aux admins de l\'organisation');
  }
  if (!replace) {
    const err = new HttpError(409, `Version solo : ce fichier remplacera le projet « ${old.name} ». Confirmez le remplacement.`);
    err.replace = { id: old.id, name: old.name }; // le panel s'en sert pour demander la confirmation
    throw err;
  }
  return old.id;
}

const confirmed = (value) => value === true || String(value) === '1';

// Espace demandé à l'import : « perso » (défaut) ou l'identifiant d'une org dont on est membre
function importTarget(user, { space, replace }) {
  const orgId = space === undefined || space === 'perso' ? null : memberOrg(user, space);
  return { ownerUserId: user.id, orgId, replaceId: replacedProject(user, confirmed(replace)) };
}

// Restauration : espace d'origine si on y a encore droit, sinon perso. Une org disparue n'a plus de
// membres : seul l'administrateur du serveur voit encore son archive, il la reprend dans son perso
function restoreTarget(user, meta, replace) {
  const origin = canOpen(user, meta);
  const orphan = meta.orgId != null && orgName.get(meta.orgId) === undefined;
  if (!origin && !(orphan && user.isAdmin)) {
    throw new HttpError(403, 'Restauration réservée à ceux qui pouvaient archiver le projet');
  }
  return {
    ownerUserId: origin ? meta.ownerUserId : user.id,
    orgId: origin ? meta.orgId : null,
    replaceId: replacedProject(user, replace),
  };
}

// Lit l'archive et recrée le projet. resolve() donne la destination ; elle est recalculée dans la
// transaction : droits ou projets ont pu changer pendant la lecture
async function recreate(file, resolve, { maxTotalBytes, limitSizes, purpose }) {
  const target = resolve();
  const parsed = await readOhub(file, { maxTotalBytes, maxEntries: MAX_ENTRIES });
  store.requireSpace([...parsed.medias.values()].reduce((total, m) => total + m.size, 0), purpose);
  const check = () => {
    if (JSON.stringify(resolve()) !== JSON.stringify(target)) {
      throw new HttpError(409, 'Projets ou droits modifiés pendant l\'opération, recommencez');
    }
  };
  return createFromOhub(parsed, { ...target, keys: 'keep-if-free', limitSizes, check });
}

// Écrit le fichier du formulaire dans file, sans le garder en mémoire ; renvoie les autres champs
async function receive(req, file, maxBytes) {
  const tooBig = () => new HttpError(413, `Fichier .ohub trop lourd (${config.maxImportMb} Mo max)`);
  const fields = {};
  let received = false;
  try {
    for await (const part of req.parts({ limits: { fileSize: maxBytes, files: 1, fields: 4, fieldSize: 100 } })) {
      if (part.type !== 'file') {
        fields[part.fieldname] = part.value;
        continue;
      }
      if (part.fieldname !== 'file' || !/\.ohub$/i.test(part.filename ?? '')) {
        part.file.resume();
        throw new HttpError(400, 'Fichier .ohub attendu');
      }
      await pipeline(part.file, fs.createWriteStream(file, { flags: 'wx' }));
      if (part.file.truncated) throw tooBig();
      received = true;
    }
  } catch (err) {
    if (err.statusCode && !err.code?.startsWith('FST_')) throw err;
    if (err.syscall) throw err; // disque plein ou protégé
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw tooBig();
    if (err.code === 'FST_FILES_LIMIT') throw new HttpError(400, 'Un seul fichier à la fois');
    if (err.code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
      throw new HttpError(400, 'Fichier attendu (formulaire multipart)');
    }
    throw new HttpError(400, 'Envoi du fichier interrompu ou invalide');
  }
  if (!received) throw new HttpError(400, 'Aucun fichier');
  return fields;
}

async function importUpload(req) {
  const maxBytes = config.maxImportMb * MB;
  store.requireSpace(Number(req.headers['content-length']) || 0, 'importer ce fichier');
  // Préfixe import- : le ménage (store.js) ramasse ce dossier s'il reste après une coupure
  const dir = path.join(config.dataDir, `import-${crypto.randomUUID()}`);
  fs.mkdirSync(dir);
  try {
    const file = path.join(dir, 'envoi.ohub');
    const fields = await receive(req, file, maxBytes);
    return await recreate(file, () => importTarget(req.user, fields), {
      maxTotalBytes: maxBytes, limitSizes: true, purpose: 'importer ce fichier',
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// L'archive n'est retirée qu'une fois le projet recréé
async function restore(req) {
  const meta = loadArchive(req);
  const replace = confirmed(req.body?.replace);
  const result = await recreate(store.archiveFile(meta.id), () => restoreTarget(req.user, meta, replace), {
    maxTotalBytes: Number.MAX_SAFE_INTEGER, // fichier gardé par le serveur : aucun plafond de taille
    limitSizes: false,
    purpose: 'restaurer l\'archive',
  });
  store.removeArchive(meta.id);
  return result;
}

// Échec d'écriture (disque plein, droits…) : le gestionnaire d'erreurs masquerait le message
async function locked(req, reply, operation, message) {
  try {
    return await store.withLock(() => operation(req));
  } catch (err) {
    if (err.replace) return reply.code(409).send({ error: err.message, replace: err.replace });
    if (err.statusCode) throw err;
    req.log.error(err);
    return reply.code(500).send({ error: message });
  }
}

const canOpen = (user, meta) => {
  const role = spaceRole(user, meta);
  return role !== null && canDeleteProject(user, meta, role);
};

// Archive que l'utilisateur voit, sinon 404 (existence non révélée)
function loadArchive(req) {
  const meta = store.findArchive(req.params.id);
  if (!meta || !(canOpen(req.user, meta) || req.user.isAdmin)) throw new HttpError(404, 'Archive introuvable');
  return meta;
}

const format = (user, meta) => ({
  id: meta.id,
  name: meta.name,
  type: meta.type,
  style: meta.style,
  space: meta.orgId == null ? { kind: 'perso' } : { kind: 'org', id: meta.orgId, name: orgName.get(meta.orgId) ?? null },
  ...(user.isAdmin && meta.orgId == null ? { ownerUsername: userName.get(meta.ownerUserId) ?? null } : {}),
  createdAt: meta.createdAt,
  expiresAt: meta.expiresAt,
  daysLeft: meta.daysLeft,
  size: meta.size,
  canDownload: canOpen(user, meta),
});

// Content-Disposition : nom ASCII de repli et nom exact (RFC 5987)
function attachment(name) {
  const ascii = name.normalize('NFD').replace(/[^A-Za-z0-9 _.-]/g, '').trim() || 'projet';
  const exact = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}.ohub"; filename*=UTF-8''${exact}.ohub`;
}

export async function archiveRoutes(app) {
  const project = { preHandler: loadProject };
  const logged = { preHandler: requireUser };

  // { keepKeys? } -> { ticket, missing }
  app.post('/api/projects/:pid/export', project, async (req, reply) =>
    locked(req, reply, exportProject, 'Écriture de l\'archive impossible (disque plein ou protégé ?)'));

  // -> { archiveId, ticket, missing } ; le projet est retiré une fois l'archive écrite et vérifiée
  app.post('/api/projects/:pid/archive', project, async (req, reply) => {
    if (!canDeleteProject(req.user, req.project, req.projectRole)) {
      throw new HttpError(403, 'Archivage réservé au propriétaire ou aux admins de l\'organisation');
    }
    return locked(req, reply, archive, `Écriture de l'archive impossible (disque plein ou protégé ?) : ${KEPT}`);
  });

  app.get('/api/archives', logged, async (req) => store.listArchives()
    .filter((meta) => req.user.isAdmin || canOpen(req.user, meta))
    .map((meta) => format(req.user, meta)));

  app.post('/api/archives/:id/ticket', logged, async (req) => {
    const meta = loadArchive(req);
    if (!canOpen(req.user, meta)) {
      throw new HttpError(403, 'Téléchargement réservé à ceux qui pouvaient archiver le projet');
    }
    return { ticket: store.createTicket({ file: store.archiveFile(meta.id), name: meta.name }) };
  });

  // multipart : file (.ohub), space? (« perso » ou id d'org), replace? (« 1 », version solo) -> { id, keysChanged }
  app.post('/api/import', logged, async (req, reply) =>
    locked(req, reply, importUpload, 'Import impossible (disque plein ou protégé ?)'));

  // { replace?: 1 } -> { id, keysChanged }
  app.post('/api/archives/:id/restore', logged, async (req, reply) =>
    locked(req, reply, restore, 'Restauration impossible (disque plein ou protégé ?) : l\'archive est conservée'));

  app.delete('/api/archives/:id', logged, async (req) => {
    store.removeArchive(loadArchive(req).id);
    return { ok: true };
  });

  // Sans session : le ticket (60 s, usage unique) fait foi. Masqué dans les journaux (app.js, nginx.conf).
  // Pas de route HEAD : une sonde consommerait le ticket
  app.get('/api/download/:ticket', { exposeHeadRoute: false }, async (req, reply) => {
    const gone = () => new HttpError(404, 'Lien de téléchargement expiré ou déjà utilisé');
    const download = store.takeTicket(req.params.ticket);
    if (!download) throw gone();
    let handle = null;
    let size;
    try {
      handle = await fs.promises.open(download.file, 'r');
      ({ size } = await handle.stat());
    } catch (err) {
      await handle?.close();
      download.done();
      if (err.code === 'ENOENT') throw gone();
      throw err;
    }
    const stream = handle.createReadStream();
    // Fin de l'envoi comme coupure par le client : le flux est détruit, l'export temporaire supprimé
    stream.once('close', download.done);
    return reply
      .type('application/zip')
      .header('content-length', size)
      .header('content-disposition', attachment(download.name))
      .header('cache-control', 'no-store')
      .send(stream);
  });
}
