import fs from 'node:fs/promises';

const LEAGUE = 'eng.1';
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const TARGET_SEASONS = new Set([2012, 2013, 2016, 2022]);
const CALENDAR_YEARS = [2012, 2013, 2014, 2016, 2017, 2022, 2023];
const CONCURRENCY = 5;

async function getJson(url, attempts = 4) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'SimoKora-EPL-Corners-Field-Audit/1.0' },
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
function seasonYear(dateString) {
  const date = new Date(dateString);
  const time = date.getTime();
  if (time >= Date.parse('2020-06-01T00:00:00Z') && time < Date.parse('2020-09-12T00:00:00Z')) return 2019;
  return date.getUTCMonth() >= 6 ? date.getUTCFullYear() : date.getUTCFullYear() - 1;
}
function normalizedName(stat) {
  return String(stat?.name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function readAlias(stats, alias) {
  const stat = (stats ?? []).find(item => normalizedName(item) === alias);
  if (!stat) return null;
  const raw = stat.value ?? stat.displayValue;
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const value = Number(String(raw).replace('%', '').trim());
  return Number.isFinite(value) && value >= 0 ? value : null;
}

const eventsById = new Map();
for (const year of CALENDAR_YEARS) {
  const board = await getJson(SITE + '/' + LEAGUE + '/scoreboard?limit=1000&dates=' + year);
  for (const event of board.events ?? []) {
    if (!event.id || !event.date || !event.competitions?.[0]?.status?.type?.completed) continue;
    if (TARGET_SEASONS.has(seasonYear(event.date))) eventsById.set(String(event.id), event);
  }
}
const events = [...eventsById.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
const outcomes = await mapLimit(events, CONCURRENCY, async event => {
  const summary = await getJson(SITE + '/' + LEAGUE + '/summary?event=' + event.id);
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find(item => item.homeAway === 'home');
  const away = competitors.find(item => item.homeAway === 'away');
  const boxes = summary.boxscore?.teams ?? [];
  const homeBox = boxes.find(item => String(item.team?.id) === String(home?.id));
  const awayBox = boxes.find(item => String(item.team?.id) === String(away?.id));
  const sides = {};
  for (const [key, box] of [['home', homeBox], ['away', awayBox]]) {
    const statistics = box?.statistics ?? [];
    const nonCornerStats = statistics.filter(item => !/corner/i.test(String(item?.name ?? '')));
    const numericDisplay = nonCornerStats.map(item => {
      const raw = item?.displayValue ?? item?.value;
      if (raw === null || raw === undefined || String(raw).trim() === '') return null;
      const value = Number(String(raw).replace('%', '').trim());
      return Number.isFinite(value) ? value : null;
    }).filter(value => value !== null);
    sides[key] = {
      totalcorners: readAlias(statistics, 'totalcorners'),
      woncorners: readAlias(statistics, 'woncorners'),
      statCount: statistics.length,
      nonCornerStatCount: nonCornerStats.length,
      nonCornerRawValuePresent: nonCornerStats.filter(item => item?.value !== null && item?.value !== undefined).length,
      nonCornerDisplayValuePresent: nonCornerStats.filter(item => item?.displayValue !== null && item?.displayValue !== undefined).length,
      nonCornerNumericDisplayCount: numericDisplay.length,
      nonCornerNonZeroNumericCount: numericDisplay.filter(value => value !== 0).length,
      nonCornerZeroNumericCount: numericDisplay.filter(value => value === 0).length,
      nonCornerDisplayAllZeroOrMissing: numericDisplay.every(value => value === 0),
      nonCornerStats: nonCornerStats.map(item => ({
        name: item.name ?? null,
        value: item.value ?? null,
        displayValue: item.displayValue ?? null,
      })),
      rawCornerStats: statistics.filter(item => /corner/i.test(String(item?.name ?? ''))).map(item => ({
        name: item.name, value: item.value ?? null, displayValue: item.displayValue ?? null,
      })),
    };
  }
  return {
    eventId: String(event.id), date: event.date, seasonYear: seasonYear(event.date),
    homeTeam: home?.team?.displayName ?? home?.team?.name ?? null,
    awayTeam: away?.team?.displayName ?? away?.team?.name ?? null,
    sides,
  };
});
const failures = outcomes.filter(item => item?.error);
const records = outcomes.filter(item => !item?.error);
const summary = [];
for (const year of [...TARGET_SEASONS].sort()) {
  const rows = records.filter(item => item.seasonYear === year);
  const sides = rows.flatMap(row => Object.values(row.sides));
  const bothSidesCornerZeroRows = rows.filter(row => row.sides.home.woncorners === 0 && row.sides.away.woncorners === 0);
  const bothSidesCornerZeroFixtures = bothSidesCornerZeroRows.length;
  const bothSidesCornerZeroWithAnyNonZeroOtherStats = bothSidesCornerZeroRows.filter(row =>
    row.sides.home.nonCornerNonZeroNumericCount > 0 || row.sides.away.nonCornerNonZeroNumericCount > 0
  ).length;
  const bothSidesCornerZeroWithBothSidesOtherStatsAllZeroOrMissing = bothSidesCornerZeroRows.filter(row =>
    row.sides.home.nonCornerDisplayAllZeroOrMissing && row.sides.away.nonCornerDisplayAllZeroOrMissing
  ).length;
  const total = sides.filter(side => side.totalcorners !== null);
  const won = sides.filter(side => side.woncorners !== null);
  summary.push({
    season: year + '-' + String(year + 1).slice(-2),
    fixtures: rows.length,
    totalcornersPresent: total.length,
    totalcornersZero: total.filter(side => side.totalcorners === 0).length,
    wonCornersPresent: won.length,
    wonCornersZero: won.filter(side => side.woncorners === 0).length,
    bothSidesCornerZeroFixtures,
    bothSidesCornerZeroWithAnyNonZeroOtherStats,
    bothSidesCornerZeroWithBothSidesOtherStatsAllZeroOrMissing,
    bothPresent: sides.filter(side => side.totalcorners !== null && side.woncorners !== null).length,
    disagreements: sides.filter(side => side.totalcorners !== null && side.woncorners !== null && side.totalcorners !== side.woncorners).length,
    bothZero: sides.filter(side => side.totalcorners === 0 && side.woncorners === 0).length,
    totalZeroWonPositive: sides.filter(side => side.totalcorners === 0 && side.woncorners > 0).length,
    totalPositiveWonZero: sides.filter(side => side.totalcorners > 0 && side.woncorners === 0).length,
  });
}
const suspicious = records.filter(row => Object.values(row.sides).some(side =>
  side.totalcorners === 0 || side.woncorners === 0 || (side.totalcorners !== null && side.woncorners !== null && side.totalcorners !== side.woncorners)
));
const output = {
  source: 'ESPN public API only',
  method: 'Re-fetch raw boxscore team statistics for suspicious seasons. Inspect totalcorners and woncorners independently, retain every non-corner stat, and summarize raw/display presence and numeric zero/non-zero values. Null remains missing; no alias fallback is used.',
  seasons: summary,
  eventCount: events.length,
  fetchFailures: failures.length,
  failures,
  suspiciousRecords: suspicious,
};
await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/epl-corners-raw-alias-audit.json', JSON.stringify(output, null, 2));
const lines = [
  '# EPL raw corners alias audit',
  '',
  'Source: ESPN public API only',
  'Events inspected: ' + events.length,
  'Fetch failures: ' + failures.length,
  'Both aliases are read independently; missing values remain null. All non-corner statistics are retained and audited for raw/display values and non-zero numeric values.',
  '',
  '| Season | Fixtures | totalcorners present | wonCorners present | wonCorners zero | both teams zero | both zero, any other stat nonzero | both zero, both sides other stats all zero/missing |',
  '|---|---:|---:|---:|---:|---:|---:|---:|',
  ...summary.map(row => '| ' + row.season + ' | ' + row.fixtures + ' | ' + row.totalcornersPresent + ' | ' + row.wonCornersPresent + ' | ' + row.wonCornersZero + ' | ' + row.bothSidesCornerZeroFixtures + ' | ' + row.bothSidesCornerZeroWithAnyNonZeroOtherStats + ' | ' + row.bothSidesCornerZeroWithBothSidesOtherStatsAllZeroOrMissing + ' |'),
  '',
  'A display zero is not treated as evidence of a real zero count. A fixture where both teams have zero corners and every non-corner display statistic is zero or missing is flagged as suspicious, not automatically relabeled as missing. Non-corner stats are examined across the full team statistics array. This is a source-field diagnostic, not a prediction-accuracy test.',
];
await fs.writeFile('artifacts/epl-corners-raw-alias-audit.md', lines.join('\n'));
console.log(lines.join('\n'));
