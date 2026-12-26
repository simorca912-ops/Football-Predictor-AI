import { mkdir, writeFile } from 'node:fs/promises';
import { fetchEspnCompletedFixtures } from '../server/independentEspnHistory.ts';
import { runTeamGoalWalkForward } from '../src/shared/independentTeamGoalWalkForward.ts';

const COMPETITIONS = [
  { id: 'eng.1', name: 'English Premier League' },
  { id: 'esp.1', name: 'Spanish La Liga' },
  { id: 'ita.1', name: 'Italian Serie A' },
  { id: 'ger.1', name: 'German Bundesliga' },
  { id: 'fra.1', name: 'French Ligue 1' },
  { id: 'ned.1', name: 'Dutch Eredivisie' },
  { id: 'por.1', name: 'Portuguese Primeira Liga' },
] as const;
const YEARS = [2020, 2021, 2022, 2023, 2024, 2025, 2026] as const;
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
const output = {
  generatedAt: new Date().toISOString(),
  source: 'ESPN public soccer scoreboard',
  yearsRequested: YEARS,
  method: 'Strict chronological walk-forward; each target uses only earlier completed fixtures from the same competition; team and opponent histories are role-matched; baseline excludes fixtures involving either target team.',
  config: CONFIG,
  status: allFixtures.length ? 'COMPLETED_WITH_EXPLICIT_MARKET_QUALIFICATION' : 'NO_VERIFIED_FIXTURES',
  totalFixtures: allFixtures.length,
  competitions: loaded.map((entry) => ({
    competitionId: entry.competition.id,
    competitionName: entry.competition.name,
    fixtureCount: entry.fixtures.length,
    error: entry.error,
  })),
  overall,
  sensitivity,
  byCompetition,
  qualification,
  limitations: [
    'This is a research-only goal-market audit, not a live prediction service.',
    'Markets below 1,000 qualified walk-forward predictions are not considered qualified evidence.',
    'Only ESPN completed full-time score fields are used; no odds, implied odds, or Poisson outputs enter this engine.',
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
  sensitivity,
  qualification,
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
    '## ESPN source coverage',
    '',
    ...output.competitions.map((c) => `- ${c.competitionId}: ${c.fixtureCount} completed fixtures${c.error ? ` (error: ${c.error})` : ''}`),
  ].join('\n');
  const { appendFile } = await import('node:fs/promises');
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
}
if (!allFixtures.length) process.exitCode = 1;
