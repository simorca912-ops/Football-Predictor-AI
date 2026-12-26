import { mkdir, writeFile } from 'node:fs/promises';
import { fetchEspnCompletedFixtures } from '../server/independentEspnHistory.ts';
import { runTeamGoalWalkForward } from '../src/shared/independentTeamGoalWalkForward.ts';
import { runScoreMarketWalkForward, SCORE_DERIVED_MARKET_KEYS } from '../src/shared/independentScoreMarketWalkForward.ts';
import { runContextualScoreMarketWalkForward } from '../src/shared/independentContextualScoreMarketWalkForward.ts';

const COMPETITIONS = [
  { id: 'eng.1', name: 'English Premier League' },
  { id: 'esp.1', name: 'Spanish La Liga' },
  { id: 'ita.1', name: 'Italian Serie A' },
  { id: 'ger.1', name: 'German Bundesliga' },
  { id: 'fra.1', name: 'French Ligue 1' },
  { id: 'ned.1', name: 'Dutch Eredivisie' },
  { id: 'por.1', name: 'Portuguese Primeira Liga' },
] as const;
const YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027] as const;
const MINIMUM_QUALIFIED_PICKS = 1000;
const CONFIG = {
  minimumSampleSize: 100,
  minimumBaselineSampleSize: 100,
  priorStrength: 30,
  recencyHalfLifeDays: 180,
  minimumConservativeEdge: 0.01,
  zScore: 1.96,
};

// Research-only sensitivity scenarios. The primary CONFIG above remains unchanged.
// Keep the independent baseline and conservative-edge requirements fixed while
// varying only history volume and recency half-life.
const SENSITIVITY_CONFIGS = [
  // Lower history floors and longer half-lives are diagnostics only. The
  // conservative edge and independent baseline minimum remain unchanged.
  { name: 'sample_40_half_life_730d', minimumSampleSize: 40, recencyHalfLifeDays: 730 },
  { name: 'sample_50_half_life_730d', minimumSampleSize: 50, recencyHalfLifeDays: 730 },
  { name: 'sample_60_half_life_365d', minimumSampleSize: 60, recencyHalfLifeDays: 365 },
  { name: 'sample_60_half_life_730d', minimumSampleSize: 60, recencyHalfLifeDays: 730 },
  { name: 'sample_60_half_life_1095d', minimumSampleSize: 60, recencyHalfLifeDays: 1095 },
  { name: 'sample_80_half_life_730d', minimumSampleSize: 80, recencyHalfLifeDays: 730 },
  { name: 'sample_80_half_life_1095d', minimumSampleSize: 80, recencyHalfLifeDays: 1095 },
  { name: 'sample_100_half_life_730d', minimumSampleSize: 100, recencyHalfLifeDays: 730 },
  { name: 'sample_100_half_life_1095d', minimumSampleSize: 100, recencyHalfLifeDays: 1095 },
] as const;

type AuditPrediction = { competitionId: string; kickoffUtc: string; marketKey: string; probability: number; baselineProbability: number; actual: boolean };

