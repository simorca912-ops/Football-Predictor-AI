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
