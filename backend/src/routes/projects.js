// Projets : liste par espace (perso, orgs), création / duplication, renommage et thème, transfert
// vers une org, régénération de la clé de pilotage, suppression. Administrateur du serveur : liste
// de tous les projets (sans clés ni contenu) et suppression.
// Toute route /api/projects/:pid… déclare { preHandler: loadProject } (vérifié par test/isolation.test.js).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, ensureEventAssets } from '../db/index.js';
import { KITS, STYLE_KEYS, applyKit, baseTheme, themeOverrides, layersOf, LAYER_KEYS } from '../kits.js';
import { config } from '../config.js';
import { newKey } from '../keys.js';
import { HttpError } from '../errors.js';
import { refuseInSolo, requireUser, requireServerAdmin } from '../auth.js';
import { loadProject, findProject, canDeleteProject } from '../access.js';
import { mergeTheme } from '../validate.js';
import { deleteFontIfUnused } from '../media.js';
import { getAsset, getProject } from '../state.js';
import { runAction } from './assets.js';
import { broadcast, clientCount, closeProject, closePilots } from '../ws/hub.js';
import { cancelAutoHide } from '../lower.js';
import { forgetCta } from '../cta.js';
import { forgetAnnounce } from '../challenges.js';

// Réglages qui citent un média par son adresse /media/…
export const THEME_MEDIA_KEYS = ['fontUrl', 'fontBodyUrl'];
export const ASSET_MEDIA_KEYS = ['winImage', 'loseImage'];

// Réécrit (sur place) les références de médias présentes dans un réglage
export function rewriteMediaRefs(settings, keys, rewrite) {
  for (const k of keys) if (k in settings) settings[k] = rewrite(settings[k]);
  return settings;
}

// Retire (sur place) d'un réglage d'élément tout ce qui concerne « à l'antenne »
export function offAir(key, settings) {
  if ('current' in settings) settings.current = null;
  if ('reveal' in settings) settings.reveal = false;
  if ('shownAt' in settings) settings.shownAt = 0;
  if (key === 'timer') Object.assign(settings, { running: false, startedAt: 0, elapsed: 0 });
  return settings;
}

const COPY_PARTS = ['look', 'sponsors', 'lowerthirds', 'questions', 'teams', 'challenges', 'audience'];
export const TYPES = Object.keys(KITS);
const PAGES = ['main', 'bug', 'live', 'lower', 'intro', 'pause', 'end'];
const json = (s, d) => { try { return JSON.parse(s); } catch { return d; } };

const PROJECT_SQL = `
  SELECT e.id, e.name, e.type, e.style, e.org_id, e.owner_user_id, e.public_key, e.control_key,
         e.created_at, e.layers, o.name AS org_name
  FROM events e LEFT JOIN orgs o ON o.id = e.org_id`;
const projectRow = db.prepare(`${PROJECT_SQL} WHERE e.id = ?`);
const projectCount = db.prepare('SELECT COUNT(*) FROM events').pluck();
const persoRows = db.prepare(`${PROJECT_SQL} WHERE e.org_id IS NULL AND e.owner_user_id = ? ORDER BY e.created_at DESC, e.id DESC`);
const orgRows = db.prepare(`${PROJECT_SQL} WHERE e.org_id = ? ORDER BY e.created_at DESC, e.id DESC`);
const myOrgs = db.prepare(`
  SELECT o.id, o.name, m.role FROM orgs o
  JOIN org_members m ON m.org_id = o.id AND m.user_id = ? ORDER BY o.name`);
const memberRole = db.prepare('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?').pluck();
const mediaRows = db.prepare(`
  SELECT id, kind, filename, original_name, mime, size, created_at
  FROM media WHERE event_id = ? ORDER BY created_at DESC, id DESC`);

export function cleanName(name) {
  if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'Nom obligatoire');
  return name.trim().slice(0, 80);
}

function choice(value, allowed, label) {
  if (value === undefined || value === null) return allowed[0];
  if (!allowed.includes(value)) throw new HttpError(400, `${label} invalide (${allowed.join(', ')})`);
  return value;
}

function diskInfo() {
  try {
    const s = fs.statfsSync(config.dataDir);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    return null;
  }
}

const spaceOf = (row) => (row.org_id == null ? { kind: 'perso' } : { kind: 'org', id: row.org_id, name: row.org_name });

