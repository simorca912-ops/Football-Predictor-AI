import { readFile, mkdir, writeFile } from 'node:fs/promises';
import {
  calculateShrunkPoissonPrediction,
  buildUnifiedPoissonMatrix,
  computeSplitStats,
  computeTeamStrengths,
} from '../src/shared/poisson.ts';
import type { MatchRecord } from '../src/shared/types.ts';
import {
  fitPlattOvr1X2, applyPlattOvr1X2, fitPlattCalibrator, applyPlattCalibrator,
  fitIsotonicCalibrator, applyIsotonicCalibrator,
} from '../src/shared/probabilityCalibration.ts';

type Fixture = {
  eventId: string; date: string; homeTeamId: string; homeTeam: string;
  awayTeamId: string; awayTeam: string; homeGoals: number; awayGoals: number;
};
type Season = { requestedSeason: number; fixtures: Fixture[] };
type RoleStats = { scored: number; expected: number; conceded: number; concededExpected: number; n: number };
type TeamRoles = { home: RoleStats; away: RoleStats };
type Prob = { home: number; draw: number; away: number; over25: number; bttsYes: number };
type Prediction = { fixture: Fixture; season: number; baseline: Prob; lambdas: [number, number]; candidates: Record<string, Prob>; candidateLambdas: Record<string, [number, number]> };
type Outcome = '1' | 'X' | '2';

const ALPHAS = [0, 0.10, 0.20, 0.35, 0.50, 0.75, 1] as const;
const MIN_LEAGUE_HISTORY = 30;
const MIN_TEAM_HISTORY = 3;
const BUFFER_MS = 6 * 60 * 60 * 1000;
const PRIOR_STRENGTH = 8;
const FACTOR_MIN = 0.75;
const FACTOR_MAX = 1.25;
const DEVELOPMENT_SEASONS = new Set([2020, 2021, 2022, 2023]);
const EPS = 1e-9;

