import fs from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
const NOW = new Date();
const CONCURRENCY = 8;
const SAMPLE_SIZE = 20;
const FIELDS = {
  corners: ['totalcorners', 'woncorners'],
  yellowCards: ['yellowcards'],
  redCards: ['redcards'],
  foulsCommitted: ['foulscommitted', 'foulcommitted'],
  foulsDrawn: ['foulssuffered', 'foulsdrawn'],
  shots: ['totalshots', 'shots'],
  shotsOnTarget: ['shotsontarget'],
  possession: ['possessionpct', 'possession'],
  crosses: ['totalcrosses', 'crosses'],
  tackles: ['totaltackles', 'tackles'],
};

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'SimoKora-SeasonProfile-Audit/1.0' },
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

function slugFromRef(ref) {
  try {
    return new URL(ref).pathname.match(/\/leagues\/([^/]+)\/?$/)?.[1] ?? null;
  } catch { return null; }
}

async function getLeagueCatalog() {
  const first = await getJson(CORE + '/leagues?limit=200&page=1');
  const pageCount = Math.max(1, Number(first.pageCount) || 1);
  const pages = [first];
  for (let page = 2; page <= pageCount; page++) pages.push(await getJson(CORE + '/leagues?limit=200&page=' + page));
  const map = new Map();
  for (const page of pages) {
    for (const item of page.items ?? []) {
      const slug = slugFromRef(item.$ref);
      if (slug) map.set(slug, { slug, name: slug });
    }
  }
  return { leagues: [...map.values()], catalogCount: Number(first.count) || map.size, pageCount };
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

function collectStandingsEntries(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectStandingsEntries(item, out);
    return out;
  }
  if (node.team && (node.stats || node.records || node.note)) out.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'team' || key === 'stats' || key === 'records') continue;
    if (value && typeof value === 'object') collectStandingsEntries(value, out);
  }
  return out;
}

