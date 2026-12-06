import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';
import {
  applyIsotonicCalibrator,
  applyPlattCalibrator,
  binaryBrier,
  binaryLogLoss,
  calibrationBands,
  fitIsotonicCalibrator,
  fitPlattCalibrator,
  trainingBaseRate,
  type BinaryCalibrationSample,
  type IsotonicCalibrator,
  type PlattCalibrator,
} from '../src/shared/probabilityCalibration.ts';

type Market = 'draw' | 'away' | 'btts';
interface Row {
  league: string;
  date: number;
  probabilities: Record<Market, number>;
  outcomes: Record<Market, 0 | 1>;
}
const markets: Market[] = ['draw', 'away', 'btts'];
const labels: Record<Market, string> = { draw: 'التعادل', away: 'فوز الضيف', btts: 'BTTS' };
const failures: Array<{ league: string; error: string }> = [];

for (const league of ['eng.1', 'esp.1', 'ger.1']) {
  try {
    await runHistoricalWalkForwardBacktest(league, 120);
  } catch (error) {
    failures.push({ league, error: error instanceof Error ? error.message : String(error) });
  }
}

const report = getBacktestReport({ origin: 'historical_walk_forward' });
const rows: Row[] = report.records
  .filter((record) => record.status === 'completed' && record.actualResult && record.strengthSnapshot)
  .sort((a, b) => new Date(a.matchDate).getTime() - new Date(b.matchDate).getTime())
  .flatMap((record) => {
    const snapshot = record.strengthSnapshot!;
    const actual = record.actualResult!;
    const { poisson } = calculateShrunkPoissonPrediction({
      homeAttackStrength: snapshot.homeAttackStrength,
      homeDefenseStrength: snapshot.homeDefenseStrength,
      awayAttackStrength: snapshot.awayAttackStrength,
      awayDefenseStrength: snapshot.awayDefenseStrength,
      homeSampleMatches: snapshot.homeSampleMatches,
      awaySampleMatches: snapshot.awaySampleMatches,
      homeRank: snapshot.homeRank,
      awayRank: snapshot.awayRank,
      leagueSize: snapshot.leagueSize,
      leagueAvgHomeGoals: snapshot.leagueAvgHomeGoals,
      leagueAvgAwayGoals: snapshot.leagueAvgAwayGoals,
      usedLeagueBaselineFallback: snapshot.usedLeagueBaselineFallback,
      priorMatches: 12,
    });
    return [{
      league: record.leagueSlug,
      date: Date.parse(record.matchDate),
      probabilities: {
        draw: poisson.drawProb / 100,
        away: poisson.awayWinProb / 100,
        btts: poisson.bttsYesProb / 100,
      },
      outcomes: {
        draw: actual.outcome === 'X' ? 1 : 0,
        away: actual.outcome === '2' ? 1 : 0,
        btts: actual.btts ? 1 : 0,
      },
    }];
  });

const splitIndex = Math.floor(rows.length * 0.7);
const training = rows.slice(0, splitIndex);
const holdout = rows.slice(splitIndex);
const models = new Map<string, IsotonicCalibrator>();
const plattModels = new Map<string, PlattCalibrator>();
const baseRates = new Map<string, number>();
const modelCounts: Record<string, number> = {};

for (const league of ['eng.1', 'esp.1', 'ger.1']) {
  const leagueTraining = training.filter((row) => row.league === league);
  for (const market of markets) {
    const samples: BinaryCalibrationSample[] = leagueTraining.map((row) => ({
      probability: row.probabilities[market],
      outcome: row.outcomes[market],
    }));
    const key = `${league}::${market}`;
    const model = fitIsotonicCalibrator(samples);
    if (model) models.set(key, model);
    const platt = fitPlattCalibrator(samples);
    if (platt) plattModels.set(key, platt);
    const rate = trainingBaseRate(samples);
    if (rate !== null) baseRates.set(key, rate);
    modelCounts[key] = samples.length;
  }
}

function metric(rowsToScore: Row[], market: Market, kind: 'raw' | 'isotonic' | 'platt' | 'league_base', highOnly = false) {
  const samples: BinaryCalibrationSample[] = [];
  for (const row of rowsToScore) {
    const raw = row.probabilities[market];
    if (highOnly && raw < 0.65) continue;
    const key = `${row.league}::${market}`;
    const model = models.get(key);
    const platt = plattModels.get(key);
    const base = baseRates.get(key);
    const probability = kind === 'raw' ? raw
      : kind === 'isotonic' ? (model ? applyIsotonicCalibrator(raw, model) : raw)
        : kind === 'platt' ? (platt ? applyPlattCalibrator(raw, platt) : raw)
          : (base ?? raw);
    samples.push({ probability, outcome: row.outcomes[market] });
  }
  return {
    count: samples.length,
    brier: binaryBrier(samples),
    logLoss: binaryLogLoss(samples),
  };
}