function emptyRole(): RoleStats { return { scored: 0, expected: 0, conceded: 0, concededExpected: 0, n: 0 }; }
function getRoles(map: Map<string, TeamRoles>, id: string): TeamRoles {
  let value = map.get(id);
  if (!value) { value = { home: emptyRole(), away: emptyRole() }; map.set(id, value); }
  return value;
}
function addRole(r: RoleStats, scored: number, expected: number, conceded: number, concededExpected: number) {
  r.scored += scored; r.expected += expected; r.conceded += conceded; r.concededExpected += concededExpected; r.n++;
}
function factor(goals: number, expected: number, n: number): number {
  if (n < MIN_TEAM_HISTORY || expected <= 0) return 1;
  return Math.max(FACTOR_MIN, Math.min(FACTOR_MAX, (goals + PRIOR_STRENGTH) / (expected + PRIOR_STRENGTH)));
}
function clampLambda(v: number): number { return Number(Math.max(0.25, Math.min(4.2, v)).toFixed(2)); }
function matrixProb(lambdaHome: number, lambdaAway: number): Prob {
  const { markets } = buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14);
  return {
    home: markets.homeWinProb / 100, draw: markets.drawProb / 100, away: markets.awayWinProb / 100,
    over25: markets.over25Prob / 100, bttsYes: markets.bttsYesProb / 100,
  };
}
function toProb(p: any): Prob {
  return {
    home: p.homeWinProb / 100, draw: p.drawProb / 100, away: p.awayWinProb / 100,
    over25: p.over25Prob / 100, bttsYes: p.bttsYesProb / 100,
  };
}
function buildTable(prior: Fixture[]) {
  const stats = new Map<string, { played: number; points: number; gf: number; ga: number }>();
  let homeGoals = 0, awayGoals = 0;
  for (const f of prior) {
    homeGoals += f.homeGoals; awayGoals += f.awayGoals;
    const h = stats.get(f.homeTeamId) ?? { played: 0, points: 0, gf: 0, ga: 0 };
    const a = stats.get(f.awayTeamId) ?? { played: 0, points: 0, gf: 0, ga: 0 };
    h.played++; a.played++;
    h.gf += f.homeGoals; h.ga += f.awayGoals;
    a.gf += f.awayGoals; a.ga += f.homeGoals;
    h.points += f.homeGoals > f.awayGoals ? 3 : f.homeGoals === f.awayGoals ? 1 : 0;
    a.points += f.awayGoals > f.homeGoals ? 3 : f.awayGoals === f.homeGoals ? 1 : 0;
    stats.set(f.homeTeamId, h); stats.set(f.awayTeamId, a);
  }
  const sorted = [...stats.entries()].sort((a, b) =>
    b[1].points - a[1].points ||
    (b[1].gf - b[1].ga) - (a[1].gf - a[1].ga) ||
    b[1].gf - a[1].gf
  );
  const rank = new Map<string, number>();
  sorted.forEach(([id], i) => rank.set(id, i + 1));
  const ppg = new Map<string, number>();
  for (const [id, s] of stats) if (s.played) ppg.set(id, s.points / s.played);
  return {
    stats, rank, ppg,
    leagueAvgHomeGoals: prior.length >= 20 ? Number((homeGoals / prior.length).toFixed(3)) : 1.48,
    leagueAvgAwayGoals: prior.length >= 20 ? Number((awayGoals / prior.length).toFixed(3)) : 1.18,
    fallback: prior.length < 20,
  };
}
function teamRecords(teamId: string, prior: Fixture[], table: ReturnType<typeof buildTable>): MatchRecord[] {
  const rows: MatchRecord[] = [];
  for (const f of prior) {
    const isHome = f.homeTeamId === teamId;
    if (!isHome && f.awayTeamId !== teamId) continue;
    const opponentId = isHome ? f.awayTeamId : f.homeTeamId;
    const goalsFor = isHome ? f.homeGoals : f.awayGoals;
    const goalsAgainst = isHome ? f.awayGoals : f.homeGoals;
    const opponentName = isHome ? f.awayTeam : f.homeTeam;
    rows.push({
      id: f.eventId, date: f.date, isHome, opponentId, opponentNameEn: opponentName,
      opponentNameAr: opponentName, opponentLogo: null, opponentRank: table.rank.get(opponentId) ?? null,
      opponentPPG: table.ppg.get(opponentId) ?? null, goalsFor, goalsAgainst,
      result: goalsFor > goalsAgainst ? 'W' : goalsFor < goalsAgainst ? 'L' : 'D',
      xG: null, xGA: null, shots: null, shotsOnTarget: null, possession: null, redCards: null,
    });
  }
  return rows;
}
function baselinePrediction(f: Fixture, prior: Fixture[]) {
  const table = buildTable(prior);
  const homeRecords = teamRecords(f.homeTeamId, prior, table);
  const awayRecords = teamRecords(f.awayTeamId, prior, table);
  const homeLast5 = homeRecords.slice(-5), awayLast5 = awayRecords.slice(-5);
  const homeSeason = computeSplitStats(homeRecords), awaySeason = computeSplitStats(awayRecords);
  const homeVenue = computeSplitStats(homeRecords.filter(x => x.isHome));
  const awayVenue = computeSplitStats(awayRecords.filter(x => !x.isHome));
  const homeStrength = computeTeamStrengths({
    last5Matches: homeLast5, venueMatchesLast5: homeLast5.filter(x => x.isHome),
    seasonVenueSplit: homeVenue, seasonOverallSplit: homeSeason,
    leagueAvgScoredForVenue: table.leagueAvgHomeGoals, leagueAvgConcededForVenue: table.leagueAvgAwayGoals,
    congestionPenaltyFactor: 1, venue: 'home',
  });
  const awayStrength = computeTeamStrengths({
    last5Matches: awayLast5, venueMatchesLast5: awayLast5.filter(x => !x.isHome),
    seasonVenueSplit: awayVenue, seasonOverallSplit: awaySeason,
    leagueAvgScoredForVenue: table.leagueAvgAwayGoals, leagueAvgConcededForVenue: table.leagueAvgHomeGoals,
    congestionPenaltyFactor: 1, venue: 'away',
  });
  const prediction = calculateShrunkPoissonPrediction({
    homeAttackStrength: homeStrength.rawAttackStrength, homeDefenseStrength: homeStrength.rawDefenseStrength,
    awayAttackStrength: awayStrength.rawAttackStrength, awayDefenseStrength: awayStrength.rawDefenseStrength,
    homeSampleMatches: homeSeason.played, awaySampleMatches: awaySeason.played,
    homeRank: table.rank.get(f.homeTeamId) ?? null, awayRank: table.rank.get(f.awayTeamId) ?? null,
    leagueSize: 20, leagueAvgHomeGoals: table.leagueAvgHomeGoals,
    leagueAvgAwayGoals: table.leagueAvgAwayGoals, usedLeagueBaselineFallback: table.fallback,
  }).poisson;
  return {
    table, homeRecords, awayRecords, prediction,
    eligible: prior.length >= MIN_LEAGUE_HISTORY && homeRecords.length >= MIN_TEAM_HISTORY && awayRecords.length >= MIN_TEAM_HISTORY,
  };
}
function profileRoles(prior: Prediction[]) {
  const map = new Map<string, TeamRoles>();
  for (const p of prior) {
    const [lh, la] = p.lambdas;
    addRole(getRoles(map, p.fixture.homeTeamId).home, p.fixture.homeGoals, lh, p.fixture.awayGoals, la);
    addRole(getRoles(map, p.fixture.awayTeamId).away, p.fixture.awayGoals, la, p.fixture.homeGoals, lh);
  }
  return map;
}
function adjustedPrediction(base: Prediction, roles: Map<string, TeamRoles>, alpha: number): { prob: Prob; lambdas: [number, number] } {
  if (alpha === 0) return { prob: base.baseline, lambdas: base.lambdas };
  const home = roles.get(base.fixture.homeTeamId) ?? { home: emptyRole(), away: emptyRole() };
  const away = roles.get(base.fixture.awayTeamId) ?? { home: emptyRole(), away: emptyRole() };
  const homeAttack = 1 + alpha * (factor(home.home.scored, home.home.expected, home.home.n) - 1);
  const homeDefence = 1 + alpha * (factor(home.home.conceded, home.home.concededExpected, home.home.n) - 1);
  const awayAttack = 1 + alpha * (factor(away.away.scored, away.away.expected, away.away.n) - 1);
  const awayDefence = 1 + alpha * (factor(away.away.conceded, away.away.concededExpected, away.away.n) - 1);
  const lh = clampLambda(base.lambdas[0] * homeAttack * awayDefence);
  const la = clampLambda(base.lambdas[1] * awayAttack * homeDefence);
  return { prob: matrixProb(lh, la), lambdas: [lh, la] };
}
function mean(xs: number[]): number { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }
function ece(rows: Array<{ confidence: number; hit: number }>): number {
  if (!rows.length) return 0;
  let total = 0;
  for (let b = 0; b < 10; b++) {
    const part = rows.filter(x => x.confidence >= b / 10 && (b === 9 ? x.confidence <= 1 : x.confidence < (b + 1) / 10));
    if (part.length) total += part.length / rows.length * Math.abs(mean(part.map(x => x.confidence)) - mean(part.map(x => x.hit)));
  }
  return total;
}
function outcome(f: Fixture): Outcome { return f.homeGoals > f.awayGoals ? '1' : f.homeGoals < f.awayGoals ? '2' : 'X'; }
function metrics1x2(rows: Prediction[], key: 'baseline' | string) {
  const probs = rows.map(x => key === 'baseline' ? x.baseline : x.candidates[key]);
  const hits = rows.map((x, i) => Number((probs[i].home >= probs[i].draw && probs[i].home >= probs[i].away ? '1' : probs[i].draw >= probs[i].away ? 'X' : '2') === outcome(x.fixture)));
  const brier = mean(rows.map((x, i) => {
    const o = outcome(x.fixture), p = probs[i];
    return (p.home - Number(o === '1')) ** 2 + (p.draw - Number(o === 'X')) ** 2 + (p.away - Number(o === '2')) ** 2;
  }));
  const logLoss = mean(rows.map((x, i) => -Math.log(Math.max(EPS, probs[i][outcome(x.fixture) === '1' ? 'home' : outcome(x.fixture) === 'X' ? 'draw' : 'away']))));
  return { n: rows.length, accuracyPct: 100 * mean(hits), brier, logLoss, ece: ece(probs.map((p, i) => ({ confidence: Math.max(p.home, p.draw, p.away), hit: hits[i] }))) };
}
function metricsBinary(rows: Prediction[], key: 'baseline' | string, market: 'over25' | 'under25' | 'bttsYes' | 'bttsNo') {
  const probs = rows.map(x => {
    const p = key === 'baseline' ? x.baseline : x.candidates[key];
    return market === 'under25' ? 1 - p.over25 : market === 'bttsNo' ? 1 - p.bttsYes : p[market];
  });
  const actuals = rows.map(x => market === 'over25' ? Number(x.fixture.homeGoals + x.fixture.awayGoals >= 3)
    : market === 'under25' ? Number(x.fixture.homeGoals + x.fixture.awayGoals <= 2)
    : market === 'bttsYes' ? Number(x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0)
    : Number(x.fixture.homeGoals === 0 || x.fixture.awayGoals === 0));
  const hits = probs.map((p, i) => Number((p >= 0.5) === Boolean(actuals[i])));
  return {
    n: rows.length, accuracyPct: 100 * mean(hits),
    brier: mean(probs.map((p, i) => (p - actuals[i]) ** 2)),
    logLoss: mean(probs.map((p, i) => -Math.log(Math.max(EPS, actuals[i] ? p : 1 - p)))),
    ece: ece(probs.map((p, i) => ({ confidence: Math.max(p, 1 - p), hit: hits[i] }))),
  };
}
function selectAlpha(dev: Prediction[], market: '1X2' | 'over25' | 'under25' | 'bttsYes' | 'bttsNo') {
  const scored = ALPHAS.map(a => {
    const key = a.toFixed(2);
    const m = market === '1X2' ? metrics1x2(dev, key) : metricsBinary(dev, key, market);
    return { alpha: a, metrics: m };
  }).sort((a, b) => a.metrics.logLoss - b.metrics.logLoss);
  return { selected: scored[0].alpha.toFixed(2), grid: scored };
}
function compareMarket(dev: Prediction[], holdout: Prediction[], market: '1X2' | 'over25' | 'under25' | 'bttsYes' | 'bttsNo') {
  const chosen = selectAlpha(dev, market);
  const base = market === '1X2' ? metrics1x2(holdout, 'baseline') : metricsBinary(holdout, 'baseline', market);
  const candidate = market === '1X2' ? metrics1x2(holdout, chosen.selected) : metricsBinary(holdout, chosen.selected, market);
  return {
    selectedAlpha: Number(chosen.selected), developmentAlphaGrid: chosen.grid,
    holdout: { baseline: base, candidate, deltaCandidateMinusBaseline: {
      accuracyPp: candidate.accuracyPct - base.accuracyPct,
      brier: candidate.brier - base.brier, logLoss: candidate.logLoss - base.logLoss, ece: candidate.ece - base.ece,
    } },
  };
}


