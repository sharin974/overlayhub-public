// Quiz : une question à l'écran, mode cash (sans réponse) / duo (2) / carré (4), révélation
import { getAsset, getQuestion, listQuestions, quizLive, saveAssetConfig } from './state.js';
import { broadcast } from './ws/hub.js';

// Diffusion publique : seulement ce que l'écran affiche (quizLive). changed = la liste des questions a changé
// (le panel la recharge alors en HTTP authentifié). La liste complète n'est renvoyée qu'à l'appelant admin.
export function publishQuiz(projectId, { changed = false } = {}) {
  const live = quizLive(projectId);
  broadcast(projectId, 'quiz:update', { live, changed });
  return { questions: listQuestions(projectId), live };
}

function save(projectId, patch, visible) {
  const quiz = getAsset(projectId, 'quiz');
  const updated = saveAssetConfig(projectId, 'quiz', { ...quiz.config, ...patch }, visible);
  broadcast(projectId, 'asset:update', updated);
  return publishQuiz(projectId).live;
}

export function showQuestion(projectId, id) {
  if (!getQuestion(projectId, id)) return null;
  return save(projectId, { current: id, mode: 'cash', reveal: false }, true);
}

function step(projectId, dir) {
  const list = listQuestions(projectId);
  if (!list.length) return null;
  const current = getAsset(projectId, 'quiz').config.current;
  const i = list.findIndex((q) => q.id === current);
  const next = i < 0 ? (dir > 0 ? 0 : list.length - 1) : Math.min(Math.max(i + dir, 0), list.length - 1);
  return showQuestion(projectId, list[next].id);
}

export function quizAction(projectId, action) {
  const quiz = getAsset(projectId, 'quiz');
  const hasCurrent = !!(quiz.config.current && getQuestion(projectId, quiz.config.current));
  switch (action) {
    case 'next': return step(projectId, 1);
    case 'prev': return step(projectId, -1);
    case 'hide': return save(projectId, {}, false);
    case 'show': return hasCurrent ? save(projectId, {}, true) : step(projectId, 1);
    case 'toggle': return quiz.visible ? save(projectId, {}, false) : quizAction(projectId, 'show');
    case 'cash':
    case 'duo':
    case 'carre':
      return hasCurrent ? save(projectId, { mode: action, reveal: false }) : null;
    case 'reveal': return hasCurrent ? save(projectId, { reveal: true }) : null;
    default: return undefined;
  }
}
