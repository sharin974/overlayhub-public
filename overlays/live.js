// Écran principal du live : cadre logo/partenaires, horloge, scores, quiz, partenaires (carrousel/ticker), lower thirds,
// Jeux IRL (carton d'épreuve, chrono, annonce plein écran, classement), talkshow (sujet, question du public), message du chat
import { connect, applyTheme } from '/o/lib/client.js';
import { computeLayout } from '/o/lib/layout.js';
import { applyKitStyle, applyLayout, positionWrapper } from '/o/lib/kit.js';
import { createBug } from '/o/layers/bug.js';
import { createClock } from '/o/layers/clock.js';
import { createSponsors } from '/o/layers/sponsors.js';
import { createScoreboard } from '/o/layers/scoreboard.js';
import { createQuiz } from '/o/layers/quiz.js';
import { createLower } from '/o/layers/lower.js';
import { createCta } from '/o/layers/cta.js';
import { createChallenge } from '/o/layers/challenge.js';
import { createTimer } from '/o/layers/timer.js';
import { createTopic } from '/o/layers/topic.js';
import { createAudience } from '/o/layers/audience.js';
import { createChat } from '/o/layers/chat.js';
import { createAnnounce } from '/o/layers/announce.js';
import { createRanking } from '/o/layers/ranking.js';

// ?layers=bug,lower pour n'afficher que certains calques (inputs vMix séparés) : bug, clock, score, quiz, lower, sponsors, cta,
// challenge, timer, announce, ranking, topic, audience, chat
const wanted = new URLSearchParams(location.search).get('layers')?.split(',');
const on = (name) => !wanted || wanted.includes(name);

const stage = document.getElementById('stage');
const noop = () => {};
// Calques qui servent au placement des autres (bandeau, scores, quiz, cadre) : toujours créés ; s'ils ne sont
// pas demandés dans cet input, ils restent invisibles (« fantômes ») et ne servent qu'à mesurer.
// Ainsi un input « lower » seul remonte quand même au-dessus du quiz affiché par un autre input.
// Crée un calque dans son enveloppe .pos (position réglée dans le panel, voir lib/kit.js) ;
// non demandé dans cet input : fantôme.
const layer = (name, key, create) => {
  const wrap = positionWrapper(stage, key);
  const created = create(wrap);
  if (!on(name)) wrap.firstElementChild.dataset.ghost = '';
  return created;
};
const optional = (name, key, create, fallback) => (on(name) ? create(positionWrapper(stage, key)) : fallback);
const sponsors = layer('sponsors', 'sponsors', createSponsors);
const score = layer('score', 'scoreboard', createScoreboard);
const quiz = layer('quiz', 'quiz', createQuiz);
const lower = optional('lower', 'lower', createLower, { show: noop, hide: noop });
const bug = layer('bug', 'logo', createBug);
const clock = optional('clock', 'clock', createClock, noop);
const cta = optional('cta', 'cta', createCta, noop);
const idle = { setAsset: noop, setChallenges: noop, setTeams: noop, setScoreboard: noop, setQuestions: noop, setMessages: noop };
// Carton d'épreuve : sert au placement des scores en liste, donc toujours créé (fantôme s'il n'est pas demandé)
const challenge = layer('challenge', 'challenge', createChallenge);
const timer = optional('timer', 'timer', createTimer, idle);
const topic = optional('topic', 'topic', createTopic, idle);
const audience = optional('audience', 'audience', createAudience, idle);
const chat = optional('chat', 'chat', createChat, idle);
// Plein écran, au-dessus de tout (créés en dernier, directement dans la scène, sans position réglable)
const ranking = on('ranking') ? createRanking(stage) : idle;
const announce = on('announce') ? createAnnounce(stage) : idle;

// ---------- Zones : pas de calques superposés à l'antenne (voir lib/layout.js) ----------
let quizVisible = false;
let clockPos = 'top-left';
let safe = 'stream';
const quizBox = stage.querySelector('.layer-quiz');
const scoreBox = score.element;
const challengeBox = challenge.element;
const chatBox = stage.querySelector('.layer-chat'); // absent si le calque n'est pas demandé
let layoutQueued = false;