type Prob1X2 = [number, number, number];
function probTriplet(p: Prob): Prob1X2 { return [p.home, p.draw, p.away]; }
function metrics1x2WithProbabilities(rows: Prediction[], probabilities: Prob1X2[]) {
  const hits = rows.map((x, i) => {
    const p = probabilities[i];
    const predicted: Outcome = p[0] >= p[1] && p[0] >= p[2] ? '1' : p[1] >= p[2] ? 'X' : '2';
    return Number(predicted === outcome(x.fixture));
  });
  return {
    n: rows.length, accuracyPct: 100 * mean(hits),
    brier: mean(rows.map((x, i) => {
      const p = probabilities[i], o = outcome(x.fixture);
      return (p[0] - Number(o === '1')) ** 2 + (p[1] - Number(o === 'X')) ** 2 + (p[2] - Number(o === '2')) ** 2;
    })),
    logLoss: mean(rows.map((x, i) => -Math.log(Math.max(EPS, probabilities[i][outcome(x.fixture) === '1' ? 0 : outcome(x.fixture) === 'X' ? 1 : 2])))),
    ece: ece(probabilities.map((p, i) => ({ confidence: Math.max(...p), hit: hits[i] }))),
  };
}
function metricsBinaryWithProbabilities(rows: Prediction[], probabilities: number[], market: 'over25' | 'bttsYes', inverted = false) {
  const actuals = rows.map(x => market === 'over25'
    ? Number(inverted ? x.fixture.homeGoals + x.fixture.awayGoals <= 2 : x.fixture.homeGoals + x.fixture.awayGoals >= 3)
    : Number(inverted ? x.fixture.homeGoals === 0 || x.fixture.awayGoals === 0 : x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0));
  const hits = probabilities.map((p, i) => Number((p >= 0.5) === Boolean(actuals[i])));
  return {
    n: rows.length, accuracyPct: 100 * mean(hits),
    brier: mean(probabilities.map((p, i) => (p - actuals[i]) ** 2)),
    logLoss: mean(probabilities.map((p, i) => -Math.log(Math.max(EPS, actuals[i] ? p : 1 - p)))),
    ece: ece(probabilities.map((p, i) => ({ confidence: Math.max(p, 1 - p), hit: hits[i] }))),
  };
}
function applyTemperature(p: Prob1X2, temperature: number): Prob1X2 {
  const values = p.map(v => Math.pow(Math.max(EPS, v), 1 / temperature));
  const sum = values.reduce((a, b) => a + b, 0);
  return values.map(v => v / sum) as Prob1X2;
}
function fitClassBias(dev: Prediction[]) {
  const actualRates = [0, 1, 2].map(i => mean(dev.map(x => Number((outcome(x.fixture) === (i === 0 ? '1' : i === 1 ? 'X' : '2'))))));
  const predictedRates = [0, 1, 2].map(i => mean(dev.map(x => probTriplet(x.baseline)[i])));
  const offsets = actualRates.map((rate, i) => Math.log(Math.max(EPS, rate) / Math.max(EPS, predictedRates[i])));
  const grid = Array.from({ length: 11 }, (_, i) => i / 10).map(gamma => {
    const calibrated = dev.map(x => {
      const raw = probTriplet(x.baseline).map((p, i) => p * Math.exp(gamma * offsets[i]));
      const sum = raw.reduce((a, b) => a + b, 0);
      return raw.map(v => v / sum) as Prob1X2;
    });
    return { gamma, metrics: metrics1x2WithProbabilities(dev, calibrated) };
  }).sort((a, b) => a.metrics.logLoss - b.metrics.logLoss);
  const selectedGamma = grid[0].gamma;
  const apply = (rows: Prediction[]) => rows.map(x => {
    const raw = probTriplet(x.baseline).map((p, i) => p * Math.exp(selectedGamma * offsets[i]));
    const sum = raw.reduce((a, b) => a + b, 0);
    return raw.map(v => v / sum) as Prob1X2;
  });
  return { selectedGamma, actualRates, predictedRates, offsets, grid, apply };
}
function fitTemperature(dev: Prediction[]) {
  const temperatures = [0.60, 0.70, 0.80, 0.90, 1, 1.10, 1.20, 1.30, 1.40, 1.50, 1.75, 2.00];
  const grid = temperatures.map(temperature => ({
    temperature,
    metrics: metrics1x2WithProbabilities(dev, dev.map(x => applyTemperature(probTriplet(x.baseline), temperature))),
  })).sort((a, b) => a.metrics.logLoss - b.metrics.logLoss);
  const selectedTemperature = grid[0].temperature;
  return { selectedTemperature, grid, apply: (rows: Prediction[]) => rows.map(x => applyTemperature(probTriplet(x.baseline), selectedTemperature)) };
}

