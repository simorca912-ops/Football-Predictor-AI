import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPoissonLearningProfile, buildPoissonLearningProfile } from '../server/poissonLearning.ts';
import { loadBacktestStore, saveBacktestStore, upsertPreKickoffPrediction } from '../server/backtestStore.ts';
import { calculatePoissonPrediction } from '../src/shared/poisson.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';

function record(index: number, homeLambda: number, awayLambda: number, homeGoals: number, awayGoals: number): BacktestPredictionRecord {
  const poisson = calculatePoissonPrediction({
    homeAttackStrength: homeLambda / 1.48,
    homeDefenseStrength: 1,
    awayAttackStrength: awayLambda / 1.18,
    awayDefenseStrength: 1,
    leagueAvgHomeGoals: 1.48,
    leagueAvgAwayGoals: 1.18,
    usedLeagueBaselineFallback: false,
  });
  return {
    id: `league::${index}`,
    recordOrigin: 'pre_kickoff_saved',
    leagueSlug: 'test-league',
    leagueNameAr: 'اختبار',
    leagueNameEn: 'Test',
    eventId: String(index),
    matchDate: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
    predictedAt: new Date(Date.UTC(2026, 0, index + 1) - 6 * 60 * 60 * 1000).toISOString(),
    homeTeamId: '1',
    homeTeamNameAr: 'المضيف',
    homeTeamNameEn: 'Home',
    homeLogo: null,
    awayTeamId: '2',
    awayTeamNameAr: 'الضيف',
    awayTeamNameEn: 'Away',
    awayLogo: null,
    baselinePoisson: poisson,
    adjustedPoisson: poisson,
    rawAdjustedPoisson: poisson,
    hasAbsenceAdjustment: false,
    attackUnreplacedFactor: 0.5,
    defenseUnreplacedFactor: 0.35,
    absenceSummaryNote: '',
    status: 'completed',
    actualResult: {
      homeGoals,
      awayGoals,
      totalGoals: homeGoals + awayGoals,
      outcome: homeGoals > awayGoals ? '1' : homeGoals < awayGoals ? '2' : 'X',
      btts: homeGoals > 0 && awayGoals > 0,
      fetchedAt: new Date().toISOString(),
      source: 'ESPN Official Match Result',
    },
    evaluation: null,
  };
}

test('learning stays disabled until a sufficient real pre-kickoff sample exists', async () => {
  const profile = await buildPoissonLearningProfile(Array.from({ length: 20 }, (_, i) => record(i, 1.2, 1.0, 2, 1)));
  assert.equal(profile.active, false);
  assert.equal(profile.homeFactor, 1);
  assert.match(profile.note, /على الأقل/);
});

test('learning ignores historical walk-forward rows and incomplete records', async () => {
  const rows = Array.from({ length: 45 }, (_, i) => record(i, 1.2, 1.0, 1, 1));
  rows[0].recordOrigin = 'historical_walk_forward';
  rows[1].status = 'pending';
  const profile = await buildPoissonLearningProfile(rows);
  assert.equal(profile.sampleSize, 43);
});

test('learning excludes completed rows whose prediction timestamp is not before kickoff', async () => {
  const rows = Array.from({ length: 45 }, (_, i) => record(i, 1.2, 1.0, 1, 1));
  rows[0].predictedAt = rows[0].matchDate;
  rows[1].predictedAt = new Date(Date.parse(rows[1].matchDate) + 60 * 60 * 1000).toISOString();
  const profile = await buildPoissonLearningProfile(rows);
  assert.equal(profile.sampleSize, 43);
});

test('a passing learned correction remains shadow-only after chronological holdout validation', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => record(i, 1.1, 0.9, 1.8, 1.5));
  const profile = await buildPoissonLearningProfile(rows);
  assert.equal(profile.active, false);
  assert.ok(profile.homeFactor > 1);
  assert.ok(profile.awayFactor > 1);
  assert.ok((profile.calibratedValidationMae ?? Infinity) < (profile.baselineValidationMae ?? 0));
  assert.equal(profile.profileVersion, 0);
  assert.match(profile.note, /Shadow/);
  assert.ok(profile.baselineMarkets && profile.calibratedMarkets);
  assert.ok(profile.calibratedMarkets!.brier1X2 <= profile.baselineMarkets!.brier1X2 * 1.01 + 0.0001);
  assert.ok(profile.calibratedMarkets!.logLoss1X2 <= profile.baselineMarkets!.logLoss1X2 * 1.01 + 0.0001);
  assert.ok(profile.calibratedMarkets!.brierOver25 <= profile.baselineMarkets!.brierOver25 * 1.01 + 0.0001);
  assert.ok(profile.calibratedMarkets!.brierBtts <= profile.baselineMarkets!.brierBtts * 1.01 + 0.0001);
});