// Format d'un projet pour le panel ; live : nombre de sorties (overlays) connectées au WebSocket
function format(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    style: row.style,
    layers: layersOf(row),
    space: spaceOf(row),
    createdAt: row.created_at,
    live: clientCount(row.id),
    publicKey: row.public_key,
    controlKey: row.control_key,
    urls: Object.fromEntries(PAGES.map((p) => [p, `/o/${row.public_key}/${p}`])),
  };
}

const formatId = (id) => format(projectRow.get(id));

const configOf = (id) => json(db.prepare('SELECT config FROM events WHERE id = ?').get(id).config, {});

// Modifie le thème d'un projet (polices importées gardées) et prévient ses overlays
export function applyTheme(id, style, patch) {
  const cfg = configOf(id);
  const base = baseTheme(style);
  const current = { ...base, ...themeOverrides(cfg.theme, style) };
  cfg.theme = themeOverrides(mergeTheme(base, current, patch), style);
  db.prepare('UPDATE events SET config = ? WHERE id = ?').run(JSON.stringify(cfg), id);
  broadcast(id, 'event:update', getProject(id));
}

// Médias d'un projet (du plus récent au plus ancien) et place qu'ils occupent
function listMedia(id) {
  const files = mediaRows.all(id).map((m) => ({
    id: m.id,
    kind: m.kind,
    name: m.original_name || path.posix.basename(m.filename),
    mime: m.mime,
    size: m.size,
    createdAt: m.created_at,
    url: `/media/${m.filename}`,
  }));
  return { files, bytes: files.reduce((total, f) => total + (f.size || 0), 0) };
}

// Org dont l'utilisateur est membre, sinon 404 (existence non révélée)
export function memberOrg(user, orgId) {
  const id = Number(orgId);
  if (!Number.isSafeInteger(id) || !memberRole.get(id, user.id)) throw new HttpError(404, 'Organisation introuvable');
  return id;
}

export function listProjects(user) {
  return {
    perso: persoRows.all(user.id).map(format),
    orgs: myOrgs.all(user.id).map((o) => ({ ...o, projects: orgRows.all(o.id).map(format) })),
    disk: diskInfo(),
  };
}

