// Quiz en bas de l'écran : la question apparaît, remonte quand les réponses (duo / carré) arrivent en fondu,
// puis la bonne réponse passe en vert à la révélation.
import { el } from '../lib/client.js';

export function createQuiz(stage) {
  const box = el('div', 'layer-quiz');
  const question = el('div', 'quiz-question');
  const answers = el('div', 'quiz-answers');
  const grid = el('div', 'quiz-grid');
  answers.appendChild(grid);
  box.append(question, answers);
  stage.appendChild(box);

  let currentId = null;
  let signature = '';

  return function update(live) {
    const q = live?.question;
    box.classList.toggle('is-visible', !!(live?.visible && q));
    if (!q) return;

    // Nouvelle question : le texte change pendant que le bloc est masqué ou en fondu
    if (q.id !== currentId) {
      currentId = q.id;
      signature = '';
      question.classList.remove('is-in');
      question.textContent = q.text;
      question.getBoundingClientRect();
      question.classList.add('is-in');
    }

    box.dataset.mode = live.mode;
    const sig = live.mode + q.answers.map((a) => a.text).join('|');
    if (sig !== signature) {
      signature = sig;
      grid.replaceChildren(...q.answers.map((a, i) => {
        const item = el('div', 'quiz-answer');
        item.style.transitionDelay = `${150 + i * 120}ms`;
        item.append(el('span', 'quiz-letter', a.letter), el('span', 'quiz-text', a.text));
        return item;
      }));
      grid.dataset.count = q.answers.length;
      box.classList.toggle('has-answers', q.answers.length > 0);
      grid.getBoundingClientRect();
      grid.querySelectorAll('.quiz-answer').forEach((a) => a.classList.add('is-in'));
    }

    box.classList.toggle('is-revealed', !!live.reveal);
    [...grid.children].forEach((item, i) => {
      const a = q.answers[i];
      item.classList.toggle('is-correct', !!(live.reveal && a?.correct));
      item.classList.toggle('is-wrong', !!(live.reveal && a && !a.correct));
    });
  };
}