const results = markets.map((market) => {
  const raw = metric(holdout, market, 'raw');
  const isotonic = metric(holdout, market, 'isotonic');
  const platt = metric(holdout, market, 'platt');
  const leagueAverage = metric(holdout, market, 'league_base');
  const highRaw = metric(holdout, market, 'raw', true);
  const highIsotonic = metric(holdout, market, 'isotonic', true);
  const highPlatt = metric(holdout, market, 'platt', true);
  const highLeagueAverage = metric(holdout, market, 'league_base', true);
  const improvedVsRaw = isotonic.brier !== null && isotonic.logLoss !== null &&
    raw.brier !== null && raw.logLoss !== null &&
    isotonic.brier < raw.brier && isotonic.logLoss < raw.logLoss;
  const improvedVsLeague = isotonic.brier !== null && isotonic.logLoss !== null &&
    leagueAverage.brier !== null && leagueAverage.logLoss !== null &&
    isotonic.brier < leagueAverage.brier && isotonic.logLoss < leagueAverage.logLoss;
  const highImprovedVsRaw = highIsotonic.brier !== null && highIsotonic.logLoss !== null &&
    highRaw.brier !== null && highRaw.logLoss !== null &&
    highIsotonic.brier < highRaw.brier && highIsotonic.logLoss < highRaw.logLoss;
  const plattImprovedVsRaw = platt.brier !== null && platt.logLoss !== null && raw.brier !== null && raw.logLoss !== null &&
    platt.brier < raw.brier && platt.logLoss < raw.logLoss;
  const plattImprovedVsLeague = platt.brier !== null && platt.logLoss !== null && leagueAverage.brier !== null && leagueAverage.logLoss !== null &&
    platt.brier < leagueAverage.brier && platt.logLoss < leagueAverage.logLoss;
  const highPlattImprovedVsRaw = highPlatt.brier !== null && highPlatt.logLoss !== null && highRaw.brier !== null && highRaw.logLoss !== null &&
    highPlatt.brier < highRaw.brier && highPlatt.logLoss < highRaw.logLoss;
  const holdoutSamples: BinaryCalibrationSample[] = holdout.map((row) => ({
    probability: row.probabilities[market],
    outcome: row.outcomes[market],
  }));
  return {
    market: labels[market],
    trainingCount: training.length,
    holdoutCount: holdout.length,
    trainedLeagueModels: ['eng.1', 'esp.1', 'ger.1'].filter((league) => models.has(`${league}::${market}`)).length,
    trainingCountsByLeague: Object.fromEntries(['eng.1', 'esp.1', 'ger.1'].map((league) => [league, modelCounts[`${league}::${market}`] ?? 0])),
    holdout: { poisson: raw, isotonic, platt, leagueAverage },
    highConfidenceRawAtLeast65Pct: { poisson: highRaw, isotonic: highIsotonic, platt: highPlatt, leagueAverage: highLeagueAverage },
    calibrationBands: calibrationBands(holdoutSamples),
    improvedVsRawOnBothMetrics: improvedVsRaw,
    improvedVsLeagueAverageOnBothMetrics: improvedVsLeague,
    highConfidenceImprovedVsRawOnBothMetrics: highImprovedVsRaw,
    plattImprovedVsRawOnBothMetrics: plattImprovedVsRaw,
    plattImprovedVsLeagueAverageOnBothMetrics: plattImprovedVsLeague,
    highConfidencePlattImprovedVsRawOnBothMetrics: highPlattImprovedVsRaw,
    eligibleForActivation: plattImprovedVsRaw && plattImprovedVsLeague && (market !== 'btts' || highPlattImprovedVsRaw),
  };
});

const summary = {
  totalWalkForwardRecords: rows.length,
  trainingCount: training.length,
  independentHoldoutCount: holdout.length,
  chronologicalSplit: '70% oldest training / 30% newest untouched holdout',
  method: 'Per-league isotonic regression and regularized Platt scaling, fit only on the chronological training segment; league-average baseline estimated from training only',
  markets: results,
  activationDecision: results.every((result) => result.eligibleForActivation)
    ? 'PASS: regularized Platt improved Brier and Log Loss against raw Poisson and the league-average baseline for all requested markets; BTTS also improved in raw >=65% cases.'
    : 'NO ACTIVATION: regularized Platt did not pass every independent-holdout improvement gate. Raw Poisson probabilities remain unchanged.',
  failures,
};
console.log('[PROBABILITY_CALIBRATION_AUDIT]', JSON.stringify(summary, null, 2));

if (rows.length < 100 || holdout.length < 30) {
  throw new Error(`Insufficient chronological calibration sample: ${rows.length} total, ${holdout.length} holdout; require >=100 total and >=30 holdout.`);
}