export function createProject(name, { ownerUserId = null, orgId = null, type, style }) {
  const slug = `p-${crypto.randomUUID()}`;
  const id = Number(db.prepare(`
    INSERT INTO events (name, slug, owner_user_id, org_id, type, style, public_key, control_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(name, slug, ownerUserId, orgId, type, style, newKey(), newKey()).lastInsertRowid);
  ensureEventAssets(id);
  return id;
}

// Duplication des fichiers : lien physique (aucune place en plus sur le disque, suppression indépendante),
// sinon copie si le lien est impossible
function makeMediaCopier(toEvent) {
  const done = new Map();
  const sel = db.prepare('SELECT * FROM media WHERE id = ?');
  const ins = db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size) VALUES (?, ?, ?, ?, ?, ?)`);
  const copyId = (mediaId) => {
    if (!mediaId) return null;
    if (done.has(mediaId)) return done.get(mediaId);
    const m = sel.get(mediaId);
    if (!m) return null;
    const rel = path.posix.join(String(toEvent), `${crypto.randomUUID()}${path.extname(m.filename)}`);
    const src = path.join(config.mediaDir, m.filename);
    const dst = path.join(config.mediaDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    try { fs.linkSync(src, dst); } catch { fs.copyFileSync(src, dst); }
    const id = Number(ins.run(toEvent, m.kind, rel, m.original_name, m.mime, m.size).lastInsertRowid);
    done.set(mediaId, id);
    return id;
  };
  // Réglage contenant une URL /media/… (images des manches)
  const copyUrl = (url) => {
    if (typeof url !== 'string' || !url.startsWith('/media/')) return url;
    const m = db.prepare('SELECT id FROM media WHERE filename = ?').get(url.slice(7));
    const id = m && copyId(m.id);
    return id ? `/media/${db.prepare('SELECT filename FROM media WHERE id = ?').get(id).filename}` : '';
  };
  return { copyId, copyUrl };
}

function duplicate(from, toId, style, parts) {
  const fromId = from.id;
  const { copyId, copyUrl } = makeMediaCopier(toId);
  db.prepare('UPDATE events SET layers = (SELECT layers FROM events WHERE id = ?) WHERE id = ?').run(fromId, toId);

  if (parts.includes('look')) {
    // La DA seulement : le thème du style vient du style choisi pour la copie
    const theme = themeOverrides(configOf(fromId).theme, from.style);
    rewriteMediaRefs(theme, THEME_MEDIA_KEYS, copyUrl);
    db.prepare('UPDATE events SET config = ? WHERE id = ?').run(JSON.stringify({ theme }), toId);
    // Les positions réglées pour un style ne valent pas pour un autre
    if (style === from.style) {
      db.prepare('UPDATE events SET layout = (SELECT layout FROM events WHERE id = ?) WHERE id = ?').run(fromId, toId);
    }
    // Réglages des éléments (positions, styles, effets…), sans ce qui est à l'antenne
    for (const a of db.prepare('SELECT key, config, media_id FROM assets WHERE event_id = ?').all(fromId)) {
      const c = offAir(a.key, rewriteMediaRefs(json(a.config, {}), ASSET_MEDIA_KEYS, copyUrl));
      db.prepare('UPDATE assets SET config = ?, media_id = ?, visible = 0 WHERE event_id = ? AND key = ?')
        .run(JSON.stringify(c), copyId(a.media_id), toId, a.key);
    }
    for (const s of db.prepare('SELECT kind, config, media_id FROM screens WHERE event_id = ?').all(fromId)) {
      db.prepare('UPDATE screens SET config = ?, media_id = ?, countdown_to = NULL WHERE event_id = ? AND kind = ?')
        .run(s.config, copyId(s.media_id), toId, s.kind);
    }
  }
  if (parts.includes('sponsors')) {
    const ins = db.prepare('INSERT INTO sponsors (event_id, name, media_id, position, active) VALUES (?, ?, ?, ?, ?)');
    for (const s of db.prepare('SELECT * FROM sponsors WHERE event_id = ? ORDER BY position, id').all(fromId)) {
      ins.run(toId, s.name, copyId(s.media_id), s.position, s.active);
    }
  }
  if (parts.includes('lowerthirds')) {
    db.prepare(`INSERT INTO lowerthirds (event_id, kind, title, subtitle, template, data, position)
      SELECT ?, kind, title, subtitle, template, data, position FROM lowerthirds WHERE event_id = ?`).run(toId, fromId);
  }
  if (parts.includes('questions')) {
    db.prepare(`INSERT INTO quiz_questions (event_id, question, answers, correct, duo, position)
      SELECT ?, question, answers, correct, duo, position FROM quiz_questions WHERE event_id = ?`).run(toId, fromId);
  }
  if (parts.includes('teams')) {
    // Équipes reprises avec des scores à zéro
    const ins = db.prepare('INSERT INTO teams (event_id, name, short, color, media_id, points, rounds, position) VALUES (?, ?, ?, ?, ?, 0, \'[]\', ?)');
    for (const t of db.prepare('SELECT * FROM teams WHERE event_id = ? ORDER BY position, id').all(fromId)) {
      ins.run(toId, t.name, t.short, t.color, copyId(t.media_id), t.position);
    }
  }
  if (parts.includes('challenges')) {
    db.prepare(`INSERT INTO challenges (event_id, name, points, position)
      SELECT ?, name, points, position FROM challenges WHERE event_id = ? ORDER BY position, id`).run(toId, fromId);
  }
  if (parts.includes('audience')) {
    db.prepare(`INSERT INTO audience_questions (event_id, author, text, position)
      SELECT ?, author, text, position FROM audience_questions WHERE event_id = ? ORDER BY position, id`).run(toId, fromId);
  }
}

// Supprime un projet, son contenu (ON DELETE CASCADE) et ses fichiers ; ses minuteurs tombent et
// ses overlays sont prévenus puis déconnectés
// En deux temps pour un remplacement : les lignes dans la transaction, le reste une fois validée
export function deleteProjectRows(id) {
  const files = [
    ...db.prepare('SELECT filename FROM media WHERE event_id = ?').all(id).map((m) => path.join(config.mediaDir, m.filename)),
    // Sources des conversions (les tâches partent en cascade ; le worker arrête celle en cours)
    ...db.prepare('SELECT source_file FROM jobs WHERE event_id = ?').all(id).map((j) => path.join(config.dataDir, j.source_file)),
  ];
  db.prepare('DELETE FROM events WHERE id = ?').run(id);
  return files;
}

// replaced : projet remplacé par un import (version solo), ses adresses restent valables
export function cleanupProject(id, files, { replaced = false } = {}) {
  cancelAutoHide(id);
  forgetCta(id);
  forgetAnnounce(id);
  closeProject(id, { replaced });
  for (const f of files) fs.rmSync(f, { force: true });
  fs.rmSync(path.join(config.mediaDir, String(id)), { recursive: true, force: true });
}

function deleteProject(id) {
  cleanupProject(id, deleteProjectRows(id));
}

export async function projectRoutes(app) {
  const logged = { preHandler: requireUser };
  const project = { preHandler: loadProject };

  app.get('/api/projects', logged, async (req) => listProjects(req.user));

  // { name, orgId?, type?, style?, from?: id, copy?: ['look', 'sponsors', 'lowerthirds', 'questions', 'teams', 'challenges', 'audience'] }
  app.post('/api/projects', logged, async (req) => {
    // Version solo (un seul compte) : la limite compte tous les projets de la base
    if (config.edition === 'solo' && projectCount.get() > 0) {
      throw new HttpError(409, 'Version solo : un seul projet. Supprimez-le pour en créer un autre.');
    }
    const body = req.body ?? {};
    const name = cleanName(body.name);
    const orgId = body.orgId === undefined || body.orgId === null ? null : memberOrg(req.user, body.orgId);
    let from = null;
    if (body.from !== undefined && body.from !== null) {
      from = findProject(req.user, body.from).project;
      // Même espace, ou perso -> org ; jamais org -> perso ni org -> autre org
      if (from.orgId != null && from.orgId !== orgId) throw new HttpError(400, 'Duplication impossible vers cet espace');
    }
    // Une copie garde le type et le style de sa source, sauf demande contraire
    const type = choice(body.type ?? from?.type, TYPES, 'Type');
    const style = choice(body.style ?? from?.style, STYLE_KEYS, 'Style');
    const parts = Array.isArray(body.copy) ? body.copy.filter((p) => COPY_PARTS.includes(p)) : [];
    let id = null;
    try {
      db.transaction(() => {
        id = createProject(name, { ownerUserId: orgId ? null : req.user.id, orgId, type, style });
        if (from) duplicate(from, id, style, parts);
        else applyKit(id, type, name);
      })();
    } catch (err) {
      // La base est annulée : on retire aussi les fichiers déjà liés pour le nouveau projet
      if (id) fs.rmSync(path.join(config.mediaDir, String(id)), { recursive: true, force: true });
      throw err;
    }
    return formatId(id);
  });

  app.get('/api/projects/:pid', project, async (req) => formatId(req.project.id));

  app.get('/api/projects/:pid/media', project, async (req) => listMedia(req.project.id));

  // { name?, style?, theme?, layers? } ; theme: null revient au thème du style (polices de la DA comprises),
  // layers: null revient aux éléments du type
  app.patch('/api/projects/:pid', project, async (req) => {
    const { id } = req.project;
    const { name, type, style, theme, layers } = req.body ?? {};
    if (type !== undefined) throw new HttpError(400, 'Le type d\'un projet ne change pas');
    if (style !== undefined && !STYLE_KEYS.includes(style)) {
      throw new HttpError(400, `Style invalide (${STYLE_KEYS.join(', ')})`);
    }
    if (layers !== undefined && layers !== null
      && !(Array.isArray(layers) && layers.every((k) => LAYER_KEYS.includes(k)))) {
      throw new HttpError(400, `Éléments invalides (${LAYER_KEYS.join(', ')})`);
    }
    // Dédoublonnés, dans l'ordre de LAYER_KEYS
    const newLayers = layers && LAYER_KEYS.filter((k) => layers.includes(k));
    const clean = name === undefined ? undefined : cleanName(name);
    const oldStyle = req.project.style;
    const newStyle = style ?? oldStyle;
    const restyle = newStyle !== oldStyle;

    let cfg = null; // réglages à enregistrer si le thème change
    let fonts = []; // polices retirées par le retour au thème du style
    if (theme !== undefined || restyle) {
      cfg = configOf(id);
      // Un thème complet déjà enregistré est d'abord réduit à ses écarts avec l'ancien style
      let overrides = themeOverrides(cfg.theme, oldStyle);
      if (theme === null) {
        fonts = [overrides.fontUrl, overrides.fontBodyUrl];
        overrides = {};
      } else if (theme !== undefined) {
        const base = baseTheme(newStyle);
        overrides = themeOverrides(mergeTheme(base, { ...base, ...overrides }, theme), newStyle);
      }
      cfg.theme = overrides;
    }
    db.transaction(() => {
      if (clean !== undefined) db.prepare('UPDATE events SET name = ? WHERE id = ?').run(clean, id);
      if (cfg) db.prepare('UPDATE events SET config = ? WHERE id = ?').run(JSON.stringify(cfg), id);
      // Les positions réglées pour un style ne valent pas pour un autre
      if (restyle) db.prepare("UPDATE events SET style = ?, layout = '{}' WHERE id = ?").run(newStyle, id);
      if (layers !== undefined) {
        db.prepare('UPDATE events SET layers = ? WHERE id = ?').run(newLayers && JSON.stringify(newLayers), id);
      }
    })();
    // Un élément retiré qui est à l'antenne en sort (son contenu reste)
    if (layers !== undefined) {
      const kept = newLayers ?? layersOf({ type: req.project.type });
      for (const key of req.project.layers) {
        if (!kept.includes(key) && getAsset(id, key)?.visible) runAction(id, key, 'hide');
      }
    }
    fonts.forEach(deleteFontIfUnused); // après l'enregistrement : les réglages ne les citent plus
    // Overlays du projet : nom et thème appliqués tout de suite
    const event = getProject(id);
    broadcast(id, 'event:update', event);
    return { ...formatId(id), theme: event.theme };
  });

  app.delete('/api/projects/:pid', project, async (req) => {
    if (!canDeleteProject(req.user, req.project, req.projectRole)) {
      throw new HttpError(403, 'Suppression réservée au propriétaire ou aux admins de l\'organisation');
    }
    deleteProject(req.project.id);
    return { ok: true };
  });

  // Perso -> org, définitif ; clés, médias et contenus inchangés
  app.post('/api/projects/:pid/transfer', project, async (req) => {
    refuseInSolo();
    const { id, orgId: current } = req.project;
    if (current != null) throw new HttpError(400, 'Un projet d\'organisation ne peut pas être transféré');
    const orgId = memberOrg(req.user, req.body?.orgId);
    db.prepare('UPDATE events SET org_id = ?, owner_user_id = NULL WHERE id = ? AND org_id IS NULL').run(orgId, id);
    return formatId(id);
  });

  app.post('/api/projects/:pid/control-key', project, async (req) => {
    db.prepare('UPDATE events SET control_key = ? WHERE id = ?').run(newKey(), req.project.id);
    // Les téléphones ouverts avec l'ancienne clé ne doivent plus suivre le projet
    closePilots(req.project.id);
    return formatId(req.project.id);
  });

  // ---------- Administrateur du serveur : liste et suppression, sans accès au contenu ----------

  app.get('/api/admin/projects', { preHandler: requireServerAdmin }, async () => {
    const media = new Map(db.prepare('SELECT event_id, COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM media GROUP BY event_id')
      .all().map((r) => [r.event_id, r]));
    return db.prepare(`
      SELECT e.id, e.name, e.org_id, o.name AS org_name, u.username
      FROM events e LEFT JOIN orgs o ON o.id = e.org_id LEFT JOIN users u ON u.id = e.owner_user_id
      ORDER BY e.created_at DESC, e.id DESC`).all()
      .map((r) => ({
        id: r.id,
        name: r.name,
        space: spaceOf(r),
        ...(r.org_id == null ? { ownerUsername: r.username } : {}),
        bytes: media.get(r.id)?.bytes || 0,
        files: media.get(r.id)?.n || 0,
      }));
  });

  app.delete('/api/admin/projects/:id', { preHandler: requireServerAdmin }, async (req) => {
    const raw = String(req.params.id);
    const row = /^\d{1,15}$/.test(raw) ? projectRow.get(Number(raw)) : undefined;
    if (!row) throw new HttpError(404, 'Projet introuvable');
    deleteProject(row.id);
    return { ok: true };
  });
}
