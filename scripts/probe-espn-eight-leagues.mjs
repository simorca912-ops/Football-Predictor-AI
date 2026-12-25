const leagues = [
  { slug: "eng.2", name: "English Championship" },
  { slug: "bel.1", name: "Belgian Pro League" },
  { slug: "sco.1", name: "Scottish Premiership" },
  { slug: "gre.1", name: "Greek Super League" },
  { slug: "uefa.champions", name: "UEFA Champions League" },
  { slug: "uefa.europa", name: "UEFA Europa League" },
  { slug: "mar.1", name: "Morocco Botola" },
  { slug: "egy.1", name: "Egyptian Premier League" },
];

const now = new Date();
const dateKey = d => d.toISOString().slice(0, 10).replaceAll("-", "");
const parseKey = key => new Date(Date.UTC(+key.slice(0,4), +key.slice(4,6)-1, +key.slice(6,8)));
const addDays = (date, n) => { const d = new Date(date); d.setUTCDate(d.getUTCDate()+n); return d; };
const startFuture = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const endFuture = addDays(startFuture, 13);
const windows = [
  { label: "next14d", start: dateKey(startFuture), end: dateKey(endFuture) },
  { label: "currentSeason", start: "20260701", end: "20270630" },
  { label: "previousSeason", start: "20250701", end: "20260630" },
];
const base = "https://site.api.espn.com/apis/site/v2/sports/soccer";
const eventsByKey = new Map();
const attemptsByKey = new Map();
const failures = [];

function addChunkTasks() {
  const tasks = [];
  for (const league of leagues) {
    for (const window of windows) {
      let cursor = parseKey(window.start);
      const end = parseKey(window.end);
      while (cursor <= end) {
        const chunkEnd = new Date(Math.min(end.getTime(), addDays(cursor, 13).getTime()));
        tasks.push({ league, label: window.label, start: dateKey(cursor), end: dateKey(chunkEnd) });
        cursor = addDays(chunkEnd, 1);
      }
    }
  }
  return tasks;
}
const queue = addChunkTasks();
const workerCount = 8;

async function worker() {
  while (queue.length) {
    const task = queue.shift();
    if (!task) return;
    const key = task.league.slug + "|" + task.label;
    const url = `${base}/${encodeURIComponent(task.league.slug)}/scoreboard?dates=${task.start}-${task.end}`;
    let status = "NETWORK_ERROR";
    let events = [];
    let error = null;
    try {
      const response = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "FootballPredictorAI-ESPN-Coverage-Probe/1.0" },
        signal: AbortSignal.timeout(20000),
      });
      status = response.status;
      const raw = await response.text();
      let json = null;
      try { json = JSON.parse(raw); } catch {}
      events = Array.isArray(json?.events) ? json.events : [];
      error = json?.error?.message || json?.message || (!json ? raw.slice(0,160) : null);
    } catch (e) {
      error = String(e);
    }

    if (!attemptsByKey.has(key)) attemptsByKey.set(key, []);
    attemptsByKey.get(key).push(status);

    // ESPN may reject a long date range. Split rejected ranges down to one-day requests.
    if (status === 400 && task.start !== task.end) {
      const start = parseKey(task.start);
      const end = parseKey(task.end);
      const days = Math.round((end-start)/86400000)+1;
      const leftDays = Math.floor(days/2);
      const mid = addDays(start, leftDays-1);
      queue.push(
        { ...task, start: dateKey(start), end: dateKey(mid) },
        { ...task, start: dateKey(addDays(mid,1)), end: dateKey(end) },
      );
      continue;
    }
    if (status === 200) {
      if (!eventsByKey.has(key)) eventsByKey.set(key, []);
      eventsByKey.get(key).push(...events);
    } else {
      failures.push({ slug: task.league.slug, window: task.label, start: task.start, end: task.end, status, error, url });
    }
  }
}
await Promise.all(Array.from({length:workerCount}, () => worker()));

