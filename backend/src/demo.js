// Exemples pour se projeter : logo, partenaires, lower thirds, questions, équipes (images SVG générées)
// Ajoutés au projet sans rien afficher ; les ids sont gardés dans events.config.demo pour les retirer.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db/index.js';
import { config } from './config.js';
import { deleteMediaIfUnused, HttpError } from './media.js';
import { buildQuestion } from './routes/quiz.js';

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Cartouche coloré avec un texte (logo d'exemple)
function badge(text, color, { w = 360, h = 120, radius = 18 } = {}) {
  const size = Math.min(54, Math.floor((w * 1.6) / Math.max(text.length, 4)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">`
    + `<rect width="${w}" height="${h}" rx="${radius}" fill="${color}"/>`
    + `<text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${size}" fill="#fff">${esc(text)}</text></svg>`;
}

function saveSvg(eventId, svg, name) {
  const rel = path.posix.join(String(eventId), `${crypto.randomUUID()}.svg`);
  const abs = path.join(config.mediaDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, svg);
  return Number(db.prepare(`INSERT INTO media (event_id, kind, filename, original_name, mime, size)
    VALUES (?, 'image', ?, ?, 'image/svg+xml', ?)`).run(eventId, rel, name, Buffer.byteLength(svg)).lastInsertRowid);
}

const SPONSORS = [['Partenaire 1', '#8b4513'], ['Partenaire 2', '#0077b6'], ['Partenaire 3', '#d62828'], ['Partenaire 4', '#2a9d8f']];
const PEOPLE = [
  { firstName: 'Jean', lastName: 'Dupont', pseudo: 'JD', role: 'Animateur', socialNetwork: 'twitch', socialHandle: 'jeandupont' },
  { firstName: 'Marie', lastName: 'Hoarau', pseudo: '', role: 'Invitée', socialNetwork: 'instagram', socialHandle: 'marie.hoarau' },
  { firstName: '', lastName: '', pseudo: 'Zed', role: 'Joueur', socialNetwork: 'youtube', socialHandle: 'zedgaming' },
];
const TEXTS = [['Bienvenue !', 'Le direct commence'], ['Pause de 10 minutes', 'On revient très vite']];
const QUESTIONS = [
  { question: 'Quelle est la capitale de La Réunion ?', correct: 'Saint-Denis', wrong: ['Saint-Pierre', 'Le Port', 'Saint-Paul'] },
  { question: 'Le Piton de la Fournaise est un volcan actif ?', correct: 'Oui', wrong: ['Non'] },
  { question: 'Combien de joueurs dans une équipe de handball sur le terrain ?', correct: '7', wrong: ['6', '5', '11'] },
];
const TEAMS = [
  { name: 'Équipe Rouge', short: 'ROU', color: '#e5484d', points: 2, rounds: ['win', 'lose', 'win'] },
  { name: 'Équipe Bleue', short: 'BLE', color: '#3b82f6', points: 1, rounds: ['lose', 'win', 'lose'] },
];

function eventConfig(eventId) {
  return JSON.parse(db.prepare('SELECT config FROM events WHERE id = ?').get(eventId).config || '{}');
}
function saveEventConfig(eventId, cfg) {
  db.prepare('UPDATE events SET config = ? WHERE id = ?').run(JSON.stringify(cfg), eventId);
}
const nextPos = (table, eventId) => db.prepare(`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM ${table} WHERE event_id = ?`).get(eventId).p;

export const loadDemo = db.transaction((eventId) => {
  const cfg = eventConfig(eventId);
  if (cfg.demo) throw new HttpError(409, 'Exemples déjà chargés');
  const demo = { media: [], sponsors: [], lowerthirds: [], questions: [], teams: [], logo: null };

  // Logo d'exemple seulement s'il n'y en a pas déjà un
  const logo = db.prepare("SELECT id, media_id FROM assets WHERE event_id = ? AND key = 'logo'").get(eventId);
  if (logo && !logo.media_id) {
    const m = saveSvg(eventId, badge('VOTRE LOGO', '#6d28d9', { w: 420 }), 'exemple-logo.svg');
    db.prepare('UPDATE assets SET media_id = ? WHERE id = ?').run(m, logo.id);
    demo.media.push(m);
    demo.logo = m;
  }

  let pos = nextPos('sponsors', eventId);
  for (const [name, color] of SPONSORS) {
    const m = saveSvg(eventId, badge(name, color), `exemple-${name}.svg`);
    demo.media.push(m);
    demo.sponsors.push(Number(db.prepare('INSERT INTO sponsors (event_id, name, media_id, position) VALUES (?, ?, ?, ?)')
      .run(eventId, name, m, pos++).lastInsertRowid));
  }

  pos = nextPos('lowerthirds', eventId);
  const insLt = db.prepare('INSERT INTO lowerthirds (event_id, kind, title, subtitle, template, data, position) VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const p of PEOPLE) {
    const title = `${p.firstName} ${p.lastName}`.trim() || p.pseudo;
    demo.lowerthirds.push(Number(insLt.run(eventId, 'person', title, p.role, 'default', JSON.stringify(p), pos++).lastInsertRowid));
  }
  for (const [title, subtitle] of TEXTS) {
    demo.lowerthirds.push(Number(insLt.run(eventId, 'text', title, subtitle, 'default', '{}', pos++).lastInsertRowid));
  }

  pos = nextPos('quiz_questions', eventId);
  for (const q of QUESTIONS) {
    const b = buildQuestion(q);
    demo.questions.push(Number(db.prepare('INSERT INTO quiz_questions (event_id, question, answers, correct, duo, position) VALUES (?, ?, ?, ?, ?, ?)')
      .run(eventId, b.question, b.answers, b.correct, b.duo, pos++).lastInsertRowid));
  }

  pos = nextPos('teams', eventId);
  for (const t of TEAMS) {
    const m = saveSvg(eventId, badge(t.short[0], t.color, { w: 120, h: 120, radius: 60 }), `exemple-${t.short}.svg`);
    demo.media.push(m);
    demo.teams.push(Number(db.prepare('INSERT INTO teams (event_id, name, short, color, media_id, points, rounds, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(eventId, t.name, t.short, t.color, m, t.points, JSON.stringify(t.rounds), pos++).lastInsertRowid));
  }

  saveEventConfig(eventId, { ...cfg, demo });
});

// Retire les exemples encore présents (ceux supprimés ou remplacés à la main sont ignorés)
export const removeDemo = db.transaction((eventId) => {
  const cfg = eventConfig(eventId);
  const demo = cfg.demo;
  if (!demo) return;
  const del = (table, ids) => {
    const st = db.prepare(`DELETE FROM ${table} WHERE id = ? AND event_id = ?`);
    for (const id of ids || []) st.run(id, eventId);
  };
  del('sponsors', demo.sponsors);
  del('lowerthirds', demo.lowerthirds);
  del('quiz_questions', demo.questions);
  del('teams', demo.teams);
  if (demo.logo) db.prepare("UPDATE assets SET media_id = NULL WHERE event_id = ? AND key = 'logo' AND media_id = ?").run(eventId, demo.logo);
  // Lower third / question à l'antenne qui viennent d'être supprimés
  for (const key of ['lower', 'quiz']) {
    const a = db.prepare('SELECT id, config FROM assets WHERE event_id = ? AND key = ?').get(eventId, key);
    const c = JSON.parse(a?.config || '{}');
    const ids = key === 'lower' ? demo.lowerthirds : demo.questions;
    if (a && ids?.includes(c.current)) {
      db.prepare('UPDATE assets SET config = ?, visible = 0 WHERE id = ?').run(JSON.stringify({ ...c, current: null }), a.id);
    }
  }
  for (const m of demo.media || []) deleteMediaIfUnused(m);
  delete cfg.demo;
  saveEventConfig(eventId, cfg);
});
