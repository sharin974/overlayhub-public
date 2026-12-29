// Mode aperçu des overlays : paramètres d'adresse et état de démonstration (sans DOM)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { POSITION_KEYS } from '../../overlays/lib/kit.js';
import { previewParams, demoState, applyFocus, clearFocus, FOCUS_KEYS } from '../../overlays/lib/preview.js';

const styles = JSON.parse(readFileSync(new URL('../../overlays/styles/styles.json', import.meta.url), 'utf8'));
const now = Date.UTC(2026, 11, 28, 18, 0, 0);

test('paramètres d\'aperçu', () => {
  assert.deepEqual(previewParams('?preview=gaming&type=talkshow'), { style: 'gaming', type: 'talkshow', scene: 'live' });
  assert.deepEqual(previewParams('?preview=classique'), { style: 'classique', type: 'jeux-irl', scene: 'live' });
  assert.deepEqual(previewParams('?preview=mignon&scene=ranking'), { style: 'mignon', type: 'jeux-irl', scene: 'ranking' });
  assert.equal(previewParams(''), null);
  assert.equal(previewParams('?debug=1'), null);
});

test('démo jeux IRL : équipes, carton d\'épreuve, pas de sujet', () => {
  const s = demoState({ style: 'mignon', type: 'jeux-irl', scene: 'live', styles, now });
  assert.equal(s.event.name, 'Soirée quiz');
  assert.deepEqual(s.event.theme, styles.mignon.theme);
  assert.deepEqual(s.event.layout, {});
  assert.equal(s.teams.length, 2);
  assert.deepEqual(s.teams.map((t) => [t.name, t.points, t.rounds]),
    [['Rouges', 12, ['win', 'lose', 'win']], ['Bleus', 9, ['lose', 'win', 'lose']]]);
  assert.equal(s.assets.challenge.visible, true);
  const current = s.challenges.find((c) => c.id === s.assets.challenge.config.current);
  assert.deepEqual([current.number, current.name, current.points], [2, 'Réflexe', 3]);
  assert.equal(s.assets.topic.visible, false);
  assert.equal(s.assets.timer.visible, true);
  assert.equal(s.assets.timer.config.running, false);
  assert.equal(s.assets.audience.visible, false);
  for (const k of ['scoreboard', 'logo', 'sponsors']) assert.equal(s.assets[k].visible, true, k);
  assert.equal(s.assets.logo.url, '/o/styles/demo/logo.svg');
  assert.deepEqual(s.sponsors.map((x) => x.url), [1, 2, 3].map((i) => `/o/styles/demo/sponsor-${i}.svg`));
  assert.equal(s.lowerthird.title, 'Léa Payet');
  assert.equal(s.lowerthird.subtitle, 'Candidate · équipe Rouges');
  assert.equal(new Date(s.screens.intro.countdownTo).getTime(), now + 5 * 60000);
  assert.equal(s.assets.announce.visible, false);
  assert.equal(s.assets.ranking.visible, false);
});

test('démo talkshow : sujet, aucune équipe', () => {
  const s = demoState({ style: 'corporate', type: 'talkshow', scene: 'live', styles, now });
  assert.equal(s.event.name, 'Le talk');
  assert.equal(s.assets.topic.visible, true);
  assert.equal(s.assets.topic.config.text, 'Les circuits courts à La Réunion');
  assert.equal(s.teams.length, 0);
  assert.equal(s.assets.audience.visible, true);
  assert.equal(s.audience.find((q) => q.id === s.assets.audience.config.current).author, 'Nadia');
  assert.equal(s.assets.timer.visible, false);
  assert.equal(s.lowerthird.title, 'Marc Hoarau');
  assert.equal(s.lowerthird.subtitle, 'Producteur, invité');
});

test('scènes annonce et classement', () => {
  const a = demoState({ style: 'gaming', type: 'jeux-irl', scene: 'announce', styles, now });
  assert.equal(a.assets.announce.visible, true);
  assert.equal(a.challenges.find((c) => c.id === a.assets.announce.config.current).name, 'Réflexe');
  const r = demoState({ style: 'gaming', type: 'jeux-irl', scene: 'ranking', styles, now });
  assert.equal(r.assets.ranking.visible, true);
});

test('même forme que l\'état de l\'api', () => {
  const s = demoState({ style: 'classique', type: 'jeux-irl', scene: 'live', styles, now });
  assert.deepEqual(Object.keys(s).sort(), ['assets', 'audience', 'challenges', 'chat', 'event', 'lowerthird', 'lowerthirds',
    'quiz', 'screens', 'serverTime', 'sponsors', 'teams'].sort());
  assert.deepEqual(s.event.theme, {});
  for (const [key, a] of Object.entries(s.assets)) {
    assert.deepEqual(Object.keys(a).sort(), ['config', 'key', 'kind', 'url', 'visible'], key);
    assert.equal(a.key, key);
  }
  assert.deepEqual(Object.keys(s.screens).sort(), ['end', 'intro', 'pause']);
  assert.deepEqual(s.quiz, { visible: false, mode: 'cash', reveal: false, question: null });
});

