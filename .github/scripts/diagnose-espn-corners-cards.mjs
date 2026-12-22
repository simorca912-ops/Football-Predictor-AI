import fs from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
const now = new Date();
const currentYear = now.getUTCFullYear();
const oldestYear = currentYear - 3;
const SAMPLE_SIZE = 20;

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI-CoverageAudit/1.1' },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
}

function slugFromRef(ref) {
  try {
    const url = new URL(ref);
    const match = url.pathname.match(/\\/leagues\\/([^/]+)\\/?$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

async function getAllEspnSoccerLeagues() {
  const firstUrl = `${CORE}/leagues?limit=200&page=1`;
  const first = await getJson(firstUrl);
  const pageCount = Math.max(1, Number(first.pageCount) || 1);
  const pages = [first];
  for (let page = 2; page <= pageCount; page++) {
    pages.push(await getJson(`${CORE}/leagues?limit=200&page=${page}`));
  }

  const bySlug = new Map();
  for (const page of pages) {
    for (const item of page.items ?? []) {
      const slug = slugFromRef(item.$ref);
      if (slug) bySlug.set(slug, { slug, name: slug });
    }
  }
  return {
    leagues: [...bySlug.values()].sort((a, b) => a.slug.localeCompare(b.slug)),
    catalogCount: Number(first.count) || bySlug.size,
    catalogPages: pageCount,
  };
}

function numericStat(statistics, names) {
  for (const stat of statistics ?? []) {
    const name = String(stat?.name ?? '').toLowerCase();
    if (!names.includes(name)) continue;
    const raw = stat.value ?? stat.displayValue;
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const value = Number(String(raw).replace('%', '').trim());
    if (Number.isFinite(value) && value >= 0) return { name, value };
  }
  return null;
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

async function inspectLeague(league) {
  const errors = [];
  const eventsById = new Map();

  // ESPN's Site scoreboard rejects date ranges. Query one calendar year at a time.
  for (let year = currentYear; year >= oldestYear && eventsById.size < SAMPLE_SIZE; year--) {
    const url = `${SITE}/${league.slug}/scoreboard?limit=1000&dates=${year}`;
    try {
      const scoreboard = await getJson(url);
      const discoveredName = scoreboard.leagues?.[0]?.name;
      if (discoveredName) league.name = discoveredName;
      for (const event of scoreboard.events ?? []) {
        const completed = event.competitions?.[0]?.status?.type?.completed ??
          event.status?.type?.completed;
        if (!completed || !event.id) continue;
        eventsById.set(String(event.id), event);
      }
    } catch (error) {
      errors.push({ year, error: String(error), url });
    }
  }

  const events = [...eventsById.values()]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, SAMPLE_SIZE);

  const matches = await mapLimit(events, 6, async event => {
    const summaryUrl = `${SITE}/${league.slug}/summary?event=${event.id}`;
    const summary = await getJson(summaryUrl);
    const competitors = event.competitions?.[0]?.competitors ?? [];
    const home = competitors.find(team => team.homeAway === 'home');
    const away = competitors.find(team => team.homeAway === 'away');
    const boxes = summary.boxscore?.teams ?? [];
    const homeBox = boxes.find(team => String(team.team?.id) === String(home?.id));
    const awayBox = boxes.find(team => String(team.team?.id) === String(away?.id));
    const homeStats = homeBox?.statistics ?? [];
    const awayStats = awayBox?.statistics ?? [];
    const homeCorners = numericStat(homeStats, ['totalcorners', 'woncorners']);
    const awayCorners = numericStat(awayStats, ['totalcorners', 'woncorners']);
    const homeYellow = numericStat(homeStats, ['yellowcards']);
    const awayYellow = numericStat(awayStats, ['yellowcards']);
    return {
      eventId: String(event.id),
      date: event.date,
      match: event.name ?? event.shortName ?? String(event.id),
      homeCornerStat: homeCorners,
      awayCornerStat: awayCorners,
      homeYellowCardStat: homeYellow,
      awayYellowCardStat: awayYellow,
      cornersComplete: homeCorners !== null && awayCorners !== null,
      yellowCardsComplete: homeYellow !== null && awayYellow !== null,
      cornersPartial: homeCorners !== null || awayCorners !== null,
      yellowCardsPartial: homeYellow !== null || awayYellow !== null,
    };
  });

  const inspected = matches.filter(match => match && !match.error);
  const cornersComplete = inspected.filter(match => match.cornersComplete).length;
  const yellowComplete = inspected.filter(match => match.yellowCardsComplete).length;
  const cornersPartial = inspected.filter(match => match.cornersPartial).length;
  const yellowPartial = inspected.filter(match => match.yellowCardsPartial).length;
  const summaryFailures = matches.filter(match => match?.error).length;
  const denominator = inspected.length;

  return {
    slug: league.slug,
    leagueName: league.name,
    sampleTarget: SAMPLE_SIZE,
    sampledMatches: events.length,
    inspectedMatches: denominator,
    summaryFetchFailures: summaryFailures,
    scheduleErrors: errors,
    corners: {
      completeMatches: cornersComplete,
      coveragePct: denominator ? Number((cornersComplete / denominator * 100).toFixed(1)) : null,
      partialMatches: cornersPartial,
    },
    yellowCards: {
      completeMatches: yellowComplete,
      coveragePct: denominator ? Number((yellowComplete / denominator * 100).toFixed(1)) : null,
      partialMatches: yellowPartial,
    },
    status: denominator === 0
      ? (errors.length ? 'fetch_failed' : 'no_completed_matches')
      : events.length < SAMPLE_SIZE || summaryFailures > 0 ? 'partial_sample' : 'measured',
    eligibleForLaterExperiment:
      events.length === SAMPLE_SIZE &&
      denominator === SAMPLE_SIZE &&
      cornersComplete / SAMPLE_SIZE >= 0.9 &&
      yellowComplete / SAMPLE_SIZE >= 0.9,
    matches,
  };
}

let catalog;
let catalogError = null;
try {
  catalog = await getAllEspnSoccerLeagues();
} catch (error) {
  catalogError = String(error);
  catalog = { leagues: [], catalogCount: null, catalogPages: 0 };
}

const report = await mapLimit(catalog.leagues, 8, inspectLeague);
await fs.mkdir('artifacts', { recursive: true });

const payload = {
  source: 'ESPN public soccer API only',
  generatedAt: new Date().toISOString(),
  catalogCount: catalog.catalogCount,
  catalogPagesFetched: catalog.catalogPages,
  catalogError,
  definition: 'League list is discovered from ESPN Core soccer league catalog. Latest completed fixtures are queried by single calendar year because ESPN Site scoreboard rejects date ranges. A metric is complete only when numeric values exist for BOTH teams. Missing values are never treated as zero. Corners accepts totalCorners or wonCorners. Coverage percentage uses successfully inspected summaries as denominator; API fetch failures are reported separately and never counted as zero coverage.',
  leagues: report,
};
await fs.writeFile('artifacts/espn-corners-cards-coverage.json', JSON.stringify(payload, null, 2));

const pct = value => value === null ? 'غير قابل للقياس' : `${value}%`;
const lines = [
  '# ESPN Corners and Yellow Cards Coverage',
  '',
  `Generated: ${payload.generatedAt}`,
  `ESPN soccer catalog: ${catalog.catalogCount ?? 'unavailable'} leagues across ${catalog.catalogPages} page(s).`,
  catalogError ? `Catalog error: ${catalogError}` : '',
  '',
  'Coverage uses successfully inspected match summaries only. Fetch failures are separate and never counted as zero coverage.',
  '',
  '| League | Matches sampled | Summaries inspected | Corners coverage | Yellow cards coverage | API errors | Status |',
  '|---|---:|---:|---:|---:|---:|---|',
  ...report.map(item =>
    `| ${item.leagueName} (${item.slug}) | ${item.sampledMatches}/20 | ${item.inspectedMatches}/20 | ${item.corners.completeMatches}/${item.inspectedMatches} (${pct(item.corners.coveragePct)}) | ${item.yellowCards.completeMatches}/${item.inspectedMatches} (${pct(item.yellowCards.coveragePct)}) | ${item.scheduleErrors.length + item.summaryFetchFailures} | ${item.status} |`
  ),
  '',
  '## Errors and match-level details',
  ...report.flatMap(item => [
    `### ${item.leagueName} (${item.slug})`,
    ...item.scheduleErrors.map(error => `- Schedule fetch failed for ${error.year}: ${error.error} [${error.url}]`),
    ...item.matches.map(match => match.error
      ? `- Summary fetch failed: ${match.error}`
      : `- ${match.date} | ${match.match} | corners: ${match.cornersComplete ? 'complete' : match.cornersPartial ? 'partial' : 'missing'} | yellow cards: ${match.yellowCardsComplete ? 'complete' : match.yellowCardsPartial ? 'partial' : 'missing'}`),
    '',
  ]),
];
await fs.writeFile('artifacts/espn-corners-cards-coverage.md', lines.join('\n'));
console.log(lines.join('\n'));