function summarizePredictionGroups(
  predictions: readonly AuditPrediction[],
  groupBy: 'competitionId' | 'season',
) {
  const groups = new Map<string, AuditPrediction[]>();
  for (const prediction of predictions) {
    const key = groupBy === 'competitionId'
      ? prediction.competitionId
      : new Date(prediction.kickoffUtc).getUTCFullYear().toString();
    const rows = groups.get(key) ?? [];
    rows.push(prediction);
    groups.set(key, rows);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([group, rows]) => {
    const n = rows.length;
    const hits = rows.filter((row) => (row.probability >= 0.5) === row.actual).length;
    const baselineHits = rows.filter((row) => (row.baselineProbability >= 0.5) === row.actual).length;
    const candidateBrier = rows.reduce((sum, row) => sum + (row.probability - Number(row.actual)) ** 2, 0) / n;
    const baselineBrier = rows.reduce((sum, row) => sum + (row.baselineProbability - Number(row.actual)) ** 2, 0) / n;
    const candidateLogLoss = rows.reduce((sum, row) => {
      const p = Math.min(1 - 1e-12, Math.max(1e-12, row.probability));
      return sum - (Number(row.actual) * Math.log(p) + Number(!row.actual) * Math.log(1 - p));
    }, 0) / n;
    const baselineLogLoss = rows.reduce((sum, row) => {
      const p = Math.min(1 - 1e-12, Math.max(1e-12, row.baselineProbability));
      return sum - (Number(row.actual) * Math.log(p) + Number(!row.actual) * Math.log(1 - p));
    }, 0) / n;
    let calibrationError = 0;
    for (let bin = 0; bin < 10; bin++) {
      const selected = rows.filter((row) => row.probability >= bin / 10 &&
        (bin === 9 ? row.probability <= 1 : row.probability < (bin + 1) / 10));
      if (!selected.length) continue;
      const meanProbability = selected.reduce((sum, row) => sum + row.probability, 0) / selected.length;
      const observedRate = selected.filter((row) => row.actual).length / selected.length;
      calibrationError += selected.length / n * Math.abs(meanProbability - observedRate);
    }
    return {
      group,
      predictions: n,
      accuracy: hits / n,
      baselineAccuracy: baselineHits / n,
      accuracyLift: (hits - baselineHits) / n,
      brierSkill: baselineBrier > 0 ? 1 - candidateBrier / baselineBrier : null,
      logLossSkill: baselineLogLoss > 0 ? 1 - candidateLogLoss / baselineLogLoss : null,
      ece: calibrationError,
    };
  });
}

