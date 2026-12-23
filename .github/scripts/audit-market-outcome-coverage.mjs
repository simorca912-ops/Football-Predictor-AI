import fs from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
const CURRENT_YEAR = new Date().getUTCFullYear();
const FIRST_YEAR = CURRENT_YEAR - 3;
const SAMPLE_PER_LEAGUE = 20;
const CONCURRENCY = 8;

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI-MarketDiscovery/1.0' },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
  return response.json();
}

async function mapLimit(items, limit, fn) {
  const output = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try { output[index] = await fn(items[index], index); }
      catch (error) { output[index] = { error: String(error) }; }
    }
  }));
  return output;
}

function slugFromRef(ref) {
  try {
    const match = new URL(ref).pathname.match(/\/leagues\/([^/]+)\/?$/);
    return match?.[1] ?? null;
  } catch { return null; }
}

async function getLeagueCatalog() {
  const first = await getJson(CORE + '/leagues?limit=200&page=1');
  const pageCount = Math.max(1, Number(first.pageCount) || 1);
  const pages = [first];
  for (let page = 2; page <= pageCount; page++) {
    pages.push(await getJson(CORE + '/leagues?limit=200&page=' + page));
  }
  const bySlug = new Map();
  for (const page of pages) {
    for (const item of page.items ?? []) {
      const slug = slugFromRef(item.$ref);
      if (slug) bySlug.set(slug, { slug, name: slug });
    }
  }
  return { leagues: [...bySlug.values()], catalogCount: Number(first.count) || bySlug.size, pageCount };
}

function numericScore(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(String(value).replace(/,/g, '').trim());
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function readLineScores(competitor) {
  const lines = competitor?.linescores;
  if (!Array.isArray(lines) || !lines.length) return null;
  const values = lines.map(line => numericScore(
    typeof line === 'object' && line !== null
      ? (line.value ?? line.displayValue ?? line.score)
      : line
  ));
  if (values.some(value => value === null)) return null;
  return values;
}

function findCompetitors(event, summary) {
  const eventCompetitors = event?.competitions?.[0]?.competitors ?? [];
  const summaryCompetitors = summary?.header?.competitions?.[0]?.competitors ?? [];
  const pick = (list, side) => list.find(item => item.homeAway === side);
  return {
    home: pick(summaryCompetitors, 'home') ?? pick(eventCompetitors, 'home'),
    away: pick(summaryCompetitors, 'away') ?? pick(eventCompetitors, 'away'),
    eventHome: pick(eventCompetitors, 'home'),
    eventAway: pick(eventCompetitors, 'away'),
  };
}

async function inspectLeague(league) {
  const errors = [];
  const byId = new Map();
  for (let year = CURRENT_YEAR; year >= FIRST_YEAR && byId.size < SAMPLE_PER_LEAGUE; year--) {
    const url = SITE + '/' + league.slug + '/scoreboard?limit=1000&dates=' + year;
    try {
      const board = await getJson(url);
      if (board.leagues?.[0]?.name) league.name = board.leagues[0].name;
      for (const event of board.events ?? []) {
        const completed = event?.competitions?.[0]?.status?.type?.completed ?? event?.status?.type?.completed;
        if (completed && event.id) byId.set(String(event.id), event);
      }
    } catch (error) {
      errors.push({ year, error: String(error) });
    }
  }

  const events = [...byId.values()]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, SAMPLE_PER_LEAGUE);

  const matches = await mapLimit(events, 6, async event => {
    const summary = await getJson(SITE + '/' + league.slug + '/summary?event=' + event.id);
    const teams = findCompetitors(event, summary);
    const homeScore = numericScore(teams.home?.score ?? teams.eventHome?.score);
    const awayScore = numericScore(teams.away?.score ?? teams.eventAway?.score);
    const homeLines = readLineScores(teams.home) ?? readLineScores(teams.eventHome);
    const awayLines = readLineScores(teams.away) ?? readLineScores(teams.eventAway);
    const homeLinesSum = homeLines?.reduce((a, b) => a + b, 0) ?? null;
    const awayLinesSum = awayLines?.reduce((a, b) => a + b, 0) ?? null;
    const linesMatchFullTime = homeLines !== null && awayLines !== null &&
      homeScore !== null && awayScore !== null &&
      homeLinesSum === homeScore && awayLinesSum === awayScore;
    return {
      eventId: String(event.id),
      date: event.date,
      match: event.name ?? event.shortName ?? String(event.id),
      homeTeamId: String(teams.home?.id ?? teams.eventHome?.id ?? ''),
      awayTeamId: String(teams.away?.id ?? teams.eventAway?.id ?? ''),
      homeScore,
      awayScore,
      fullTimeComplete: homeScore !== null && awayScore !== null,
      homePeriodScores: homeLines,
      awayPeriodScores: awayLines,
      periodScoresBothTeams: homeLines !== null && awayLines !== null,
      firstPeriodBothTeams: Boolean(homeLines?.length && awayLines?.length),
      periodScoresMatchFullTime: linesMatchFullTime,
      periodCountHome: homeLines?.length ?? 0,
      periodCountAway: awayLines?.length ?? 0,
    };
  });

  const valid = matches.filter(row => row && !row.error);
  const count = predicate => valid.filter(predicate).length;
  return {
    slug: league.slug,
    leagueName: league.name,
    sampledMatches: events.length,
    inspectedMatches: valid.length,
    summaryFailures: matches.filter(row => row?.error).length,
    scheduleErrors: errors,
    fullTimeComplete: count(row => row.fullTimeComplete),
    periodScoresBothTeams: count(row => row.periodScoresBothTeams),
    firstPeriodBothTeams: count(row => row.firstPeriodBothTeams),
    periodScoresMatchFullTime: count(row => row.periodScoresMatchFullTime),
    firstPeriodCoveragePct: valid.length ? Number((count(row => row.firstPeriodBothTeams) / valid.length * 100).toFixed(1)) : null,
    verifiedPeriodCoveragePct: valid.length ? Number((count(row => row.periodScoresMatchFullTime) / valid.length * 100).toFixed(1)) : null,
    status: valid.length === 0 ? 'no_inspected_matches' :
      events.length < SAMPLE_PER_LEAGUE || matches.some(row => row?.error) ? 'partial_sample' : 'measured',
    matches: valid,
  };
}

