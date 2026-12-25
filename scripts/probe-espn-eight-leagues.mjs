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
const dateKey = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");
const startFuture = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const endFuture = new Date(startFuture);
endFuture.setUTCDate(endFuture.getUTCDate() + 13);

const seasons = [
  { label: "current", start: "20260701", end: "20270630" },
  { label: "previous", start: "20250701", end: "20260630" },
];
const base = "https://site.api.espn.com/apis/site/v2/sports/soccer";

async function getScoreboard(slug, dates) {
  const url = `${base}/${encodeURIComponent(slug)}/scoreboard?dates=${dates}&limit=1000`;
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "FootballPredictorAI-ESPN-Coverage-Probe/1.0" },
      signal: AbortSignal.timeout(25000),
    });
    const raw = await response.text();
    let json = null;
    try { json = JSON.parse(raw); } catch {}
    return { status: response.status, ok: response.ok, events: Array.isArray(json?.events) ? json.events : [], error: json?.error?.message || json?.message || (!json ? raw.slice(0, 180) : null), url };
  } catch (error) {
    return { status: "NETWORK_ERROR", ok: false, events: [], error: String(error), url };
  }
}

function completed(event) {
  const type = event?.status?.type;
  return type?.completed === true || type?.name === "STATUS_FINAL" || type?.state === "post";
}
function teamIds(event) {
  return (event?.competitions?.[0]?.competitors || [])
    .map(c => c?.team?.id || c?.id)
    .filter(Boolean)
    .map(String);
}
function teamNames(event) {
  return (event?.competitions?.[0]?.competitors || [])
    .map(c => c?.team?.displayName || c?.team?.name || c?.id || "unknown");
}

const rows = [];
for (const league of leagues) {
  const [future, current, previous] = await Promise.all([
    getScoreboard(league.slug, `${dateKey(startFuture)}-${dateKey(endFuture)}`),
    getScoreboard(league.slug, `${seasons[0].start}-${seasons[0].end}`),
    getScoreboard(league.slug, `${seasons[1].start}-${seasons[1].end}`),
  ]);

  const futureEvents = future.events.filter(e => {
    const d = Date.parse(e.date);
    return Number.isFinite(d) && d >= startFuture.getTime() && d < endFuture.getTime() + 86400000 && !completed(e);
  });
  const currentCompleted = current.events.filter(completed);
  const previousCompleted = previous.events.filter(completed);

  const teamCounts = new Map();
  for (const event of [...current.events, ...future.events]) {
    for (const id of teamIds(event)) if (!teamCounts.has(id)) teamCounts.set(id, 0);
  }
  for (const event of currentCompleted) {
    for (const id of teamIds(event)) teamCounts.set(id, (teamCounts.get(id) || 0) + 1);
  }
  const minPreviousMatches = teamCounts.size
    ? Math.min(...teamCounts.values())
    : null;
  const minTeams = minPreviousMatches === null ? [] :
    [...teamCounts.entries()].filter(([, n]) => n === minPreviousMatches).map(([id]) => id);

  rows.push({
    league: league.name,
    slug: league.slug,
    http: { next14d: future.status, currentSeason: current.status, previousSeason: previous.status },
    upcoming14d: futureEvents.length,
    completedCurrentSeason: currentCompleted.length,
    completedPreviousSeason: previousCompleted.length,
    minPriorMatchesAnyTeamCurrentSeason: minPreviousMatches,
    teamsAtMinimum: minTeams,
    evidence: {
      next14d: futureEvents.slice(0, 4).map(e => ({ date: e.date, name: e.name, teams: teamNames(e) })),
      currentSeasonSample: currentCompleted.slice(-3).map(e => ({ date: e.date, name: e.name, teams: teamNames(e), status: e.status?.type?.name })),
      previousSeasonSample: previousCompleted.slice(-3).map(e => ({ date: e.date, name: e.name, teams: teamNames(e), status: e.status?.type?.name })),
      errors: [future.error, current.error, previous.error].filter(Boolean),
    },
  });
}

const report = {
  generatedAt: now.toISOString(),
  futureWindowUTC: { from: dateKey(startFuture), through: dateKey(endFuture) },
  seasonWindows: seasons,
  definition: "Completed means ESPN status.type.completed=true, STATUS_FINAL, or state=post. Minimum prior matches counts each team's completed matches in the current-season date window, considering teams seen in current-season or upcoming fixtures.",
  rows,
};
console.log("ESPN_EIGHT_LEAGUES_REPORT_BEGIN");
console.log(JSON.stringify(report, null, 2));
console.log("ESPN_EIGHT_LEAGUES_REPORT_END");

const summary = [
  "# ESPN coverage probe",
  `Window: ${report.futureWindowUTC.from} to ${report.futureWindowUTC.through} (UTC)`,
  "",
  "| League | HTTP next/current/previous | Upcoming 14d | Completed current | Completed previous | Min prior matches/team |",
  "|---|---:|---:|---:|---:|---:|",
  ...rows.map(r => `| ${r.league} (${r.slug}) | ${r.http.next14d}/${r.http.currentSeason}/${r.http.previousSeason} | ${r.upcoming14d} | ${r.completedCurrentSeason} | ${r.completedPreviousSeason} | ${r.minPriorMatchesAnyTeamCurrentSeason ?? "N/A"} |`),
  "",
  "Raw JSON evidence is in the workflow logs.",
].join("\n");
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import("node:fs/promises");
  await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
}
