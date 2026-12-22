import fs from 'node:fs/promises';

const LEAGUE = 'eng.1';
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
const FIRST_SEASON = 2010;
const NOW = new Date();
const CONCURRENCY = 5;
const FIELDS = {
  corners: ['totalcorners', 'woncorners'],
  yellowCards: ['yellowcards'],
};

async function getJson(url, attempts = 4) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'SimoKora-EPL-Historical-Research/2.0' },
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 500 * (2 ** attempt)));
    }
  }
  throw lastError;
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try { out[index] = await fn(items[index], index); }
      catch (error) { out[index] = { error: String(error) }; }
    }
  }));
  return out;
}
function statValue(stats, aliases) {
  for (const stat of stats ?? []) {
    const name = String(stat?.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!aliases.includes(name)) continue;
    const raw = stat.value ?? stat.displayValue;
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const value = Number(String(raw).replace('%', '').trim());
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}
function seasonYear(dateString) {
  const date = new Date(dateString);
  const time = date.getTime();
  // The COVID-delayed 2019-20 EPL season resumed in July 2020 and finished
  // before the 2020-21 season began on 12 September 2020.
  const covidRestartStart = Date.parse('2020-06-01T00:00:00Z');
  const covidRestartEnd = Date.parse('2020-09-12T00:00:00Z');
  if (time >= covidRestartStart && time < covidRestartEnd) return 2019;
  return date.getUTCMonth() >= 6 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
}

const root = await getJson(CORE + '/leagues/' + LEAGUE);
let currentSeason = root.season && typeof root.season === 'object' ? root.season : {};
const seasonRef = currentSeason.$ref || root.season_$ref;
if (seasonRef) currentSeason = await getJson(seasonRef);
const startRaw = root.season_start_date || root.seasonStartDate || currentSeason.startDate || currentSeason.start_date || currentSeason.start;
const endRaw = root.season_end_date || root.seasonEndDate || currentSeason.endDate || currentSeason.end_date || currentSeason.end;
const start = startRaw ? new Date(startRaw) : null;
const end = endRaw ? new Date(endRaw) : null;
const currentSeasonLabel = root.season_display_name || root.seasonDisplayName || currentSeason.displayName || currentSeason.name || '';
const labelYear = String(currentSeasonLabel).match(/\\b(20\\d{2})\\s*[-/]/);
const activeSeasonYear = labelYear ? Number(labelYear[1]) : (start && !Number.isNaN(start.getTime()) ? seasonYear(start.toISOString()) : null);
if (!Number.isInteger(activeSeasonYear) || activeSeasonYear > NOW.getUTCFullYear()) {
  throw new Error('ESPN current-season year is unavailable or invalid; label=' + currentSeasonLabel + ', start=' + startRaw);
}

const eventMap = new Map();
for (let year = FIRST_SEASON; year <= NOW.getUTCFullYear(); year++) {
  const board = await getJson(SITE + '/' + LEAGUE + '/scoreboard?limit=1000&dates=' + year);
  for (const event of board.events ?? []) {
    const date = Date.parse(event.date || '');
    const completed = event.competitions?.[0]?.status?.type?.completed ?? event.status?.type?.completed;
    const sy = event.date ? seasonYear(event.date) : null;
    if (completed && event.id && Number.isFinite(date) && date <= NOW.getTime()
      && sy >= FIRST_SEASON && sy <= activeSeasonYear) eventMap.set(String(event.id), event);
  }
}
const events = [...eventMap.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
if (!events.length) throw new Error('No completed EPL matches found in the requested historical window');

const rawMatches = await mapLimit(events, CONCURRENCY, async event => {
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find(x => x.homeAway === 'home');
  const away = competitors.find(x => x.homeAway === 'away');
  if (!home || !away) throw new Error('Missing home/away competitors for event ' + event.id);
  const summary = await getJson(SITE + '/' + LEAGUE + '/summary?event=' + event.id);
  const boxes = summary.boxscore?.teams ?? [];
  const hb = boxes.find(x => String(x.team?.id) === String(home.id));
  const ab = boxes.find(x => String(x.team?.id) === String(away.id));
  const fields = {};
  for (const [field, aliases] of Object.entries(FIELDS)) {
    const h = statValue(hb?.statistics, aliases);
    const a = statValue(ab?.statistics, aliases);
    fields[field] = { home: h, away: a, complete: h !== null && a !== null };
  }
  return {
    eventId: String(event.id),
    date: event.date,
    seasonYear: seasonYear(event.date),
    homeTeamId: String(home.id),
    awayTeamId: String(away.id),
    homeTeam: home.team?.displayName ?? home.team?.name ?? String(home.id),
    awayTeam: away.team?.displayName ?? away.team?.name ?? String(away.id),
    homeGoals: Number.isFinite(Number(home.score)) ? Number(home.score) : null,
    awayGoals: Number.isFinite(Number(away.score)) ? Number(away.score) : null,
    fields,
  };
});
const matches = rawMatches.map((match, index) => match?.error ? {
  eventId: String(events[index]?.id ?? ''),
  date: events[index]?.date ?? null,
  seasonYear: seasonYear(events[index].date),
  homeTeamId: null, awayTeamId: null, homeTeam: null, awayTeam: null,
  homeGoals: null, awayGoals: null,
  fields: Object.fromEntries(Object.keys(FIELDS).map(field => [field, { home: null, away: null, complete: false }])),
  summaryError: match.error,
} : match);

const seasonSummary = [];
for (let year = FIRST_SEASON; year <= activeSeasonYear; year++) {
  const rows = matches.filter(match => match.seasonYear === year);
  seasonSummary.push({
    season: year + '-' + String(year + 1).slice(-2),
    seasonYear: year,
    completedMatches: rows.length,
    cornersComplete: rows.filter(row => row.fields.corners.complete).length,
    yellowCardsComplete: rows.filter(row => row.fields.yellowCards.complete).length,
    bothMarketsComplete: rows.filter(row => row.fields.corners.complete && row.fields.yellowCards.complete).length,
  });
}
const season2019 = seasonSummary.find(row => row.seasonYear === 2019);
const season2020 = seasonSummary.find(row => row.seasonYear === 2020);
if (season2019 && season2019.completedMatches && season2019.completedMatches !== 380) {
  throw new Error('2019-20 EPL season boundary check failed: expected 380 completed fixtures, found ' + season2019.completedMatches);
}
if (season2020 && season2020.completedMatches && season2020.completedMatches !== 380) {
  throw new Error('2020-21 EPL season boundary check failed: expected 380 completed fixtures, found ' + season2020.completedMatches);
}
const payload = {
  source: 'ESPN public API only',
  league: LEAGUE,
  currentSeason: currentSeasonLabel || (activeSeasonYear + '-' + (activeSeasonYear + 1)),
  activeSeasonYear,
  historicalWindowStartSeason: FIRST_SEASON,
  generatedAt: NOW.toISOString(),
  rule: 'EPL league scoreboard only. The COVID-delayed 2019-20 season includes its July-August 2020 restart fixtures and ends before the 2020-21 season begins on 2020-09-12. Historical seasons are isolated: team histories reset at every season boundary. Each prediction is made before kickoff and team history updates only after a completed fixture. Missing values remain null and never become zero. No odds or implied odds.',
  summaryFetchFailures: matches.filter(match => match.summaryError).length,
  totalCompletedMatches: matches.length,
  totalBothMarketsComplete: matches.filter(match => match.fields.corners.complete && match.fields.yellowCards.complete).length,
  seasons: seasonSummary,
  matches,
};
await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/espn-epl-full-current-season-audit.json', JSON.stringify(payload, null, 2));
const lines = [
  '# ESPN EPL historical corners and yellow-cards data audit',
  '',
  'Source: ESPN public API only',
  'Active season: ' + payload.currentSeason,
  'Historical seasons scanned: ' + FIRST_SEASON + '-' + activeSeasonYear,
  'Completed fixtures: ' + matches.length,
  'Fixtures with both target markets complete: ' + payload.totalBothMarketsComplete,
  'Summary fetch failures: ' + payload.summaryFetchFailures,
  'Missing statistics remain null, never zero.',
  '',
  '| Season | Completed | Corners complete | Yellow cards complete | Both complete |',
  '|---|---:|---:|---:|---:|',
  ...seasonSummary.map(row => '| ' + row.season + ' | ' + row.completedMatches + ' | ' + row.cornersComplete + ' | ' + row.yellowCardsComplete + ' | ' + row.bothMarketsComplete + ' |'),
  '',
  'This is a data-availability audit, not a prediction-accuracy result.',
];
await fs.writeFile('artifacts/espn-epl-full-current-season-audit.md', lines.join('\n'));
console.log(lines.join('\n'));
