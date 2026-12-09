import { createHash, randomUUID } from 'node:crypto';
import { runHistoricalWalkForwardBacktest } from './footballData.ts';

const TARGET_MATCHES = Number.parseInt(process.env.HISTORICAL_TARGET_MATCHES ?? '600', 10);
const PER_LEAGUE_LIMIT = Number.parseInt(process.env.HISTORICAL_PER_LEAGUE_LIMIT ?? '20', 10);
if (!Number.isSafeInteger(TARGET_MATCHES) || TARGET_MATCHES < 600 ||
    !Number.isSafeInteger(PER_LEAGUE_LIMIT) || PER_LEAGUE_LIMIT < 20) {
  throw new Error('Historical export target/league limit must be safe integers (target >= 600, per-league >= 20).');
}
const CALIBRATION_GROUPS = 5;
const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const JOB_TTL_MS = 30 * 60 * 1000;
const HISTORICAL_LEAGUES = [
  'eng.1', 'eng.2', 'eng.3', 'eng.4', 'esp.1', 'esp.2', 'ita.1', 'ita.2',
  'ger.1', 'ger.2', 'fra.1', 'fra.2', 'ned.1', 'por.1', 'tur.1', 'sco.1',
  'bel.1', 'aut.1', 'sui.1', 'gre.1', 'usa.1', 'mex.1', 'bra.1', 'arg.1',
  'aus.1', 'jpn.1', 'kor.1', 'den.1', 'nor.1', 'swe.1', 'uefa.champions',
  'uefa.europa', 'uefa.europa.conf', 'ksa.1',
] as const;

type ModelKey = 'baselinePoisson' | 'adjustedPoisson';
type ExportRow = {
  fixtureId: string;
  eventId: string;
  leagueSlug: string;
  leagueName: string;
  homeTeamId: string;
  homeTeam: string;
  awayTeamId: string;
  awayTeam: string;
  predictionDate: string;
  matchDate: string;
  predictionCutoffHours: 6;
  source: 'ESPN';
  actual: { homeGoals: number; awayGoals: number; totalGoals: number; outcome: '1' | 'X' | '2'; btts: boolean };
  baselinePoisson: Record<string, unknown>;
  adjustedPoisson: Record<string, unknown>;
};
type ExportJob = {
  id: string;
  status: 'running' | 'ready' | 'insufficient_data' | 'error';
  startedAt: string;
  updatedAt: string;
  currentLeague: string | null;
  completedLeagues: number;
  totalLeagues: number;
  candidateMatches: number;
  confirmedMatches: number;
  excludedMatches: number;
  excludedReasons: Record<string, number>;
  historicalContextExclusionsByReason: Record<string, number>;
  leagueErrors: Array<{ league: string; error: string }>;
  result?: Record<string, unknown>;
  error?: string;
};
let activeJob: ExportJob | null = null;