function lossArrays1x2(rows: Prediction[], probabilities: Prob1X2[]) {
  return {
    brier: rows.map((x, i) => {
      const p = probabilities[i], o = outcome(x.fixture);
      return (p[0] - Number(o === '1')) ** 2 + (p[1] - Number(o === 'X')) ** 2 + (p[2] - Number(o === '2')) ** 2;
    }),
    logLoss: rows.map((x, i) => -Math.log(Math.max(EPS, probabilities[i][outcome(x.fixture) === '1' ? 0 : outcome(x.fixture) === 'X' ? 1 : 2]))),
  };
}
function lossArraysBinary(rows: Prediction[], probabilities: number[], market: 'over25' | 'bttsYes') {
  const actuals = rows.map(x => market === 'over25'
    ? Number(x.fixture.homeGoals + x.fixture.awayGoals >= 3)
    : Number(x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0));
  return {
    brier: probabilities.map((p, i) => (p - actuals[i]) ** 2),
    logLoss: probabilities.map((p, i) => -Math.log(Math.max(EPS, actuals[i] ? p : 1 - p))),
  };
}
function pairedClusterBootstrap(rows: Prediction[], base: { brier: number[]; logLoss: number[] }, candidate: { brier: number[]; logLoss: number[] }, seedText: string) {
  const clusters = new Map<string, number[]>();
  rows.forEach((x, i) => {
    const day = x.fixture.date.slice(0, 10);
    clusters.set(day, [...(clusters.get(day) ?? []), i]);
  });
  const groups = [...clusters.values()];
  const brierDiff = base.brier.map((v, i) => v - candidate.brier[i]);
  const logLossDiff = base.logLoss.map((v, i) => v - candidate.logLoss[i]);
  let seed = [...seedText].reduce((s, ch) => (s * 31 + ch.charCodeAt(0)) >>> 0, 0x9e3779b9);
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
  const draws: Array<{ brier: number; logLoss: number }> = [];
  for (let iteration = 0; iteration < 2000; iteration++) {
    let n = 0, brier = 0, logLoss = 0;
    for (let g = 0; g < groups.length; g++) {
      const selected = groups[Math.floor(random() * groups.length)];
      for (const index of selected) {
        n++;
        brier += brierDiff[index];
        logLoss += logLossDiff[index];
      }
    }
    draws.push({ brier: brier / n, logLoss: logLoss / n });
  }
  const quantile = (values: number[], q: number) => {
    const sorted = [...values].sort((x, y) => x - y);
    return sorted[Math.floor((sorted.length - 1) * q)];
  };
  const mean = (values: number[]) => values.reduce((s, x) => s + x, 0) / values.length;
  const brierImprovement = mean(brierDiff), logLossImprovement = mean(logLossDiff);
  const brierPermutation: number[] = [], logLossPermutation: number[] = [];
  const permutationReplicates = 10000;
  for (let iteration = 0; iteration < permutationReplicates; iteration++) {
    let brier = 0, logLoss = 0;
    for (const group of groups) {
      const sign = random() < 0.5 ? -1 : 1;
      for (const index of group) {
        brier += sign * brierDiff[index];
        logLoss += sign * logLossDiff[index];
      }
    }
    brierPermutation.push(brier / rows.length);
    logLossPermutation.push(logLoss / rows.length);
  }
  return {
    n: rows.length, dayClusters: groups.length, bootstrapReplicates: draws.length, permutationReplicates,
    brierImprovement,
    brier95CI: [quantile(draws.map(x => x.brier), 0.025), quantile(draws.map(x => x.brier), 0.975)],
    brierOneSidedP: (1 + brierPermutation.filter(x => x >= brierImprovement).length) / (permutationReplicates + 1),
    logLossImprovement,
    logLoss95CI: [quantile(draws.map(x => x.logLoss), 0.025), quantile(draws.map(x => x.logLoss), 0.975)],
    logLossOneSidedP: (1 + logLossPermutation.filter(x => x >= logLossImprovement).length) / (permutationReplicates + 1),
    significanceMethod: 'Paired date-cluster sign-flip permutation under the zero-mean null; percentile date-cluster bootstrap intervals.',
    positiveMeansBetter: true,
  };
}
function holmAdjust(tests: Array<{ id: string; p: number }>) {
  const sorted = [...tests].sort((a, b) => a.p - b.p);
  const adjusted: Record<string, number> = {};
  let running = 0;
  sorted.forEach((item, index) => {
    running = Math.max(running, Math.min(1, (sorted.length - index) * item.p));
    adjusted[item.id] = running;
  });
  return adjusted;
}
function calibrationResearch(dev: Prediction[], holdout: Prediction[]) {
  const base1x2 = holdout.map(x => probTriplet(x.baseline));
  const base1x2Loss = lossArrays1x2(holdout, base1x2);
  const classBias = fitClassBias(dev);
  const temperature = fitTemperature(dev);
  const ovr = fitPlattOvr1X2(dev.map(x => ({ probabilities: probTriplet(x.baseline), outcome: outcome(x.fixture) })));
  if (!ovr) throw new Error('OVR Platt calibration failed to fit on development sample.');
  const classBiasValues = classBias.apply(holdout);
  const temperatureValues = temperature.apply(holdout);
  const ovrHoldout = holdout.map(x => applyPlattOvr1X2(probTriplet(x.baseline), ovr));
  const tests: Array<{ id: string; p: number }> = [];
  const addOneXtwoEvidence = (id: string, values: Prob1X2[]) => {
    const paired = pairedClusterBootstrap(holdout, base1x2Loss, lossArrays1x2(holdout, values), id);
    tests.push({ id: `${id}:brier`, p: paired.brierOneSidedP }, { id: `${id}:logLoss`, p: paired.logLossOneSidedP });
    return paired;
  };
  const oneXtwo: Record<string, any> = {
    baseline: metrics1x2WithProbabilities(holdout, base1x2),
    classBias: { selectedGamma: classBias.selectedGamma, developmentGrid: classBias.grid, holdout: metrics1x2WithProbabilities(holdout, classBiasValues),
      pairedEvidence: addOneXtwoEvidence('1X2-class-bias', classBiasValues) },
    temperature: { selectedTemperature: temperature.selectedTemperature, developmentGrid: temperature.grid, holdout: metrics1x2WithProbabilities(holdout, temperatureValues),
      pairedEvidence: addOneXtwoEvidence('1X2-temperature', temperatureValues) },
    plattOvr: { model: ovr, holdout: metrics1x2WithProbabilities(holdout, ovrHoldout),
      pairedEvidence: addOneXtwoEvidence('1X2-platt-ovr', ovrHoldout) },
  };
  const binary = (market: 'over25' | 'bttsYes') => {
    const devSamples = dev.map(x => ({
      probability: x.baseline[market],
      outcome: ((market === 'over25' ? x.fixture.homeGoals + x.fixture.awayGoals >= 3 : x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0) ? 1 : 0) as 0 | 1,
    }));
    const platt = fitPlattCalibrator(devSamples);
    const isotonic = fitIsotonicCalibrator(devSamples);
    if (!platt || !isotonic) throw new Error(`Binary calibration failed to fit for ${market}`);
    const base = holdout.map(x => x.baseline[market]);
    const baseLoss = lossArraysBinary(holdout, base, market);
    const plattValues = base.map(p => applyPlattCalibrator(p, platt));
    const isotonicValues = base.map(p => applyIsotonicCalibrator(p, isotonic));
    const plattEvidence = pairedClusterBootstrap(holdout, baseLoss, lossArraysBinary(holdout, plattValues, market), `${market}-platt`);
    const isotonicEvidence = pairedClusterBootstrap(holdout, baseLoss, lossArraysBinary(holdout, isotonicValues, market), `${market}-isotonic`);
    tests.push(
      { id: `${market}-platt:brier`, p: plattEvidence.brierOneSidedP },
      { id: `${market}-platt:logLoss`, p: plattEvidence.logLossOneSidedP },
      { id: `${market}-isotonic:brier`, p: isotonicEvidence.brierOneSidedP },
      { id: `${market}-isotonic:logLoss`, p: isotonicEvidence.logLossOneSidedP },
    );
    return {
      baseline: metricsBinaryWithProbabilities(holdout, base, market),
      platt: { model: platt, holdout: metricsBinaryWithProbabilities(holdout, plattValues, market),
        complementHoldout: metricsBinaryWithProbabilities(holdout, plattValues.map(p => 1 - p), market, true), pairedEvidence: plattEvidence },
      isotonic: { model: isotonic, holdout: metricsBinaryWithProbabilities(holdout, isotonicValues, market),
        complementHoldout: metricsBinaryWithProbabilities(holdout, isotonicValues.map(p => 1 - p), market, true), pairedEvidence: isotonicEvidence },
    };
  };
  const over25 = binary('over25');
  const bttsYes = binary('bttsYes');
  const adjusted = holmAdjust(tests);
  const attachHolm = (entry: any, id: string) => {
    entry.pairedEvidence.holmAdjustedP = {
      brier: adjusted[`${id}:brier`] ?? adjusted[`${id}:brier`],
      logLoss: adjusted[`${id}:logLoss`] ?? adjusted[`${id}:logLoss`],
    };
  };
  attachHolm(oneXtwo.classBias, '1X2-class-bias');
  attachHolm(oneXtwo.temperature, '1X2-temperature');
  attachHolm(oneXtwo.plattOvr, '1X2-platt-ovr');
  attachHolm(over25.platt, 'over25-platt');
  attachHolm(over25.isotonic, 'over25-isotonic');
  attachHolm(bttsYes.platt, 'bttsYes-platt');
  attachHolm(bttsYes.isotonic, 'bttsYes-isotonic');
  const holdoutBySeason = [...new Set(holdout.map(x => x.season))].sort((a, b) => a - b).map(season => {
    const rows = holdout.filter(x => x.season === season);
    const base = rows.map(x => probTriplet(x.baseline));
    const calibratedOvr = rows.map(x => applyPlattOvr1X2(probTriplet(x.baseline), ovr));
    const overBase = rows.map(x => x.baseline.over25);
    const bttsBase = rows.map(x => x.baseline.bttsYes);
    const overPlatt = overBase.map(p => applyPlattCalibrator(p, over25.platt.model));
    const overIso = overBase.map(p => applyIsotonicCalibrator(p, over25.isotonic.model));
    const bttsPlatt = bttsBase.map(p => applyPlattCalibrator(p, bttsYes.platt.model));
    const bttsIso = bttsBase.map(p => applyIsotonicCalibrator(p, bttsYes.isotonic.model));
    return {
      season, n: rows.length,
      oneXtwo: {
        baseline: metrics1x2WithProbabilities(rows, base),
        classBias: metrics1x2WithProbabilities(rows, classBias.apply(rows)),
        temperature: metrics1x2WithProbabilities(rows, temperature.apply(rows)),
        plattOvr: metrics1x2WithProbabilities(rows, calibratedOvr),
      },
      over25: {
        baseline: metricsBinaryWithProbabilities(rows, overBase, 'over25'),
        platt: metricsBinaryWithProbabilities(rows, overPlatt, 'over25'),
        isotonic: metricsBinaryWithProbabilities(rows, overIso, 'over25'),
      },
      bttsYes: {
        baseline: metricsBinaryWithProbabilities(rows, bttsBase, 'bttsYes'),
        platt: metricsBinaryWithProbabilities(rows, bttsPlatt, 'bttsYes'),
        isotonic: metricsBinaryWithProbabilities(rows, bttsIso, 'bttsYes'),
      },
    };
  });
  return {
    oneXtwo, over25, bttsYes, holdoutBySeason, walkForward: calibrationWalkForward(dev, holdout),
    multipleTesting: { method: 'Paired date-cluster sign-flip permutation test; 10,000 permutations; 2,000 date-cluster bootstrap confidence-interval resamples; Holm adjustment across 14 Brier/LogLoss tests.', familywiseAlpha: 0.05, tests },
  };
}

