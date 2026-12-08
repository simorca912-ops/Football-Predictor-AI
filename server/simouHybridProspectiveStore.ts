import {
  insertSupabaseValueIfAbsent,
  listSupabaseValuesByKeyPattern,
} from './supabaseStore.ts';
import type {
  HybridFeatureSnapshot,
  HybridV3Result,
} from '../src/shared/simouHybridV3.ts';

const BUCKET = 'simou_hybrid_v3_prospective';
const MIN_LEAD_TIME_MS = 6 * 60 * 60 * 1000;

export interface SimouHybridProspectivePrediction {
  schemaVersion: 1;
  recordType: 'prediction';
  modelId: string;
  eventId: string;
  leagueSlug: string;
  kickoff: string;
  capturedAt: string;
  homeTeamId: string;
  awayTeamId: string;
  featureSource: 'ESPN team schedules';
  informationCutoff: string;
  hoursBeforeKickoff: number;
  priorFixtureIds: string[];
  baselinePoisson: { lambdaHome: number; lambdaAway: number };
  hybrid: HybridV3Result;
  featureSnapshot: HybridFeatureSnapshot;
}

export interface SimouHybridProspectiveOutcome {
  schemaVersion: 1;
  recordType: 'outcome';
  modelId: string;
  eventId: string;
  leagueSlug: string;
  kickoff: string;
  confirmedAt: string;
  recordedAt: string;
  homeGoals: number;
  awayGoals: number;
  source: 'ESPN official event result';
}

function validIdentity(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 160;
}

export function prospectivePredictionKey(modelId: string, leagueSlug: string, eventId: string): string {
  if (!validIdentity(modelId) || !validIdentity(leagueSlug) || !validIdentity(eventId)) {
    throw new Error('Invalid prospective model or fixture identity.');
  }
  return `prediction:${modelId}:${leagueSlug}:${eventId}`;
}

export function prospectiveOutcomeKey(modelId: string, leagueSlug: string, eventId: string): string {
  if (!validIdentity(modelId) || !validIdentity(leagueSlug) || !validIdentity(eventId)) {
    throw new Error('Invalid prospective model or fixture identity.');
  }
  return `outcome:${modelId}:${leagueSlug}:${eventId}`;
}

export function validateProspectivePrediction(record: SimouHybridProspectivePrediction): void {
  if (record.schemaVersion !== 1 || record.recordType !== 'prediction') throw new Error('Unsupported prospective prediction schema.');
  if (!validIdentity(record.modelId) || !validIdentity(record.eventId) || !validIdentity(record.leagueSlug) ||
      !validIdentity(record.homeTeamId) || !validIdentity(record.awayTeamId) || record.homeTeamId === record.awayTeamId) {
    throw new Error('Prospective prediction has invalid fixture identity.');
  }
  const kickoffMs = Date.parse(record.kickoff);
  const capturedMs = Date.parse(record.capturedAt);
  const cutoffMs = Date.parse(record.informationCutoff);
  if (![kickoffMs, capturedMs, cutoffMs].every(Number.isFinite)) throw new Error('Prospective prediction has invalid timestamps.');
  if (capturedMs > cutoffMs || cutoffMs - capturedMs > 5 * 60 * 1000) throw new Error('Prediction capture must align with the six-hour information cutoff.');
  if (Math.abs(cutoffMs - (kickoffMs - MIN_LEAD_TIME_MS)) > 60_000) throw new Error('Feature information cutoff must equal kickoff minus six hours.');
  if (Math.abs(record.hoursBeforeKickoff - (kickoffMs - capturedMs) / 3_600_000) > 0.02) {
    throw new Error('Prospective prediction lead-time metadata is inconsistent.');
  }
  if (record.featureSource !== 'ESPN team schedules') throw new Error('Unexpected prospective feature source.');
  if (record.hybrid.modelId !== record.modelId) throw new Error('Hybrid output model ID does not match the frozen model ID.');
  const values = [
    record.hoursBeforeKickoff, record.hybrid.probabilityMass,
    record.baselinePoisson.lambdaHome, record.baselinePoisson.lambdaAway,
    record.hybrid.lambdaHome, record.hybrid.lambdaAway,
    record.hybrid.markets.home, record.hybrid.markets.draw, record.hybrid.markets.away,
    record.hybrid.markets.over25, record.hybrid.markets.btts,
  ];
  const markets = [record.hybrid.markets.home, record.hybrid.markets.draw, record.hybrid.markets.away, record.hybrid.markets.over25, record.hybrid.markets.btts];
  if (!values.every(Number.isFinite) || record.baselinePoisson.lambdaHome <= 0 || record.baselinePoisson.lambdaAway <= 0 ||
      record.hybrid.lambdaHome <= 0 || record.hybrid.lambdaAway <= 0 ||
      markets.some(value => value < 0 || value > 1) ||
      Math.abs(record.hybrid.markets.home + record.hybrid.markets.draw + record.hybrid.markets.away - 1) > 1e-8 ||
      Math.abs(record.hybrid.probabilityMass - 1) > 1e-8) {
    throw new Error('Prospective prediction contains invalid or unnormalized probabilities or lambdas.');
  }
  if (!Array.isArray(record.priorFixtureIds) || record.priorFixtureIds.some(id => !validIdentity(id)) ||
      new Set(record.priorFixtureIds).size !== record.priorFixtureIds.length || record.priorFixtureIds.includes(record.eventId)) {
    throw new Error('Prior fixture audit list is invalid or contains the target event.');
  }
  if (record.featureSnapshot.home.id === record.featureSnapshot.away.id ||
      record.featureSnapshot.home.id !== record.homeTeamId || record.featureSnapshot.away.id !== record.awayTeamId) {
    throw new Error('Feature snapshot team IDs do not match the target fixture.');
  }
}

