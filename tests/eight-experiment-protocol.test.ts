import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CORE_EXPERIMENTS,
  OPTIONAL_ODDS_EXPERIMENT,
  splitFrozenDevelopment,
  pairedBootstrapImprovement,
  holmAdjustComparisons,
  candidatePassesFourMarketGate
} from '../src/shared/eightExperimentProtocol.ts';

test('registers exactly eight core experiments and keeps Odds conditional', () => {
  assert.equal(CORE_EXPERIMENTS.length, 8);
  assert.equal(OPTIONAL_ODDS_EXPERIMENT.id, 'poisson-odds');
});

test('splits 931 fixtures into development and a sealed 189-row holdout', () => {
  const rows = Array.from({ length: 931 }, (_, i) => ({
    fixtureId: 'fixture-' + i,
    matchDate: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)
  }));
  const holdoutStart = new Date(Date.UTC(2020, 0, 1 + 742)).toISOString().slice(0, 10);
  const split = splitFrozenDevelopment(rows, holdoutStart);
  assert.equal(split.tuning.length + split.validation.length, 742);
  assert.equal(split.holdoutCount, 189);
  assert.ok(split.cutoffs.tuningEnd < split.cutoffs.validationStart);
  assert.ok(split.cutoffs.validationEnd < split.cutoffs.holdoutStart);
  assert.equal('holdout' in split, false);
});

test('refuses to split a UTC date across the holdout boundary', () => {
  const rows = Array.from({ length: 931 }, (_, i) => ({
    fixtureId: 'fixture-' + i,
    matchDate: new Date(Date.UTC(2020, 0, 1 + Math.floor((i + 1) / 2))).toISOString().slice(0, 10)
  }));
  const holdoutStart = new Date(Date.UTC(2020, 0, 1 + Math.floor((742 + 1) / 2))).toISOString().slice(0, 10);
  assert.throws(() => splitFrozenDevelopment(rows, holdoutStart), /does not reproduce the registered/);
});

test('paired bootstrap is deterministic and measures baseline minus candidate loss', () => {
  const baseline = Array(40).fill(2);
  const candidate = Array(40).fill(1);
  const a = pairedBootstrapImprovement(baseline, candidate, 7, 1000);
  const b = pairedBootstrapImprovement(baseline, candidate, 7, 1000);
  assert.equal(a.meanImprovement, 1);
  assert.ok(a.confidence95[0] > 0);
  assert.deepEqual(a, b);
});

test('Holm correction is monotone in p-value order', () => {
  const input = [.01, .04, .03].map(pValue => ({ n: 100, meanImprovement: 1, confidence95: [.1, 2] as [number, number], pValue }));
  const out = holmAdjustComparisons(input);
  assert.deepEqual(out.map(x => x.holmAdjustedP), [.03, .06, .06]);
});

test('candidate gate requires significant improvement in at least three of four markets', () => {
  const yes = { n: 200, meanImprovement: .02, confidence95: [.001, .04] as [number, number], pValue: .001, holmAdjustedP: .01 };
  const no = { n: 200, meanImprovement: .01, confidence95: [-.01, .03] as [number, number], pValue: .2, holmAdjustedP: .4 };
  const result = candidatePassesFourMarketGate({ '1X2': yes, 'Over 2.5': yes, BTTS: yes, 'Exact Score': no });
  assert.equal(result.passes, true);
  assert.equal(result.significantImprovedMarkets.length, 3);
});
