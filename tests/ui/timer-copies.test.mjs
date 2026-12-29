// Chrono : la copie du panel (panel/src/kits.js) et celle des overlays (overlays/lib/timer.js) doivent
// donner le même temps et le même affichage : node --test tests/ui
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as overlay from '../../overlays/lib/timer.js';
import * as panel from '../../panel/src/kits.js';

const NOW = 1_700_000_000_000;

test('timerMs et formatTimer identiques côté panel et côté overlays', () => {
  let cases = 0;
  for (const mode of ['down', 'up', undefined]) {
    for (const duration of [0, 1, 60, 5999, 7200, '90', null]) {
      for (const elapsed of [0, 999, 1000, 59_500, 6_000_000, -500, undefined]) {
        for (const running of [false, true]) {
          for (const since of [0, 1, 999, 1001, 61_000]) {
            const cfg = { mode, duration, elapsed, running, startedAt: running ? NOW - since : 0 };
            const a = overlay.timerMs(cfg, NOW);
            const b = panel.timerMs(cfg, NOW);
            assert.equal(a, b, JSON.stringify(cfg));
            assert.equal(overlay.formatTimer(a, mode), panel.formatTimer(b, mode), JSON.stringify(cfg));
            cases += 1;
          }
        }
      }
    }
  }
  // Réglages absents
  assert.equal(overlay.timerMs(null, NOW), panel.timerMs(null, NOW));
  assert.ok(cases > 500);
});