async function inspectLeague(league) {
  let root;
  try {
    root = await getJson(CORE + '/leagues/' + league.slug);
  } catch (error) {
    return { slug: league.slug, name: league.name, status: 'league_root_failed', error: String(error) };
  }

  let season = root.season && typeof root.season === 'object' ? root.season : {};
  const seasonRef = season.$ref || root.season_$ref;
  if (seasonRef) {
    try { season = await getJson(seasonRef); } catch { /* retain any embedded season metadata */ }
  }
  const startRaw = root.season_start_date || root.seasonStartDate || season.startDate || season.start_date || season.start;
  const endRaw = root.season_end_date || root.seasonEndDate || season.endDate || season.end_date || season.end;
  const start = startRaw ? new Date(startRaw) : null;
  const end = endRaw ? new Date(endRaw) : null;
  const now = NOW.getTime();
  if (!start || Number.isNaN(start.getTime())) {
    return {
      slug: league.slug, name: root.display_name || root.displayName || league.name,
      status: 'season_window_missing',
      rootKeys: Object.keys(root).sort(),
      seasonKeys: Object.keys(season || {}).sort(),
      seasonRef: seasonRef || null,
    };
  }
  const seasonLabel = root.season_display_name || root.seasonDisplayName || season.displayName || season.name || String(root.season_year || season.year || start.getUTCFullYear());
  const seasonEnd = end && !Number.isNaN(end.getTime()) ? end : null;
  if (start.getTime() > now || (seasonEnd && seasonEnd.getTime() < now)) {
    return {
      slug: league.slug, name: root.display_name || league.name, seasonLabel,
      seasonStart: start.toISOString(), seasonEnd: seasonEnd?.toISOString() ?? null,
      status: 'no_active_current_season',
    };
  }

  const eventMap = new Map();
  for (let year = start.getUTCFullYear(); year <= NOW.getUTCFullYear(); year++) {
    try {
      const board = await getJson(SITE + '/' + league.slug + '/scoreboard?limit=1000&dates=' + year);
      for (const event of board.events ?? []) {
        const date = Date.parse(event.date || '');
        const completed = event.competitions?.[0]?.status?.type?.completed ?? event.status?.type?.completed;
        if (completed && event.id && Number.isFinite(date) && date >= start.getTime() && date <= now) {
          eventMap.set(String(event.id), event);
        }
      }
    } catch {
      // A failed calendar-year request is recorded as missing data, never as zero statistics.
    }
  }
  const events = [...eventMap.values()]
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, SAMPLE_SIZE);

  const rawMatches = await mapLimit(events, 5, async event => {
    const competitors = event.competitions?.[0]?.competitors ?? [];
    const home = competitors.find(x => x.homeAway === 'home');
    const away = competitors.find(x => x.homeAway === 'away');
    const summary = await getJson(SITE + '/' + league.slug + '/summary?event=' + event.id);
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

  const emptyFields = Object.fromEntries(Object.keys(FIELDS).map(field => [field, { home: null, away: null, complete: false }]));
  const matches = rawMatches.map((match, index) => match?.error
    ? { eventId: String(events[index]?.id ?? ''), date: events[index]?.date ?? null, fields: emptyFields, summaryError: match.error }
    : match);

  let standings = null;
  let standingsError = null;
  try {
    const data = await getJson('https://site.api.espn.com/apis/v2/sports/soccer/' + league.slug + '/standings');
    const entries = collectStandingsEntries(data);
    const fields = new Set();
    for (const entry of entries) for (const stat of entry.stats ?? []) {
      if (stat?.name) fields.add(String(stat.name).toLowerCase());
    }
    standings = { entries: entries.length, fields: [...fields].sort() };
  } catch (error) {
    standingsError = String(error);
  }

  const fieldCoverage = {};
  for (const field of Object.keys(FIELDS)) {
    const complete = matches.filter(m => m.fields[field]?.complete).length;
    const partial = matches.filter(m => {
      const x = m.fields[field];
      return x && (x.home !== null || x.away !== null) && !x.complete;
    }).length;
    fieldCoverage[field] = {
      completeMatches: complete,
      partialMatches: partial,
      inspectedMatches: matches.length,
      coveragePct: matches.length ? Number((complete / matches.length * 100).toFixed(1)) : null,
    };
  }

  return {
    slug: league.slug,
    name: root.display_name || league.name,
    seasonLabel,
    seasonStart: start.toISOString(),
    seasonEnd: seasonEnd?.toISOString() ?? null,
    status: events.length === SAMPLE_SIZE ? 'measured' : events.length ? 'short_current_season_sample' : 'no_completed_matches_current_season',
    sampledMatches: events.length,
    summaryFetchFailures: matches.filter(match => match.summaryError).length,
    standings,
    standingsError,
    fieldCoverage,
    matches,
  };
}

const catalog = await getLeagueCatalog();
const inspected = await mapLimit(catalog.leagues, CONCURRENCY, inspectLeague);
const leagues = inspected.filter(Boolean);
const measured = leagues.filter(x => x.fieldCoverage);
const summary = {};
for (const field of Object.keys(FIELDS)) {
  const rows = measured.map(x => x.fieldCoverage[field]);
  const full = rows.filter(x => x.coveragePct === 100).length;
  const pass90 = rows.filter(x => x.coveragePct !== null && x.coveragePct >= 90).length;
  summary[field] = {
    leaguesMeasured: rows.length,
    leaguesAtLeast90Pct: pass90,
    leaguesAt100Pct: full,
    meanCoveragePct: rows.length ? Number((rows.reduce((s, x) => s + (x.coveragePct ?? 0), 0) / rows.length).toFixed(1)) : null,
  };
}
const payload = {
  source: 'ESPN public API only',
  generatedAt: NOW.toISOString(),
  catalogCount: catalog.catalogCount,
  catalogPages: catalog.pageCount,
  rule: 'Current season window comes from ESPN Core league root season_start_date/season_end_date. Only completed events within that exact window and before generatedAt are included. Each match metric is complete only when both home and away values are numeric. Missing values and failed requests are never treated as zero.',
  sampleSizePerLeague: SAMPLE_SIZE,
  fieldDefinitions: FIELDS,
  summary,
  leagues,
};
await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/espn-current-season-team-profile-audit.json', JSON.stringify(payload, null, 2));
const pct = x => x === null || x === undefined ? 'n/a' : x + '%';
const lines = [
  '# ESPN current-season team profile coverage audit',
  '',
  'Generated: ' + payload.generatedAt,
  'ESPN soccer leagues in catalog: ' + catalog.catalogCount,
  'Sample: latest ' + SAMPLE_SIZE + ' completed matches inside ESPN current-season window only.',
  'Missing statistics are null, never zero. Complete match coverage requires both teams.',
  '',
  '| Metric | Leagues measured | Leagues >=90% | Leagues 100% | Mean coverage |',
  '|---|---:|---:|---:|---:|',
  ...Object.entries(summary).map(([field, x]) => '| ' + field + ' | ' + x.leaguesMeasured + ' | ' + x.leaguesAtLeast90Pct + ' | ' + x.leaguesAt100Pct + ' | ' + pct(x.meanCoveragePct) + ' |'),
  '',
  '| League | Current season | Start | Matches | Standings teams | Corners | Yellow | Red | Fouls | Fouls drawn | Shots | SOT | Possession | Crosses | Tackles | Status |',
  '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|',
  ...measured.map(x => {
    const c = f => pct(x.fieldCoverage[f]?.coveragePct);
    return '| ' + x.name + ' (' + x.slug + ') | ' + x.seasonLabel + ' | ' + x.seasonStart.slice(0,10) + ' | ' + x.sampledMatches + '/20 | ' + (x.standings?.entries ?? 'n/a') + ' | ' + c('corners') + ' | ' + c('yellowCards') + ' | ' + c('redCards') + ' | ' + c('foulsCommitted') + ' | ' + c('foulsDrawn') + ' | ' + c('shots') + ' | ' + c('shotsOnTarget') + ' | ' + c('possession') + ' | ' + c('crosses') + ' | ' + c('tackles') + ' | ' + x.status + ' |';
  }),
  '',
  '## Leagues without a measurable current-season sample',
  ...leagues.filter(x => !x.fieldCoverage).map(x => '- ' + x.slug + ': ' + x.status),
];
await fs.writeFile('artifacts/espn-current-season-team-profile-audit.md', lines.join('\n'));
console.log(lines.join('\n'));
