import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateIndependentMarket,
  selectIndependentMarket,
  type HistoricalMarketObservation,
  type MarketEngineConfig,
} from '../src/shared/independentMarketEngine.ts';

const config: MarketEngineConfig = {
  minimumSampleSize: 100,
  minimumBaselineSampleSize: 100,
  priorStrength: 20,
  recencyHalfLifeDays: 180,
  minimumConservativeEdge: 0.01,
  zScore: 1.96,
};

function makeBaseline(probability: number, sampleSize = 200) {\n  return { probability, sampleSize, eventIds: Array.from({ length: sampleSize }, (_, index) => `baseline-${index}`) };\n}\n\nfunction sampleRows(successes: number, total: number, kickoff = '2026-12-20T12:00:00.000Z'): HistoricalMarketObservation[] {
  return Array.from({ length: total }, (_, index) => ({
    marketKey: 'home_team_over_15',
    kickoffUtc: kickoff,
    observedOutcome: index < successes,
    complete: true,
    eventId: `event-${index}`,
    competitionId: 'league-a',
    oddsUsed: false,
  }));
}

test('independent estimator rejects invalid baselines', () => {
  assert.throws(() => estimateIndependentMarket('home_team_over_15', [], '2026-12-26T12:00:00Z', 'league-a', makeBaseline(1.2), config));
});

test('estimator excludes future, incomplete, odds-contaminated and duplicate event rows', () => {
  const rows = [
    ...sampleRows(90, 100),
    { ...sampleRows(1, 1, '2026-12-27T12:00:00.000Z')[0], eventId: 'future' },
    { ...sampleRows(1, 1)[0], eventId: 'incomplete', complete: false },
    { ...sampleRows(1, 1)[0], eventId: 'odds', oddsUsed: true },
    { ...sampleRows(1, 1)[0], eventId: 'event-0', observedOutcome: false },
  ];
  const result = estimateIndependentMarket('home_team_over_15', rows, '2026-12-26T12:00:00Z', 'league-a', makeBaseline(0.7), config);
  assert.equal(result.sampleSize, 100);
  assert.equal(result.eligible, true);
});

test('market rejects overlapping event IDs between model and baseline cohorts', () => {
  const rows = sampleRows(90, 120);
  const overlappingBaseline = {
    probability: 0.7,
    sampleSize: 100,
    eventIds: ['event-0', ...Array.from({ length: 99 }, (_, index) => `baseline-${index}`)],
  };
  const result = estimateIndependentMarket('home_team_over_15', rows, '2026-12-26T12:00:00Z', 'league-a', overlappingBaseline, config);
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'overlapping_baseline_cohort');
});

test('market remains ineligible when the independent baseline cohort is too small', () => {
  const result = estimateIndependentMarket('home_team_over_15', sampleRows(90, 120), '2026-12-26T12:00:00Z', 'league-a', makeBaseline(0.7, 99), config);
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'insufficient_baseline_sample');
  assert.equal(result.baselineSampleSize, 99);
});

test('market remains ineligible below minimum historical sample size', () => {
  const result = estimateIndependentMarket('home_team_over_15', sampleRows(90, 99), '2026-12-26T12:00:00Z', 'league-a', { probability: 0.7, sampleSize: 200 }, config);
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'insufficient_sample');
});

test('market abstains when its conservative lower bound does not beat baseline', () => {
  const result = estimateIndependentMarket('home_team_over_15', sampleRows(70, 100), '2026-12-26T12:00:00Z', 'league-a', { probability: 0.7, sampleSize: 200 }, config);
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'no_conservative_edge');
});

test('selector chooses the strongest eligible conservative edge and ignores candidates without baselines', () => {
  const observations = [
    ...sampleRows(92, 120),
    ...sampleRows(60, 120).map((row) => ({ ...row, marketKey: 'weak_market', eventId: `weak-${row.eventId}` })),
  ];
  const result = selectIndependentMarket(
    ['home_team_over_15', 'weak_market', 'no_baseline'],
    observations,
    '2026-12-26T12:00:00Z',
    'league-a',
    { home_team_over_15: { probability: 0.7, sampleSize: 200 }, weak_market: makeBaseline(0.6) },
    config,
  );
  assert.equal(result.status, 'selected');
  assert.equal(result.selectedMarket, 'home_team_over_15');
  assert.ok(result.selectedProbability !== null && result.selectedProbability > 0.7);
});

test('selector abstains rather than forcing a pick when no candidate clears the gate', () => {
  const result = selectIndependentMarket(
    ['home_team_over_15'],
    sampleRows(70, 120),
    '2026-12-26T12:00:00Z',
    'league-a',
    { home_team_over_15: { probability: 0.7, sampleSize: 200 } },
    config,
  );
  assert.equal(result.status, 'abstain');
  assert.equal(result.selectedMarket, null);
});