function bumpReason(job: ExportJob, reason: string): void {
  job.excludedReasons[reason] = (job.excludedReasons[reason] ?? 0) + 1;
  job.excludedMatches += 1;
}
function finitePoisson(value: any): boolean {
  return Boolean(value) &&
    [value.lambdaHome, value.lambdaAway, value.homeWinProb, value.drawProb, value.awayWinProb, value.over25Prob, value.bttsYesProb]
      .every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) &&
    value.lambdaHome >= 0 && value.lambdaAway >= 0 &&
    [value.homeWinProb, value.drawProb, value.awayWinProb, value.over25Prob, value.bttsYesProb]
      .every((n: number) => n >= 0 && n <= 100);
}
function rejectedRecordReason(record: any): string | null {
  if (record.status !== 'completed' || !record.actualResult) return 'unfinished_or_missing_result';
  if (!record.baselinePoisson || !record.adjustedPoisson) return 'missing_model_output';
  const kickoff = Date.parse(record.matchDate);
  const prediction = Date.parse(record.predictedAt);
  if (!Number.isFinite(kickoff) || !Number.isFinite(prediction) || Math.abs(prediction - (kickoff - SIX_HOURS_MS)) > 1000) return 'asof_timestamp_guard_failed';
  if (!finitePoisson(record.baselinePoisson) || !finitePoisson(record.adjustedPoisson)) return 'invalid_or_nonfinite_probability';
  const actual = record.actualResult;
  if (![actual.homeGoals, actual.awayGoals].every((n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0)) return 'invalid_actual_score';
  return null;
}
function toRow(record: any, leagueSlug: string): ExportRow | null {
  if (record.status !== 'completed' || !record.actualResult) return null;
  if (!record.baselinePoisson || !record.adjustedPoisson) return null;
  const kickoff = Date.parse(record.matchDate);
  const prediction = Date.parse(record.predictedAt);
  if (!Number.isFinite(kickoff) || !Number.isFinite(prediction) || Math.abs(prediction - (kickoff - SIX_HOURS_MS)) > 1000) return null;
  if (!finitePoisson(record.baselinePoisson) || !finitePoisson(record.adjustedPoisson)) return null;
  const actual = record.actualResult;
  if (![actual.homeGoals, actual.awayGoals].every((n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0)) return null;
  return {
    fixtureId: String(record.id),
    eventId: String(record.eventId),
    leagueSlug,
    leagueName: String(record.leagueNameEn ?? leagueSlug),
    homeTeamId: String(record.homeTeamId),
    homeTeam: String(record.homeTeamNameEn ?? record.homeTeamNameAr ?? record.homeTeamId),
    awayTeamId: String(record.awayTeamId),
    awayTeam: String(record.awayTeamNameEn ?? record.awayTeamNameAr ?? record.awayTeamId),
    predictionDate: new Date(prediction).toISOString(),
    matchDate: new Date(kickoff).toISOString(),
    predictionCutoffHours: 6,
    source: 'ESPN',
    actual: {
      homeGoals: actual.homeGoals,
      awayGoals: actual.awayGoals,
      totalGoals: actual.homeGoals + actual.awayGoals,
      outcome: actual.homeGoals > actual.awayGoals ? '1' : actual.homeGoals < actual.awayGoals ? '2' : 'X',
      btts: actual.homeGoals > 0 && actual.awayGoals > 0,
    },
    baselinePoisson: {
      lambdaHome: record.baselinePoisson.lambdaHome,
      lambdaAway: record.baselinePoisson.lambdaAway,
      homeWinProb: record.baselinePoisson.homeWinProb,
      drawProb: record.baselinePoisson.drawProb,
      awayWinProb: record.baselinePoisson.awayWinProb,
      over25Prob: record.baselinePoisson.over25Prob,
      bttsYesProb: record.baselinePoisson.bttsYesProb,
      topCorrectScores: record.baselinePoisson.topCorrectScores ?? [],
    },
    adjustedPoisson: {
      lambdaHome: record.adjustedPoisson.lambdaHome,
      lambdaAway: record.adjustedPoisson.lambdaAway,
      homeWinProb: record.adjustedPoisson.homeWinProb,
      drawProb: record.adjustedPoisson.drawProb,
      awayWinProb: record.adjustedPoisson.awayWinProb,
      over25Prob: record.adjustedPoisson.over25Prob,
      bttsYesProb: record.adjustedPoisson.bttsYesProb,
      topCorrectScores: record.adjustedPoisson.topCorrectScores ?? [],
    },
  };
}
function stratifiedSelect(rows: ExportRow[], target: number): ExportRow[] {
  const byLeague = new Map<string, ExportRow[]>();
  for (const row of rows) {
    const group = byLeague.get(row.leagueSlug) ?? [];
    group.push(row);
    byLeague.set(row.leagueSlug, group);
  }
  const groups = [...byLeague.entries()].map(([league, items]) => ({
    league,
    items: items.slice().sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.eventId.localeCompare(b.eventId)),
    quota: Math.floor(target * items.length / rows.length),
    remainder: (target * items.length) % rows.length,
  }));
  let assigned = groups.reduce((sum, group) => sum + group.quota, 0);
  groups.sort((a, b) => b.remainder - a.remainder || a.league.localeCompare(b.league));
  for (let i = 0; assigned < target; i = (i + 1) % groups.length, assigned++) groups[i].quota++;
  const selected: ExportRow[] = [];
  for (const group of groups) {
    const n = group.items.length;
    for (let i = 0; i < group.quota; i++) {
      const index = Math.min(n - 1, Math.floor((i + 0.5) * n / group.quota));
      selected.push(group.items[index]);
    }
  }
  return selected.sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.eventId.localeCompare(b.eventId));
}
function calibrationGroups(rows: ExportRow[], modelKey: ModelKey, probabilityKey: string, actualFn: (row: ExportRow) => boolean) {
  const entries = rows.map((row) => ({
    probability: Number((row[modelKey] as any)[probabilityKey]) / 100,
    actual: Number(actualFn(row)),
  })).filter((entry) => Number.isFinite(entry.probability) && entry.probability >= 0 && entry.probability <= 1)
    .sort((a, b) => a.probability - b.probability);
  const groups = [];
  for (let i = 0; i < CALIBRATION_GROUPS; i++) {
    const start = Math.floor(i * entries.length / CALIBRATION_GROUPS);
    const end = Math.floor((i + 1) * entries.length / CALIBRATION_GROUPS);
    const part = entries.slice(start, end);
    if (!part.length) continue;
    groups.push({
      group: i + 1,
      matches: part.length,
      predictedProbabilityPct: Number((part.reduce((sum, x) => sum + x.probability, 0) / part.length * 100).toFixed(2)),
      observedFrequencyPct: Number((part.reduce((sum, x) => sum + x.actual, 0) / part.length * 100).toFixed(2)),
      probabilityRangePct: [Number((part[0].probability * 100).toFixed(2)), Number((part[part.length - 1].probability * 100).toFixed(2))],
    });
  }
  return groups;
}
function buildCalibration(rows: ExportRow[]) {
  const markets = {
    homeWin: (row: ExportRow) => row.actual.outcome === '1',
    draw: (row: ExportRow) => row.actual.outcome === 'X',
    awayWin: (row: ExportRow) => row.actual.outcome === '2',
    over25: (row: ExportRow) => row.actual.totalGoals >= 3,
    bttsYes: (row: ExportRow) => row.actual.btts,
  };
  const keys = { homeWin: 'homeWinProb', draw: 'drawProb', awayWin: 'awayWinProb', over25: 'over25Prob', bttsYes: 'bttsYesProb' };
  const result: Record<string, unknown> = {};
  for (const model of ['baselinePoisson', 'adjustedPoisson'] as const) {
    const table: Record<string, unknown> = {};
    for (const market of Object.keys(markets) as Array<keyof typeof markets>) {
      table[market] = calibrationGroups(rows, model, keys[market], markets[market]);
    }
    result[model] = table;
  }
  return result;
}
function runJob(job: ExportJob): Promise<void> {
  const leagues = HISTORICAL_LEAGUES;
  job.totalLeagues = leagues.length;
  const pool: ExportRow[] = [];
  const seen = new Set<string>();
  return (async () => {
    for (const slug of leagues) {
      job.currentLeague = slug;
      job.updatedAt = new Date().toISOString();
      try {
        const auditReasons: Record<string, Set<string>> = Object.fromEntries(
          ['delayed', 'incomplete', 'invalid_date', 'time_buffer', 'insufficient_prior_history'].map((reason) => [reason, new Set<string>()])
        );
        const result = await runHistoricalWalkForwardBacktest(slug, PER_LEAGUE_LIMIT, {
          persist: false,
          audit: { priorBufferMs: SIX_HOURS_MS, homeHistoryLimit: 1000, excludedByReason: auditReasons },
        });
        for (const [reason, ids] of Object.entries(auditReasons)) {
          if (ids.size > 0) job.historicalContextExclusionsByReason[reason] =
            (job.historicalContextExclusionsByReason[reason] ?? 0) + ids.size;
        }
        for (const record of result.previewRecords ?? []) {
          const rejectedReason = rejectedRecordReason(record);
          if (rejectedReason) {
            bumpReason(job, rejectedReason);
            continue;
          }
          const row = toRow(record, slug);
          if (!row) {
            bumpReason(job, 'record_serialization_failed');
            continue;
          }
          if (seen.has(row.eventId)) {
            bumpReason(job, 'duplicate_event');
            continue;
          }
          seen.add(row.eventId);
          pool.push(row);
        }
        if (result.skippedDuplicateCount > 0) {
          job.excludedReasons['already_saved_pre_kickoff'] =
            (job.excludedReasons['already_saved_pre_kickoff'] ?? 0) + result.skippedDuplicateCount;
          job.excludedMatches += result.skippedDuplicateCount;
        }
      } catch (error) {
        job.leagueErrors.push({ league: slug, error: error instanceof Error ? error.message : String(error) });
      }
      job.completedLeagues++;
      job.candidateMatches = pool.length;
      job.updatedAt = new Date().toISOString();
    }
    if (pool.length < TARGET_MATCHES) {
      job.status = 'insufficient_data';
      job.confirmedMatches = pool.length;
      job.error = 'ESPN لم يوفر ' + TARGET_MATCHES + ' مباراة مكتملة وصالحة ضمن حدود الجمع الحالية. لم يتم تخفيض العينة أو إنشاء ملف يوحي باكتمالها.';
      job.result = {
        metadata: {
          status: 'INSUFFICIENT_DATA',
          targetMatches: TARGET_MATCHES,
          confirmedMatches: pool.length,
          excludedMatches: job.excludedMatches,
          excludedReasons: job.excludedReasons,
          historicalContextExclusionsByReason: job.historicalContextExclusionsByReason,
          excludedCountScope: 'المباريات التي رجعها Runner بعد التقييم، إضافة إلى السجلات السابقة المتجاوزة. Fixtures التي يستبعدها Runner داخلياً قبل إنشاء سجل لا تتوفر حالياً كقائمة عددية مستقلة.',
          source: 'ESPN',
          overlapWithPrior933: { checked: false, skipped: true, reason: 'ملف 933 غير متوفر ولم يتم إيقاف الجمع بسببه.' },
          poissonLearningProfile: {
            appliedToBaselinePoisson: false,
            note: 'baselinePoisson التاريخي يحسب مباشرة من بيانات ما قبل المباراة ولا يمر عبر Poisson Learning Profile.',
          },
          leagueErrors: job.leagueErrors,
        },
        matches: pool,
      };
    } else {
      const selected = stratifiedSelect(pool, TARGET_MATCHES);
      const leagueCounts = Object.fromEntries([...new Set(selected.map((row) => row.leagueSlug))].sort()
        .map((slug) => [slug, selected.filter((row) => row.leagueSlug === slug).length]));
      job.status = 'ready';
      job.confirmedMatches = selected.length;
      job.result = {
        metadata: {
          status: 'HISTORICAL_' + TARGET_MATCHES + '_WALK_FORWARD_EXPORT_READY',
          targetMatches: TARGET_MATCHES,
          confirmedMatches: selected.length,
          excludedMatches: job.excludedMatches,
          excludedReasons: job.excludedReasons,
          excludedCountScope: 'المباريات التي رجعها Runner بعد التقييم، إضافة إلى السجلات السابقة المتجاوزة. Fixtures التي يستبعدها Runner داخلياً قبل إنشاء سجل لا تتوفر حالياً كقائمة عددية مستقلة.',
          source: 'ESPN',
          sourceDetail: 'ESPN public soccer schedules and completed fixture results; historical as-of calculation path in the application.',
          generatedAt: new Date().toISOString(),
          predictionCutoffHours: 6,
          timestamps: { predictionDate: 'ISO-8601 per match; simulated as-of cutoff exactly six hours before kickoff (not the real wall-clock time the export was generated)', matchDate: 'ISO-8601 kickoff time per match' },
          datasetSha256: createHash('sha256').update(JSON.stringify(selected)).digest('hex'),
          modelDefinitions: {
            baselinePoisson: 'Reference model for calibration. Historical Poisson recalculated using only eligible pre-match information.',
            adjustedPoisson: 'Historical red-card-context adjustment (Historical Red-Card Adjusted Poisson). It is not the production adjustedPoisson and does not include the production Poisson Learning Profile.',
          },
          poissonLearningProfile: {
            appliedToBaselinePoisson: false,
            overlapWithSelected600: 'Not applicable to baseline predictions: the historical baseline path does not call buildPoissonLearningProfile or applyPoissonLearningProfile.',
            productionProfileSource: 'Production profile is built from completed pre_kickoff_saved records in the application backtest store, chronologically split 70/30 into training/validation. Exact fixture overlap with this export cannot be asserted without comparing the runtime store against the exported event IDs.',
          },
          overlapWithPrior933: { checked: false, skipped: true, reason: 'ملف 933 غير متوفر ولم يتم إيقاف الجمع بسببه.' },
          walkForward: {
            strictAsOf: true,
            targetFixtureExcludedFromHistoricalContext: true,
            targetScoreReadOnlyAfterForecast: true,
            predictionDateAtOrBeforeMatchDateMinusSixHours: true,
            noProductionModelChanges: true,
            noBacktestStoreWrites: true,
          },
          sampling: { method: 'proportional stratified by league; systematic selection within each league', leagueCounts },
          calibration: {
            grouping: 'five equal-frequency groups per market and model',
            interpretation: 'كل مجموعة تعرض عدد المباريات، متوسط الاحتمال المتوقع، والتكرار الفعلي للنتيجة.',
            groups: buildCalibration(selected),
          },
        },
        matches: selected,
      };
    }
    job.currentLeague = null;
    job.updatedAt = new Date().toISOString();
  })();
}
export function startHistorical600Export(): ExportJob {
  if (activeJob?.status === 'running') return activeJob;
  const now = new Date().toISOString();
  const job: ExportJob = {
    id: randomUUID(),
    status: 'running',
    startedAt: now,
    updatedAt: now,
    currentLeague: null,
    completedLeagues: 0,
    totalLeagues: HISTORICAL_LEAGUES.length,
    candidateMatches: 0,
    confirmedMatches: 0,
    excludedMatches: 0,
    excludedReasons: {},
    historicalContextExclusionsByReason: {},
    leagueErrors: [],
  };
  activeJob = job;
  void runJob(job).catch((error) => {
    job.status = 'error';
    job.error = error instanceof Error ? error.message : String(error);
    job.updatedAt = new Date().toISOString();
  });
  return job;
}
export function getHistorical600Export(jobId: string): ExportJob | null {
  if (!activeJob || activeJob.id !== jobId) return null;
  if (Date.now() - Date.parse(activeJob.updatedAt) > JOB_TTL_MS && activeJob.status !== 'running') {
    activeJob = null;
    return null;
  }
  return activeJob;
}
export function getHistorical600ExportResult(jobId: string): Record<string, unknown> | null {
  const job = getHistorical600Export(jobId);
  return job?.status === 'ready' || job?.status === 'insufficient_data' ? job.result ?? null : null;
}
