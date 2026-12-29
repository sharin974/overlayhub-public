// Zones de l'écran du live : évite que les calques se recouvrent à l'antenne.
// Fonction pure (testée par node --test) : live.js mesure le DOM, applique le résultat en variables CSS.
//
// Bas de l'écran (repères à 1080 px, marges « stream » : --safe-y = 40) :
//   bandeau partenaires   : de safe-y à safe-y + 100
//   « Suivez-nous », carrousel : bas naturel à safe-y + 8
//   quiz                  : bas naturel à safe-y + 20
//   lower third           : bas naturel à safe-y + 130
// Règles :
//   1. Bandeau actif → tout le bas (quiz compris) remonte au-dessus du bandeau (`bottomInset`).
//   2. Quiz visible → lower third, « Suivez-nous » et carrousel remontent au-dessus du quiz (`quizLift`),
//      d'un même décalage pour garder leur écart entre eux.
// Haut de l'écran :
//   3. Scores (face-à-face, centrés) visibles → le cadre logo est plafonné pour ne pas passer dessous (`bugMaxWidth`).
//   4. Horloge du même côté que le cadre → elle passe sous le cadre (`clockTop`).
//   5. Colonne de gauche (carton d'épreuve, carton de sujet) : sous l'horloge si elle est en haut à gauche,
//      sinon sous le cadre logo s'il est visible en haut à gauche ; jamais plus haut que la place par défaut
//      (safe-y + 8 + 72), qui laisse passer les scores face-à-face du haut (`leftColumnTop`).
//   6. Carton d'épreuve visible → les scores en liste (3 équipes et plus, à gauche) descendent sous le carton
//      (`scoreListTop`).
//   7. Message du chat (jusqu'à 7 lignes) : jamais au-dessus de la marge haute, quitte à recouvrir ce qui est
//      dessous quand le quiz et le bandeau ne lui laissent pas la place (`chatMaxBottom`).

export const GAP = 16;
export const TICKER_H = 100;
export const BOTTOM = { cta: 8, quiz: 20, lower: 130 }; // décalage du bas naturel au-dessus de safe-y
export const BUG_MAX = 1400;
export const BUG_MIN = 250;
export const STAGE_W = 1920;
export const STAGE_H = 1080;
export const CHALLENGE_TOP = 72;     // haut du carton d'épreuve sous le haut de l'horloge (horloge en haut à gauche)
export const SCORE_LIST_TOP = 200;   // haut naturel des scores en liste

export function computeLayout({
  tickerVisible = false,
  quizVisible = false,
  quizHeight = 0,
  scoreRect = null,      // { left, right } des scores visibles (face-à-face en haut), sinon null
  bug = null,            // { visible, pos: 'top-left'|'top-right', margin, height }
  clockPos = 'top-left',
  challenge = null,      // { visible, height } du carton d'épreuve
  chatHeight = 0,
  safeX = 48,
  safeY = 40,
} = {}) {
  // 1. Bandeau : le plus bas des calques (bas naturel safe-y + 8) passe au-dessus du haut du bandeau
  const bottomInset = tickerVisible ? Math.max(0, TICKER_H + GAP - BOTTOM.cta) : 0;

  // 2. Quiz : haut du quiz = safe-y + 20 + hauteur ; « Suivez-nous » (le plus bas) passe au-dessus
  const quizLift = quizVisible && quizHeight > 0
    ? Math.max(0, BOTTOM.quiz + Math.round(quizHeight) + GAP - BOTTOM.cta)
    : 0;

  // 3. Cadre logo plafonné à côté des scores
  let bugMaxWidth = BUG_MAX;
  const margin = Math.max(bug?.margin ?? 40, safeX);
  if (scoreRect) {
    const room = bug?.pos === 'top-left'
      ? scoreRect.left - GAP - margin
      : STAGE_W - margin - (scoreRect.right + GAP);
    bugMaxWidth = Math.max(BUG_MIN, Math.min(BUG_MAX, Math.floor(room)));
  }

  // 4. Horloge sous le cadre s'ils sont du même côté
  const bugTop = Math.max(bug?.margin ?? 40, safeY);
  const clockTop = bug?.visible && bug.pos === clockPos
    ? bugTop + (bug.height || 96) + GAP
    : safeY + 8;

  // 5. Haut de la colonne de gauche (cartons d'épreuve et de sujet)
  let leftColumnTop = safeY + 8 + CHALLENGE_TOP; // plancher : place par défaut, sous la bande des scores
  if (clockPos === 'top-left') leftColumnTop = clockTop + CHALLENGE_TOP;
  else if (bug?.visible && bug.pos === 'top-left') leftColumnTop = Math.max(leftColumnTop, bugTop + (bug.height || 96) + GAP);

  // 6. Scores en liste sous le carton d'épreuve
  const scoreListTop = challenge?.visible && challenge.height > 0
    ? Math.max(SCORE_LIST_TOP, leftColumnTop + Math.round(challenge.height) + GAP)
    : SCORE_LIST_TOP;

  // 7. Plus haute position du bas du message du chat
  const chatMaxBottom = STAGE_H - safeY - Math.ceil(chatHeight);

  return { chatMaxBottom, bottomInset, quizLift, bugMaxWidth, clockTop, leftColumnTop, scoreListTop };
}
