import { mkdir, writeFile } from 'node:fs/promises';
import { SUPPORTED_LEAGUES } from '../src/shared/arabicNames.ts';

type RawEvent = {
  id?: string | number; date?: string; name?: string;
  status?: { type?: { completed?: boolean; state?: string } };
  competitions?: Array<{
    status?: { type?: { completed?: boolean; state?: string } };
    competitors?: Array<{ homeAway?: string; score?: string | number; team?: { displayName?: string } }>;
  }>;
};
type Fixture = { id: string; date: string; homeGoals: number; awayGoals: number; totalGoals: number };
const SEASONS = [
  { label: '2023/24', start: '2023-07-01T00:00:00.000Z', end: '2024-07-01T00:00:00.000Z', years: [2023, 2024] },
  { label: '2024/25', start: '2024-07-01T00:00:00.000Z', end: '2025-07-01T00:00:00.000Z', years: [2024, 2025] },
  { label: '2025/26', start: '2025-07-01T00:00:00.000Z', end: '2026-07-01T00:00:00.000Z', years: [2025, 2026] },
] as const;
const YEARS = [2023, 2024, 2025, 2026];
const TIMEOUT_MS = 25_000;
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const isCompleted = (event: RawEvent) => {
  const status = event.competitions?.[0]?.status?.type ?? event.status?.type;
  return status?.completed === true || status?.state === 'post';
};
const output: any = {
  generatedAt: new Date().toISOString(),
  source: 'ESPN scoreboard',
  scope: SUPPORTED_LEAGUES.map(x => x.slug),
  seasons: [],
  requestFailures: [],
  totals: { requests: 0, successfulRequests: 0, failedRequests: 0, completeLeagueSeasons: 0, incompleteLeagueSeasons: 0 },
};

for (const league of SUPPORTED_LEAGUES) {
  const eventsByYear = new Map<number, RawEvent[]>();
  const yearOk = new Map<number, boolean>();
  for (const year of YEARS) {
    output.totals.requests++;
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league.slug}/scoreboard?dates=${year}&limit=1000`;
    let success = false;
    let lastError = '';
    for (let attempt = 0; attempt < 3 && !success; attempt++) {
      try {
        const response = await fetch(url, {
          headers: { accept: 'application/json', 'user-agent': 'FootballPredictorAI-ZeroZeroCoverageStudy/1.0' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
        const payload = JSON.parse(body);
        if (!Array.isArray(payload.events)) throw new Error('ESPN response has no events array');
        if (payload.events.length >= 1000) throw new Error('Possible truncation: 1000-event limit reached');
        eventsByYear.set(year, payload.events);
        yearOk.set(year, true);
        success = true;
        output.totals.successfulRequests++;
        console.log(JSON.stringify({ type: 'YEAR_OK', league: league.slug, year, events: payload.events.length }));
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        if (attempt < 2) await sleep(800 * (attempt + 1));
      }
    }
    if (!success) {
      yearOk.set(year, false);
      output.totals.failedRequests++;
      output.requestFailures.push({ league: league.slug, year, error: lastError });
      console.log(JSON.stringify({ type: 'YEAR_FAILED', league: league.slug, year, error: lastError }));
    }
    await sleep(250);
  }

  if (league.slug === 'sco.1') {
    for (const year of YEARS) {
      const rows = eventsByYear.get(year) ?? [];
      const dates = rows.map(event => event.date).filter((date): date is string => typeof date === 'string').sort();
      const inSeason = rows.filter(event => {
        const t = Date.parse(event.date ?? '');
        return Number.isFinite(t) && t >= Date.parse(SEASONS[0].start) && t < Date.parse(SEASONS[0].end);
      });
      console.log(JSON.stringify({
        type: 'SCOTTISH_DATE_DIAGNOSTIC',
        year,
        eventCount: rows.length,
        datedCount: dates.length,
        minDate: dates[0] ?? null,
        maxDate: dates[dates.length - 1] ?? null,
        eventsInside2023_24Window: inSeason.length,
        sampleDates: dates.slice(0, 3).concat(dates.slice(-3)),
      }));
    }
  }

  const unique = new Map<string, RawEvent>();
  for (const rows of eventsByYear.values()) for (const event of rows) if (event.id) unique.set(String(event.id), event);

  for (const season of SEASONS) {
    const missingYears = season.years.filter(year => yearOk.get(year) !== true);
    const start = Date.parse(season.start), end = Date.parse(season.end);
    const seasonEvents = [...unique.values()].filter(event => {
      const t = Date.parse(event.date ?? '');
      return Number.isFinite(t) && t >= start && t < end;
    });
    const completedEvents = seasonEvents.filter(isCompleted);
    const scored: Fixture[] = [];
    let missingScores = 0;
    for (const event of completedEvents) {
      const competitors = event.competitions?.[0]?.competitors ?? [];
      const home = competitors.find(x => x.homeAway === 'home');
      const away = competitors.find(x => x.homeAway === 'away');
      const hg = Number(home?.score), ag = Number(away?.score);
      if (!home || !away || !Number.isInteger(hg) || !Number.isInteger(ag) || hg < 0 || ag < 0) {
        missingScores++;
        continue;
      }
      scored.push({ id: String(event.id), date: String(event.date), homeGoals: hg, awayGoals: ag, totalGoals: hg + ag });
    }
    const zeroZero = scored.filter(x => x.homeGoals === 0 && x.awayGoals === 0);
    const oneOrTwoGoals = scored.filter(x => x.totalGoals === 1 || x.totalGoals === 2);
    const row = {
      league: league.slug, leagueName: league.nameEn, season: season.label,
      coverage: missingYears.length === 0 ? 'complete_year_requests' : 'incomplete_missing_calendar_year',
      missingCalendarYears: missingYears,
      seasonEventsReturned: seasonEvents.length,
      completedEvents: completedEvents.length,
      scoredCompletedMatches: scored.length,
      zeroZeroCount: zeroZero.length,
      oneOrTwoGoalsCount: oneOrTwoGoals.length,
      missingScoreCount: missingScores,
      sampleZeroZero: zeroZero.slice(0, 3),
    };
    output.seasons.push(row);
    if (missingYears.length === 0 && scored.length > 0) output.totals.completeLeagueSeasons++;
    else output.totals.incompleteLeagueSeasons++;
    console.log(JSON.stringify({ type: 'SEASON_RESULT', ...row }));
  }
}

await mkdir('artifacts', { recursive: true });
await writeFile('artifacts/zero-zero-coverage-2023-2026.json', JSON.stringify(output, null, 2));
console.log(JSON.stringify({ type: 'COVERAGE_SUMMARY', totals: output.totals, leagueSeasons: output.seasons.length, failures: output.requestFailures.length }, null, 2));
if (output.seasons.length !== SUPPORTED_LEAGUES.length * SEASONS.length) {
  throw new Error('Coverage report is missing one or more league-season rows');
}