function calibrationWalkForward(dev: Prediction[], holdout: Prediction[]) {
  const temporal = [...dev, ...holdout].sort((a, b) => Date.parse(a.fixture.date) - Date.parse(b.fixture.date));
  const testSeasons = [2023, 2024, 2025, 2026];
  const evaluated: Prediction[] = [];
  const oneXtwo: Record<string, Prob1X2[]> = { baseline: [], classBias: [], temperature: [], plattOvr: [] };
  const binary: Record<string, Record<string, number[]>> = {
    over25: { baseline: [], platt: [], isotonic: [] },
    bttsYes: { baseline: [], platt: [], isotonic: [] },
  };
  const bySeason: Array<Record<string, unknown>> = [];
  for (const season of testSeasons) {
    const train = temporal.filter(x => x.season < season);
    const test = temporal.filter(x => x.season === season);
    if (train.length < 500 || test.length === 0) throw new Error(`Walk-forward calibration has insufficient prior data for ${season}: train=${train.length}, test=${test.length}`);
    const classBias = fitClassBias(train);
    const temperature = fitTemperature(train);
    const ovr = fitPlattOvr1X2(train.map(x => ({ probabilities: probTriplet(x.baseline), outcome: outcome(x.fixture) })));
    if (!ovr) throw new Error(`Walk-forward 1X2 Platt fit failed for ${season}`);
    const base1 = test.map(x => probTriplet(x.baseline));
    const cb1 = classBias.apply(test);
    const temp1 = temperature.apply(test);
    const ovr1 = test.map(x => applyPlattOvr1X2(probTriplet(x.baseline), ovr));
    oneXtwo.baseline.push(...base1); oneXtwo.classBias.push(...cb1);
    oneXtwo.temperature.push(...temp1); oneXtwo.plattOvr.push(...ovr1);
    const seasonReport: Record<string, unknown> = {
      season, trainingSeasons: [...new Set(train.map(x => x.season))].sort((a, b) => a - b),
      trainingN: train.length, testN: test.length,
      oneXtwo: {
        baseline: metrics1x2WithProbabilities(test, base1),
        classBias: metrics1x2WithProbabilities(test, cb1),
        temperature: metrics1x2WithProbabilities(test, temp1),
        plattOvr: metrics1x2WithProbabilities(test, ovr1),
      },
    };
    for (const market of ['over25', 'bttsYes'] as const) {
      const samples = train.map(x => ({
        probability: x.baseline[market],
        outcome: (market === 'over25'
          ? Number(x.fixture.homeGoals + x.fixture.awayGoals >= 3)
          : Number(x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0)) as 0 | 1,
      }));
      const platt = fitPlattCalibrator(samples);
      const isotonic = fitIsotonicCalibrator(samples);
      if (!platt || !isotonic) throw new Error(`Walk-forward ${market} calibration fit failed for ${season}`);
      const base = test.map(x => x.baseline[market]);
      const p = base.map(v => applyPlattCalibrator(v, platt));
      const iso = base.map(v => applyIsotonicCalibrator(v, isotonic));
      binary[market].baseline.push(...base); binary[market].platt.push(...p); binary[market].isotonic.push(...iso);
      (seasonReport as any)[market] = {
        baseline: metricsBinaryWithProbabilities(test, base, market),
        platt: metricsBinaryWithProbabilities(test, p, market),
        isotonic: metricsBinaryWithProbabilities(test, iso, market),
      };
    }
    bySeason.push(seasonReport);
    evaluated.push(...test);
  }
  const summarize1x2 = (key: string) => {
    const baseline = oneXtwo.baseline, candidate = oneXtwo[key];
    return {
      baseline: metrics1x2WithProbabilities(evaluated, baseline),
      candidate: metrics1x2WithProbabilities(evaluated, candidate),
      pairedEvidence: pairedClusterBootstrap(evaluated, lossArrays1x2(evaluated, baseline), lossArrays1x2(evaluated, candidate), `walkforward-1x2-${key}`),
    };
  };
  const summarizeBinary = (market: 'over25' | 'bttsYes', key: 'platt' | 'isotonic') => {
    const baseline = binary[market].baseline, candidate = binary[market][key];
    return {
      baseline: metricsBinaryWithProbabilities(evaluated, baseline, market),
      candidate: metricsBinaryWithProbabilities(evaluated, candidate, market),
      pairedEvidence: pairedClusterBootstrap(evaluated, lossArraysBinary(evaluated, baseline, market), lossArraysBinary(evaluated, candidate, market), `walkforward-${market}-${key}`),
    };
  };
  const tests: Array<{ id: string; p: number }> = [];
  const results: Record<string, any> = { oneXtwo: {}, over25: {}, bttsYes: {} };
  for (const key of ['classBias', 'temperature', 'plattOvr']) {
    const value = summarize1x2(key);
    results.oneXtwo[key] = value;
    tests.push({ id: `1X2-${key}:brier`, p: value.pairedEvidence.brierOneSidedP }, { id: `1X2-${key}:logLoss`, p: value.pairedEvidence.logLossOneSidedP });
  }
  for (const market of ['over25', 'bttsYes'] as const) for (const key of ['platt', 'isotonic'] as const) {
    const value = summarizeBinary(market, key);
    results[market][key] = value;
    tests.push({ id: `${market}-${key}:brier`, p: value.pairedEvidence.brierOneSidedP }, { id: `${market}-${key}:logLoss`, p: value.pairedEvidence.logLossOneSidedP });
  }
  const adjusted = holmAdjust(tests);
  for (const [market, methods] of Object.entries(results)) for (const [method, value] of Object.entries(methods as Record<string, any>)) {
    value.pairedEvidence.holmAdjustedP = {
      brier: adjusted[`${market === 'oneXtwo' ? '1X2' : market}-${method}:brier`],
      logLoss: adjusted[`${market === 'oneXtwo' ? '1X2' : market}-${method}:logLoss`],
    };
  }
  return {
    protocol: 'Expanding-window calibration: fit only on earlier seasons, test next season; 2023-26 test predictions; no same-season label access.',
    testSeasons, n: evaluated.length, bySeason, results,
    multipleTesting: { method: 'Paired date-cluster sign-flip permutation; 10,000 permutations; Holm adjustment across 14 tests.', familywiseAlpha: 0.05, tests },
  };
}