test('paramètre focus : élément connu seulement', () => {
  assert.deepEqual(previewParams('?preview=gaming&focus=quiz'), { style: 'gaming', type: 'jeux-irl', scene: 'live', focus: 'quiz' });
  assert.deepEqual(previewParams('?preview=gaming&focus=inconnu'), { style: 'gaming', type: 'jeux-irl', scene: 'live' });
});

test('démo sans focus : sobre (ni horloge, ni appel à l\'action, ni quiz)', () => {
  for (const type of ['jeux-irl', 'talkshow', 'libre']) {
    const s = demoState({ style: 'gaming', type, styles, now });
    assert.equal(s.assets.clock.visible, false, type);
    assert.equal(s.assets.cta.visible, false, type);
    assert.equal(s.quiz.visible, false, type);
  }
});

// Élément visible pour le calque, selon la forme de l'état
function focusVisible(s, key) {
  if (key === 'quiz') return s.quiz.visible && s.quiz.question?.answers.length === 4;
  if (key === 'scoreboard') return s.assets.scoreboard.visible && s.teams.length > 0;
  if (key === 'challenge') return s.assets.challenge.visible && s.challenges.some((c) => c.id === s.assets.challenge.config.current);
  if (key === 'audience') return s.assets.audience.visible && s.audience.some((q) => q.id === s.assets.audience.config.current);
  if (key === 'chat') return s.assets.chat.visible && s.chat.some((m) => m.id === s.assets.chat.config.current);
  if (key === 'topic') return s.assets.topic.visible && !!s.assets.topic.config.text;
  if (key === 'cta') return s.assets.cta.visible && !!s.assets.cta.config.twitch;
  if (key === 'sponsors') return s.assets.sponsors.visible && s.assets.sponsors.config.mode !== 'bug' && s.sponsors.length > 0;
  if (key === 'lower') return s.assets.lower.visible && s.assets.lower.config.current === s.lowerthird.id;
  return s.assets[key].visible;
}

test('focus : chaque élément réglable visible, pour chaque type', () => {
  for (const type of ['jeux-irl', 'talkshow', 'libre']) {
    for (const key of FOCUS_KEYS.filter((k) => k !== 'screen')) {
      assert.ok(focusVisible(demoState({ style: 'mignon', type, focus: key, styles, now }), key), `${type} / ${key}`);
    }
  }
});

test('clearFocus : retour à la démo de base, logo envoyé gardé', () => {
  for (const type of ['jeux-irl', 'talkshow']) {
    const base = demoState({ style: 'corporate', type, styles, now });
    for (const key of FOCUS_KEYS) {
      const s = structuredClone(base);
      s.assets.logo.url = '/media/1/logo.png';
      applyFocus(s, key);
      clearFocus(s, base, key);
      assert.equal(s.assets.logo.url, '/media/1/logo.png', `${type} / ${key}`);
      s.assets.logo.url = base.assets.logo.url;
      assert.deepEqual(s, base, `${type} / ${key}`);
    }
  }
});

test('applyFocus et clearFocus : parties changées à transmettre aux calques', () => {
  const base = demoState({ style: 'gaming', type: 'talkshow', styles, now });
  const s = structuredClone(base);
  assert.deepEqual(applyFocus(s, 'scoreboard'), ['teams', 'asset:scoreboard']);
  assert.deepEqual(clearFocus(s, base, 'scoreboard'), ['asset:scoreboard', 'teams']);
  assert.deepEqual(applyFocus(s, 'quiz'), ['quiz']);
  assert.deepEqual(clearFocus(s, base, 'quiz'), ['quiz']);
  assert.deepEqual(applyFocus(s, 'screen'), []);
  assert.deepEqual(clearFocus(s, base, 'screen'), []);
});

test('focus chat : message d\'exemple, question du public masquée (même place), puis rendue', () => {
  assert.ok(POSITION_KEYS.includes('chat'));
  const base = demoState({ style: 'gaming', type: 'talkshow', styles, now });
  const s = structuredClone(base);
  assert.deepEqual(applyFocus(s, 'chat'), ['chat', 'asset:chat', 'asset:audience']);
  assert.deepEqual(s.chat, [{ id: 1, platform: 'youtube', author: 'Marie', text: 'Bravo à toute l’équipe !' }]);
  assert.equal(s.assets.audience.visible, false);
  assert.deepEqual(clearFocus(s, base, 'chat'), ['asset:chat', 'chat', 'asset:audience']);
  assert.deepEqual(s, base);
});
