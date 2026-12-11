import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoissonPrediction } from '../src/shared/types.ts';
import { getMatchStatusByEventId } from './footballData.ts';
import {
  getSupabaseStorageStatus,
  listSupabaseValuesByKeyPatternPaged,
  readSupabaseValue,
  writeSupabaseValue,
} from './supabaseStore.ts';
import {
  isValidLearningPrediction,
  loadLearningPredictionStore,
  type LearningPredictionRecord,
} from './learningPredictionStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_PATH = path.resolve(
  process.env.LEARNING_RESULTS_STORE_PATH || path.join(__dirname, '..', 'data', 'learning-results.json')
);
const CLOUD_BUCKET = 'learning_results';
const MAX_CONCURRENT_FIXTURES = 5;

export type LearningMarketKey = 'homeWin' | 'draw' | 'awayWin' | 'over25' | 'under25' | 'bttsYes' | 'bttsNo';

export interface LearningMarketEvaluation {
  probabilityPct: number;
  outcome: boolean;
  hit: boolean;
  brierScore: number;
  logLoss: number;
}

export interface LearningModelEvaluation {
  markets: Record<LearningMarketKey, LearningMarketEvaluation>;
  predicted1X2: 'homeWin' | 'draw' | 'awayWin';
  actual1X2: 'homeWin' | 'draw' | 'awayWin';
  hit1X2: boolean;
  brier1X2: number;
  logLoss1X2: number;
}

export interface LearningResultRecord {
  schemaVersion: 1;
  id: string;
  leagueSlug: string;
  eventId: string;
  kickoffAt: string;
  homeTeamId: string;
  awayTeamId: string;
  status: 'in_progress' | 'awaiting_final_score' | 'completed' | 'unknown';
  statusText: string;
  homeScore: number | null;
  awayScore: number | null;
  checkedAt: string;
  source: 'ESPN exact fixture summary';
  completedAt: string | null;
  evaluation: {
    baseline: LearningModelEvaluation;
    rawAdjusted: LearningModelEvaluation;
  } | null;
}

export interface LearningResultStoreState {
  schemaVersion: 1;
  records: LearningResultRecord[];
}

export interface LearningResultSyncSummary {
  predictionsFound: number;
  checked: number;
  newlyCompleted: number;
  inProgress: number;
  awaitingFinalScore: number;
  unknown: number;
  alreadyCompleted: number;
  failed: number;
  cloudPredictionLimitReached: boolean;
}

function clampProbability(value: number): number {
  return Math.min(1 - 1e-12, Math.max(1e-12, value));
}

function binaryEvaluation(probabilityPct: number, outcome: boolean): LearningMarketEvaluation {
  const probability = clampProbability(probabilityPct / 100);
  const target = outcome ? 1 : 0;
  return {
    probabilityPct,
    outcome,
    hit: (probabilityPct >= 50) === outcome,
    brierScore: (probability - target) ** 2,
    logLoss: -(target * Math.log(probability) + (1 - target) * Math.log(1 - probability)),
  };
}

export type LearningMarketProbabilities = LearningPredictionRecord['markets'];

function safeProbability(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
    ? value
    : fallback;
}

export function marketsFromPoisson(poisson: PoissonPrediction): LearningMarketProbabilities {
  const over25 = safeProbability(poisson.over25Prob, 50);
  return {
    homeWin: safeProbability(poisson.homeWinProb, 33.33),
    draw: safeProbability(poisson.drawProb, 33.33),
    awayWin: safeProbability(poisson.awayWinProb, 33.34),
    over25,
    under25: safeProbability(poisson.unifiedMarkets?.under25Prob, 100 - over25),
    bttsYes: safeProbability(poisson.bttsYesProb, 50),
    bttsNo: safeProbability(poisson.bttsNoProb, 50),
  };
}

