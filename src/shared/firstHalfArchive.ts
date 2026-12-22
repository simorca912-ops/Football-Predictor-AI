export function parseNonNegativeInteger(value: unknown): number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function validateIsoDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Dates must be YYYY-MM-DD');
  const parsed = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid calendar date: ' + value);
  }
  return value;
}

export function parseTwoHalfScores(linescores: unknown): [number, number] | null {
  if (!Array.isArray(linescores) || linescores.length !== 2) return null;
  const values = linescores.slice(0, 2).map((item: any) => parseNonNegativeInteger(item?.value ?? item?.displayValue));
  if (!values.every((n: number | null) => n !== null)) return null;
  return [values[0] as number, values[1] as number];
}

export function reconcileHalfScores(
  home: [number, number] | null,
  away: [number, number] | null,
  finalHome: number,
  finalAway: number,
): boolean {
  return !!home && !!away &&
    Number.isSafeInteger(finalHome) && finalHome >= 0 &&
    Number.isSafeInteger(finalAway) && finalAway >= 0 &&
    home[0] + home[1] === finalHome &&
    away[0] + away[1] === finalAway;
}


export interface FirstHalfFixtureIdentity {
  provider: string;
  providerEventId: string;
  leagueId: string;
  season: string;
  kickoffUtc: string;
  homeTeamId: string;
  awayTeamId: string;
}

function parseUtcInstant(value: string): number | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/);
  if (!match) return null;
  if (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const datePart = value.slice(0, 10);
  try {
    validateIsoDate(datePart);
  } catch {
    return null;
  }
  return timestamp;
}

export function validatePredictionTiming(
  predictionCreatedAtUtc: string,
  featureDataCutoffUtc: string,
  kickoffUtc: string,
): boolean {
  const predictionTime = parseUtcInstant(predictionCreatedAtUtc);
  const featureCutoff = parseUtcInstant(featureDataCutoffUtc);
  const kickoffTime = parseUtcInstant(kickoffUtc);
  return predictionTime !== null &&
    featureCutoff !== null &&
    kickoffTime !== null &&
    predictionTime < kickoffTime &&
    featureCutoff <= predictionTime;
}

export function validateFixtureIdentity(identity: FirstHalfFixtureIdentity): boolean {
  if (!identity || typeof identity !== 'object') return false;
  const required = [
    identity?.provider,
    identity?.providerEventId,
    identity?.leagueId,
    identity?.season,
    identity?.homeTeamId,
    identity?.awayTeamId,
  ];
  return required.every(value => typeof value === 'string' && value.trim().length > 0) &&
    identity.homeTeamId !== identity.awayTeamId &&
    parseUtcInstant(identity.kickoffUtc) !== null;
}

export function sameFixtureIdentity(
  left: FirstHalfFixtureIdentity,
  right: FirstHalfFixtureIdentity,
): boolean {
  if (!validateFixtureIdentity(left) || !validateFixtureIdentity(right)) return false;
  return left.provider === right.provider &&
    left.providerEventId === right.providerEventId &&
    left.leagueId === right.leagueId &&
    left.season === right.season &&
    parseUtcInstant(left.kickoffUtc) === parseUtcInstant(right.kickoffUtc) &&
    left.homeTeamId === right.homeTeamId &&
    left.awayTeamId === right.awayTeamId;
}


export interface FirstHalfPredictionRecord extends FirstHalfFixtureIdentity {
  predictionId: string;
  engineId: string;
  engineVersion: string;
  featureSetVersion: string;
  abstentionReason?: string;
  predictionCreatedAtUtc: string;
  featureDataCutoffUtc: string;
  featureSnapshotSha256: string;
  lambdaHome1H: number;
  lambdaAway1H: number;
  probabilityGoalOrMore: number;
  probabilityZeroZero: number;
  predictedClass: 'goal_or_more' | 'zero_zero' | 'abstain';
  abstained: boolean;
}

/**
 * Validate a complete frozen prediction before it is admitted to the research
 * ledger. This is a pure guard; callers must invoke it at the write boundary.
 */
export function validateFirstHalfPredictionRecord(
  record: FirstHalfPredictionRecord,
  existingRecords: FirstHalfPredictionRecord[] = [],
): boolean {
  if (!record || typeof record !== 'object') return false;
  if (!validateFixtureIdentity(record)) return false;
  if (
    typeof record.predictionId !== 'string' || !record.predictionId.trim() ||
    typeof record.engineId !== 'string' || !record.engineId.trim() ||
    typeof record.engineVersion !== 'string' || !record.engineVersion.trim() ||
    typeof record.featureSetVersion !== 'string' || !record.featureSetVersion.trim() ||
    (record.abstentionReason !== undefined && typeof record.abstentionReason !== 'string') ||
    !validatePredictionTiming(
      record.predictionCreatedAtUtc,
      record.featureDataCutoffUtc,
      record.kickoffUtc,
    ) ||
    typeof record.featureSnapshotSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(record.featureSnapshotSha256) ||
    !Number.isFinite(record.lambdaHome1H) || record.lambdaHome1H <= 0 ||
    !Number.isFinite(record.lambdaAway1H) || record.lambdaAway1H <= 0 ||
    !Number.isFinite(record.probabilityGoalOrMore) ||
    !Number.isFinite(record.probabilityZeroZero) ||
    record.probabilityGoalOrMore < 0 || record.probabilityGoalOrMore > 1 ||
    record.probabilityZeroZero < 0 || record.probabilityZeroZero > 1 ||
    Math.abs(record.probabilityGoalOrMore + record.probabilityZeroZero - 1) > 1e-9 ||
    typeof record.abstained !== 'boolean' ||
    !['goal_or_more', 'zero_zero', 'abstain'].includes(record.predictedClass)
  ) return false;
  if (record.abstained !== (record.predictedClass === 'abstain')) return false;
  if (record.abstained && !record.abstentionReason?.trim()) return false;
  return !hasDuplicateFirstHalfPrediction(record, existingRecords);
}

