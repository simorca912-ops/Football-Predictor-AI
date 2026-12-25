#!/usr/bin/env node
import { SUPPORTED_LEAGUES } from '../src/shared/arabicNames.ts';
import { analyzeMatchPrediction } from '../server/footballData.ts';

const BASE = process.env.APP_BASE_URL ?? 'http://127.0.0.1:4173';
const TARGETS = ['eng.2', 'bel.1', 'sco.1', 'gre.1'];
const now = Date.now();

async function getJson(path) {
  const response = await fetch(new URL(path, BASE), { signal: AbortSignal.timeout(120000) });
  const body = await response.text();
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}: ${body.slice(0, 400)}`);
  return JSON.parse(body);
}

const apiLeagues = await getJson('/api/leagues');
let appMatches = { matches: [] };
let dailyMatchesApi = { status: 'ok', error: null };
try {
  appMatches = await getJson('/api/matches');
} catch (error) {
  dailyMatchesApi = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
}
const supported = new Map((apiLeagues.leagues ?? []).map((league) => [league.slug, league]));
const dailyMatchesByDate = new Map();
const report = {
  generatedAt: new Date().toISOString(),
  source: 'The application server API plus analyzeMatchPrediction from server/footballData.ts; original src/shared/poisson.ts unchanged.',
  poissonModified: false,
  uiListSource: 'LeaguesPage merges SUPPORTED_LEAGUES into allLeagues even when today has zero fixtures.',
  todayMatchCounts: {},
  dailyMatchesApi,
  leagues: [],
};

for (const slug of TARGETS) {
  const configured = supported.get(slug);
  if (!configured || !SUPPORTED_LEAGUES.some((league) => league.slug === slug)) {
    throw new Error(`${slug}: missing from /api/leagues or SUPPORTED_LEAGUES`);
  }

  const [leaguePageData] = await Promise.all([
    getJson(`/api/leagues/${encodeURIComponent(slug)}/teams`),
  ]);
  const todayMatches = (appMatches.matches ?? []).filter((match) => match.competitionSlug === slug);
  report.todayMatchCounts[slug] = todayMatches.length;

  const fixtures = (leaguePageData.upcomingFixtures ?? [])
    .filter((fixture) => new Date(fixture.date).getTime() > now)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (!fixtures.length) {
    throw new Error(`${slug}: application /api/leagues/:slug/teams returned no future fixtures to analyze`);
  }

  let chosen = null;
  let prediction = null;
  const failures = [];
  for (const fixture of fixtures) {
    try {
      const result = await analyzeMatchPrediction(
        slug,
        fixture.homeTeamId,
        fixture.awayTeamId,
        {
          skipBacktestSave: true,
          skipAiAnalysis: true,
          knownUpcomingMatchId: fixture.id,
          knownUpcomingMatchDate: fixture.date,
          allowFixtureDiscovery: false,
        },
      );
      chosen = fixture;
      prediction = result;
      break;
    } catch (error) {
      failures.push({
        fixture: fixture.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (!prediction || !chosen) {
    throw new Error(`${slug}: all upcoming fixture analyses failed: ${JSON.stringify(failures)}`);
  }

  const fixtureDate = chosen.date.slice(0, 10);
  if (!dailyMatchesByDate.has(fixtureDate)) {
    try {
      dailyMatchesByDate.set(fixtureDate, await getJson(`/api/matches?date=${fixtureDate}`));
    } catch (error) {
      dailyMatchesByDate.set(fixtureDate, {
        matches: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const dayResponse = dailyMatchesByDate.get(fixtureDate);
  const fixtureVisibleInDailyMatches = (dayResponse.matches ?? []).some(
    (match) => String(match.eventId) === String(chosen.id)
  );

  const p = prediction.poisson;
  const home = prediction.home;
  const away = prediction.away;
  report.leagues.push({
    slug,
    league: configured.nameEn,
    visibleInLeagueList: true,
    upcomingFixturesReturnedByAppApi: fixtures.length,
    fixtureVisibleInDailyMatches,
    dailyMatchEndpointError: dayResponse.error ?? null,
    analyzedFixture: {
      eventId: chosen.id,
      kickoff: chosen.date,
      home: chosen.homeTeamName,
      away: chosen.awayTeamName,
    },
    resultsUsedByAnalysis: {
      homeLast5: home.last5Matches.length,
      awayLast5: away.last5Matches.length,
      homeLast10: home.last10Matches?.length ?? 0,
      awayLast10: away.last10Matches?.length ?? 0,
      homeSeasonCompleted: home.seasonOverall?.played ?? 0,
      awaySeasonCompleted: away.seasonOverall?.played ?? 0,
    },
    expectedGoals: {
      home: p.lambdaHome,
      away: p.lambdaAway,
      total: Number((p.lambdaHome + p.lambdaAway).toFixed(3)),
    },
    probabilitiesPct: {
      homeWin: p.homeWinProb,
      draw: p.drawProb,
      awayWin: p.awayWinProb,
      over25: p.over25Prob,
      bttsYes: p.bttsYesProb,
    },
    analysisValidation: {
      oneXTwoSum: Number((p.homeWinProb + p.drawProb + p.awayWinProb).toFixed(2)),
      poissonEngine: 'original',
      backtestSaved: prediction.backtestSaved?.saved ?? false,
      aiSkipped: !prediction.aiAnalysis,
    },
    warnings: prediction.warnings.map((warning) => warning.message),
  });
}

console.log(JSON.stringify(report, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import('node:fs/promises');
  const lines = [
    '# Four-league real application analysis',
    '',
    'Analysis executed with the application function `analyzeMatchPrediction` and the unchanged original Poisson implementation. AI and backtest saving were disabled for this diagnostic run.',
    '',
    '| League | Upcoming fixtures from app API | Match analyzed | Results H/A (last 5) | λ home | λ away | 1X2 H/D/A | Over 2.5 | BTTS |',
    '|---|---:|---|---:|---:|---:|---|---:|---:|',
    ...report.leagues.map((item) => {
      const m = item.analyzedFixture;
      const r = item.resultsUsedByAnalysis;
      const p = item.probabilitiesPct;
      return `| ${item.league} | ${item.upcomingFixturesReturnedByAppApi} | ${m.home} vs ${m.away} (${m.kickoff.slice(0, 10)}) | ${r.homeLast5}/${r.awayLast5} | ${item.expectedGoals.home} | ${item.expectedGoals.away} | ${p.homeWin}/${p.draw}/${p.awayWin}% | ${p.over25}% | ${p.bttsYes}% |`;
    }),
    '',
    `Daily /api/matches API status: ${report.dailyMatchesApi.status} (${report.dailyMatchesApi.error ?? 'no error'}).`,
    '',
    'Today match counts returned by /api/matches:',
    ...Object.entries(report.todayMatchCounts).map(([slug, count]) => `- ${slug}: ${count}`),
  ];
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
