#!/usr/bin/env node
const LEAGUES = [
  { slug: 'eng.2', name: 'English Championship' },
  { slug: 'bel.1', name: 'Belgian Pro League' },
  { slug: 'sco.1', name: 'Scottish Premiership' },
  { slug: 'gre.1', name: 'Greek Super League' },
];
const now = new Date();
const currentStartYear = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
const previousStartYear = currentStartYear - 1;
const years = [...new Set([
  previousStartYear,
  currentStartYear,
  ...(now.getUTCFullYear() > currentStartYear ? [now.getUTCFullYear()] : []),
])];
const previousStart = Date.UTC(previousStartYear, 6, 1);
const currentStart = Date.UTC(currentStartYear, 6, 1);
const nowMs = now.getTime();

async function fetchYear(slug, year) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${year}&limit=1000`;
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'FootballPredictorAI-HistoryCheck/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${slug} ${year}: HTTP ${response.status}: ${body.slice(0, 180)}`);
  let payload;
  try { payload = JSON.parse(body); } catch { throw new Error(`${slug} ${year}: invalid JSON`); }
  if (!Array.isArray(payload.events)) throw new Error(`${slug} ${year}: missing events array`);
  return { url, events: payload.events };
}

function isCompleted(event) {
  const status = event.competitions?.[0]?.status?.type ?? event.status?.type;
  return status?.completed === true || status?.state === 'post';
}

function getTeams(event) {
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find((team) => team.homeAway === 'home');
  const away = competitors.find((team) => team.homeAway === 'away');
  if (!home || !away) return null;
  const homeScore = Number(home.score);
  const awayScore = Number(away.score);
  if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) return null;
  return {
    home: { id: String(home.id), name: home.team?.displayName ?? 'Home' },
    away: { id: String(away.id), name: away.team?.displayName ?? 'Away' },
    homeScore,
    awayScore,
  };
}

function teamResult(event, teamId) {
  const teams = getTeams(event);
  if (!teams) return null;
  const isHome = teams.home.id === teamId;
  const isAway = teams.away.id === teamId;
  if (!isHome && !isAway) return null;
  const scored = isHome ? teams.homeScore : teams.awayScore;
  const conceded = isHome ? teams.awayScore : teams.homeScore;
  const opponent = isHome ? teams.away.name : teams.home.name;
  return {
    date: event.date,
    opponent,
    score: `${scored}-${conceded}`,
    result: scored > conceded ? 'W' : scored < conceded ? 'L' : 'D',
  };
}

async function inspectLeague(league) {
  const responses = await Promise.all(years.map((year) => fetchYear(league.slug, year)));
  const byId = new Map();
  for (const response of responses) {
    for (const event of response.events) {
      if (!event.id) continue;
      const kickoff = new Date(event.date).getTime();
      if (!Number.isFinite(kickoff) || kickoff < previousStart || kickoff > nowMs || !isCompleted(event)) continue;
      if (!getTeams(event)) continue;
      byId.set(String(event.id), event);
    }
  }
  const completed = [...byId.values()].sort((a, b) => new Date(a.date) - new Date(b.date));
  const previous = completed.filter((event) => new Date(event.date).getTime() < currentStart);
  const current = completed.filter((event) => new Date(event.date).getTime() >= currentStart);
  if (!previous.length || !current.length) {
    throw new Error(`${league.slug}: insufficient season archive (current=${current.length}, previous=${previous.length})`);
  }
  const example = current[current.length - 1];
  const teams = getTeams(example);
  const recent = (teamId) => completed
    .filter((event) => new Date(event.date).getTime() < new Date(example.date).getTime())
    .map((event) => teamResult(event, teamId))
    .filter(Boolean)
    .slice(-5)
    .reverse();
  return {
    league: league.name,
    slug: league.slug,
    requests: responses.map((r) => r.url),
    completedPreviousSeason: previous.length,
    completedCurrentSeason: current.length,
    exampleMatch: {
      date: example.date,
      fixture: `${teams.home.name} ${teams.homeScore}-${teams.awayScore} ${teams.away.name}`,
      homeLastFiveBeforeKickoff: recent(teams.home.id),
      awayLastFiveBeforeKickoff: recent(teams.away.id),
    },
  };
}

const results = await Promise.all(LEAGUES.map(inspectLeague));
const report = {
  generatedAt: now.toISOString(),
  previousSeason: `${previousStartYear}/${currentStartYear}`,
  currentSeason: `${currentStartYear}/${currentStartYear + 1}`,
  method: 'ESPN scoreboard calendar-year requests with limit=1000; merged by event ID; completed fixtures only; season-filtered; each example form strictly before its kickoff.',
  poissonTested: false,
  leagues: results,
};
console.log(JSON.stringify(report, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import('node:fs/promises');
  const lines = [
    '# Four-league ESPN history evidence',
    '',
    `Previous season: ${report.previousSeason} | Current season: ${report.currentSeason}`,
    '',
    '| League | Completed previous | Completed current | Example match | Home recent results | Away recent results |',
    '|---|---:|---:|---|---|---|',
    ...results.map((item) => {
      const match = item.exampleMatch;
      const form = (items) => items.map((x) => `${x.result} ${x.score} vs ${x.opponent}`).join('; ') || 'No prior result';
      return `| ${item.league} | ${item.completedPreviousSeason} | ${item.completedCurrentSeason} | ${match.date.slice(0, 10)}: ${match.fixture} | ${form(match.homeLastFiveBeforeKickoff)} | ${form(match.awayLastFiveBeforeKickoff)} |`;
    }),
    '',
    'Poisson/model output was not executed or evaluated.',
  ];
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}
