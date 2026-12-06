import assert from 'node:assert/strict';
import test from 'node:test';
import { getPredictionGuardReason } from '../src/shared/predictionGuards.ts';

const base = { marketKey: 'home_win', probabilityPct: 72, drawProbabilityPct: 22, modelFormAlignmentPct: 78, empiricalProbabilityPct: 70, lambdaHome: 1.9, lambdaAway: 0.8 };

test('accepts a winner only when its probability clearly exceeds the draw probability', () => { assert.equal(getPredictionGuardReason(base), null); });
test('rejects a winner when the draw probability is too close', () => { assert.match(getPredictionGuardReason({ ...base, probabilityPct: 72, drawProbabilityPct: 65 }) ?? '', /التعادل قريب/); });
test('rejects direct-win picks below the stricter 65% threshold', () => { assert.match(getPredictionGuardReason({ ...base, probabilityPct: 64, drawProbabilityPct: 20 }) ?? '', /الحد المشدد/); });
test('rejects direct-win picks when absolute draw probability is high', () => { assert.match(getPredictionGuardReason({ ...base, probabilityPct: 90, drawProbabilityPct: 61, empiricalProbabilityPct: 90 }) ?? '', /خطر التعادل مرتفع/); });
test('rejects invalid draw probability for direct-win picks', () => { assert.match(getPredictionGuardReason({ ...base, drawProbabilityPct: Number.NaN }) ?? '', /احتمال التعادل غير صالح/); });
test('rejects weak form alignment for AI and non-AI recommendations alike', () => { assert.match(getPredictionGuardReason({ ...base, modelFormAlignmentPct: 59 }) ?? '', /توافق احتمال السوق/); });
test('rejects a large disagreement between Poisson and recent-match evidence', () => { assert.match(getPredictionGuardReason({ ...base, empiricalProbabilityPct: 50 }) ?? '', /تعارض واضح/); });
test('does not apply the winner-vs-draw gate to goal markets', () => { assert.equal(getPredictionGuardReason({ ...base, marketKey: 'over_25', probabilityPct: 58, drawProbabilityPct: 55 }), null); });
test('rejects a winner whose expected-goal direction contradicts the selected team', () => { assert.match(getPredictionGuardReason({ ...base, lambdaHome: 0.8, lambdaAway: 1.9 }) ?? '', /لا تدعم فوز الفريق المضيف/); });


import { shouldDiscoverUpcomingFixture } from '../src/shared/predictionGuards.ts';

test('manual requests without eventId do not auto-discover an official fixture when disabled', () => {
  assert.equal(shouldDiscoverUpcomingFixture({ allowFixtureDiscovery: false }), false);
});

test('normal scheduled analyses may still discover a fixture by default', () => {
  assert.equal(shouldDiscoverUpcomingFixture(), true);
  assert.equal(shouldDiscoverUpcomingFixture({ allowFixtureDiscovery: true }), true);
});

test('an explicitly supplied eventId never triggers fixture auto-discovery', () => {
  assert.equal(shouldDiscoverUpcomingFixture({ knownUpcomingMatchId: '123456' }), false);
});
