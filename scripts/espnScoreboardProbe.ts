const league = 'eng.1';
const year = '2023';
const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${year}&limit=1000`;

const response = await fetch(url, {
  headers: {
    accept: 'application/json',
    'user-agent': 'FootballPredictorAI-ESPN-Scoreboard-Probe/1.0',
  },
  signal: AbortSignal.timeout(20000),
});

const body = await response.text();
if (!response.ok) {
  throw new Error(`[ESPN_PROBE] ${league} calendar-year ${year} returned HTTP ${response.status}: ${body.slice(0, 500)}`);
}

let payload: any;
try {
  payload = JSON.parse(body);
} catch {
  throw new Error(`[ESPN_PROBE] ${league} calendar-year ${year} returned non-JSON: ${body.slice(0, 500)}`);
}

if (!Array.isArray(payload.events)) {
  throw new Error('[ESPN_PROBE] Successful HTTP response did not contain an events array');
}

const completed = payload.events.filter((event: any) =>
  event.competitions?.[0]?.status?.type?.completed === true ||
  event.competitions?.[0]?.status?.type?.state === 'post' ||
  event.status?.type?.completed === true ||
  event.status?.type?.state === 'post'
);

console.log(JSON.stringify({
  status: 'PROBE_OK',
  league,
  requestMode: 'calendar-year',
  year,
  httpStatus: response.status,
  eventsReturned: payload.events.length,
  completedEvents: completed.length,
  sample: payload.events.slice(0, 3).map((event: any) => ({
    id: event.id,
    date: event.date,
    name: event.name,
  })),
}, null, 2));