export function evaluateLearningPrediction(
  marketsInput: LearningMarketProbabilities,
  homeGoals: number,
  awayGoals: number
): LearningModelEvaluation {
  if (
    !Number.isInteger(homeGoals) || homeGoals < 0 ||
    !Number.isInteger(awayGoals) || awayGoals < 0
  ) throw new Error('Final scores must be non-negative integers.');

  const actual1X2: LearningModelEvaluation['actual1X2'] =
    homeGoals > awayGoals ? 'homeWin' : homeGoals < awayGoals ? 'awayWin' : 'draw';
  const probabilities = {
    homeWin: marketsInput.homeWin,
    draw: marketsInput.draw,
    awayWin: marketsInput.awayWin,
  };
  const outcomes = {
    homeWin: actual1X2 === 'homeWin',
    draw: actual1X2 === 'draw',
    awayWin: actual1X2 === 'awayWin',
  };
  const markets = {
    homeWin: binaryEvaluation(probabilities.homeWin, outcomes.homeWin),
    draw: binaryEvaluation(probabilities.draw, outcomes.draw),
    awayWin: binaryEvaluation(probabilities.awayWin, outcomes.awayWin),
    over25: binaryEvaluation(marketsInput.over25, homeGoals + awayGoals >= 3),
    under25: binaryEvaluation(marketsInput.under25, homeGoals + awayGoals <= 2),
    bttsYes: binaryEvaluation(marketsInput.bttsYes, homeGoals > 0 && awayGoals > 0),
    bttsNo: binaryEvaluation(marketsInput.bttsNo, homeGoals === 0 || awayGoals === 0),
  } satisfies Record<LearningMarketKey, LearningMarketEvaluation>;

  const predicted1X2 = (Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0]?.[0]
    ?? 'draw') as LearningModelEvaluation['predicted1X2'];
  const brier1X2 =
    markets.homeWin.brierScore + markets.draw.brierScore + markets.awayWin.brierScore;
  const logLoss1X2 = -Math.log(clampProbability(probabilities[actual1X2] / 100));

  return {
    markets,
    predicted1X2,
    actual1X2,
    hit1X2: predicted1X2 === actual1X2,
    brier1X2,
    logLoss1X2,
  };
}

export function isValidLearningResult(record: LearningResultRecord): boolean {
  if (!record || typeof record !== 'object' || !record.id || !record.eventId || !record.leagueSlug) return false;
  if (!['in_progress', 'awaiting_final_score', 'completed', 'unknown'].includes(record.status)) return false;
  if (!Number.isFinite(Date.parse(record.kickoffAt)) || !Number.isFinite(Date.parse(record.checkedAt))) return false;
  if (record.status === 'completed') {
    return typeof record.homeScore === 'number' && Number.isInteger(record.homeScore) &&
      typeof record.awayScore === 'number' && Number.isInteger(record.awayScore) &&
      record.homeScore >= 0 && record.awayScore >= 0 &&
      Boolean(record.completedAt && Number.isFinite(Date.parse(record.completedAt)) &&
        Date.parse(record.completedAt) >= Date.parse(record.kickoffAt) && record.evaluation);
  }
  return record.evaluation === null;
}

export function mergeLearningResult(
  records: LearningResultRecord[],
  candidate: LearningResultRecord
): { records: LearningResultRecord[]; changed: boolean } {
  const index = records.findIndex((item) => item.id === candidate.id);
  if (index < 0) return { records: [...records, candidate], changed: true };
  const existing = records[index];
  // A verified final result is immutable: later stale or partial status responses cannot downgrade it.
  if (existing.status === 'completed') return { records, changed: false };
  if (candidate.status !== 'completed' && Date.parse(candidate.checkedAt) <= Date.parse(existing.checkedAt)) {
    return { records, changed: false };
  }
  const next = [...records];
  next[index] = candidate;
  return { records: next, changed: true };
}

export function loadLearningResultStore(): LearningResultStoreState {
  try {
    if (!fs.existsSync(STORE_PATH)) return { schemaVersion: 1, records: [] };
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<LearningResultStoreState>;
    const records = Array.isArray(parsed.records) ? parsed.records : [];
    const dedup = new Map<string, LearningResultRecord>();
    for (const record of records) {
      if (record && isValidLearningResult(record)) {
        const existing = dedup.get(record.id);
        if (!existing || (record.status === 'completed' && existing.status !== 'completed') ||
            (record.status !== 'completed' && existing.status !== 'completed' &&
             Date.parse(record.checkedAt) > Date.parse(existing.checkedAt))) {
          dedup.set(record.id, record);
        }
      }
    }
    return { schemaVersion: 1, records: [...dedup.values()] };
  } catch {
    return { schemaVersion: 1, records: [] };
  }
}

function saveLearningResultStore(state: LearningResultStoreState): void {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tempPath = `${STORE_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tempPath, STORE_PATH);
}

function resultKey(
  record: Pick<LearningPredictionRecord, 'leagueSlug' | 'eventId'>,
  kind: 'latest' | 'final'
): string {
  return `v1:${encodeURIComponent(record.leagueSlug)}:${encodeURIComponent(record.eventId)}:${kind}`;
}

async function insertImmutableFinalResult(record: LearningResultRecord): Promise<void> {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const secret = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !secret) throw new Error('Supabase credentials are not configured.');
  const query = new URLSearchParams({ on_conflict: 'bucket,key' });
  const response = await fetch(`${url}/rest/v1/app_data?${query.toString()}`, {
    method: 'POST',
    headers: {
      apikey: secret,
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=ignore-duplicates,return=minimal',
    },
    body: JSON.stringify({
      bucket: CLOUD_BUCKET,
      key: resultKey(record, 'final'),
      value: record,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Supabase immutable final-result insert failed (${response.status}): ${detail}`);
  }
}

