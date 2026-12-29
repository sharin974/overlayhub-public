// Quiz : questions préparées à l'avance (bonne réponse + 1 à 3 mauvaises)
import crypto from 'node:crypto';
import { db } from '../db/index.js';
import { getAsset, getQuestion, listQuestions } from '../state.js';
import { loadProject } from '../access.js';
import { HttpError } from '../media.js';
import { orderIds } from '../validate.js';
import { publishQuiz, showQuestion, quizAction } from '../quiz.js';

// { question, correct, wrong: [..] } → réponses mélangées, index de la bonne et de celle gardée en duo
export function buildQuestion(body) {
  const question = String(body?.question ?? '').trim().slice(0, 300);
  const correct = String(body?.correct ?? '').trim().slice(0, 120);
  const wrong = (Array.isArray(body?.wrong) ? body.wrong : [])
    .map((w) => String(w ?? '').trim().slice(0, 120)).filter(Boolean).slice(0, 3);
  if (!question) throw new HttpError(400, 'Question obligatoire');
  if (!correct) throw new HttpError(400, 'Bonne réponse obligatoire');
  if (!wrong.length) throw new HttpError(400, 'Au moins une mauvaise réponse');

  const items = [{ text: correct, ok: true }, ...wrong.map((text, i) => ({ text, duo: i === 0 }))];
  for (let i = items.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return {
    question,
    answers: JSON.stringify(items.map((x) => x.text)),
    correct: items.findIndex((x) => x.ok),
    duo: items.findIndex((x) => x.duo),
  };
}

export async function quizRoutes(app) {
  const project = { preHandler: loadProject };

  // Liste complète avec les bonnes réponses : panel uniquement (jamais dans l'état public)
  app.get('/api/projects/:pid/quiz/questions', project, async (req) => listQuestions(req.project.id));

  app.post('/api/projects/:pid/quiz/questions', project, async (req) => {
    const pid = req.project.id;
    const q = buildQuestion(req.body);
    const { pos } = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM quiz_questions WHERE event_id = ?').get(pid);
    db.prepare('INSERT INTO quiz_questions (event_id, question, answers, correct, duo, position) VALUES (?, ?, ?, ?, ?, ?)')
      .run(pid, q.question, q.answers, q.correct, q.duo, pos);
    return publishQuiz(pid, { changed: true });
  });

  app.put('/api/projects/:pid/quiz/questions/:id', project, async (req, reply) => {
    const pid = req.project.id;
    const id = Number(req.params.id);
    if (!getQuestion(pid, id)) return reply.code(404).send({ error: 'Question introuvable' });
    const q = buildQuestion(req.body);
    db.prepare('UPDATE quiz_questions SET question = ?, answers = ?, correct = ?, duo = ? WHERE id = ?')
      .run(q.question, q.answers, q.correct, q.duo, id);
    return publishQuiz(pid, { changed: true });
  });

  app.delete('/api/projects/:pid/quiz/questions/:id', project, async (req, reply) => {
    const pid = req.project.id;
    const id = Number(req.params.id);
    if (!getQuestion(pid, id)) return reply.code(404).send({ error: 'Question introuvable' });
    if (getAsset(pid, 'quiz').config.current === id) quizAction(pid, 'hide');
    db.prepare('DELETE FROM quiz_questions WHERE id = ?').run(id);
    return publishQuiz(pid, { changed: true });
  });

  app.put('/api/projects/:pid/quiz/order', project, async (req) => {
    const pid = req.project.id;
    const upd = db.prepare('UPDATE quiz_questions SET position = ? WHERE id = ? AND event_id = ?');
    db.transaction(() => orderIds(req.body).forEach((id, i) => upd.run(i, id, pid)))();
    return publishQuiz(pid, { changed: true });
  });

  app.post('/api/projects/:pid/quiz/questions/:id/show', project, async (req, reply) =>
    showQuestion(req.project.id, Number(req.params.id)) ?? reply.code(404).send({ error: 'Question introuvable' }));
}
