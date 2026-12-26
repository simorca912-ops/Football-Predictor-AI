import fs from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
const YEARS = [2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018];
const MATCHES_PER_LEAGUE = 400;
const LEAGUES = [
  'eng.1','eng.2','eng.3','eng.4','esp.1','esp.2','ger.1','ger.2',
  'ita.1','ita.2','fra.1','fra.2','ned.1','por.1','sco.1','usa.1',
  'bra.1','uefa.champions','uefa.europa','ksa.1','nor.1','aut.1',
  'bel.1','den.1','tur.1'
];

async function getJson(url) {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI-MarketDiscovery/1.0' },
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' for ' + url);
  return response.json();
}
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({length: Math.min(limit, items.length)}, async () => {
    while (true) { const i = next++; if (i >= items.length) return;
      try { out[i] = await fn(items[i], i); } catch (e) { out[i] = { error: String(e) }; }
    }
  }));
  return out;
}
function score(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(String(value).replace(/,/g,'').trim());
  return Number.isInteger(n) && n >= 0 ? n : null;
}
function readPeriods(competitor) {
  if (!Array.isArray(competitor?.linescores) || !competitor.linescores.length) return null;
  return competitor.linescores.map((line, index) => {
    const object = typeof line === 'object' && line !== null ? line : { value: line };
    return {
      index,
      value: score(object.value ?? object.displayValue ?? object.score),
      period: object.period ?? object.periodNumber ?? null,
      displayValue: object.displayValue ?? null,
      name: object.name ?? object.abbreviation ?? null,
    };
  });
}
function bySide(items, side) { return items.find(x => x.homeAway === side); }
function slugFromRef(ref) {
  try { return new URL(ref).pathname.match(/\/leagues\/([^/]+)\/?$/)?.[1] ?? null; }
  catch { return null; }
}
async function leagueName(slug) {
  try {
    const x = await getJson(CORE + '/leagues/' + slug);
    return x.name ?? slug;
  } catch { return slug; }
}
async function collectLeague(slug) {
  const ids = new Map(), errors = [];
  const name = await leagueName(slug);
  for (const year of YEARS) {
    if (ids.size >= MATCHES_PER_LEAGUE) break;
    try {
      const board = await getJson(SITE + '/' + slug + '/scoreboard?limit=1000&dates=' + year);
      for (const event of board.events ?? []) {
        const completed = event?.competitions?.[0]?.status?.type?.completed ?? event?.status?.type?.completed;
        if (completed && event.id) ids.set(String(event.id), event);
      }
    } catch (e) { errors.push({year,error:String(e)}); }
  }
  const events = [...ids.values()].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,MATCHES_PER_LEAGUE);
  return { slug, name, events, errors, discovered: ids.size };
}
const leagueCollections = await mapLimit(LEAGUES, 5, collectLeague);
const tasks = leagueCollections.flatMap(league => league.events.map(event => ({league,event})));
const rows = await mapLimit(tasks, 12, async ({league,event}) => {
  const summary = await getJson(SITE + '/' + league.slug + '/summary?event=' + event.id);
  const eventTeams = event?.competitions?.[0]?.competitors ?? [];
  const summaryTeams = summary?.header?.competitions?.[0]?.competitors ?? [];
  const home = bySide(summaryTeams,'home') ?? bySide(eventTeams,'home');
  const away = bySide(summaryTeams,'away') ?? bySide(eventTeams,'away');
  const homeFT = score(home?.score ?? bySide(eventTeams,'home')?.score);
  const awayFT = score(away?.score ?? bySide(eventTeams,'away')?.score);
  const homePeriods = readPeriods(home) ?? readPeriods(bySide(eventTeams,'home'));
  const awayPeriods = readPeriods(away) ?? readPeriods(bySide(eventTeams,'away'));
  const validTwoPeriods = homeFT !== null && awayFT !== null &&
    homePeriods?.length === 2 && awayPeriods?.length === 2 &&
    homePeriods.every(x=>x.value!==null) && awayPeriods.every(x=>x.value!==null) &&
    homePeriods.reduce((s,x)=>s+x.value,0)===homeFT &&
    awayPeriods.reduce((s,x)=>s+x.value,0)===awayFT;
  return {
    league: league.slug,
    leagueName: league.name,
    eventId: String(event.id),
    date: event.date,
    match: event.name ?? event.shortName ?? String(event.id),
    homeTeamId: String(home?.id ?? ''),
    awayTeamId: String(away?.id ?? ''),
    homeTeam: home?.team?.displayName ?? home?.team?.name ?? null,
    awayTeam: away?.team?.displayName ?? away?.team?.name ?? null,
    homeFT, awayFT,
    homePeriods, awayPeriods,
    validTwoPeriods,
    neutralSite: event?.competitions?.[0]?.neutralSite ?? null,
  };
});
const good = rows.filter(x=>x && !x.error && x.homeFT!==null && x.awayFT!==null && x.homeTeamId && x.awayTeamId);
const byLeague = leagueCollections.map(l=>{
  const ms=good.filter(x=>x.league===l.slug);
  return {
    league:l.slug,name:l.name,discovered:l.discovered,selected:l.events.length,
    validFullTime:ms.length,validTwoPeriods:ms.filter(x=>x.validTwoPeriods).length,
    periodCoveragePct:ms.length?Number((ms.filter(x=>x.validTwoPeriods).length/ms.length*100).toFixed(1)):null,
    scoreboardErrors:l.errors.length,
    summaryFailures:rows.filter(x=>x?.error && x.league===l.slug).length,
  };
});
const report={
  source:'ESPN public soccer API only',
  generatedAt:new Date().toISOString(),
  calendarYears:YEARS,
  targetPerLeague:MATCHES_PER_LEAGUE,
  leagueCount:LEAGUES.length,
  noOddsOrBookmakerInputs:true,
  totals:{
    discoveredEvents:leagueCollections.reduce((s,x)=>s+x.discovered,0),
    selectedEvents:tasks.length,
    validFullTimeMatches:good.length,
    validTwoPeriodMatches:good.filter(x=>x.validTwoPeriods).length,
    summaryFailures:rows.filter(x=>x?.error).length,
  },
  leagues:byLeague,
  matches:good.sort((a,b)=>new Date(a.date)-new Date(b.date)),
};
await fs.mkdir('artifacts',{recursive:true});
await fs.writeFile('artifacts/market-discovery-historical-matches.json',JSON.stringify(report,null,2));
const md=[
 '# Market Discovery Historical Match Collection',
 '',
 'Generated: '+report.generatedAt,
 'Source: ESPN public soccer API only. No odds or bookmaker prices.',
 '',
 '| Competition | Selected | Full-time complete | Valid two-period labels | Coverage | Errors |',
 '|---|---:|---:|---:|---:|---:|',
 ...byLeague.map(x=>'| '+x.name+' ('+x.league+') | '+x.selected+' | '+x.validFullTime+' | '+x.validTwoPeriods+' | '+(x.periodCoveragePct??'n/a')+'% | '+(x.scoreboardErrors+x.summaryFailures)+' |'),
 '',
 '## Totals',
 '',
 JSON.stringify(report.totals,null,2),
 '',
 '## Label policy',
 '',
 'Full-time labels require numeric home and away scores. First/second-period research labels require exactly two period values for both teams and each team period sum to equal its official full-time score. Four/five-period and mismatched records are excluded from half markets. Missing values are never zero-filled.',
 '',
 'This is a raw historical collection for subsequent prior-only feature engineering and walk-forward testing, not a model result.'
];
await fs.writeFile('artifacts/market-discovery-historical-matches.md',md.join('\n'));
console.log(md.join('\n'));