function layout() {
  layoutQueued = false;
  const tv = safe === 'tv';
  const scoreOn = scoreBox?.classList.contains('is-visible') && scoreBox.dataset.layout === 'versus';
  let scoreRect = null;
  if (scoreOn) {
    const r = scoreBox.getBoundingClientRect();
    scoreRect = { left: r.left, right: r.right };
  }
  const l = computeLayout({
    tickerVisible: sponsors.isTicker(),
    quizVisible,
    quizHeight: quizBox?.offsetHeight || 0,
    scoreRect,
    bug: bug.info(),
    clockPos,
    challenge: { visible: challengeBox.classList.contains('is-visible'), height: challengeBox.offsetHeight },
    chatHeight: chatBox?.offsetHeight || 0,
    safeX: tv ? 96 : 48,
    safeY: tv ? 54 : 40,
  });
  stage.style.setProperty('--bottom-inset', `${l.bottomInset}px`);
  stage.style.setProperty('--quiz-lift', `${l.quizLift}px`);
  stage.style.setProperty('--clock-top', `${l.clockTop}px`);
  stage.style.setProperty('--left-top', `${l.leftColumnTop}px`);
  stage.style.setProperty('--score-list-top', `${l.scoreListTop}px`);
  stage.style.setProperty('--chat-max-bottom', `${l.chatMaxBottom}px`);
  bug.setMaxWidth(l.bugMaxWidth);
}
// Regroupe les demandes sur une image (plusieurs messages d'affilée)
function relayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(layout);
}
// Le quiz grandit quand les réponses s'ouvrent, les scores changent de largeur : on suit
if (window.ResizeObserver) {
  const ro = new ResizeObserver(relayout);
  if (quizBox) ro.observe(quizBox);
  if (scoreBox) ro.observe(scoreBox);
  ro.observe(challengeBox);
  if (chatBox) ro.observe(chatBox);
}

function onAsset(a) {
  if (a.key === 'logo') bug.setLogo(a);
  else if (a.key === 'sponsors') { bug.setSponsorsAsset(a); sponsors.setAsset(a); }
  else if (a.key === 'clock') { clockPos = a.config?.position || 'top-left'; clock(a); }
  else if (a.key === 'scoreboard') { score.setAsset(a); ranking.setScoreboard(a); }
  else if (a.key === 'cta') cta(a);
  else if (a.key === 'challenge') challenge.setAsset(a);
  else if (a.key === 'announce') announce.setAsset(a);
  else if (a.key === 'timer') timer.setAsset(a);
  else if (a.key === 'ranking') ranking.setAsset(a);
  else if (a.key === 'topic') topic.setAsset(a);
  else if (a.key === 'audience') audience.setAsset(a);
  else if (a.key === 'chat') chat.setAsset(a);
  relayout();
}

function onChallenges(list) {
  challenge.setChallenges(list);
  announce.setChallenges(list);
}

function onQuiz(live) {
  quizVisible = !!(live?.visible && live.question);
  quiz(live);
  relayout();
}

function onTheme(theme) {
  applyTheme(theme);
  safe = theme?.safe || 'stream';
  relayout();
}

// Projet : style du kit, nom (cadre sans logo), positions (une fois les calques en place), thème
function onEvent(e) {
  applyKitStyle(e.style);
  bug.setName(e.name);
  onTheme(e.theme);
  requestAnimationFrame(() => applyLayout(e.layout));
}

connect({
  'state:full': (s) => {
    onEvent(s.event);
    onChallenges(s.challenges);
    ranking.setTeams(s.teams);
    audience.setQuestions(s.audience);
    chat.setMessages(s.chat);
    Object.values(s.assets).forEach(onAsset);
    bug.setSponsors(s.sponsors);
    sponsors.setSponsors(s.sponsors);
    score.setTeams(s.teams);
    onQuiz(s.quiz);
    lower.show(s.lowerthird);
    relayout();
  },
  'event:update': onEvent,
  'asset:update': onAsset,
  'sponsors:update': (l) => { bug.setSponsors(l); sponsors.setSponsors(l); relayout(); },
  'teams:update': (l) => { score.setTeams(l); ranking.setTeams(l); relayout(); },
  'challenges:update': onChallenges,
  'audience:update': (l) => audience.setQuestions(l),
  'chat:update': (l) => chat.setMessages(l),
  'quiz:update': (d) => onQuiz(d.live),
  'lowerthird:show': (lt) => lower.show(lt),
  'lowerthird:hide': () => lower.hide(),
});