function softmaxBias(p: Prob, bias: [number, number, number]): Prob {
  const xs = [p.home, p.draw, p.away].map((v, i) => Math.log(Math.max(EPS, v)) + bias[i]);
  const m = Math.max(...xs), ex = xs.map(v => Math.exp(v - m)), z = ex.reduce((a, b) => a + b, 0);
  return { ...p, home: ex[0] / z, draw: ex[1] / z, away: ex[2] / z };
}
function binaryIntercept(p: number, bias: number): number {
  const x = Math.log(Math.max(EPS, p) / Math.max(EPS, 1 - p)) + bias;
  return 1 / (1 + Math.exp(-x));
}
function calibrated1x2Metrics(rows: Prediction[], bias: [number, number, number]) {
  const ps = rows.map(x => softmaxBias(x.baseline, bias));
  const actual = rows.map(x => outcome(x.fixture));
  const logLoss = mean(ps.map((p, i) => -Math.log(Math.max(EPS, p[actual[i] === '1' ? 'home' : actual[i] === 'X' ? 'draw' : 'away']))));
  const brier = mean(ps.map((p, i) => (p.home - Number(actual[i] === '1')) ** 2 + (p.draw - Number(actual[i] === 'X')) ** 2 + (p.away - Number(actual[i] === '2')) ** 2));
  const predicted = ps.map(p => p.home >= p.draw && p.home >= p.away ? '1' : p.draw >= p.away ? 'X' : '2');
  const accuracyPct = 100 * mean(predicted.map((v, i) => Number(v === actual[i])));
  const eceValue = ece(ps.map((p, i) => ({ confidence: Math.max(p.home, p.draw, p.away), hit: Number(predicted[i] === actual[i]) })));
  return { n: rows.length, accuracyPct, brier, logLoss, ece: eceValue };
}
function select1x2Bias(dev: Prediction[]) {
  const values = Array.from({ length: 15 }, (_, i) => Number((-0.35 + i * 0.05).toFixed(2)));
  let best = { bias: [0, 0, 0] as [number, number, number], metrics: calibrated1x2Metrics(dev, [0, 0, 0]) };
  for (const h of values) for (const d of values) for (const a of values) {
    const metrics = calibrated1x2Metrics(dev, [h, d, a]);
    if (metrics.logLoss < best.metrics.logLoss) best = { bias: [h, d, a], metrics };
  }
  return { selectedBias: best.bias, developmentMetrics: best.metrics, baselineDevelopment: calibrated1x2Metrics(dev, [0, 0, 0]), grid: 'independent class logit offsets -0.35 to +0.35, step 0.05; selected on development LogLoss' };
}
function calibratedBinaryMetrics(rows: Prediction[], market: 'over25' | 'bttsYes', bias: number) {
  const ps = rows.map(x => binaryIntercept(x.baseline[market], bias));
  const actual = rows.map(x => market === 'over25' ? Number(x.fixture.homeGoals + x.fixture.awayGoals >= 3) : Number(x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0));
  const logLoss = mean(ps.map((p, i) => -Math.log(Math.max(EPS, actual[i] ? p : 1 - p))));
  const brier = mean(ps.map((p, i) => (p - actual[i]) ** 2));
  const hits = ps.map((p, i) => Number((p >= 0.5) === Boolean(actual[i])));
  const accuracyPct = 100 * mean(hits);
  const eceValue = ece(ps.map((p, i) => ({ confidence: Math.max(p, 1 - p), hit: hits[i] })));
  return { n: rows.length, accuracyPct, brier, logLoss, ece: eceValue };
}
function selectBinaryBias(dev: Prediction[], market: 'over25' | 'bttsYes') {
  const values = Array.from({ length: 49 }, (_, i) => Number((-0.60 + i * 0.025).toFixed(3)));
  const grid = values.map(bias => ({ bias, metrics: calibratedBinaryMetrics(dev, market, bias) })).sort((a, b) => a.metrics.logLoss - b.metrics.logLoss);
  return { selectedBias: grid[0].bias, developmentMetrics: grid[0].metrics, baselineDevelopment: calibratedBinaryMetrics(dev, market, 0), grid: 'binary logit intercept -0.60 to +0.60, step 0.025; selected on development LogLoss' };
}

