// Projet <-> contenu d'un fichier .ohub. projet.json ne contient ni identifiant de base, ni propriétaire,
// ni org, ni compte ; les médias y sont désignés par leur nom dans medias/.
// Exporté : events (thème, positions, exemples, clés sur demande) et media, assets, screens, sponsors,
// lowerthirds, quiz_questions, teams, challenges, audience_questions. outputs est propre au serveur.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  db, ASSET_DEFAULTS, ASSET_ENUMS, ASSET_READONLY, ASSET_LIMITS, ASSET_TEXT_LIMITS,
  SCREEN_DEFAULTS, SCREEN_ENUMS, SCREEN_KINDS,
} from '../db/index.js';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { LAYER_KEYS, POSITION_KEYS, STYLE_KEYS, baseTheme, themeOverrides } from '../kits.js';
import { MAX_FONT_BYTES, readHead, sniffFont, sniffType, svgIsUnsafe } from '../media.js';
import { cleanPosition, mergeSettings, mergeTheme } from '../validate.js';
import {
  ASSET_MEDIA_KEYS, THEME_MEDIA_KEYS, TYPES, cleanName, cleanupProject, createProject, deleteProjectRows,
  offAir, rewriteMediaRefs,
} from '../routes/projects.js';
import { clean as cleanLowerthird } from '../routes/lowerthirds.js';
import { MAX_ROUNDS, fields as teamFields } from '../routes/teams.js';
import { fields as challengeFields } from '../routes/challenges.js';
import { fields as audienceFields } from '../routes/audience.js';

export const OHUB_FORMAT = 1;
const APP_VERSION = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

const INVALID = 'Fichier .ohub invalide';
const KEY_RE = /^[A-Za-z0-9_-]{24}$/;
// Très au-delà d'un vrai projet : un projet.json forgé ne doit pas bloquer le serveur (donc le direct)
const MAX_ITEMS = 10000;

const json = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const rowsOf = (table, eventId) => db.prepare(`SELECT * FROM ${table} WHERE event_id = ? ORDER BY position, id`).all(eventId);

// ---------- Export ----------

// Contenu à passer à writeOhub : { manifest, project, medias: [{ name, path }] }, plus missing : noms
// d'origine des médias dont le fichier a disparu du disque (non exportés, à signaler à l'utilisateur)
export function serializeProject(eventId, { withKeys = false } = {}) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!event) throw new HttpError(404, 'Projet introuvable');

  // Toute la médiathèque part (l'archivage supprime le projet), une fois par fichier
  const medias = new Map(); // id -> { name, path, originalName }
  const missing = [];
  for (const m of db.prepare('SELECT * FROM media WHERE event_id = ? ORDER BY id').all(event.id)) {
    const file = path.join(config.mediaDir, m.filename);
    const name = path.posix.basename(m.filename);
    if (fs.existsSync(file)) medias.set(m.id, { name, path: file, originalName: m.original_name });
    else missing.push(m.original_name || name);
  }
  const byFile = db.prepare('SELECT id FROM media WHERE filename = ? AND event_id = ?').pluck();
  const ref = (mediaId) => medias.get(mediaId)?.name ?? null; // absent : référence vide
  const urlRef = (url) => {
    const name = typeof url === 'string' && url.startsWith('/media/') ? ref(byFile.get(url.slice(7), event.id)) : null;
    return name ? `medias/${name}` : '';
  };

  const cfg = json(event.config, {});
  const sponsors = rowsOf('sponsors', event.id);
  const lowerthirds = rowsOf('lowerthirds', event.id);
  const questions = rowsOf('quiz_questions', event.id);
  const teams = rowsOf('teams', event.id);

  const project = {
    theme: rewriteMediaRefs(themeOverrides(cfg.theme, event.style), THEME_MEDIA_KEYS, urlRef),
    layout: json(event.layout, {}),
    ...(event.layers != null ? { layers: json(event.layers, []) } : {}), // absent : ceux du type
    ...(withKeys ? { publicKey: event.public_key, controlKey: event.control_key } : {}),
    assets: db.prepare('SELECT key, config, media_id FROM assets WHERE event_id = ? ORDER BY key').all(event.id)
      .map((a) => ({
        key: a.key,
        config: offAir(a.key, rewriteMediaRefs(json(a.config, {}), ASSET_MEDIA_KEYS, urlRef)),
        media: ref(a.media_id),
      })),
    screens: db.prepare('SELECT kind, config, media_id FROM screens WHERE event_id = ? ORDER BY kind').all(event.id)
      .map((s) => ({ kind: s.kind, config: json(s.config, {}), media: ref(s.media_id) })),
    sponsors: sponsors.map((s) => ({ name: s.name, media: ref(s.media_id), active: !!s.active })),
    lowerthirds: lowerthirds.map((l) => ({
      kind: l.kind, title: l.title, subtitle: l.subtitle ?? '', template: l.template, data: json(l.data, {}),
    })),
    questions: questions.map((q) => ({ question: q.question, answers: json(q.answers, []), correct: q.correct, duo: q.duo })),
    teams: teams.map((t) => ({
      name: t.name, short: t.short, color: t.color, media: ref(t.media_id), points: t.points, rounds: json(t.rounds, []),
    })),
    challenges: rowsOf('challenges', event.id).map((c) => ({ name: c.name, points: c.points })),
    audience: rowsOf('audience_questions', event.id).map((a) => ({ author: a.author, text: a.text })),
  };

  // Exemples chargés : les identifiants deviennent des rangs dans les listes ci-dessus
  if (cfg.demo) {
    const ranks = (rows, ids) => rows.flatMap((r, i) => (ids?.includes(r.id) ? [i] : []));
    const names = (ids) => ids.map((id) => medias.get(id)?.name).filter(Boolean);
    project.demo = {
      sponsors: ranks(sponsors, cfg.demo.sponsors),
      lowerthirds: ranks(lowerthirds, cfg.demo.lowerthirds),
      questions: ranks(questions, cfg.demo.questions),
      teams: ranks(teams, cfg.demo.teams),
      media: names(cfg.demo.media ?? []),
      logo: names([cfg.demo.logo])[0] ?? null,
    };
  }
  project.medias = Object.fromEntries([...medias.values()].map((m) => [m.name, { originalName: m.originalName }]));

  return {
    manifest: {
      format: OHUB_FORMAT,
      app: APP_VERSION,
      createdAt: new Date().toISOString(),
      project: { name: event.name, type: event.type, style: event.style },
    },
    project,
    medias: [...medias.values()].map(({ name, path: file }) => ({ name, path: file })),
    missing,
  };
}

