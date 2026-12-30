// État courant lu en base : le serveur est la seule source de vérité
import { db, ASSET_DEFAULTS, SCREEN_DEFAULTS } from './db/index.js';
import { baseTheme } from './kits.js';

const json = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const mediaUrl = (filename) => (filename ? `/media/${filename}` : null);

// ---------- Projet ----------

const projectSql = db.prepare('SELECT id, name, slug, config, type, style, layout FROM events WHERE id = ?');
const projectByKeySql = db.prepare('SELECT id FROM events WHERE public_key = ?').pluck();

// Projet (nom, thème, exemples chargés, type, style, positions) ; null s'il n'existe pas
export function getProject(id) {
  const e = projectSql.get(id);
  if (!e) return null;
  const cfg = json(e.config, {});
  return {
    id: e.id, name: e.name, slug: e.slug, theme: { ...baseTheme(e.style), ...cfg.theme }, demo: !!cfg.demo,
    type: e.type, style: e.style, layout: json(e.layout, {}),
  };
}

// Identifiant du projet d'une clé publique (overlays) ; null si inconnue
export function projectIdByPublicKey(key) {
  if (typeof key !== 'string' || !key) return null;
  return projectByKeySql.get(key) ?? null;
}

// ---------- Assets ----------

const ASSET_SQL = `
  SELECT a.key, a.kind, a.visible, a.config, m.filename
  FROM assets a LEFT JOIN media m ON m.id = a.media_id
  WHERE a.event_id = ?`;

function formatAsset(row) {
  return {
    key: row.key,
    kind: row.kind,
    visible: !!row.visible,
    url: mediaUrl(row.filename),
    config: { ...(ASSET_DEFAULTS[row.key] || {}), ...json(row.config, {}) },
  };
}

export function getAsset(eventId, key) {
  const row = db.prepare(`${ASSET_SQL} AND a.key = ?`).get(eventId, key);
  return row ? formatAsset(row) : null;
}

export function listAssets(eventId) {
  const out = {};
  for (const r of db.prepare(ASSET_SQL).all(eventId)) out[r.key] = formatAsset(r);
  return out;
}

export function saveAssetConfig(eventId, key, cfg, visible) {
  if (visible === undefined) {
    db.prepare('UPDATE assets SET config = ? WHERE event_id = ? AND key = ?').run(JSON.stringify(cfg), eventId, key);
  } else {
    db.prepare('UPDATE assets SET config = ?, visible = ? WHERE event_id = ? AND key = ?')
      .run(JSON.stringify(cfg), visible ? 1 : 0, eventId, key);
  }
  return getAsset(eventId, key);
}

// ---------- Partenaires ----------

export function listSponsors(eventId) {
  return db.prepare(`
    SELECT s.id, s.name, s.active, m.filename
    FROM sponsors s LEFT JOIN media m ON m.id = s.media_id
    WHERE s.event_id = ? ORDER BY s.position, s.id`).all(eventId)
    .map((r) => ({ id: r.id, name: r.name, active: !!r.active, url: mediaUrl(r.filename) }));
}

// ---------- Lower thirds ----------

function formatLowerthird(r) {
  const data = json(r.data, {});
  return {
    id: r.id,
    kind: r.kind,
    template: r.template,
    title: r.title,
    subtitle: r.subtitle ?? '',
    ...data,
    social: data.socialHandle ? `@${data.socialHandle.replace(/^@/, '')}` : '',
  };
}

export function listLowerthirds(eventId) {
  return db.prepare('SELECT * FROM lowerthirds WHERE event_id = ? ORDER BY position, id')
    .all(eventId).map(formatLowerthird);
}

export function getLowerthird(eventId, id) {
  const r = db.prepare('SELECT * FROM lowerthirds WHERE event_id = ? AND id = ?').get(eventId, id);
  return r ? formatLowerthird(r) : null;
}

export function onAirLowerthird(eventId) {
  const lower = getAsset(eventId, 'lower');
  if (!lower?.visible || !lower.config.current) return null;
  return getLowerthird(eventId, lower.config.current);
}

// ---------- Écrans intro / pause / fin ----------

export function listScreens(eventId) {
  const out = {};
  const rows = db.prepare(`
    SELECT s.kind, s.config, s.countdown_to, m.filename, m.kind AS media_kind
    FROM screens s LEFT JOIN media m ON m.id = s.media_id
    WHERE s.event_id = ?`).all(eventId);
  for (const r of rows) {
    out[r.kind] = {
      kind: r.kind,
      ...SCREEN_DEFAULTS[r.kind],
      ...json(r.config, {}),
      countdownTo: r.countdown_to || null,
      background: mediaUrl(r.filename),
      backgroundType: r.filename ? (r.media_kind === 'video' ? 'video' : 'image') : null,
    };
  }
  return out;
}