/** One immutable prediction is allowed per provider event and engine version. */
export function hasDuplicateFirstHalfPrediction(
  record: FirstHalfPredictionRecord,
  existingRecords: FirstHalfPredictionRecord[],
): boolean {
  return existingRecords.some(existing =>
    existing.provider === record.provider &&
    existing.providerEventId === record.providerEventId &&
    existing.engineId === record.engineId &&
    existing.engineVersion === record.engineVersion
  );
}


export interface FirstHalfEvaluationRecord extends FirstHalfFixtureIdentity {
  predictionId: string;
  htHomeGoals: number;
  htAwayGoals: number;
  htTotalGoals: number;
  htGoalLabel1Plus: 0 | 1;
  labelSource: string;
  labelValidationStatus: 'verified' | 'missing' | 'ambiguous' | 'unreconciled';
  evaluatedAtUtc: string;
}

/**
 * Validate a post-match label before attaching it to its immutable prediction.
 * Only independently verified half-time scores are eligible for evaluation.
 */
export function validateFirstHalfEvaluationRecord(
  evaluation: FirstHalfEvaluationRecord,
  prediction: FirstHalfPredictionRecord,
): boolean {
  if (!evaluation || typeof evaluation !== 'object' || !prediction || typeof prediction !== 'object') return false;
  if (
    typeof evaluation.predictionId !== 'string' || !evaluation.predictionId.trim() ||
    evaluation.labelValidationStatus !== 'verified' ||
    typeof evaluation.labelSource !== 'string' || !evaluation.labelSource.trim() ||
    !validateFixtureIdentity(evaluation) ||
    !validateFirstHalfPredictionRecord(prediction) ||
    !sameFixtureIdentity(evaluation, prediction) ||
    evaluation.predictionId !== prediction.predictionId
  ) return false;
  const evaluatedAt = parseUtcInstant(evaluation.evaluatedAtUtc);
  const kickoff = parseUtcInstant(evaluation.kickoffUtc);
  if (evaluatedAt === null || kickoff === null || evaluatedAt <= kickoff) return false;
  const home = evaluation.htHomeGoals;
  const away = evaluation.htAwayGoals;
  const total = evaluation.htTotalGoals;
  if (
    !Number.isSafeInteger(home) || home < 0 ||
    !Number.isSafeInteger(away) || away < 0 ||
    !Number.isSafeInteger(total) || total !== home + away
  ) return false;
  return evaluation.htGoalLabel1Plus === (total > 0 ? 1 : 0);
}


/** Parse RFC-4180-style CSV records, including quoted commas and escaped quotes. */
export function parseCsvRecords(input: string): string[][] | null {
  if (typeof input !== 'string') return null;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let afterQuote = false;

  const finishRow = () => {
    row.push(field);
    if (row.some(value => value.length > 0)) rows.push(row);
    row = [];
    field = '';
    afterQuote = false;
  };

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (inQuotes) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (afterQuote) {
      if (char === ',') {
        row.push(field);
        field = '';
        afterQuote = false;
      } else if (char === '\n') {
        finishRow();
      } else if (char === '\r' && input[i + 1] === '\n') {
        i++;
        finishRow();
      } else {
        return null;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      finishRow();
    } else if (char === '\r' && input[i + 1] === '\n') {
      i++;
      finishRow();
    } else if (char === '"') {
      return null;
    } else {
      field += char;
    }
  }

  if (inQuotes) return null;
  if (field.length > 0 || row.length > 0 || afterQuote) finishRow();
  return rows;
}

/** Stable key for deduplicating a fixture using its complete provider identity. */
export function fixtureIdentityKey(identity: FirstHalfFixtureIdentity): string | null {
  if (!validateFixtureIdentity(identity)) return null;
  const kickoffTimestamp = parseUtcInstant(identity.kickoffUtc);
  if (kickoffTimestamp === null) return null;
  return JSON.stringify([
    identity.provider,
    identity.providerEventId,
    identity.leagueId,
    identity.season,
    new Date(kickoffTimestamp).toISOString(),
    identity.homeTeamId,
    identity.awayTeamId,
  ]);
}