const catalog = await getLeagueCatalog();
const leagues = await mapLimit(catalog.leagues, CONCURRENCY, inspectLeague);
const report = {
  source: 'ESPN public soccer API only',
  generatedAt: new Date().toISOString(),
  catalogCount: catalog.catalogCount,
  catalogPagesFetched: catalog.pageCount,
  samplePerLeague: SAMPLE_PER_LEAGUE,
  yearWindow: [FIRST_YEAR, CURRENT_YEAR],
  definition: 'Full-time score is complete only when numeric scores exist for both teams. Period-score availability is recorded separately. First-period score is a candidate first-half signal, not accepted as ground truth until per-league samples confirm that period values sum to the official final score for both teams. Missing values remain missing and are never coerced to zero.',
  totals: {
    leagues: leagues.length,
    inspectedMatches: leagues.reduce((sum, row) => sum + row.inspectedMatches, 0),
    fullTimeComplete: leagues.reduce((sum, row) => sum + row.fullTimeComplete, 0),
    periodScoresBothTeams: leagues.reduce((sum, row) => sum + row.periodScoresBothTeams, 0),
    firstPeriodBothTeams: leagues.reduce((sum, row) => sum + row.firstPeriodBothTeams, 0),
    periodScoresMatchFullTime: leagues.reduce((sum, row) => sum + row.periodScoresMatchFullTime, 0),
    summaryFailures: leagues.reduce((sum, row) => sum + row.summaryFailures, 0),
    scheduleErrors: leagues.reduce((sum, row) => sum + row.scheduleErrors.length, 0),
    leaguesAt90PctFirstPeriod: leagues.filter(row => row.firstPeriodCoveragePct !== null && row.firstPeriodCoveragePct >= 90).length,
    leaguesAt90PctVerifiedPeriods: leagues.filter(row => row.verifiedPeriodCoveragePct !== null && row.verifiedPeriodCoveragePct >= 90).length,
  },
  leagues,
};

await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/market-discovery-outcome-coverage.json', JSON.stringify(report, null, 2));
const pct = value => value === null ? 'غير قابل للقياس' : value + '%';
const lines = [
  '# Market Discovery: ESPN Outcome Coverage',
  '',
  'Generated: ' + report.generatedAt,
  'ESPN soccer leagues: ' + catalog.catalogCount,
  'Sample target: ' + SAMPLE_PER_LEAGUE + ' completed fixtures per league',
  '',
  '| League | Inspected | FT complete | First-period both teams | Period sums match FT | First-period coverage | Verified period coverage | Errors |',
  '|---|---:|---:|---:|---:|---:|---:|---:|',
  ...leagues.map(row => '| ' + row.leagueName + ' (' + row.slug + ') | ' + row.inspectedMatches + '/' + row.sampledMatches + ' | ' + row.fullTimeComplete + ' | ' + row.firstPeriodBothTeams + ' | ' + row.periodScoresMatchFullTime + ' | ' + pct(row.firstPeriodCoveragePct) + ' | ' + pct(row.verifiedPeriodCoveragePct) + ' | ' + (row.summaryFailures + row.scheduleErrors.length) + ' |'),
  '',
  '## Totals',
  '',
  JSON.stringify(report.totals, null, 2),
  '',
  '## Interpretation guard',
  '',
  'A first-period value is not automatically labeled half-time ground truth. Only competitions with verified period-score semantics and sufficient coverage can proceed to first-half outcome modeling.',
];
await fs.writeFile('artifacts/market-discovery-outcome-coverage.md', lines.join('\n'));
console.log(lines.join('\n'));