function dedupe(events) {
  const map = new Map();
  for (const event of events) map.set(String(event.id || event.uid || event.date + event.name), event);
  return [...map.values()];
}
function isCompleted(event) {
  const type = event?.status?.type;
  return type?.completed === true || type?.name === "STATUS_FINAL" || type?.state === "post";
}
function ids(event) {
  return (event?.competitions?.[0]?.competitors || []).map(c => c?.team?.id || c?.id).filter(Boolean).map(String);
}
function names(event) {
  return (event?.competitions?.[0]?.competitors || []).map(c => c?.team?.displayName || c?.team?.name || c?.id || "unknown");
}
function statusLabel(slug, label) {
  const xs = attemptsByKey.get(slug + "|" + label) || [];
  const bad = xs.filter(x => x !== 200);
  if (!xs.length) return "NO_REQUEST";
  if (!bad.length) return "200";
  if (bad.length === xs.length) return String(bad[0]);
  return "PARTIAL";
}

const rows = leagues.map(league => {
  const future = dedupe(eventsByKey.get(league.slug + "|next14d") || []);
  const current = dedupe(eventsByKey.get(league.slug + "|currentSeason") || []);
  const previous = dedupe(eventsByKey.get(league.slug + "|previousSeason") || []);
  const futureEvents = future.filter(e => {
    const t = Date.parse(e.date);
    return Number.isFinite(t) && t >= startFuture.getTime() && t < addDays(endFuture,1).getTime() && !isCompleted(e);
  });
  const currentCompleted = current.filter(isCompleted);
  const previousCompleted = previous.filter(isCompleted);
  const teamCounts = new Map();
  for (const event of [...current, ...future]) for (const id of ids(event)) if (!teamCounts.has(id)) teamCounts.set(id,0);
  for (const event of currentCompleted) for (const id of ids(event)) teamCounts.set(id,(teamCounts.get(id)||0)+1);
  const min = teamCounts.size ? Math.min(...teamCounts.values()) : null;
  const minIds = min === null ? [] : [...teamCounts.entries()].filter(([,n])=>n===min).map(([id])=>id);
  return {
    league: league.name, slug: league.slug,
    http: {
      next14d: statusLabel(league.slug,"next14d"),
      currentSeason: statusLabel(league.slug,"currentSeason"),
      previousSeason: statusLabel(league.slug,"previousSeason"),
    },
    requests: Object.fromEntries(windows.map(w => [w.label,(attemptsByKey.get(league.slug+"|"+w.label)||[]).length])),
    upcoming14d: futureEvents.length,
    completedCurrentSeason: currentCompleted.length,
    completedPreviousSeason: previousCompleted.length,
    minPriorMatchesAnyTeamCurrentSeason: min,
    teamsAtMinimum: minIds,
    evidence: {
      upcomingSamples: futureEvents.slice(0,4).map(e=>({date:e.date,name:e.name,teams:names(e)})),
      currentSamples: currentCompleted.slice(-3).map(e=>({date:e.date,name:e.name,teams:names(e),status:e.status?.type?.name})),
      previousSamples: previousCompleted.slice(-3).map(e=>({date:e.date,name:e.name,teams:names(e),status:e.status?.type?.name})),
    },
  };
});
const report = {
  generatedAt: now.toISOString(),
  futureWindowUTC: { from: windows[0].start, through: windows[0].end },
  seasonWindows: windows.slice(1),
  requestStrategy: "14-day scoreboard windows; any HTTP 400 range is recursively split until one-day requests. No limit parameter.",
  completedDefinition: "ESPN status.type.completed=true, STATUS_FINAL, or state=post.",
  minimumDefinition: "Minimum number of completed current-season matches among teams seen in current-season or upcoming fixtures.",
  rows,
  failedRequests: failures,
};
console.log("ESPN_EIGHT_LEAGUES_REPORT_BEGIN");
console.log(JSON.stringify(report,null,2));
console.log("ESPN_EIGHT_LEAGUES_REPORT_END");
const summary = [
  "# ESPN coverage probe",
  `Upcoming window (UTC): ${windows[0].start} to ${windows[0].end}`,
  "",
  "| League | HTTP next/current/previous | Upcoming 14d | Completed current | Completed previous | Min prior matches/team |",
  "|---|---:|---:|---:|---:|---:|",
  ...rows.map(r=>`| ${r.league} (${r.slug}) | ${r.http.next14d}/${r.http.currentSeason}/${r.http.previousSeason} | ${r.upcoming14d} | ${r.completedCurrentSeason} | ${r.completedPreviousSeason} | ${r.minPriorMatchesAnyTeamCurrentSeason ?? "N/A"} |`),
  "",
  `Failed one-day/range requests: ${failures.length}`,
  "Full event samples and request errors are in the workflow logs.",
].join("\n");
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import("node:fs/promises");
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,summary+"\n");
}