export async function loadAllResults(requireCloud = false): Promise<{ records: LearningResultRecord[]; limitReached: boolean }> {
  const local = loadLearningResultStore().records;
  if (!getSupabaseStorageStatus().configured) return { records: local, limitReached: false };
  try {
    const cloud = await listSupabaseValuesByKeyPatternPaged<LearningResultRecord>(CLOUD_BUCKET, 'v1:%');
    const byId = new Map<string, LearningResultRecord>();
    for (const record of [...local, ...cloud.records.map((item) => item.value)]) {
      if (!record || !isValidLearningResult(record)) continue;
      const existing = byId.get(record.id);
      if (!existing || (record.status === 'completed' && existing.status !== 'completed') ||
          (record.status !== 'completed' && existing.status !== 'completed' &&
           Date.parse(record.checkedAt) > Date.parse(existing.checkedAt))) {
        byId.set(record.id, record);
      }
    }
    const records = [...byId.values()];
    const localState = loadLearningResultStore();
    for (const record of records) {
      const merged = mergeLearningResult(localState.records, record);
      if (merged.changed) {
        localState.records = merged.records;
      }
    }
    saveLearningResultStore(localState);
    return { records, limitReached: cloud.truncated };
  } catch (error) {
    if (requireCloud) throw new Error('Required cloud result ledger could not be loaded: ' + (error instanceof Error ? error.message : String(error)));
    console.error('[Learning Results] Cloud result listing failed; local result fallback used:', error);
    return { records: local, limitReached: false };
  }
}

export async function loadAllPredictions(requireCloud = false): Promise<{ records: LearningPredictionRecord[]; limitReached: boolean }> {
  const local = loadLearningPredictionStore().records;
  if (!getSupabaseStorageStatus().configured) return { records: local, limitReached: false };
  try {
    const cloud = await listSupabaseValuesByKeyPatternPaged<LearningPredictionRecord>('learning_predictions', 'v1:%');
    const byId = new Map<string, LearningPredictionRecord>();
    // The cloud first-write snapshot is canonical when the same fixture exists in both stores.
    for (const record of [...local, ...cloud.records.map((item) => item.value)]) {
      if (record && isValidLearningPrediction(record)) byId.set(record.id, record);
    }
    return { records: [...byId.values()], limitReached: cloud.truncated };
  } catch (error) {
    if (requireCloud) throw new Error('Required cloud prediction ledger could not be loaded: ' + (error instanceof Error ? error.message : String(error)));
    console.error('[Learning Results] Cloud prediction listing failed; local ledger fallback used:', error);
    return { records: local, limitReached: false };
  }
}

async function persistResultSequential(record: LearningResultRecord): Promise<void> {
  let canonical = record;
  if (getSupabaseStorageStatus().configured) {
    try {
      const finalKey = resultKey(record, 'final');
      const finalExisting = await readSupabaseValue<LearningResultRecord>(CLOUD_BUCKET, finalKey);
      if (finalExisting && isValidLearningResult(finalExisting) && finalExisting.status === 'completed') {
        canonical = finalExisting;
      } else if (record.status === 'completed') {
        await insertImmutableFinalResult(record);
        const inserted = await readSupabaseValue<LearningResultRecord>(CLOUD_BUCKET, finalKey);
        if (inserted && isValidLearningResult(inserted) && inserted.status === 'completed') canonical = inserted;
      } else {
        const latestKey = resultKey(record, 'latest');
        const latestExisting = await readSupabaseValue<LearningResultRecord>(CLOUD_BUCKET, latestKey);
        if (latestExisting && isValidLearningResult(latestExisting) &&
            Date.parse(latestExisting.checkedAt) > Date.parse(record.checkedAt)) {
          canonical = latestExisting;
        } else {
          await writeSupabaseValue(CLOUD_BUCKET, latestKey, record);
        }
      }
    } catch (error) {
      console.error('[Learning Results] Cloud persistence failed; local result retained:', error);
    }
  }
  const state = loadLearningResultStore();
  const merged = mergeLearningResult(state.records, canonical);
  if (merged.changed) saveLearningResultStore({ schemaVersion: 1, records: merged.records });
}

