import fs from 'node:fs/promises';
import path from 'node:path';

const leagues = [
  ['eng.1', 'English Premier League'],
  ['esp.1', 'Spanish LaLiga'],
  ['ita.1', 'Italian Serie A'],
  ['ger.1', 'German Bundesliga'],
  ['fra.1', 'French Ligue 1'],
  ['uefa.champions', 'UEFA Champions League'],
  ['ksa.1', 'Saudi Pro League'],
  ['ned.1', 'Dutch Eredivisie'],
  ['por.1', 'Portuguese Primeira Liga'],
  ['tur.1', 'Turkish Super Lig'],
];

const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
const from = '20240101';
const base = slug => `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}`;

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI-CoverageAudit/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response.json();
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

const report = [];
for (const [slug, leagueName] of leagues) {
  let scheduleError = null;
  let events = [];
  try {
    const schedule = await getJson(`${base(slug)}/scoreboard?limit=1000&dates=${from}-${today}`);
    events = (schedule.events ?? [])
      .filter(event => event.competitions?.[0]?.status?.type?.completed)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 20);
  } catch (error) {
    scheduleError = String(error);
  }

  const matches = await mapLimit(events, 5, async event => {
    const summary = await getJson(`${base(slug)}/summary?event=${event.id}`);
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
      home: home?.team?.displayName ?? null,
      away: away?.team?.displayName ?? null,
      homeCornerStat: homeCorners,
      awayCornerStat: awayCorners,
      homeYellowCardStat: homeYellow,
      awayYellowCardStat: awayYellow,
      cornersComplete: Boolean(homeCorners && awayCorners),
      yellowCardsComplete: Boolean(homeYellow && awayYellow),
      cornersPartial: Boolean(homeCorners || awayCorners),
      yellowCardsPartial: Boolean(homeYellow || awayYellow),
    };
  });

  const validMatches = matches.filter(match => match && !match.error);
  const denominator = 20;
  const cornersComplete = validMatches.filter(match => match.cornersComplete).length;
  const yellowComplete = validMatches.filter(match => match.yellowCardsComplete).length;
  const cornersPartial = validMatches.filter(match => match.cornersPartial).length;
  const yellowPartial = validMatches.filter(match => match.yellowCardsPartial).length;
  report.push({
    slug, leagueName, sampleTarget: 20, sampled: events.length,
    summaryFetchFailures: matches.filter(match => match?.error).length,
    scheduleError,
    corners: {
      completeMatches: cornersComplete,
      coveragePct: Number((cornersComplete / denominator * 100).toFixed(1)),
      partialMatches: cornersPartial,
      partialCoveragePct: Number((cornersPartial / denominator * 100).toFixed(1)),
    },
    yellowCards: {
      completeMatches: yellowComplete,
      coveragePct: Number((yellowComplete / denominator * 100).toFixed(1)),
      partialMatches: yellowPartial,
      partialCoveragePct: Number((yellowPartial / denominator * 100).toFixed(1)),
    },
    matches,
    eligibleForFeature: events.length === 20 && cornersComplete / denominator >= 0.9 && yellowComplete / denominator >= 0.9,
  });
}

await fs.mkdir('artifacts', { recursive: true });
await fs.writeFile('artifacts/espn-corners-cards-coverage.json', JSON.stringify({
  source: 'ESPN public soccer API',
  generatedAt: new Date().toISOString(),
  definition: 'A metric counts as covered only when a numeric stat is present for BOTH teams. Missing stats are never treated as zero. Corners accepts totalCorners or wonCorners.',
  leagues: report,
}, null, 2));

const lines = [
  '# ESPN Corners and Yellow Cards Coverage',
  '',
  `Generated: ${new Date().toISOString()}`,
  '',
  'Coverage requires a numeric statistic for BOTH teams. Missing statistics are not zero. Corners accepts totalCorners or wonCorners.',
  '',
  '| League | Sample | Corners complete | Corners partial | Yellow cards complete | Yellow cards partial | Feature gate |',
  '|---|---:|---:|---:|---:|---:|---|',
  ...report.map(item => `| ${item.leagueName} (${item.slug}) | ${item.sampled}/20 | ${item.corners.completeMatches}/20 (${item.corners.coveragePct}%) | ${item.corners.partialMatches}/20 | ${item.yellowCards.completeMatches}/20 (${item.yellowCards.coveragePct}%) | ${item.yellowCards.partialMatches}/20 | ${item.eligibleForFeature ? 'Eligible' : 'Insufficient'} |`),
  '',
  '## Match-level details',
  ...report.flatMap(item => [
    `### ${item.leagueName} (${item.slug})`,
    ...(item.scheduleError ? [`Schedule error: ${item.scheduleError}`] : []),
    ...item.matches.map(match => match.error
      ? `- Summary fetch failed: ${match.error}`
      : `- ${match.date} | ${match.match} | corners: ${match.cornersComplete ? 'complete' : match.cornersPartial ? 'partial' : 'missing'} | yellow cards: ${match.yellowCardsComplete ? 'complete' : match.yellowCardsPartial ? 'partial' : 'missing'}`),
    '',
  ]),
];
await fs.writeFile('artifacts/espn-corners-cards-coverage.md', lines.join('\n'));
console.log(lines.join('\n'));