function classCalibration(rows: Prediction[]) {
  const classes = [{ key: 'home' as const, label: 'Home' }, { key: 'draw' as const, label: 'Draw' }, { key: 'away' as const, label: 'Away' }];
  return classes.map(({ key, label }) => {
    const actual = rows.filter(x => outcome(x.fixture) === (key === 'home' ? '1' : key === 'draw' ? 'X' : '2')).length;
    const meanPredicted = mean(rows.map(x => x.baseline[key]));
    return { class: label, nActual: actual, actualPct: 100 * actual / rows.length, meanPredictedPct: 100 * meanPredicted, calibrationGapPp: 100 * (meanPredicted - actual / rows.length) };
  });
}
function confusionMatrix(rows: Prediction[]) {
  const matrix: Record<string, Record<string, number>> = {
    '1': { '1': 0, X: 0, '2': 0 }, X: { '1': 0, X: 0, '2': 0 }, '2': { '1': 0, X: 0, '2': 0 },
  };
  for (const x of rows) {
    const p = x.baseline;
    const predicted: Outcome = p.home >= p.draw && p.home >= p.away ? '1' : p.draw >= p.away ? 'X' : '2';
    matrix[predicted][outcome(x.fixture)]++;
  }
  return matrix;
}
function confidenceBands(rows: Prediction[]) {
  const bands = [{ label: '40-50%', low: 0.4, high: 0.5 }, { label: '50-60%', low: 0.5, high: 0.6 },
    { label: '60-70%', low: 0.6, high: 0.7 }, { label: '70-80%', low: 0.7, high: 0.8 }, { label: '80%+', low: 0.8, high: 1.001 }];
  return bands.map(b => {
    const part = rows.filter(x => {
      const p = x.baseline;
      const confidence = Math.max(p.home, p.draw, p.away);
      return confidence >= b.low && confidence < b.high;
    });
    const hits = part.filter(x => {
      const p = x.baseline;
      const predicted: Outcome = p.home >= p.draw && p.home >= p.away ? '1' : p.draw >= p.away ? 'X' : '2';
      return predicted === outcome(x.fixture);
    }).length;
    return { band: b.label, n: part.length, meanConfidencePct: part.length ? 100 * mean(part.map(x => Math.max(x.baseline.home, x.baseline.draw, x.baseline.away))) : null,
      accuracyPct: part.length ? 100 * hits / part.length : null };
  });
}
function binaryReliability(rows: Prediction[], market: 'over25' | 'bttsYes') {
  return Array.from({ length: 10 }, (_, i) => {
    const low = i / 10, high = (i + 1) / 10;
    const part = rows.filter(x => x.baseline[market] >= low && (i === 9 ? x.baseline[market] <= high : x.baseline[market] < high));
    const actualRate = part.length ? mean(part.map(x => market === 'over25'
      ? Number(x.fixture.homeGoals + x.fixture.awayGoals >= 3)
      : Number(x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0))) : null;
    return { bin: `${i * 10}-${(i + 1) * 10}%`, n: part.length,
      meanPredictedPct: part.length ? 100 * mean(part.map(x => x.baseline[market])) : null,
      actualPct: actualRate === null ? null : 100 * actualRate,
      gapPp: actualRate === null ? null : 100 * (mean(part.map(x => x.baseline[market])) - actualRate) };
  });
}
function goalResidualSummary(rows: Prediction[], side: 'home' | 'away') {
  const pairs = rows.map(x => side === 'home'
    ? { actual: x.fixture.homeGoals, expected: x.lambdas[0] }
    : { actual: x.fixture.awayGoals, expected: x.lambdas[1] });
  return { n: pairs.length, meanActualGoals: mean(pairs.map(x => x.actual)), meanExpectedGoals: mean(pairs.map(x => x.expected)),
    meanBiasActualMinusExpected: mean(pairs.map(x => x.actual - x.expected)),
    meanAbsoluteError: mean(pairs.map(x => Math.abs(x.actual - x.expected))) };
}
function teamRoleResiduals(rows: Prediction[], side: 'home' | 'away') {
  const map = new Map<string, { team: string; n: number; actual: number; expected: number; absError: number }>();
  for (const x of rows) {
    const id = side === 'home' ? x.fixture.homeTeamId : x.fixture.awayTeamId;
    const team = side === 'home' ? x.fixture.homeTeam : x.fixture.awayTeam;
    const actual = side === 'home' ? x.fixture.homeGoals : x.fixture.awayGoals;
    const expected = side === 'home' ? x.lambdas[0] : x.lambdas[1];
    const a = map.get(id) ?? { team, n: 0, actual: 0, expected: 0, absError: 0 };
    a.n++; a.actual += actual; a.expected += expected; a.absError += Math.abs(actual - expected);
    map.set(id, a);
  }
  const eligible = [...map.values()].filter(x => x.n >= 10).map(x => ({
    team: x.team, n: x.n, meanActualGoals: x.actual / x.n, meanExpectedGoals: x.expected / x.n,
    meanResidual: (x.actual - x.expected) / x.n, meanAbsoluteError: x.absError / x.n,
  }));
  return { mostUnderestimated: [...eligible].sort((a, b) => b.meanResidual - a.meanResidual).slice(0, 5),
    mostOverestimated: [...eligible].sort((a, b) => a.meanResidual - b.meanResidual).slice(0, 5) };
}

