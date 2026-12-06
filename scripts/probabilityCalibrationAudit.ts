import { getBacktestReport, runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import { calculateShrunkPoissonPrediction } from '../src/shared/poisson.ts';

type Market = 'homeWin' | 'draw' | 'awayWin' | 'over25' | 'btts';
type Outcome = 0 | 1;
interface Row {
  league: string;
  date: number;
  probabilities: Record<Market, number>;
  outcomes: Record<Market, Outcome>;
  oneXtwo: [number, number, number];
  actualOneXtwo: 0 | 1 | 2;
}
interface BinarySample { probability: number; outcome: Outcome }
interface LossPair { poisson: number; leagueAverage: number }

const leagues = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1'];
const labels: Record<Market, string> = {
  homeWin: 'فوز المضيف',
  draw: 'التعادل',
  awayWin: 'فوز الضيف',
  over25: 'Over 2.5',
  btts: 'BTTS',
};
const failures: Array<{ league: string; error: string }> = [];

for (const league of leagues) {
  try {
    const result = await runHistoricalWalkForwardBacktest(league, 120);
    console.log('[POISSON_AUDIT_LEAGUE]', JSON.stringify({
      league,
      evaluatedFixtures: result.evaluatedFixtures,
      addedCount: result.addedCount,
      skippedDuplicateCount: result.skippedDuplicateCount,
    }));
  } catch (error) {
    failures.push({ league, error: error instanceof Error ? error.message : String(error) });
    console.error('[POISSON_AUDIT_LEAGUE_FAILED]', JSON.stringify(failures[failures.length - 1]));
  }
}

const report = getBacktestReport({ origin: 'historical_walk_forward' });
const rows: Row[] = report.records
  .filter((record) => record.status === 'completed' && record.actualResult && record.strengthSnapshot)
  .sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate))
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
    const oneXtwoRaw = [
      poisson.homeWinProb / 100,
      poisson.drawProb / 100,
      poisson.awayWinProb / 100,
    ] as [number, number, number];
    const oneXtwoSum = oneXtwoRaw.reduce((sum, value) => sum + value, 0);
    if (!Number.isFinite(oneXtwoSum) || oneXtwoSum <= 0) return [];
    const oneXtwo = oneXtwoRaw.map((value) => value / oneXtwoSum) as [number, number, number];
    const actualOneXtwo: 0 | 1 | 2 = actual.outcome === '1' ? 0 : actual.outcome === 'X' ? 1 : 2;
    return [{
      league: record.leagueSlug,
      date: Date.parse(record.matchDate),
      probabilities: {
        homeWin: oneXtwo[0],
        draw: oneXtwo[1],
        awayWin: oneXtwo[2],
        over25: poisson.over25Prob / 100,
        btts: poisson.bttsYesProb / 100,
      },
      outcomes: {
        homeWin: actual.outcome === '1' ? 1 : 0,
        draw: actual.outcome === 'X' ? 1 : 0,
        awayWin: actual.outcome === '2' ? 1 : 0,
        over25: actual.totalGoals >= 3 ? 1 : 0,
        btts: actual.btts ? 1 : 0,
      },
      oneXtwo,
      actualOneXtwo,
    }];
  });

const splitIndex = Math.floor(rows.length * 0.7);
const training = rows.slice(0, splitIndex);
const holdout = rows.slice(splitIndex);
const marketKeys: Market[] = ['homeWin', 'draw', 'awayWin', 'over25', 'btts'];

const leagueRates = new Map<string, Record<Market, number>>();
const leagueOneXtwoRates = new Map<string, [number, number, number]>();
for (const league of leagues) {
  const sample = training.filter((row) => row.league === league);
  if (!sample.length) continue;
  const rates = {} as Record<Market, number>;
  for (const market of marketKeys) {
    rates[market] = sample.reduce((sum, row) => sum + row.outcomes[market], 0) / sample.length;
  }
  leagueRates.set(league, rates);
  leagueOneXtwoRates.set(league, [
    sample.filter((row) => row.actualOneXtwo === 0).length / sample.length,
    sample.filter((row) => row.actualOneXtwo === 1).length / sample.length,
    sample.filter((row) => row.actualOneXtwo === 2).length / sample.length,
  ]);
}