let resultPersistenceQueue: Promise<void> = Promise.resolve();

function persistResult(record: LearningResultRecord): Promise<void> {
  const task = resultPersistenceQueue.then(() => persistResultSequential(record));
  resultPersistenceQueue = task.catch(() => undefined);
  return task;
}

function makeResultRecord(
  prediction: LearningPredictionRecord,
  status: LearningResultRecord['status'],
  statusText: string,
  homeScore: number | null,
  awayScore: number | null,
  checkedAt: string,
  evaluation: LearningResultRecord['evaluation'] = null
): LearningResultRecord {
  const completed = status === 'completed';
  return {
    schemaVersion: 1,
    id: prediction.id,
    leagueSlug: prediction.leagueSlug,
    eventId: prediction.eventId,
    kickoffAt: prediction.kickoffAt,
    homeTeamId: prediction.homeTeamId,
    awayTeamId: prediction.awayTeamId,
    status,
    statusText,
    homeScore,
    awayScore,
    checkedAt,
    source: 'ESPN exact fixture summary',
    completedAt: completed ? checkedAt : null,
    evaluation,
  };
}

async function checkPrediction(prediction: LearningPredictionRecord): Promise<LearningResultRecord> {
  const status = await getMatchStatusByEventId(
    prediction.leagueSlug,
    prediction.eventId,
    prediction.homeTeamId,
    prediction.awayTeamId
  );
  if (status.state === 'post' && status.homeScore !== null && status.awayScore !== null) {
    return makeResultRecord(
      prediction, 'completed', status.statusText, status.homeScore, status.awayScore, status.checkedAt,
      {
        baseline: evaluateLearningPrediction(marketsFromPoisson(prediction.baselinePoisson), status.homeScore, status.awayScore),
        rawAdjusted: evaluateLearningPrediction(prediction.markets, status.homeScore, status.awayScore),
      }
    );
  }
  if (status.state === 'in') {
    return makeResultRecord(prediction, 'in_progress', status.statusText, status.homeScore, status.awayScore, status.checkedAt);
  }
  if (status.state === 'post') {
    return makeResultRecord(prediction, 'awaiting_final_score', status.statusText, status.homeScore, status.awayScore, status.checkedAt);
  }
  return makeResultRecord(prediction, 'unknown', status.statusText, status.homeScore, status.awayScore, status.checkedAt);
}