// ---------- Validation d'une archive ----------

function checkFormat(manifest) {
  const format = manifest?.format;
  if (!Number.isInteger(format) || format < 1) throw new HttpError(400, INVALID);
  if (format > OHUB_FORMAT) {
    throw new HttpError(400, 'Archive d\'une version plus récente d\'OverlayHub : mettez à jour le serveur d\'abord');
  }
}

function need(condition) {
  if (!condition) throw new HttpError(400, INVALID);
}
const object = (v) => { need(v && typeof v === 'object' && !Array.isArray(v)); return v; };
const list = (v) => { need(v === undefined || (Array.isArray(v) && v.length <= MAX_ITEMS)); return (v ?? []).map(object); };

// Contrôle projet.json sans rien écrire ; renvoie les valeurs nettoyées et l'emploi de chaque média
function validate({ manifest, project, medias }) {
  const meta = object(manifest.project);
  const name = cleanName(meta.name);
  const { type, style } = meta;
  need(TYPES.includes(type) && STYLE_KEYS.includes(style));

  const uses = new Map(); // nom du média -> genres acceptés par chacun de ses emplacements
  const use = (media, ...kinds) => {
    if (media === null || media === undefined) return null;
    need(typeof media === 'string' && medias.has(media));
    uses.set(media, [...(uses.get(media) ?? []), kinds]);
    return media;
  };
  // Référence « medias/<nom> » dans un réglage, ou vide
  const useUrl = (value, kind) => {
    if (value === undefined || value === '') return '';
    need(typeof value === 'string' && value.startsWith('medias/'));
    return use(value.slice(7), kind);
  };

  const theme = object(project.theme ?? {});
  const base = baseTheme(style);
  const cleanTheme = themeOverrides(mergeTheme(base, base, theme), style);
  for (const k of THEME_MEDIA_KEYS) {
    const media = useUrl(theme[k], 'font');
    if (media) cleanTheme[k] = media;
  }

  const layout = Object.fromEntries(Object.entries(object(project.layout ?? {})).map(([key, position]) => {
    need(POSITION_KEYS.includes(key));
    return [key, cleanPosition(position)];
  }));

  // Absents : ceux du type ; clé inconnue (serveur plus récent au même format) : ignorée
  need(project.layers == null || Array.isArray(project.layers));
  const layers = project.layers ? LAYER_KEYS.filter((k) => project.layers.includes(k)) : null;

  // Élément inconnu (serveur plus ancien au même format) : ignoré
  const assets = list(project.assets).filter((a) => Object.hasOwn(ASSET_DEFAULTS, a.key)).map((a) => {
    const defaults = ASSET_DEFAULTS[a.key];
    const settings = object(a.config);
    // Les clés en lecture seule restent à leur valeur par défaut : rien à l'antenne
    const cfg = mergeSettings(defaults, defaults, settings, { enums: ASSET_ENUMS[a.key], readonly: ASSET_READONLY[a.key] });
    for (const [k, [min, max]] of Object.entries(ASSET_LIMITS[a.key] || {})) cfg[k] = Math.round(Math.min(max, Math.max(min, cfg[k])));
    for (const [k, max] of Object.entries(ASSET_TEXT_LIMITS[a.key] || {})) cfg[k] = cfg[k].slice(0, max);
    // Le mode du quiz se change par une action, mais c'est un réglage à conserver
    if (a.key === 'quiz' && ['cash', 'duo', 'carre'].includes(settings.mode)) cfg.mode = settings.mode;
    const images = {};
    for (const k of ASSET_MEDIA_KEYS) if (k in defaults) images[k] = useUrl(settings[k], 'image');
    return { key: a.key, config: cfg, images, media: use(a.media, 'image') };
  });

  const screens = list(project.screens).map((s) => {
    need(SCREEN_KINDS.includes(s.kind));
    // Seuls les réglages présents sont enregistrés, comme à la saisie
    const cfg = mergeSettings(SCREEN_DEFAULTS[s.kind], {}, object(s.config), { maxText: 300, enums: SCREEN_ENUMS });
    return { kind: s.kind, config: cfg, media: use(s.media, 'image', 'video') };
  });

  const sponsors = list(project.sponsors).map((s) => {
    need(typeof s.name === 'string' && typeof s.active === 'boolean');
    // L'envoi a pu enregistrer un nom vide : ne pas rendre l'archive non restaurable pour autant
    return { name: s.name.trim().slice(0, 80) || 'Partenaire', active: s.active ? 1 : 0, media: use(s.media, 'image') };
  });

  const lowerthirds = list(project.lowerthirds).map((l) => {
    need(l.kind === 'text' || l.kind === 'person');
    const out = cleanLowerthird({ ...object(l.data ?? {}), kind: l.kind, title: l.title, subtitle: l.subtitle, template: l.template });
    need(out.title);
    return out;
  });

  const questions = list(project.questions).map((q) => {
    const text = (v, max) => { need(typeof v === 'string' && v.trim()); return v.slice(0, max); };
    need(Array.isArray(q.answers) && q.answers.length >= 2 && q.answers.length <= 4);
    const index = (v) => { need(Number.isInteger(v) && v >= 0 && v < q.answers.length); return v; };
    return {
      question: text(q.question, 300),
      answers: JSON.stringify(q.answers.map((a) => text(a, 120))),
      correct: index(q.correct),
      duo: index(q.duo),
    };
  });

  const teams = list(project.teams).map((t) => {
    const f = teamFields(t);
    need(f.name && f.color && f.points !== undefined && f.short !== undefined);
    need(Array.isArray(t.rounds) && t.rounds.length <= MAX_ROUNDS && t.rounds.every((r) => r === 'win' || r === 'lose'));
    return { ...f, rounds: JSON.stringify(t.rounds), media: use(t.media, 'image') };
  });

  const challenges = list(project.challenges).map((c) => {
    const f = challengeFields(c);
    need(f.name && f.points !== undefined);
    return f;
  });

  const audience = list(project.audience).map((a) => {
    const f = audienceFields(a);
    need(f.text);
    return { author: f.author ?? '', text: f.text };
  });

  let demo = null;
  if (project.demo !== undefined) {
    const d = object(project.demo);
    const array = (v) => { need(Array.isArray(v) && v.length <= MAX_ITEMS); return v; };
    const ranks = (v) => { need(array(v).every((r) => Number.isInteger(r) && r >= 0)); return v; };
    demo = {
      sponsors: ranks(d.sponsors), lowerthirds: ranks(d.lowerthirds), questions: ranks(d.questions), teams: ranks(d.teams),
      media: array(d.media), logo: d.logo,
    };
  }

  const originals = object(project.medias ?? {});
  const originalName = (media) => {
    const value = Object.hasOwn(originals, media) ? originals[media]?.originalName : null;
    return typeof value === 'string' ? value.slice(0, 255) : null;
  };

  const { publicKey, controlKey } = project;
  for (const key of [publicKey, controlKey]) need(key === undefined || (typeof key === 'string' && KEY_RE.test(key)));
  need(publicKey === undefined || publicKey !== controlKey);

  return {
    name, type, style, theme: cleanTheme, layout, layers, assets, screens, sponsors, lowerthirds, questions, teams,
    challenges, audience, demo, uses, originalName, keys: { publicKey, controlKey },
  };
}

