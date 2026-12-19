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
  return validateFixtureIdentity(left) &&
    validateFixtureIdentity(right) &&
    left.provider === right.provider &&
    left.providerEventId === right.providerEventId &&
    left.leagueId === right.leagueId &&
    left.season === right.season &&
    left.kickoffUtc === right.kickoffUtc &&
    left.homeTeamId === right.homeTeamId &&
    left.awayTeamId === right.awayTeamId;
}