export function validateProspectiveOutcome(record: SimouHybridProspectiveOutcome): void {
  if (record.schemaVersion !== 1 || record.recordType !== 'outcome') throw new Error('Unsupported prospective outcome schema.');
  if (!validIdentity(record.modelId) || !validIdentity(record.eventId) || !validIdentity(record.leagueSlug)) {
    throw new Error('Prospective outcome has invalid fixture identity.');
  }
  const kickoffMs = Date.parse(record.kickoff);
  const confirmedMs = Date.parse(record.confirmedAt);
  const recordedMs = Date.parse(record.recordedAt);
  if (![kickoffMs, confirmedMs, recordedMs].every(Number.isFinite) || confirmedMs < kickoffMs || recordedMs < confirmedMs) {
    throw new Error('Prospective outcome timestamps are invalid or precede the final result.');
  }
  if (!Number.isInteger(record.homeGoals) || !Number.isInteger(record.awayGoals) ||
      record.homeGoals < 0 || record.awayGoals < 0) throw new Error('Prospective outcome score is invalid.');
  if (record.source !== 'ESPN official event result') throw new Error('Prospective outcome source is not verified.');
}

/** Immutable first-write storage. A duplicate fixture key is never overwritten. */
export async function saveProspectivePrediction(record: SimouHybridProspectivePrediction): Promise<boolean> {
  validateProspectivePrediction(record);
  return insertSupabaseValueIfAbsent(BUCKET, prospectivePredictionKey(record.modelId, record.leagueSlug, record.eventId), record);
}

/** Official result is a separate append-only row, never a mutation of the prediction. */
export async function saveProspectiveOutcome(record: SimouHybridProspectiveOutcome): Promise<boolean> {
  validateProspectiveOutcome(record);
  return insertSupabaseValueIfAbsent(BUCKET, prospectiveOutcomeKey(record.modelId, record.leagueSlug, record.eventId), record);
}

export async function listProspectivePredictions(modelId: string): Promise<SimouHybridProspectivePrediction[]> {
  if (!validIdentity(modelId)) throw new Error('Invalid prospective model ID.');
  const rows = await listSupabaseValuesByKeyPattern<SimouHybridProspectivePrediction>(
    BUCKET, `prediction:${modelId}:%`
  );
  return rows.map(row => row.value).filter(value => value?.recordType === 'prediction' && value.modelId === modelId);
}

export async function listProspectiveOutcomes(modelId: string): Promise<SimouHybridProspectiveOutcome[]> {
  if (!validIdentity(modelId)) throw new Error('Invalid prospective model ID.');
  const rows = await listSupabaseValuesByKeyPattern<SimouHybridProspectiveOutcome>(
    BUCKET, `outcome:${modelId}:%`
  );
  return rows.map(row => row.value).filter(value => value?.recordType === 'outcome' && value.modelId === modelId);
}