// Extrait tous les médias dans dir et contrôle leur contenu comme à la médiathèque ; renvoie nom -> fichier.
// keep : false pour un simple contrôle (chaque fichier est supprimé aussitôt : un seul média de place en plus)
async function extractMedias(medias, data, dir, limitSizes, { keep = true } = {}) {
  const files = new Map();
  // Plafonds de la médiathèque : pour un fichier téléversé seulement (limitSizes)
  const checkSize = (name, size, limit) => {
    if (limitSizes && size > limit) throw new HttpError(413, `Fichier .ohub : média trop lourd (${name})`);
  };
  for (const [name, media] of medias) {
    // Avant extraction (type inconnu) : le plus grand des plafonds
    checkSize(name, media.size, Math.max(config.maxVideoBytes, config.maxUploadBytes, MAX_FONT_BYTES));
    const tmp = path.join(dir, String(files.size));
    await media.extractTo(tmp);
    const head = readHead(tmp);
    const type = sniffFont(head) ?? sniffType(head);
    // Avant toute lecture complète : un SVG énorme une fois décompressé bloquerait Node
    if (type) checkSize(name, media.size, type.kind === 'video' ? config.maxVideoBytes : type.kind === 'font' ? MAX_FONT_BYTES : config.maxUploadBytes);
    const refused = !type
      || (type.ext === '.svg' && svgIsUnsafe(fs.readFileSync(tmp, 'utf8')))
      || !(data.uses.get(name) ?? []).every((kinds) => kinds.includes(type.kind));
    if (refused) throw new HttpError(400, `Fichier .ohub : média au format non accepté (${name})`);
    files.set(name,{ tmp, ...type, size: fs.statSync(tmp).size });
    if (!keep) fs.rmSync(tmp);
  }
  return files;
}