test('calibration rebuilds all Poisson markets from the corrected lambdas', () => {
  const original = calculatePoissonPrediction({
    homeAttackStrength: 1,
    homeDefenseStrength: 1,
    awayAttackStrength: 1,
    awayDefenseStrength: 1,
    leagueAvgHomeGoals: 1.48,
    leagueAvgAwayGoals: 1.18,
    usedLeagueBaselineFallback: false,
  });
  const profile = {
    active: true, version: 1 as const, profileVersion: 1, createdAt: new Date().toISOString(), sampleSize: 50, trainingSize: 35, validationSize: 15,
    homeFactor: 1.05, awayFactor: 0.95, baselineValidationMae: 0.8,
    calibratedValidationMae: 0.7, baselineMarkets: null, calibratedMarkets: null, note: 'test',
  };
  const originalSnapshot = structuredClone(original);
  const adjusted = applyPoissonLearningProfile(original, profile);
  const repeated = applyPoissonLearningProfile(original, profile);
  assert.deepEqual(repeated, adjusted, 'reapplying calibration to the raw Poisson snapshot must not compound factors');
  assert.deepEqual(original, originalSnapshot, 'the raw Poisson snapshot must remain unchanged');
  assert.notEqual(adjusted.lambdaHome, original.lambdaHome);
  assert.notEqual(adjusted.lambdaAway, original.lambdaAway);
  assert.notEqual(adjusted.over25Prob, original.over25Prob);
  assert.equal(adjusted.unifiedMarkets?.expectedTotalGoals, Number((adjusted.lambdaHome + adjusted.lambdaAway).toFixed(2)));
});

test('inactive calibration leaves the original Poisson prediction untouched', () => {
  const original = calculatePoissonPrediction({
    homeAttackStrength: 1,
    homeDefenseStrength: 1,
    awayAttackStrength: 1,
    awayDefenseStrength: 1,
    leagueAvgHomeGoals: 1.48,
    leagueAvgAwayGoals: 1.18,
    usedLeagueBaselineFallback: false,
  });
  const adjusted = applyPoissonLearningProfile(original, {
    active: false, version: 1, profileVersion: 0, createdAt: null, sampleSize: 0, trainingSize: 0, validationSize: 0,
    homeFactor: 1, awayFactor: 1, baselineValidationMae: null,
    calibratedValidationMae: null, baselineMarkets: null, calibratedMarkets: null, note: 'inactive',
  });
  assert.deepEqual(adjusted, original);
});


test('first pre-kickoff prediction snapshot is immutable when the match is re-analyzed', () => {
  const previous = loadBacktestStore();
  const id = `snapshot-immutability::${Date.now()}`;
  try {
    const first = record(9001, 1.1, 0.9, 1, 0);
    first.id = id;
    first.eventId = id;
    first.matchDate = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    first.predictedAt = new Date().toISOString();
    first.status = 'pending';
    first.actualResult = null;
    first.recordOrigin = 'pre_kickoff_saved';
    const changed = structuredClone(first);
    changed.adjustedPoisson = calculatePoissonPrediction({
      homeAttackStrength: 2, homeDefenseStrength: 1,
      awayAttackStrength: 0.5, awayDefenseStrength: 1,
      leagueAvgHomeGoals: 1.48, leagueAvgAwayGoals: 1.18,
      usedLeagueBaselineFallback: false,
    });
    changed.rawAdjustedPoisson = changed.adjustedPoisson;
    assert.deepEqual(upsertPreKickoffPrediction(first), { saved: true, alreadyTracked: false });
    assert.deepEqual(upsertPreKickoffPrediction(changed), { saved: false, alreadyTracked: true });
    const stored = loadBacktestStore().records.find((item) => item.id === id);
    assert.ok(stored);
    assert.deepEqual(stored!.adjustedPoisson, first.adjustedPoisson);
    assert.deepEqual(stored!.rawAdjustedPoisson, first.rawAdjustedPoisson);
  } finally {
    saveBacktestStore(previous);
  }
});
