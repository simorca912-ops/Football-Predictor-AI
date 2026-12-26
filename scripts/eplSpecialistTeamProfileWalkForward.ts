import { mkdir, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';

const LEAGUE = 'eng.1';
const BUFFER_MS = 6 * 60 * 60 * 1000;
const MIN_LEAGUE_HISTORY = 30;
const MIN_TEAM_ROLE_HISTORY = 3;
const PRIOR_STRENGTH = 8;
const FACTOR_MIN = 0.75;
const FACTOR_MAX = 1.25;
const EPS = 1e-9;

type Outcome = '1' | 'X' | '2';
type Prob = { home: number; draw: number; away: number };
type Row = BacktestPredictionRecord & { actualResult: NonNullable<BacktestPredictionRecord['actualResult']> };
type TeamRoleStats = { attackGoals: number; attackExpected: number; concededGoals: number; concededExpected: number; matches: number };
type TeamStats = { home: TeamRoleStats; away: TeamRoleStats };
type Scored = { row: Row; baseline: Prob; specialist: Prob; baselineHit: number; specialistHit: number; baselineBrier: number; specialistBrier: number; baselineLogLoss: number; specialistLogLoss: number; baselineConfidence: number; specialistConfidence: number; baselineDate: string; specialistDate: string };

function abort(message: string): never { throw new Error('[EPL_SPECIALIST_ABORT] ' + message); }
function mean(values: number[]): number { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; }
function actualOutcome(row: Row): Outcome {
  return row.actualResult.outcome;
}
function outcomeIndex(outcome: Outcome): number { return outcome === '1' ? 0 : outcome === 'X' ? 1 : 2; }
function topOutcome(p: Prob): Outcome {
  return p.home >= p.draw && p.home >= p.away ? '1' : p.draw >= p.away ? 'X' : '2';
}
function probabilityFromLambdas(lambdaHome: number, lambdaAway: number): Prob {
  if (![lambdaHome, lambdaAway].every((x) => Number.isFinite(x) && x >= 0)) abort('invalid lambda');
  const maxGoals = Math.max(14, poissonTailSafeMaxGoals(lambdaHome), poissonTailSafeMaxGoals(lambdaAway));
  let home = 0, draw = 0, away = 0, mass = 0;
  for (let h = 0; h <= maxGoals; h++) {
    const ph = poissonPmf(h, lambdaHome);
    for (let a = 0; a <= maxGoals; a++) {
      const value = ph * poissonPmf(a, lambdaAway);
      mass += value;
      if (h > a) home += value;
      else if (h === a) draw += value;
      else away += value;
    }
  }
  if (!(mass > 0) || !Number.isFinite(mass)) abort('invalid score-grid mass');
  return { home: home / mass, draw: draw / mass, away: away / mass };
}
function baselineProb(row: Row): Prob {
  const p = row.baselinePoisson;
  return { home: p.homeWinProb / 100, draw: p.drawProb / 100, away: p.awayWinProb / 100 };
}
function roleStats(): TeamRoleStats { return { attackGoals: 0, attackExpected: 0, concededGoals: 0, concededExpected: 0, matches: 0 }; }
function addRoleStats(stats: TeamRoleStats, attackGoals: number, attackExpected: number, concededGoals: number, concededExpected: number) {
  stats.attackGoals += attackGoals;
  stats.attackExpected += attackExpected;
  stats.concededGoals += concededGoals;
  stats.concededExpected += concededExpected;
  stats.matches++;
}
function getTeamStats(map: Map<string, TeamStats>, id: string): TeamStats {
  let value = map.get(id);
  if (!value) { value = { home: roleStats(), away: roleStats() }; map.set(id, value); }
  return value;
}
function shrunkFactor(goals: number, expected: number, matches: number): number {
  if (matches < MIN_TEAM_ROLE_HISTORY || expected <= 0) return 1;
  return Math.max(FACTOR_MIN, Math.min(FACTOR_MAX, (goals + PRIOR_STRENGTH) / (expected + PRIOR_STRENGTH)));
}
function specialistProb(row: Row, prior: Row[]): { probability: Prob; factors: Record<string, number>; counts: Record<string, number> } {
  const teams = new Map<string, TeamStats>();
  for (const p of prior) {
    const hs = getTeamStats(teams, p.homeTeamId);
    const as = getTeamStats(teams, p.awayTeamId);
    addRoleStats(hs.home, p.actualResult.homeGoals, p.baselinePoisson.lambdaHome,
      p.actualResult.awayGoals, p.baselinePoisson.lambdaAway);
    addRoleStats(as.away, p.actualResult.awayGoals, p.baselinePoisson.lambdaAway,
      p.actualResult.homeGoals, p.baselinePoisson.lambdaHome);
  }
  const home = teams.get(row.homeTeamId);
  const away = teams.get(row.awayTeamId);
  const ha = home?.home ?? roleStats();
  const hd = home?.home ?? roleStats();
  const aa = away?.away ?? roleStats();
  const ad = away?.away ?? roleStats();
  const homeAttack = shrunkFactor(ha.attackGoals, ha.attackExpected, ha.matches);
  const homeDefenceVulnerability = shrunkFactor(hd.concededGoals, hd.concededExpected, hd.matches);
  const awayAttack = shrunkFactor(aa.attackGoals, aa.attackExpected, aa.matches);
  const awayDefenceVulnerability = shrunkFactor(ad.concededGoals, ad.concededExpected, ad.matches);
  const lambdaHome = row.baselinePoisson.lambdaHome * homeAttack * awayDefenceVulnerability;
  const lambdaAway = row.baselinePoisson.lambdaAway * awayAttack * homeDefenceVulnerability;
  return {
    probability: probabilityFromLambdas(lambdaHome, lambdaAway),
    factors: { homeAttack, homeDefenceVulnerability, awayAttack, awayDefenceVulnerability },
    counts: { homeRoleMatches: ha.matches, awayRoleMatches: aa.matches },
  };
}
function brier(p: Prob, actual: Outcome): number {
  const values = [p.home, p.draw, p.away];
  const index = outcomeIndex(actual);
  return values.reduce((sum, value, i) => sum + (value - Number(i === index)) ** 2, 0);
}
function logLoss(p: Prob, actual: Outcome): number { return -Math.log(Math.max(EPS, p[actual === '1' ? 'home' : actual === 'X' ? 'draw' : 'away'])); }
function ece(items: Array<{ confidence: number; hit: number }>, bins = 10): number {
  if (!items.length) return 0;
  let total = 0;
  for (let i = 0; i < bins; i++) {
    const low = i / bins, high = (i + 1) / bins;
    const part = items.filter((x) => x.confidence >= low && (i === bins - 1 ? x.confidence <= high : x.confidence < high));
    if (part.length) total += part.length / items.length * Math.abs(mean(part.map((x) => x.confidence)) - mean(part.map((x) => x.hit)));
  }
  return total;
}
function isoWeek(value: string): string {
  const d = new Date(value);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const start = new Date(Date.UTC(year, 0, 1));
  return year + '-W' + String(Math.ceil((((d.getTime() - start.getTime()) / 86400000) + 1) / 7)).padStart(2, '0');
}
function bootstrap(base: number[], candidate: number[], dates: string[], seed: number) {
  const groups = new Map<string, number[]>();
  dates.forEach((d, i) => groups.set(d, [...(groups.get(d) ?? []), i]));
  const keys = [...groups.keys()];
  if (keys.length < 10) return { dateBlocks: keys.length, ci95: null, note: 'Insufficient date clusters for interval.' };
  let state = seed >>> 0;
  const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
  const deltas = base.map((v, i) => v - candidate[i]);
  const samples: number[] = [];
  for (let b = 0; b < 5000; b++) {
    let sum = 0, count = 0;
    for (let j = 0; j < keys.length; j++) {
      for (const idx of groups.get(keys[Math.floor(random() * keys.length)])!) { sum += deltas[idx]; count++; }
    }
    samples.push(sum / Math.max(1, count));
  }
  samples.sort((a, b) => a - b);
  return { dateBlocks: keys.length, meanImprovement: mean(deltas), ci95: [samples[124], samples[4874]], resamples: 5000 };
}
function weeklyPicks(rows: Scored[], model: 'baseline' | 'specialist', threshold: number) {
  const weeks = new Map<string, Scored[]>();
  for (const item of rows) {
    const key = isoWeek(item.row.matchDate);
    weeks.set(key, [...(weeks.get(key) ?? []), item]);
  }
  const picks = [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, items]) => {
    const chosen = [...items].sort((a, b) => {
      const pa = model === 'baseline' ? a.baseline : a.specialist;
      const pb = model === 'baseline' ? b.baseline : b.specialist;
      return Math.max(pb.home, pb.draw, pb.away) - Math.max(pa.home, pa.draw, pa.away);
    })[0];
    const p = model === 'baseline' ? chosen.baseline : chosen.specialist;
    const confidence = Math.max(p.home, p.draw, p.away);
    const hit = Number(topOutcome(p) === actualOutcome(chosen.row));
    return { week, eventId: chosen.row.eventId, home: chosen.row.homeTeamNameEn, away: chosen.row.awayTeamNameEn,
      confidence, hit, selected: confidence >= threshold };
  }).filter((x) => x.selected);
  return { threshold, weeksAvailable: weeks.size, picks: picks.length, hits: picks.reduce((s, x) => s + x.hit, 0),
    accuracyPct: picks.length ? 100 * picks.reduce((s, x) => s + x.hit, 0) / picks.length : null, details: picks };
}

