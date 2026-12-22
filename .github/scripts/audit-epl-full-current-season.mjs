import fs from 'node:fs/promises';

const LEAGUE = 'eng.1';
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
const NOW = new Date();
const CONCURRENCY = 5;
const FIELDS = {
  corners: ['totalcorners', 'woncorners'],
  yellowCards: ['yellowcards'],
  redCards: ['redcards'],
  foulsCommitted: ['foulscommitted', 'foulcommitted'],
  shots: ['totalshots', 'shots'],
  shotsOnTarget: ['shotsontarget'],
  possession: ['possessionpct', 'possession'],
  crosses: ['totalcrosses', 'crosses'],
  tackles: ['totaltackles', 'tackles'],
};

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'SimoKora-EPL-Season-Audit/1.0' },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
  return response.json();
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

const root = await getJson(CORE + '/leagues/' + LEAGUE);
let season = root.season && typeof root.season === 'object' ? root.season : {};
const seasonRef = season.$ref || root.season_$ref;
if (seasonRef) {
  try { season = await getJson(seasonRef); } catch { /* fail below if season dates are absent */ }
}
const startRaw = root.season_start_date || root.seasonStartDate || season.startDate || season.start_date || season.start;
const endRaw = root.season_end_date || root.seasonEndDate || season.endDate || season.end_date || season.end;
const start = startRaw ? new Date(startRaw) : null;
const end = endRaw ? new Date(endRaw) : null;
if (!start || Number.isNaN(start.getTime())) throw new Error('ESPN current-season start date is unavailable');
if (start.getTime() > NOW.getTime() || (end && !Number.isNaN(end.getTime()) && end.getTime() < NOW.getTime())) {
  throw new Error('ESPN does not identify an active current season for ' + LEAGUE);
}

const eventMap = new Map();
for (let year = start.getUTCFullYear(); year <= NOW.getUTCFullYear(); year++) {
  const board = await getJson(SITE + '/' + LEAGUE + '/scoreboard?limit=1000&dates=' + year);
  for (const event of board.events ?? []) {
    const date = Date.parse(event.date || '');
    const completed = event.competitions?.[0]?.status?.type?.completed ?? event.status?.type?.completed;
    if (completed && event.id && Number.isFinite(date) && date >= start.getTime() && date <= NOW.getTime()) {
      eventMap.set(String(event.id), event);
    }
  }
}
const events = [...eventMap.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
if (!events.length) throw new Error('No completed matches found inside ESPN current-season window');

const emptyFields = Object.fromEntries(Object.keys(FIELDS).map(field => [field, { home: null, away: null, complete: false }]));
const rawMatches = await mapLimit(events, CONCURRENCY, async event => {
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find(x => x.homeAway === 'home');
  const away = competitors.find(x => x.homeAway === 'away');
  const summary = await getJson(SITE + '/' + LEAGUE + '/summary?event=' + event.id);
  const boxes = summary.boxscore?.teams ?? [];
  const hb = boxes.find(x => String(x.team?.id) === String(home?.id));
  const ab = boxes.find(x => String(x.team?.id) === String(away?.id));
  const row = {
    eventId: String(event.id), date: event.date,
    homeTeamId: String(home?.id ?? ''), awayTeamId: String(away?.id ?? ''),
    homeTeam: home?.team?.displayName ?? home?.team?.name ?? null,
    awayTeam: away?.team?.displayName ?? away?.team?.name ?? null,
    homeGoals: Number.isFinite(Number(home?.score)) ? Number(home.score) : null,
    awayGoals: Number.isFinite(Number(away?.score)) ? Number(away.score) : null,
    fields: {},
  };
  for (const [field, aliases] of Object.entries(FIELDS)) {
    const h = statValue(hb?.statistics, aliases);
    const a = statValue(ab?.statistics, aliases);
    row.fields[field] = { home: h, away: a, complete: h !== null && a !== null };
  }
  return row;
});
const matches = rawMatches.map((match, index) => match?.error
  ? { eventId: String(events[index]?.id ?? ''), date: events[index]?.date ?? null, fields: emptyFields, summaryError: match.error }
  : match);

let standings = null;
let standingsError = null;
try {
  const data = await getJson('https://site.api.espn.com/apis/v2/sports/soccer/' + LEAGUE + '/standings');
  const entries = [];
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const item of node) visit(item); return; }
    if (node.team && (node.stats || node.records || node.note)) entries.push(node);
    for (const [key, value] of Object.entries(node)) {
      if (!['team', 'stats', 'records'].includes(key) && value && typeof value === 'object') visit(value);
    }
  };
  visit(data);
  standings = { entries: entries.length, teamNames: entries.map(x => x.team?.displayName || x.team?.name).filter(Boolean) };
} catch (error) { standingsError = String(error); }

const coverage = {};
for (const field of Object.keys(FIELDS)) {
  const complete = matches.filter(m => m.fields[field]?.complete).length;
  const partial = matches.filter(m => {
    const x = m.fields[field];
    return x && (x.home !== null || x.away !== null) && !x.complete;
  }).length;
  coverage[field] = {
    completeMatches: complete, partialMatches: partial, inspectedMatches: matches.length,
    coveragePct: Number((complete / matches.length * 100).toFixed(1)),
  };
}
const payload = {
  source: 'ESPN public API only',
  league: LEAGUE,
  leagueName: root.display_name || root.displayName || 'English Premier League',
  season: root.season_display_name || root.seasonDisplayName || season.displayName || season.name || null,
  seasonStart: start.toISOString(),
  seasonEnd: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
  generatedAt: NOW.toISOString(),
  rule: 'Only completed EPL matches inside ESPN current-season window and before generatedAt. No prior seasons, cups, friendlies, or international matches. Missing stats remain null and never become zero. Historical as-of standings are not inferred from the current table.',
  standings,
  standingsError,
  summaryFetchFailures: matches.filter(m => m.summaryError).length,
  coverage,
  matches,
};
await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/espn-epl-full-current-season-audit.json', JSON.stringify(payload, null, 2));
const report = [
  '# ESPN English Premier League full current-season audit',
  '',
  'Generated: ' + payload.generatedAt,
  'Season: ' + (payload.season || 'n/a'),
  'Season window: ' + payload.seasonStart.slice(0,10) + ' to ' + (payload.seasonEnd?.slice(0,10) || 'open'),
  'Completed matches inspected: ' + matches.length,
  'Standings teams: ' + (standings?.entries ?? 'unavailable'),
  'Summary fetch failures: ' + payload.summaryFetchFailures,
  'Missing values are null, never zero.',
  '',
  '| Metric | Complete matches | Partial matches | Coverage |',
  '|---|---:|---:|---:|',
  ...Object.entries(coverage).map(([key, value]) => '| ' + key + ' | ' + value.completeMatches + ' | ' + value.partialMatches + ' | ' + value.coveragePct + '% |'),
  '',
  'This is a data-availability audit, not a prediction-accuracy result. Current standings must not be used as historical pre-match rank.',
];
await fs.writeFile('artifacts/espn-epl-full-current-season-audit.md', report.join('\n'));
console.log(report.join('\n'));
