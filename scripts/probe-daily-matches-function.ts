import { findNearestFutureDateWithMatches, getDailyMatchesByDate, invalidateFootballDataCache } from '../server/footballData.ts';

const dates = ['2026-12-20', '2026-12-26'];

for (const date of dates) {
  invalidateFootballDataCache();
  try {
    const result = await getDailyMatchesByDate(date);
    const verifiedCount = result.matches.length;
    const unverifiedCount = result.unverifiedItems.length;
    console.log('APP_FUNCTION_RESULT ' + JSON.stringify({
      requestedDate: date,
      returnedDate: result.date,
      verifiedMatches: verifiedCount,
      unverifiedMatches: unverifiedCount,
      totalReturnedMatches: verifiedCount + unverifiedCount,
      totalMatchesFetchedField: result.totalMatchesFetched,
      competitions: result.competitions.map((item) => ({
        slug: item.slug,
        name: item.nameEn,
        matches: item.matchesCount,
      })),
      matches: result.matches.map((item) => ({
        id: item.eventId,
        date: item.date,
        league: item.competitionSlug,
        home: item.homeTeamNameEn,
        away: item.awayTeamNameEn,
      })),
      unverified: result.unverifiedItems.map((item) => ({
        id: item.eventId,
        name: item.matchName,
        reason: item.reason,
      })),
    }));
  } catch (error) {
    console.log('APP_FUNCTION_ERROR ' + JSON.stringify({
      requestedDate: date,
      message: error instanceof Error ? error.message : String(error),
    }));
  }
}

invalidateFootballDataCache();
const nearest = await findNearestFutureDateWithMatches('2026-12-25', 14);
console.log('APP_NEAREST_DATE_RESULT ' + JSON.stringify({
  requestedDate: '2026-12-25',
  nearestDate: nearest?.date ?? null,
  verifiedMatches: nearest?.data.matches.length ?? 0,
  unverifiedMatches: nearest?.data.unverifiedItems.length ?? 0,
  totalMatches: nearest ? nearest.data.matches.length + nearest.data.unverifiedItems.length : 0,
}));