const loaded = await Promise.all(COMPETITIONS.map(async (competition) => {
  try {
    const fixtures = await fetchEspnCompletedFixtures(competition.id, YEARS);
    return { competition, fixtures, error: null };
  } catch (error) {
    return {
      competition,
      fixtures: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}));
const allFixtures = loaded.flatMap((entry) => entry.fixtures);
const overall = runTeamGoalWalkForward(allFixtures, CONFIG);
const leagueLevelScoreMarketDiagnostic = runScoreMarketWalkForward(allFixtures, {
  minimumSampleSize: 40,
  minimumBaselineSampleSize: 100,
  priorStrength: 30,
  recencyHalfLifeDays: 730,
  minimumConservativeEdge: 0.01,
  zScore: 2.807,
});
const CONTEXTUAL_CONFIG = {
  minimumSampleSize: 40,
  minimumBaselineSampleSize: 100,
  priorStrength: 30,
  recencyHalfLifeDays: 730,
  minimumConservativeEdge: 0.01,
  // Bonferroni family-wise 95% gate across the 20 simultaneous candidates.
  zScore: 2.807,
};
const MINIMUM_ROLE_SAMPLES = 20;
const scoreMarketWalkForward = runContextualScoreMarketWalkForward(
  allFixtures, CONTEXTUAL_CONFIG, MINIMUM_ROLE_SAMPLES,
);

const contextualSelectedPredictions: AuditPrediction[] = scoreMarketWalkForward.selectedPicks.map((pick) => ({
  competitionId: pick.competitionId,
  kickoffUtc: pick.kickoffUtc,
  marketKey: pick.marketKey,
  probability: pick.probability,
  baselineProbability: pick.baselineProbability,
  actual: pick.actual,
}));
const contextualByCompetition = summarizePredictionGroups(contextualSelectedPredictions, 'competitionId');
const contextualBySeason = summarizePredictionGroups(contextualSelectedPredictions, 'season');

const prospectiveHoldoutYear = 2027;
const prospectiveHoldoutFixtures = allFixtures.filter((fixture) =>
  new Date(fixture.kickoffUtc).getUTCFullYear() === prospectiveHoldoutYear);
const prospectiveHoldoutPredictions: AuditPrediction[] = scoreMarketWalkForward.predictions
  .filter((pick) => new Date(pick.kickoffUtc).getUTCFullYear() === prospectiveHoldoutYear)
  .map((pick) => ({
    competitionId: pick.competitionId,
    kickoffUtc: pick.kickoffUtc,
    marketKey: pick.marketKey,
    probability: pick.probability,
    baselineProbability: pick.baselineProbability,
    actual: pick.actual,
  }));
const prospectiveHoldoutSelectedPicks: AuditPrediction[] = scoreMarketWalkForward.selectedPicks
  .filter((pick) => new Date(pick.kickoffUtc).getUTCFullYear() === prospectiveHoldoutYear)
  .map((pick) => ({
    competitionId: pick.competitionId,
    kickoffUtc: pick.kickoffUtc,
    marketKey: pick.marketKey,
    probability: pick.probability,
    baselineProbability: pick.baselineProbability,
    actual: pick.actual,
  }));
const prospectiveHoldout = {
  year: prospectiveHoldoutYear,
  status: prospectiveHoldoutFixtures.length ? 'COLLECTING_FRESH_YEAR_HOLDOUT' : 'AWAITING_COMPLETED_FIXTURES',
  fixtureCount: prospectiveHoldoutFixtures.length,
  candidatePredictions: prospectiveHoldoutPredictions.length,
  selectedPicks: prospectiveHoldoutSelectedPicks.length,
  selectedPickDiagnostics: summarizePredictionGroups(prospectiveHoldoutSelectedPicks, 'competitionId'),
  byMarket: SCORE_DERIVED_MARKET_KEYS.map((marketKey) => ({
    marketKey,
    predictions: prospectiveHoldoutPredictions.filter((prediction) => prediction.marketKey === marketKey).length,
    selectedPicks: prospectiveHoldoutSelectedPicks.filter((prediction) => prediction.marketKey === marketKey).length,
    selectedPickMetrics: summarizePredictionGroups(
      prospectiveHoldoutSelectedPicks.filter((prediction) => prediction.marketKey === marketKey),
      'competitionId',
    ),
  })),
  selectedPickRecords: prospectiveHoldoutSelectedPicks,
};
const sensitivity = SENSITIVITY_CONFIGS.map((scenario) => {
  const report = runTeamGoalWalkForward(allFixtures, {
    ...CONFIG,
    minimumSampleSize: scenario.minimumSampleSize,
    recencyHalfLifeDays: scenario.recencyHalfLifeDays,
  });
  return {
    scenario: scenario.name,
    minimumSampleSize: scenario.minimumSampleSize,
    minimumAttackAndDefenceSamples: Math.ceil(scenario.minimumSampleSize / 2),
    effectiveSampleSizeFloor: scenario.minimumSampleSize * 0.7,
    recencyHalfLifeDays: scenario.recencyHalfLifeDays,
    marketMetrics: report.marketMetrics.map((market) => ({
      marketKey: market.marketKey,
      predictions: market.predictions,
      accuracy: market.accuracy,
      baselineAccuracy: market.baselineAccuracy,
      accuracyLift: market.accuracyLift,
      brierSkill: market.brierSkill,
      logLossSkill: market.logLossSkill,
      ece: market.ece,
      abstentions: market.abstentions,
      abstentionReasons: market.abstentionReasons,
    })),
    // Robustness diagnostics for every sensitivity setting, not only the frozen primary CONFIG.
    byMarketAndCompetition: report.marketMetrics.map((market) => ({
      marketKey: market.marketKey,
      groups: summarizePredictionGroups(
        report.predictions.filter((prediction) => prediction.marketKey === market.marketKey),
        'competitionId',
      ),
    })),
    byMarketAndSeason: report.marketMetrics.map((market) => ({
      marketKey: market.marketKey,
      groups: summarizePredictionGroups(
        report.predictions.filter((prediction) => prediction.marketKey === market.marketKey),
        'season',
      ),
    })),
  };
});
const byCompetition = loaded.map((entry) => ({
  competitionId: entry.competition.id,
  competitionName: entry.competition.name,
  fixtureCount: entry.fixtures.length,
  error: entry.error,
  report: runTeamGoalWalkForward(entry.fixtures, CONFIG),
}));
const qualification = overall.marketMetrics.map((market) => ({
  marketKey: market.marketKey,
  predictions: market.predictions,
  minimumRequired: MINIMUM_QUALIFIED_PICKS,
  qualifiedForEvidenceReview: market.predictions >= MINIMUM_QUALIFIED_PICKS,
}));
const contextualQualification = scoreMarketWalkForward.marketMetrics.map((market) => ({
  marketKey: market.marketKey,
  predictions: market.eligiblePredictions,
  minimumRequired: MINIMUM_QUALIFIED_PICKS,
  qualifiedForEvidenceReview: market.eligiblePredictions >= MINIMUM_QUALIFIED_PICKS,
}));
const output = {
  generatedAt: new Date().toISOString(),
  source: 'ESPN public soccer scoreboard',
  yearsRequested: YEARS,
  method: 'Strict chronological walk-forward; team-goal markets use earlier role-matched history; the contextual 20-market score audit uses target-team role-matched fixtures and a competition baseline excluding both target teams; a separate league-level prevalence diagnostic is retained for comparison only.',
  config: CONFIG,
  contextualConfig: { ...CONTEXTUAL_CONFIG, minimumRoleSamples: MINIMUM_ROLE_SAMPLES },
  status: allFixtures.length ? 'COMPLETED_WITH_EXPLICIT_MARKET_QUALIFICATION' : 'NO_VERIFIED_FIXTURES',
  totalFixtures: allFixtures.length,
  competitions: loaded.map((entry) => ({
    competitionId: entry.competition.id,
    competitionName: entry.competition.name,
    fixtureCount: entry.fixtures.length,
    error: entry.error,
  })),
  overall,
  scoreMarketWalkForward,
  contextualSelectedPickDiagnostics: {
    byCompetition: contextualByCompetition,
    bySeason: contextualBySeason,
  },
  prospectiveHoldout2027: prospectiveHoldout,
  leagueLevelScoreMarketDiagnostic,
  scoreMarketCandidateKeys: SCORE_DERIVED_MARKET_KEYS,
  sensitivity,
  byCompetition,
  qualification,
  contextualQualification,
  limitations: [
    'This is a research-only goal-market audit, not a live prediction service.',
    'Markets below 1,000 qualified walk-forward predictions are not considered qualified evidence.',
    'The match-contextual score-market audit conditions on the target home team\'s prior home fixtures and target away team\'s prior away fixtures; its competition baseline excludes all fixtures involving either target team.',
    'The separate league-level score-market diagnostic is not a match-specific prediction engine and must not be used to claim match-contextual performance.',
    'The contextual audit applies a Bonferroni-adjusted 95% family-wise conservative gate across 20 candidates; no odds, implied odds, or Poisson outputs enter either research evaluator.',
    'Contextual history windows are capped at 500 latest role-matched fixtures per target-team role; the independent competition baseline scans at most 5,000 prior competition fixtures and retains at most 500 eligible fixtures excluding both target teams.',
    'The contextual role-history minimum is 20 unique prior events for each required role; these caps and floors are fixed diagnostics and must be reported with every result.',
    'The 2027 calendar-year cohort is a fresh prospective-era holdout; its outcomes are evaluated only from strictly earlier match history, and its results are reported separately from 2020-2026 exploration.',
    'No claim of predictive edge is made from raw accuracy alone; compare accuracy lift, Brier skill, LogLoss skill, ECE and uncertainty.',
  ],
};
await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/independent-market-walk-forward.json', JSON.stringify(output, null, 2));
console.log(JSON.stringify({
  status: output.status,
  totalFixtures: output.totalFixtures,
  competitions: output.competitions,
  markets: overall.marketMetrics,
  scoreMarketWalkForward: {
    scope: scoreMarketWalkForward.scope,
    marketMetrics: scoreMarketWalkForward.marketMetrics,
    selectedPickSummary: scoreMarketWalkForward.selectedPickSummary,
  },
  leagueLevelScoreMarketDiagnostic: {
    marketMetrics: leagueLevelScoreMarketDiagnostic.marketMetrics,
    selectedPickSummary: leagueLevelScoreMarketDiagnostic.selectedPickSummary,
  },
  sensitivity,
  qualification,
  contextualQualification,
}, null, 2));

if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = overall.marketMetrics.map((m) =>
    `| ${m.marketKey} | ${m.predictions} | ${m.accuracy === null ? 'N/A' : (m.accuracy * 100).toFixed(2) + '%'} | ${m.baselineAccuracy === null ? 'N/A' : (m.baselineAccuracy * 100).toFixed(2) + '%'} | ${m.accuracyLift === null ? 'N/A' : (m.accuracyLift * 100).toFixed(2) + 'pp'} | ${m.brierSkill === null ? 'N/A' : (m.brierSkill * 100).toFixed(2) + '%'} | ${m.logLossSkill === null ? 'N/A' : (m.logLossSkill * 100).toFixed(2) + '%'} | ${m.ece === null ? 'N/A' : (m.ece * 100).toFixed(2) + '%'} | ${m.abstentions} |`);
  const summary = [
    '# Independent ESPN team-goal walk-forward audit',
    '',
    `Fixtures: ${allFixtures.length} | Years: ${YEARS.join(', ')} | Competitions requested: ${COMPETITIONS.length}`,
    '',
    '| Market | N | Accuracy | Baseline accuracy | Lift | Brier skill | LogLoss skill | ECE | Abstentions |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...rows,
    '',
    'A market is not qualified for evidence review until it has at least 1,000 eligible walk-forward predictions. Accuracy alone is not evidence of improvement.',
    '',
    '## Match-contextual 20-market audit',
    '',
    `Scope: ${scoreMarketWalkForward.scope} | Selected picks: ${scoreMarketWalkForward.selectedPickSummary.count}`,
    '',
    '| Market | N | Accuracy | Baseline | Lift | Brier skill | LogLoss skill | ECE | Abstentions |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
    ...scoreMarketWalkForward.marketMetrics.map((m) =>
      `| ${m.marketKey} | ${m.eligiblePredictions} | ${m.accuracy === null ? 'N/A' : (m.accuracy * 100).toFixed(2) + '%'} | ${m.baselineAccuracy === null ? 'N/A' : (m.baselineAccuracy * 100).toFixed(2) + '%'} | ${m.accuracyLift === null ? 'N/A' : (m.accuracyLift * 100).toFixed(2) + 'pp'} | ${m.brierSkill === null ? 'N/A' : (m.brierSkill * 100).toFixed(2) + '%'} | ${m.logLossSkill === null ? 'N/A' : (m.logLossSkill * 100).toFixed(2) + '%'} | ${m.ece === null ? 'N/A' : (m.ece * 100).toFixed(2) + '%'} | ${m.abstentions} |`),
    '',
    '## Fresh 2027 holdout cohort',
    '',
    `Status: ${prospectiveHoldout.status} | Completed fixtures: ${prospectiveHoldout.fixtureCount} | Eligible candidate predictions: ${prospectiveHoldout.candidatePredictions} | Selected picks: ${prospectiveHoldout.selectedPicks}`,
    '',
    'This cohort is kept separate from the 2020-2026 exploratory results. All features for each target fixture use only earlier completed fixtures.',
    '',
    '## ESPN source coverage',
    '',
    ...output.competitions.map((c) => `- ${c.competitionId}: ${c.fixtureCount} completed fixtures${c.error ? ` (error: ${c.error})` : ''}`),
  ].join('\n');
  const { appendFile } = await import('node:fs/promises');
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
}
if (!allFixtures.length) process.exitCode = 1;