// Mêmes contrôles que createFromOhub (mêmes erreurs), sans rien écrire en base ni dans les médias : sert à
// vérifier qu'une archive sera restaurable avant de retirer son projet
export async function validateOhub(parsed, { limitSizes = true } = {}) {
  checkFormat(parsed.manifest);
  const data = validate(parsed);
  // Préfixe import- : le ménage (store.js) ramasse ce dossier s'il reste après une coupure
  const dir = path.join(config.dataDir, `import-${crypto.randomUUID()}`);
  fs.mkdirSync(dir);
  try {
    await extractMedias(parsed.medias, data, dir, limitSizes, { keep: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---------- Recréation ----------

const keyTaken = db.prepare('SELECT 1 FROM events WHERE (public_key = ? OR control_key = ?) AND id != ?');

// Contenu du nouveau projet (dans la transaction) ; renvoie, par nom de média, son id et ses fichiers
function insertContent(id, data, files) {
  const ins = db.prepare('INSERT INTO media (event_id, kind, filename, original_name, mime, size) VALUES (?, ?, ?, ?, ?, ?)');
  const media = new Map();
  for (const [name, f] of files) {
    const rel = path.posix.join(String(id), `${crypto.randomUUID()}${f.ext}`);
    const rowId = Number(ins.run(id, f.kind, rel, data.originalName(name), f.mime, f.size).lastInsertRowid);
    media.set(name, { id: rowId, url: `/media/${rel}`, tmp: f.tmp, file: path.posix.basename(rel) });
  }
  const mediaId = (name) => (name ? media.get(name).id : null);
  const url = (name) => (name ? media.get(name).url : '');

  const updAsset = db.prepare('UPDATE assets SET config = ?, media_id = ? WHERE event_id = ? AND key = ?');
  for (const a of data.assets) {
    const images = Object.fromEntries(Object.entries(a.images).map(([k, name]) => [k, url(name)]));
    updAsset.run(JSON.stringify({ ...a.config, ...images }), mediaId(a.media), id, a.key);
  }
  const updScreen = db.prepare('UPDATE screens SET config = ?, media_id = ? WHERE event_id = ? AND kind = ?');
  for (const s of data.screens) {
    updScreen.run(JSON.stringify(s.config), mediaId(s.media), id, s.kind);
  }

  // Une liste : position = rang ; renvoie les identifiants créés
  const statements = new Map();
  const insertAll = (table, rows) => rows.map((row, position) => {
    const columns = ['event_id', 'position', ...Object.keys(row)];
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql));
    return Number(statements.get(sql).run(id, position, ...Object.values(row)).lastInsertRowid);
  });
  const withMedia = (rows) => rows.map(({ media: name, ...row }) => ({ ...row, media_id: mediaId(name) }));
  const ids = {
    sponsors: insertAll('sponsors', withMedia(data.sponsors)),
    lowerthirds: insertAll('lowerthirds', data.lowerthirds.map((l) => ({ subtitle: '', template: 'default', ...l }))),
    questions: insertAll('quiz_questions', data.questions),
    teams: insertAll('teams', withMedia(data.teams)),
  };
  insertAll('challenges', data.challenges);
  insertAll('audience_questions', data.audience);

  const theme = rewriteMediaRefs({ ...data.theme }, THEME_MEDIA_KEYS, url);
  const cfg = { theme };
  if (data.demo) {
    const pick = (key) => data.demo[key].map((rank) => ids[key][rank]).filter(Boolean);
    cfg.demo = {
      sponsors: pick('sponsors'), lowerthirds: pick('lowerthirds'), questions: pick('questions'), teams: pick('teams'),
      media: data.demo.media.filter((name) => media.has(name)).map(mediaId),
      logo: media.has(data.demo.logo) ? mediaId(data.demo.logo) : null,
    };
  }
  db.prepare('UPDATE events SET config = ?, layout = ?, layers = ? WHERE id = ?')
    .run(JSON.stringify(cfg), JSON.stringify(data.layout), data.layers && JSON.stringify(data.layers), id);
  return media;
}

// Recrée un projet depuis le résultat de readOhub. Les droits (et la limite de la version solo) sont à
// vérifier par l'appelant. keys : 'keep-if-free' | 'new' | { publicKey, controlKey } ; replaceId : projet
// remplacé, dont les clés sont gardées (keys est alors ignoré). limitSizes : false pour un fichier que le
// serveur a lui-même conservé. check : appelé en tête de transaction, lève une erreur pour tout annuler.
// Renvoie { id, keysChanged } ; en cas d'échec rien ne reste.
export async function createFromOhub(parsed, {
  ownerUserId = null, orgId = null, keys = 'new', replaceId = null, limitSizes = true, check = () => {},
} = {}) {
  checkFormat(parsed.manifest);
  const data = validate(parsed);

  // mkdirSync et non mkdtempSync (0700) : ce dossier devient media/<id>/, que Nginx (autre utilisateur)
  // doit lire ; mêmes droits que lors d'un envoi
  const dir = path.join(config.dataDir, `import-${crypto.randomUUID()}`);
  fs.mkdirSync(dir);
  let id = null;
  let target = null;
  try {
    const files = await extractMedias(parsed.medias, data, dir, limitSizes);
    let replaced = null;
    let keysChanged = false;
    db.transaction(() => {
      check();
      let old = null;
      if (replaceId !== null) {
        old = db.prepare('SELECT public_key AS publicKey, control_key AS controlKey FROM events WHERE id = ?').get(replaceId);
        if (!old) throw new HttpError(404, 'Projet introuvable');
      }
      // Créé avant de supprimer l'ancien : son identifiant (donc son dossier) n'est pas réutilisé
      id = createProject(data.name, { ownerUserId: orgId ? null : ownerUserId, orgId, type: data.type, style: data.style });
      if (old) replaced = deleteProjectRows(replaceId);

      // Clés voulues ; absentes ou déjà prises : celles que createProject vient de tirer restent
      const wanted = old ?? (keys === 'new' ? {} : keys === 'keep-if-free' ? data.keys : keys);
      for (const [column, key] of [['public_key', wanted.publicKey], ['control_key', wanted.controlKey]]) {
        if (key && !keyTaken.get(key, key, id)) db.prepare(`UPDATE events SET ${column} = ? WHERE id = ?`).run(key, id);
        else keysChanged = true;
      }

      const media = insertContent(id, data, files);

      // En dernier : les fichiers prennent leur nom définitif, puis le dossier sa place
      for (const m of media.values()) fs.renameSync(m.tmp, path.join(dir, m.file));
      target = path.join(config.mediaDir, String(id));
      fs.rmSync(target, { recursive: true, force: true }); // reste orphelin éventuel : l'identifiant est neuf
      fs.renameSync(dir, target);
    })();
    target = null; // validé : quoi qu'il arrive ensuite, le nouveau projet et ses médias restent
    if (replaced) {
      try {
        cleanupProject(replaceId, replaced, { replaced: true });
      } catch (err) {
        console.error(`Import : ménage de l'ancien projet ${replaceId} incomplet (${err.code ?? err.message})`);
      }
    }
    return { id, keysChanged };
  } catch (err) {
    if (target) fs.rmSync(target, { recursive: true, force: true });
    throw err;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