const clamp = (p: number) => Math.max(1e-6, Math.min(1 - 1e-6, p));
function binaryMetrics(samples: BinarySample[]) {
  if (!samples.length) return { count: 0, brier: null as number | null, logLoss: null as number | null };
  const brier = samples.reduce((sum, s) => sum + (clamp(s.probability) - s.outcome) ** 2, 0) / samples.length;
  const logLoss = samples.reduce((sum, s) => {
    const p = clamp(s.probability);
    return sum - (s.outcome ? Math.log(p) : Math.log(1 - p));
  }, 0) / samples.length;
  return { count: samples.length, brier: Number(brier.toFixed(6)), logLoss: Number(logLoss.toFixed(6)) };
}

function scorePairs(losses: LossPair[]) {
  if (!losses.length) return {
    count: 0, poissonBrier: null, leagueBrier: null, poissonLogLoss: null, leagueLogLoss: null,
    brierImprovement: null, logLossImprovement: null, brierImprovement95CI: null, logLossImprovement95CI: null,
    assessment: 'غير كافٍ',
  };
  const mean = (key: keyof LossPair) => losses.reduce((sum, item) => sum + item[key], 0) / losses.length;
  // Deterministic paired bootstrap: positive improvement means Poisson has lower loss.
  let seed = 0x5f3759df;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bootstrap = (key: keyof LossPair) => {
    const draws: number[] = [];
    for (let iteration = 0; iteration < 2000; iteration++) {
      let total = 0;
      for (let i = 0; i < losses.length; i++) {
        const item = losses[Math.floor(random() * losses.length)];
        total += item.leagueAverage - item.poisson;
      }
      draws.push(total / losses.length);
    }
    draws.sort((a, b) => a - b);
    return [draws[Math.floor(draws.length * 0.025)], draws[Math.floor(draws.length * 0.975)]];
  };
  const brierPairs = losses.map((item) => ({ poisson: item.poisson, leagueAverage: item.leagueAverage }));
  const brierCI = bootstrap('poisson');
  // Separate deterministic stream for log-loss CI.
  seed = 0x1234abcd;
  const logPairs = losses.map((item) => ({ poisson: item.logPoisson, leagueAverage: item.logLeague }));
  const logCI = (() => {
    const draws: number[] = [];
    for (let iteration = 0; iteration < 2000; iteration++) {
      let total = 0;
      for (let i = 0; i < logPairs.length; i++) {
        const item = logPairs[Math.floor(random() * logPairs.length)];
        total += item.leagueAverage - item.poisson;
      }
      draws.push(total / logPairs.length);
    }
    draws.sort((a, b) => a - b);
    return [draws[Math.floor(draws.length * 0.025)], draws[Math.floor(draws.length * 0.975)]];
  })();
  const brierImprovement = mean('leagueAverage') - mean('poisson');
  const logLossImprovement = losses.reduce((sum, item) => sum + item.logLeague - item.logPoisson, 0) / losses.length;
  const bothPositive = brierCI[0] > 0 && logCI[0] > 0;
  const bothNegative = brierCI[1] < 0 && logCI[1] < 0;
  return {
    count: losses.length,
    poissonBrier: Number(mean('poisson').toFixed(6)),
    leagueBrier: Number(mean('leagueAverage').toFixed(6)),
    poissonLogLoss: Number((losses.reduce((sum, item) => sum + item.logPoisson, 0) / losses.length).toFixed(6)),
    leagueLogLoss: Number((losses.reduce((sum, item) => sum + item.logLeague, 0) / losses.length).toFixed(6)),
    brierImprovement: Number(brierImprovement.toFixed(6)),
    logLossImprovement: Number(logLossImprovement.toFixed(6)),
    brierImprovement95CI: brierCI.map((v) => Number(v.toFixed(6))),
    logLossImprovement95CI: logCI.map((v) => Number(v.toFixed(6))),
    assessment: bothPositive ? 'edge إحصائي مدعوم في المقياسين'
      : bothNegative ? 'Poisson أضعف من متوسط الدوري'
        : 'لا يوجد دليل كافٍ على edge؛ الفرق قد يكون من تقلب العينة',
  };
}

