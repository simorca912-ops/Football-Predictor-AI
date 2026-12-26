const league = 'eng.1';
const calendarYears = ['2023', '2024'];
const seasonStart = Date.parse('2023-07-01T00:00:00.000Z');
const seasonEnd = Date.parse('2024-07-01T00:00:00.000Z');
const allEvents = new Map<string, any>();

for (const year of calendarYears) {
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league}/scoreboard?dates=${year}&limit=1000`;
  const response = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'FootballPredictorAI-ESPN-Scoreboard-Probe/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`[ESPN_PROBE] ${league} calendar-year ${year} returned HTTP ${response.status}: ${body.slice(0, 500)}`);
  }
  let payload: any;
  try { payload = JSON.parse(body); }
  catch { throw new Error(`[ESPN_PROBE] ${league} calendar-year ${year} returned non-JSON: ${body.slice(0, 500)}`); }
  if (!Array.isArray(payload.events)) throw new Error(`[ESPN_PROBE] ${year}: events array missing`);
  if (payload.events.length >= 1000) throw new Error(`[ESPN_PROBE] ${year}: possible truncation at 1000 events`);
  for (const event of payload.events) {
    if (event.id) allEvents.set(String(event.id), event);
  }
  console.log(JSON.stringify({year,httpStatus:response.status,eventsReturned:payload.events.length}));
}

const seasonEvents = [...allEvents.values()].filter(event => {
  const time = Date.parse(event.date);
  return Number.isFinite(time) && time >= seasonStart && time < seasonEnd;
});
const completed = seasonEvents.filter(event =>
  event.competitions?.[0]?.status?.type?.completed === true ||
  event.competitions?.[0]?.status?.type?.state === 'post' ||
  event.status?.type?.completed === true ||
  event.status?.type?.state === 'post'
);
if (completed.length < 100) throw new Error(`[ESPN_PROBE] Suspiciously low season count: ${completed.length}`);
console.log(JSON.stringify({
  status:'SEASON_PROBE_OK',league,season:'2023/24',
  calendarYearsRequested:calendarYears,
  uniqueCalendarEvents:allEvents.size,
  seasonEvents:seasonEvents.length,
  completedSeasonEvents:completed.length,
  duplicateIdsRemoved:calendarYears.length ? [...allEvents.keys()].length : 0,
  sample:completed.slice(0,3).map(event=>({id:event.id,date:event.date,name:event.name}))
},null,2));