async function main() {
  const raw = JSON.parse(await readFile('artifacts/epl-espn-multiseason-availability.json', 'utf8')) as { seasons: Season[]; guardrails: Record<string, boolean> };
  const all: Prediction[] = [];
  const integrity: Array<Record<string, unknown>> = [];
  for (const season of raw.seasons) {
    const fixtures = season.fixtures.filter(f =>
      f && typeof f.eventId === 'string' && Number.isFinite(Date.parse(f.date)) &&
      [f.homeGoals, f.awayGoals].every(v => Number.isInteger(v) && v >= 0) &&
      f.homeTeamId && f.awayTeamId && f.homeTeamId !== f.awayTeamId
    ).sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.eventId.localeCompare(b.eventId));
    const unique = [...new Map(fixtures.map(f => [f.eventId, f])).values()];
    const expected = season.requestedSeason < 2026 ? 380 : null;
    if (expected !== null && unique.length !== expected) throw new Error(`Season ${season.requestedSeason} must contain exactly 380 unique scored fixtures; found ${unique.length}`);
    if (season.requestedSeason === 2026 && unique.length < 100) throw new Error(`Current season archive unexpectedly small: ${unique.length}`);
    integrity.push({ season: season.requestedSeason, exported: season.fixtures.length, valid: fixtures.length, unique: unique.length, duplicateCount: fixtures.length - unique.length });
    const history: Prediction[] = [];
    const days = new Map<string, Fixture[]>();
    for (const f of unique) {
      const day = f.date.slice(0, 10);
      days.set(day, [...(days.get(day) ?? []), f]);
    }
    for (const [day, batch] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const earliestKickoff = Math.min(...batch.map(f => Date.parse(f.date)));
      const priorPredictions = history.filter(p => p.fixture.date.slice(0, 10) < day && Date.parse(p.fixture.date) + BUFFER_MS <= earliestKickoff);
      const priorFixtures = priorPredictions.map(p => p.fixture);
      const roles = profileRoles(priorPredictions);
      const batchPredictions: Prediction[] = [];
      for (const fixture of batch) {
        const base = baselinePrediction(fixture, priorFixtures);
        const baseline = toProb(base.prediction.unifiedMarkets);
        const lambdas: [number, number] = [base.prediction.lambdaHome, base.prediction.lambdaAway];
        const partial: Prediction = { fixture, season: season.requestedSeason, baseline, lambdas, candidates: {}, candidateLambdas: {} };
        for (const alpha of ALPHAS) {
          const adjusted = adjustedPrediction(partial, roles, alpha);
          partial.candidates[alpha.toFixed(2)] = adjusted.prob;
          partial.candidateLambdas[alpha.toFixed(2)] = adjusted.lambdas;
        }
        batchPredictions.push(partial);
        if (base.eligible) all.push(partial);
      }
      history.push(...batchPredictions);
    }
  }
  const dev = all.filter(x => DEVELOPMENT_SEASONS.has(x.season));
  const holdout = all.filter(x => !DEVELOPMENT_SEASONS.has(x.season));
  if (dev.length < 500 || holdout.length < 500) throw new Error(`Insufficient paired fixtures: dev=${dev.length}, holdout=${holdout.length}`);
  const comparisons = {
    '1X2': compareMarket(dev, holdout, '1X2'),
    'Over 2.5': compareMarket(dev, holdout, 'over25'),
    'Under 2.5': compareMarket(dev, holdout, 'under25'),
    'BTTS Yes': compareMarket(dev, holdout, 'bttsYes'),
    'BTTS No': compareMarket(dev, holdout, 'bttsNo'),
  };
  const bySeason = [...new Set(holdout.map(x => x.season))].sort().map(season => {
    const rows = holdout.filter(x => x.season === season);
    return { season, n: rows.length, oneXtwo: metrics1x2(rows, 'baseline'), over25: metricsBinary(rows, 'baseline', 'over25'), bttsYes: metricsBinary(rows, 'baseline', 'bttsYes'), classCalibration: classCalibration(rows), goalResiduals: { home: goalResidualSummary(rows, 'home'), away: goalResidualSummary(rows, 'away') } };
  });
  const report = {
    status: 'EPL_SIX_SEASON_TEAM_PROFILE_WALK_FORWARD_COMPLETE',
    league: 'eng.1', source: 'ESPN season-specific team schedules; production shared Poisson functions',
    dataset: { seasonIntegrity: integrity, completeSeasons: 6, partialSeason: 2026, rawUniqueScoredFixtures: integrity.reduce((s, x) => s + Number(x.unique), 0) },
    protocol: {
      developmentSeasons: [2020, 2021, 2022, 2023], untouchedChronologicalHoldoutSeasons: [2024, 2025, 2026],
      developmentFixtures: dev.length, holdoutFixtures: holdout.length, alphaGrid: ALPHAS,
      alphaSelection: 'Lowest development LogLoss per market; selected alpha frozen before holdout.',
      baseline: 'Original shared Poisson functions: computeTeamStrengths + calculateShrunkPoissonPrediction; no red-card/absence adjustments.',
      candidate: 'Team home/away role residual factors from prior baseline lambda versus actual goals; prior strength 8; clamp 0.75-1.25; alpha attenuation.',
      seasonReset: true, teamHistoryWithinCurrentSeasonOnly: true, minLeagueHistory: MIN_LEAGUE_HISTORY,
      minTeamHistory: MIN_TEAM_HISTORY, sameUtcDayBatching: true, sixHourCompletionBuffer: true,
      strictPriorOnly: true, xgUsed: false, oddsUsed: false, persistentWrites: false,
      productionChanged: false, activation: false,
    },
    markets: comparisons,
    probabilityCalibrationResearch: calibrationResearch(dev, holdout),
    holdoutDiagnostics: {
      oneXtwoClassCalibration: classCalibration(holdout),
      oneXtwoConfusionMatrix: confusionMatrix(holdout),
      oneXtwoConfidenceBands: confidenceBands(holdout),
      goalResiduals: { home: goalResidualSummary(holdout, 'home'), away: goalResidualSummary(holdout, 'away') },
      binaryReliability: { over25: binaryReliability(holdout, 'over25'), bttsYes: binaryReliability(holdout, 'bttsYes') },
      teamRoleResiduals: { home: teamRoleResiduals(holdout, 'home'), away: teamRoleResiduals(holdout, 'away') },
    },
    holdoutBaselineBySeason: bySeason,
    guardrails: { oddsUsed: false, persistentBacktestWrites: false, productionChanged: false, modelActivated: false, merged: false },
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/epl-six-season-team-profile-walkforward.json', JSON.stringify(report, null, 2) + '\n');
  console.log('[EPL_SIX_SEASON_TEAM_PROFILE_WALK_FORWARD]', JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