export async function syncLearningPredictionResults(
  minimumRetryIntervalMs = 10 * 60 * 1000,
  requireCloud = false,
  captureSourceOnly?: 'scheduled_worker'
): Promise<LearningResultSyncSummary> {
  if (!Number.isFinite(minimumRetryIntervalMs) || minimumRetryIntervalMs < 0) {
    throw new Error('Invalid learning result retry interval.');
  }
  const loaded = await loadAllPredictions(requireCloud);
  const resultState = await loadAllResults(requireCloud);
  const resultById = new Map(resultState.records.map((item) => [item.id, item]));
  const completedIds = new Set(resultState.records.filter((item) => item.status === 'completed').map((item) => item.id));
  const now = Date.now();
  const relevantPredictions = captureSourceOnly
    ? loaded.records.filter((record) => record.researchShadow?.captureSource === captureSourceOnly)
    : loaded.records;
  const targets = relevantPredictions.filter((record) => {
    const kickoff = Date.parse(record.kickoffAt);
    const latest = resultById.get(record.id);
    const checkedAt = latest ? Date.parse(latest.checkedAt) : NaN;
    const recentlyChecked = Boolean(latest && latest.status !== 'completed' &&
      Number.isFinite(checkedAt) && now - checkedAt < minimumRetryIntervalMs);
    return Number.isFinite(kickoff) && kickoff <= now && !completedIds.has(record.id) && !recentlyChecked &&
      /^\d{1,12}$/.test(record.eventId) && /^\d{1,12}$/.test(record.homeTeamId) && /^\d{1,12}$/.test(record.awayTeamId) &&
      Boolean(record.baselinePoisson && record.rawAdjustedPoisson && record.markets);
  });

  const summary: LearningResultSyncSummary = {
    predictionsFound: relevantPredictions.length,
    checked: 0,
    newlyCompleted: 0,
    inProgress: 0,
    awaitingFinalScore: 0,
    unknown: 0,
    alreadyCompleted: completedIds.size,
    failed: 0,
    cloudPredictionLimitReached: loaded.limitReached || resultState.limitReached,
  };

  let cursor = 0;
  const worker = async () => {
    while (cursor < targets.length) {
      const prediction = targets[cursor++];
      try {
        const result = await checkPrediction(prediction);
        await persistResult(result);
        summary.checked++;
        if (result.status === 'completed') summary.newlyCompleted++;
        else if (result.status === 'in_progress') summary.inProgress++;
        else if (result.status === 'awaiting_final_score') summary.awaitingFinalScore++;
        else summary.unknown++;
      } catch (error) {
        summary.failed++;
        console.error('[Learning Results] Fixture check failed:', {
          eventId: prediction.eventId,
          leagueSlug: prediction.leagueSlug,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_FIXTURES, targets.length) }, () => worker()));
  return summary;
}

export async function getLearningResultReport(): Promise<{
  predictions: number;
  completed: number;
  awaiting: number;
  cloudLimitReached: boolean;
  byLeague: Array<{ leagueSlug: string; predictions: number; completed: number }>;
  marketMetrics: {
    baseline: Record<LearningMarketKey, { count: number; hits: number; accuracyPct: number | null; brier: number | null; logLoss: number | null }>;
    rawAdjusted: Record<LearningMarketKey, { count: number; hits: number; accuracyPct: number | null; brier: number | null; logLoss: number | null }>;
  };
  modelMetrics: {
    baseline: { count: number; accuracy1X2Pct: number | null; meanBrier1X2: number | null; meanLogLoss1X2: number | null };
    rawAdjusted: { count: number; accuracy1X2Pct: number | null; meanBrier1X2: number | null; meanLogLoss1X2: number | null };
  };
}> {
  const [predictionState, resultState] = await Promise.all([loadAllPredictions(), loadAllResults()]);
  const predictions = predictionState.records;
  const results = resultState.records.filter((item) => item.status === 'completed' && item.evaluation);
  const byId = new Map(results.map((item) => [item.id, item]));
  const marketKeys: LearningMarketKey[] = ['homeWin', 'draw', 'awayWin', 'over25', 'under25', 'bttsYes', 'bttsNo'];
  const summarizeMarkets = (model: 'baseline' | 'rawAdjusted') =>
    Object.fromEntries(marketKeys.map((key) => {
      const values = results.flatMap((result) => {
        const evaluation = result.evaluation?.[model].markets[key];
        return evaluation ? [evaluation] : [];
      });
      return [key, {
        count: values.length,
        hits: values.filter((item) => item.hit).length,
        accuracyPct: values.length ? values.filter((item) => item.hit).length / values.length * 100 : null,
        brier: values.length ? values.reduce((sum, item) => sum + item.brierScore, 0) / values.length : null,
        logLoss: values.length ? values.reduce((sum, item) => sum + item.logLoss, 0) / values.length : null,
      }];
    })) as Record<LearningMarketKey, { count: number; hits: number; accuracyPct: number | null; brier: number | null; logLoss: number | null }>;
  const summarizeModel = (model: 'baseline' | 'rawAdjusted') => {
    const evaluations = results.flatMap((result) => result.evaluation ? [result.evaluation[model]] : []);
    return {
      count: evaluations.length,
      accuracy1X2Pct: evaluations.length ? evaluations.filter((item) => item.hit1X2).length / evaluations.length * 100 : null,
      meanBrier1X2: evaluations.length ? evaluations.reduce((sum, item) => sum + item.brier1X2, 0) / evaluations.length : null,
      meanLogLoss1X2: evaluations.length ? evaluations.reduce((sum, item) => sum + item.logLoss1X2, 0) / evaluations.length : null,
    };
  };
  const leagueMap = new Map<string, { leagueSlug: string; predictions: number; completed: number }>();
  for (const prediction of predictions) {
    const item = leagueMap.get(prediction.leagueSlug) ?? { leagueSlug: prediction.leagueSlug, predictions: 0, completed: 0 };
    item.predictions++;
    if (byId.has(prediction.id)) item.completed++;
    leagueMap.set(prediction.leagueSlug, item);
  }
  return {
    predictions: predictions.length,
    completed: results.length,
    awaiting: predictions.length - results.length,
    cloudLimitReached: predictionState.limitReached || resultState.limitReached,
    byLeague: [...leagueMap.values()].sort((a, b) => b.predictions - a.predictions),
    marketMetrics: { baseline: summarizeMarkets('baseline'), rawAdjusted: summarizeMarkets('rawAdjusted') },
    modelMetrics: { baseline: summarizeModel('baseline'), rawAdjusted: summarizeModel('rawAdjusted') },
  };
}
