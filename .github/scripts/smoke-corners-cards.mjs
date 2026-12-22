import { getCornersCardsPrediction } from '../../server/cornersCards.ts';

const site = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const league = 'eng.1';

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`ESPN HTTP ${response.status}: ${url}`);
  return response.json();
}

let fixture = null;
for (const year of [2026, 2027]) {
  const data = await getJson(`${site}/${league}/scoreboard?limit=1000&dates=${year}`);
  const upcoming = (data.events ?? [])
    .filter(event => event.competitions?.[0]?.status?.type?.state === 'pre')
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  if (upcoming.length) {
    const event = upcoming[0];
    const competitors = event.competitions?.[0]?.competitors ?? [];
    const home = competitors.find(team => team.homeAway === 'home');
    const away = competitors.find(team => team.homeAway === 'away');
    if (home?.id && away?.id) {
      fixture = { eventId: String(event.id), homeId: String(home.id), awayId: String(away.id), date: event.date };
      break;
    }
  }
}
if (!fixture) throw new Error('No upcoming ESPN Premier League fixture found for live smoke test');

const report = await getCornersCardsPrediction({ league, ...fixture });
if (report.status !== 'ready') {
  throw new Error(`Live ESPN coverage gate did not pass: ${JSON.stringify(report)}`);
}
for (const [metricName, metric] of [['corners', report.corners], ['yellowCards', report.yellowCards]]) {
  if (!metric || !Number.isFinite(metric.expectedTotal) || metric.sampleSize < 12) {
    throw new Error(`Invalid ${metricName} prediction payload`);
  }
  for (const line of metric.lines) {
    if (!Number.isFinite(line.overPct) || !Number.isFinite(line.underPct) || Math.abs(line.overPct + line.underPct - 100) > 0.2) {
      throw new Error(`Invalid ${metricName} probability pair at ${line.line}`);
    }
  }
}
if (report.coverage.corners < 18 || report.coverage.yellowCards < 18 || report.coverage.inspected !== 20) {
  throw new Error(`Coverage threshold mismatch: ${JSON.stringify(report.coverage)}`);
}
console.log(JSON.stringify({
  status: 'passed',
  source: report.source,
  league,
  fixture,
  model: report.model,
  coverage: report.coverage,
  trainingMatches: report.trainingMatches,
  corners: report.corners,
  yellowCards: report.yellowCards,
}, null, 2));