async function main() {
  const audit = { delayed: new Set<string>(), incomplete: new Set<string>(), invalid_date: new Set<string>(),
    time_buffer: new Set<string>(), insufficient_prior_history: new Set<string>() };
  const result = await runHistoricalWalkForwardBacktest(LEAGUE, 120, {
    persist: false,
    audit: { priorBufferMs: BUFFER_MS, homeHistoryLimit: 1000, excludedByReason: audit },
  });
  const source = (result.previewRecords ?? []).filter((r): r is Row =>
    r.leagueSlug === LEAGUE && r.status === 'completed' && r.actualResult !== null &&
    Number.isFinite(Date.parse(r.matchDate)) && Number.isFinite(Date.parse(r.predictedAt)) &&
    Math.abs(Date.parse(r.predictedAt) - (Date.parse(r.matchDate) - BUFFER_MS)) <= 1000 &&
    [r.baselinePoisson.lambdaHome, r.baselinePoisson.lambdaAway, r.baselinePoisson.homeWinProb,
      r.baselinePoisson.drawProb, r.baselinePoisson.awayWinProb].every(Number.isFinite)
  ).sort((a, b) => Date.parse(a.matchDate) - Date.parse(b.matchDate) || a.eventId.localeCompare(b.eventId));
  const unique = [...new Map(source.map((r) => [r.eventId, r])).values()];
  if (unique.length < 60) abort('Fewer than 60 strict six-hour, completed EPL fixtures: ' + unique.length);
  const scored: Scored[] = [];
  for (const row of unique) {
    const cutoff = Date.parse(row.matchDate) - BUFFER_MS;
    const prior = unique.filter((p) => Date.parse(p.matchDate) <= cutoff && p.eventId !== row.eventId);
    if (prior.length < MIN_LEAGUE_HISTORY) continue;
    const base = baselineProb(row);
    const specialist = specialistProb(row, prior).probability;
    const actual = actualOutcome(row);
    scored.push({
      row, baseline: base, specialist,
      baselineHit: Number(topOutcome(base) === actual), specialistHit: Number(topOutcome(specialist) === actual),
      baselineBrier: brier(base, actual), specialistBrier: brier(specialist, actual),
      baselineLogLoss: logLoss(base, actual), specialistLogLoss: logLoss(specialist, actual),
      baselineConfidence: Math.max(base.home, base.draw, base.away), specialistConfidence: Math.max(specialist.home, specialist.draw, specialist.away),
      baselineDate: row.matchDate.slice(0, 10), specialistDate: row.matchDate.slice(0, 10),
    });
  }
  if (scored.length < 40) abort('Fewer than 40 paired prequential test fixtures after warm-up: ' + scored.length);
  const baseline = {
    accuracyPct: 100 * mean(scored.map((x) => x.baselineHit)),
    brier: mean(scored.map((x) => x.baselineBrier)),
    logLoss: mean(scored.map((x) => x.baselineLogLoss)),
    ece: ece(scored.map((x) => ({ confidence: x.baselineConfidence, hit: x.baselineHit }))),
  };
  const specialist = {
    accuracyPct: 100 * mean(scored.map((x) => x.specialistHit)),
    brier: mean(scored.map((x) => x.specialistBrier)),
    logLoss: mean(scored.map((x) => x.specialistLogLoss)),
    ece: ece(scored.map((x) => ({ confidence: x.specialistConfidence, hit: x.specialistHit }))),
  };
  const teamCounts = new Map<string, { name: string; matches: number; hits: number }>();
  for (const x of scored) {
    for (const [id, name] of [[x.row.homeTeamId, x.row.homeTeamNameEn], [x.row.awayTeamId, x.row.awayTeamNameEn]]) {
      const current = teamCounts.get(id) ?? { name, matches: 0, hits: 0 };
      current.matches++;
      current.hits += x.specialistHit;
      teamCounts.set(id, current);
    }
  }
  const teamTable = [...teamCounts.values()].filter((x) => x.matches >= 5)
    .map((x) => ({ team: x.name, fixturesInvolved: x.matches, sharedFixtureAccuracyPct: 100 * x.hits / x.matches }))
    .sort((a, b) => b.sharedFixtureAccuracyPct - a.sharedFixtureAccuracyPct || b.fixturesInvolved - a.fixturesInvolved);
  const dates = scored.map((x) => x.row.matchDate.slice(0, 10));
  const weekly = [0.55, 0.60, 0.65, 0.70].map((threshold) => ({
    baseline: weeklyPicks(scored, 'baseline', threshold),
    specialist: weeklyPicks(scored, 'specialist', threshold),
  }));
  const report = {
    status: 'EPL_SPECIALIST_TEAM_PROFILE_WALKFORWARD_COMPLETE',
    source: 'ESPN historical walk-forward',
    league: LEAGUE,
    fixtureCollection: result.evaluatedFixtures,
    strictEligibleFixtures: unique.length,
    evaluatedPrequentialFixtures: scored.length,
    firstDate: unique[0]?.matchDate,
    lastDate: unique.at(-1)?.matchDate,
    protocol: {
      baseline: 'Saved pre-kickoff production Poisson probabilities for the same EPL fixtures.',
      specialist: 'Baseline lambdas adjusted by team-specific home/away attack and defensive residual factors learned only from earlier EPL fixtures.',
      priorStrength: PRIOR_STRENGTH,
      minimumLeagueWarmupMatches: MIN_LEAGUE_HISTORY,
      minimumTeamRoleMatches: MIN_TEAM_ROLE_HISTORY,
      factorClamp: [FACTOR_MIN, FACTOR_MAX],
      strictPriorOnly: true,
      sixHourCompletionBuffer: true,
      sameDayBatching: true,
      noOdds: true,
      persist: false,
      productionChanged: false,
      modelActivation: false,
    },
    baseline,
    specialist,
    improvementBaselineMinusSpecialist: {
      brier: bootstrap(scored.map((x) => x.baselineBrier), scored.map((x) => x.specialistBrier), dates, 20261223),
      logLoss: bootstrap(scored.map((x) => x.baselineLogLoss), scored.map((x) => x.specialistLogLoss), dates, 20261224),
    },
    weeklyOnePickSimulation: weekly,
    teamBreakdown: teamTable,
    auditExclusions: Object.fromEntries(Object.entries(audit).map(([k, v]) => [k, v.size])),
    guardrails: { productionChanged: false, persistedBacktestRecords: false, merged: false, oddsUsed: false },
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/epl-specialist-team-profile-walkforward.json', JSON.stringify(report, null, 2) + '\n');
  console.log('[EPL_SPECIALIST_TEAM_PROFILE_REPORT]', JSON.stringify(report, null, 2));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