// ---------- Quiz ----------

function formatQuestion(r) {
  return { id: r.id, question: r.question, answers: json(r.answers, []), correct: r.correct, duo: r.duo };
}

export function listQuestions(eventId) {
  return db.prepare('SELECT * FROM quiz_questions WHERE event_id = ? ORDER BY position, id')
    .all(eventId).map(formatQuestion);
}

export function getQuestion(eventId, id) {
  const r = db.prepare('SELECT * FROM quiz_questions WHERE event_id = ? AND id = ?').get(eventId, id);
  return r ? formatQuestion(r) : null;
}

// Ce que l'écran affiche : la bonne réponse n'est envoyée qu'à la révélation
export function quizLive(eventId) {
  const quiz = getAsset(eventId, 'quiz');
  const q = quiz.config.current ? getQuestion(eventId, quiz.config.current) : null;
  if (!q) return { visible: false, mode: 'cash', reveal: false, question: null };
  const { mode, reveal } = quiz.config;
  let shown = [];
  if (mode === 'carre') shown = q.answers.map((_, i) => i);
  else if (mode === 'cash' && reveal) shown = [q.correct];
  else if (mode === 'duo') shown = [q.correct, q.duo].filter((i) => i < q.answers.length).sort((a, b) => a - b);
  const letters = 'ABCD';
  return {
    visible: quiz.visible,
    mode,
    reveal,
    question: {
      id: q.id,
      text: q.question,
      answers: shown.map((i, n) => ({
        letter: letters[n],
        text: q.answers[i],
        ...(reveal ? { correct: i === q.correct } : {}),
      })),
    },
  };
}

// ---------- Équipes ----------

export function listTeams(eventId) {
  return db.prepare(`
    SELECT t.id, t.name, t.short, t.color, t.points, t.rounds, m.filename
    FROM teams t LEFT JOIN media m ON m.id = t.media_id
    WHERE t.event_id = ? ORDER BY t.position, t.id`).all(eventId)
    .map((r) => ({
      id: r.id, name: r.name, short: r.short, color: r.color,
      points: r.points, rounds: json(r.rounds, []), logo: mediaUrl(r.filename),
    }));
}

// ---------- Épreuves (Jeux IRL) ----------

// « number » : rang dans l'ordre (1, 2, 3…), affiché sur le carton et l'annonce
export function listChallenges(eventId) {
  return db.prepare('SELECT id, name, points FROM challenges WHERE event_id = ? ORDER BY position, id')
    .all(eventId).map((r, i) => ({ ...r, number: i + 1 }));
}

export function listAudience(eventId) {
  return db.prepare('SELECT id, author, text FROM audience_questions WHERE event_id = ? ORDER BY position, id').all(eventId);
}

// ---------- Messages du chat (plus récent d'abord) ----------

export function listChat(eventId) {
  return db.prepare(`SELECT id, platform, author, text, received_at AS receivedAt
    FROM chat_messages WHERE event_id = ? ORDER BY id DESC`).all(eventId);
}

// ---------- Conversions vidéo (panel seulement : absentes de l'état public) ----------

const JOB_SQL = `SELECT id, profile, loop, status, progress, error, source_name AS sourceName,
  result_media_id AS resultMediaId, created_at AS createdAt, updated_at AS updatedAt FROM jobs WHERE event_id = ?`;
const formatJob = (r) => ({ ...r, loop: !!r.loop });

export function listJobs(eventId) {
  return db.prepare(`${JOB_SQL} ORDER BY id`).all(eventId).map(formatJob);
}

export function getJob(eventId, id) {
  const r = db.prepare(`${JOB_SQL} AND id = ?`).get(eventId, id);
  return r ? formatJob(r) : null;
}

// ---------- État complet ----------

// État PUBLIC d'un projet (WebSocket /ws?p=… et GET /api/state/:publicKey, sans authentification) :
// jamais la liste des questions du quiz (bonnes réponses) ; le panel la lit à part sur
// GET /api/projects/:pid/quiz/questions (authentifié).
export function fullState(projectId) {
  const event = getProject(projectId);
  return {
    serverTime: Date.now(),
    event,
    assets: listAssets(event.id),
    sponsors: listSponsors(event.id),
    lowerthirds: listLowerthirds(event.id),
    lowerthird: onAirLowerthird(event.id),
    screens: listScreens(event.id),
    quiz: quizLive(event.id),
    teams: listTeams(event.id),
    challenges: listChallenges(event.id),
    audience: listAudience(event.id),
    chat: listChat(event.id),
  };
}