const perMarket = marketKeys.map((market) => {
  const samples: BinarySample[] = holdout.map((row) => ({
    probability: row.probabilities[market],
    outcome: row.outcomes[market],
  }));
  const baselineSamples: BinarySample[] = holdout.map((row) => ({
    probability: leagueRates.get(row.league)?.[market] ?? 0.5,
    outcome: row.outcomes[market],
  }));
  const poissonMetrics = binaryMetrics(samples);
  const leagueMetrics = binaryMetrics(baselineSamples);
  const paired: Array<LossPair & { logPoisson: number; logLeague: number }> = holdout.map((row) => {
    const p = clamp(row.probabilities[market]);
    const base = clamp(leagueRates.get(row.league)?.[market] ?? 0.5);
    return {
      poisson: (p - row.outcomes[market]) ** 2,
      leagueAverage: (base - row.outcomes[market]) ** 2,
      logPoisson: -(row.outcomes[market] ? Math.log(p) : Math.log(1 - p)),
      logLeague: -(row.outcomes[market] ? Math.log(base) : Math.log(1 - base)),
    };
  });
  const scores = scorePairs(paired);
  return {
    market: labels[market],
    poisson: poissonMetrics,
    leagueAverage: leagueMetrics,
    pairedImprovement: scores,
  };
});

const oneXtwoPairs = holdout.map((row) => {
  const base = leagueOneXtwoRates.get(row.league) ?? [1 / 3, 1 / 3, 1 / 3];
  const poissonBrier = row.oneXtwo.reduce((sum, p, i) => sum + (p - (row.actualOneXtwo === i ? 1 : 0)) ** 2, 0);
  const leagueBrier = base.reduce((sum, p, i) => sum + (p - (row.actualOneXtwo === i ? 1 : 0)) ** 2, 0);
  return {
    poisson: poissonBrier,
    leagueAverage: leagueBrier,
    logPoisson: -Math.log(clamp(row.oneXtwo[row.actualOneXtwo])),
    logLeague: -Math.log(clamp(base[row.actualOneXtwo])),
  };
});
const oneXtwoSummary = scorePairs(oneXtwoPairs);

const summary = {
  totalCompletedRecords: rows.length,
  trainingCount: training.length,
  independentHoldoutCount: holdout.length,
  leagueCount: new Set(rows.map((row) => row.league)).size,
  recordsByLeague: Object.fromEntries(leagues.map((league) => [
    league,
    { total: rows.filter((row) => row.league === league).length, training: training.filter((row) => row.league === league).length, holdout: holdout.filter((row) => row.league === league).length },
  ])),
  split: '70% oldest chronological records for training/baselines; 30% newest untouched holdout',
  uncertainty: 'Paired bootstrap with 2,000 resamples; positive baseline-minus-Poisson improvement means Poisson is better. A meaningful edge requires the 95% CI lower bound above zero for BOTH Brier and Log Loss.',
  oneXtwo: {
    method: 'Multiclass Brier (sum of three squared class errors) and multiclass Log Loss of the actual result',
    poisson: {
      count: oneXtwoPairs.length,
      brier: Number((oneXtwoPairs.reduce((sum, x) => sum + x.poisson, 0) / Math.max(1, oneXtwoPairs.length)).toFixed(6)),
      logLoss: Number((oneXtwoPairs.reduce((sum, x) => sum + x.logPoisson, 0) / Math.max(1, oneXtwoPairs.length)).toFixed(6)),
    },
    leagueAverage: {
      count: oneXtwoPairs.length,
      brier: Number((oneXtwoPairs.reduce((sum, x) => sum + x.leagueAverage, 0) / Math.max(1, oneXtwoPairs.length)).toFixed(6)),
      logLoss: Number((oneXtwoPairs.reduce((sum, x) => sum + x.logLeague, 0) / Math.max(1, oneXtwoPairs.length)).toFixed(6)),
    },
    pairedImprovement: oneXtwoSummary,
  },
  oneVsRestAndGoalsMarkets: perMarket,
  failures,
};
console.log('[POISSON_VS_LEAGUE_AUDIT]', JSON.stringify(summary, null, 2));

if (rows.length < 150 || holdout.length < 45) {
  throw new Error(`Insufficient independent sample: ${rows.length} total and ${holdout.length} holdout; require >=150 total and >=45 untouched holdout.`);
}
if (failures.length === leagues.length) {
  throw new Error('Historical data provider failed for every requested league.');
}
