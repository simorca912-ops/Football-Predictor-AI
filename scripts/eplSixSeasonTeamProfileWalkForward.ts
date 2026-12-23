import { readFile, mkdir, writeFile } from 'node:fs/promises';
import {
  calculateShrunkPoissonPrediction,
  buildUnifiedPoissonMatrix,
  computeSplitStats,
} from '../src/shared/poisson.ts';
import type { MatchRecord } from '../src/shared/types.ts';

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
function metricsBinary(rows: Prediction[], key: 'baseline' | string, market: 'over25' | 'bttsYes') {
  const probs = rows.map(x => key === 'baseline' ? x.baseline[market] : x.candidates[key][market]);
  const actuals = rows.map(x => market === 'over25' ? Number(x.fixture.homeGoals + x.fixture.awayGoals >= 3) : Number(x.fixture.homeGoals > 0 && x.fixture.awayGoals > 0));
  const hits = probs.map((p, i) => Number((p >= 0.5) === Boolean(actuals[i])));
  return {
    n: rows.length, accuracyPct: 100 * mean(hits),
    brier: mean(probs.map((p, i) => (p - actuals[i]) ** 2)),
    logLoss: mean(probs.map((p, i) => -Math.log(Math.max(EPS, actuals[i] ? p : 1 - p)))),
    ece: ece(probs.map((p, i) => ({ confidence: Math.max(p, 1 - p), hit: hits[i] }))),
  };
}
function selectAlpha(dev: Prediction[], market: '1X2' | 'over25' | 'bttsYes') {
  const scored = ALPHAS.map(a => {
    const key = a.toFixed(2);
    const m = market === '1X2' ? metrics1x2(dev, key) : metricsBinary(dev, key, market);
    return { alpha: a, metrics: m };
  }).sort((a, b) => a.metrics.logLoss - b.metrics.logLoss);
  return { selected: scored[0].alpha.toFixed(2), grid: scored };
}
function compareMarket(dev: Prediction[], holdout: Prediction[], market: '1X2' | 'over25' | 'bttsYes') {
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
    'Under 2.5': null as unknown,
    'BTTS Yes': compareMarket(dev, holdout, 'bttsYes'),
    'BTTS No': null as unknown,
  };
  const over = comparisons['Over 2.5'] as ReturnType<typeof compareMarket>;
  comparisons['Under 2.5'] = { selectedAlpha: over.selectedAlpha, note: 'Complement of Over 2.5; same probabilities and same selected alpha.' };
  const btts = comparisons['BTTS Yes'] as ReturnType<typeof compareMarket>;
  comparisons['BTTS No'] = { selectedAlpha: btts.selectedAlpha, note: 'Complement of BTTS Yes; same probabilities and same selected alpha.' };
  const bySeason = [...new Set(holdout.map(x => x.season))].sort().map(season => {
    const rows = holdout.filter(x => x.season === season);
    return { season, n: rows.length, oneXtwo: metrics1x2(rows, 'baseline'), over25: metricsBinary(rows, 'baseline', 'over25'), bttsYes: metricsBinary(rows, 'baseline', 'bttsYes') };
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
    holdoutBaselineBySeason: bySeason,
    guardrails: { oddsUsed: false, persistentBacktestWrites: false, productionChanged: false, modelActivated: false, merged: false },
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/epl-six-season-team-profile-walkforward.json', JSON.stringify(report, null, 2) + '\n');
  console.log('[EPL_SIX_SEASON_TEAM_PROFILE_WALK_FORWARD]', JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
