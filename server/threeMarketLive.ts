import { fetchEspnCompletedFixtures, type EspnHistoryFetchOptions } from './independentEspnHistory.ts';
import { predictThreeMarketSelector, type ThreeMarketPrediction, type ThreeMarketTarget } from '../src/shared/threeMarketSelector.ts';

export interface LiveMarketFixtureInput extends ThreeMarketTarget {}

export interface ThreeMarketLiveOptions extends EspnHistoryFetchOptions {
  now?: Date;
}

const historyCache = new Map<string, { expiresAt: number; promise: ReturnType<typeof fetchEspnCompletedFixtures> }>();
const HISTORY_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // ESPN score history is reused across repeated tab visits.

function validateFixture(value: unknown): value is LiveMarketFixtureInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.eventId === 'string' && item.eventId.length > 0 && item.eventId.length <= 80 &&
    typeof item.kickoffUtc === 'string' && Number.isFinite(Date.parse(item.kickoffUtc)) &&
    typeof item.competitionId === 'string' && /^[a-z0-9._-]{1,80}$/i.test(item.competitionId) &&
    typeof item.homeTeamId === 'string' && item.homeTeamId.length > 0 && item.homeTeamId.length <= 80 &&
    typeof item.awayTeamId === 'string' && item.awayTeamId.length > 0 && item.awayTeamId.length <= 80 &&
    item.homeTeamId !== item.awayTeamId;
}

async function getCachedHistory(competitionId: string, years: readonly number[], options: ThreeMarketLiveOptions) {
  const key = `${competitionId}:${years.join(',')}`;
  const now = (options.now ?? new Date()).getTime();
  const existing = historyCache.get(key);
  if (existing && existing.expiresAt > now) return existing.promise;
  const promise = fetchEspnCompletedFixtures(competitionId, years, options).catch((error) => {
    historyCache.delete(key);
    throw error;
  });
  historyCache.set(key, { expiresAt: now + HISTORY_CACHE_TTL_MS, promise });
  // Keep the process cache bounded when the app sees many competitions.
  while (historyCache.size > 40) historyCache.delete(historyCache.keys().next().value as string);
  return promise;
}

/** Generate live forecasts using only prior completed ESPN scores, never odds. */
export async function generateThreeMarketLivePredictions(
  fixtures: readonly unknown[],
  options: ThreeMarketLiveOptions = {},
): Promise<ThreeMarketPrediction[]> {
  if (!Array.isArray(fixtures) || fixtures.length > 80 || !fixtures.every(validateFixture)) {
    throw new Error('Invalid live market fixture request');
  }
  const targets = fixtures as LiveMarketFixtureInput[];
  if (new Set(targets.map((fixture) => fixture.eventId)).size !== targets.length) {
    throw new Error('Duplicate event IDs in live market fixture request');
  }
  const byCompetition = new Map<string, LiveMarketFixtureInput[]>();
  for (const fixture of targets) {
    const group = byCompetition.get(fixture.competitionId) ?? [];
    group.push(fixture);
    byCompetition.set(fixture.competitionId, group);
  }

  const histories = new Map<string, Awaited<ReturnType<typeof fetchEspnCompletedFixtures>>>();
  await Promise.all([...byCompetition.entries()].map(async ([competitionId, group]) => {
    const years = [...new Set(group.flatMap((fixture) => {
      const year = new Date(fixture.kickoffUtc).getUTCFullYear();
      return Array.from({ length: 5 }, (_, index) => year - 4 + index);
    }))].sort((a, b) => a - b);
    histories.set(competitionId, await getCachedHistory(competitionId, years, options));
  }));

  return targets.map((target) => predictThreeMarketSelector(target, histories.get(target.competitionId) ?? []));
}

export function clearThreeMarketHistoryCacheForTests(): void {
  historyCache.clear();
}
