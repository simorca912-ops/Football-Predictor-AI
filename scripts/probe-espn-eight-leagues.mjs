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
const day = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()));
const addDays = (d,n) => { const x=new Date(d); x.setUTCDate(x.getUTCDate()+n); return x; };
const key = d => d.toISOString().slice(0,10).replaceAll("-","");
const base = "https://site.api.espn.com/apis/site/v2/sports/soccer";
const seasonWindows = {
  current: { start:"20260701", end:"20270630", years:["2026","2027"] },
  previous: { start:"20250701", end:"20260630", years:["2025","2026"] },
};
async function request(slug, dates) {
  const url = `${base}/${encodeURIComponent(slug)}/scoreboard?dates=${dates}&limit=1000`;
  try {
    const res=await fetch(url,{headers:{Accept:"application/json","User-Agent":"FootballPredictorAI-ESPN-Coverage-Probe/1.0"},signal:AbortSignal.timeout(20000)});
    const raw=await res.text(); let data=null; try{data=JSON.parse(raw)}catch{}
    return {status:res.status,events:Array.isArray(data?.events)?data.events:[],error:data?.error?.message||data?.message||(!data?raw.slice(0,120):null),url,total:data?.count??data?.pageCount??null};
  } catch(e) { return {status:"NETWORK_ERROR",events:[],error:String(e),url}; }
}
const catalogUrl="https://sports.core.api.espn.com/v2/sports/soccer/leagues?limit=1000&page=1";
let catalog={status:"NETWORK_ERROR",count:null,items:[],error:null};
try {
 const response=await fetch(catalogUrl,{headers:{Accept:"application/json","User-Agent":"FootballPredictorAI-ESPN-Coverage-Probe/1.0"},signal:AbortSignal.timeout(20000)});
 const raw=await response.text(); let data=null; try{data=JSON.parse(raw)}catch{}
 const refs=Array.isArray(data?.items)?data.items.map(x=>x?.$ref||""):[];
 catalog={status:response.status,count:data?.count??null,itemCount:refs.length,slugs:refs.map(x=>x.match(/\\/leagues\\/([^/?]+)/)?.[1]).filter(Boolean),error:data?.error?.message||data?.message||null};
} catch(e) { catalog.error=String(e); }
const jobs=[];
for(const league of leagues){
  for(let i=0;i<14;i++) jobs.push({league,kind:"future",dates:key(addDays(day,i))});
  for(const year of ["2025","2026","2027"]) jobs.push({league,kind:"year",dates:year});
}
const results=new Map();
let cursor=0;
await Promise.all(Array.from({length:10},async()=>{
  while(cursor<jobs.length){
    const job=jobs[cursor++];
    const result=await request(job.league.slug,job.dates);
    const k=job.league.slug+"|"+job.kind;
    if(!results.has(k)) results.set(k,[]);
    results.get(k).push({...result,dates:job.dates});
  }
}));
function dedupe(events){const m=new Map();for(const e of events)m.set(String(e.id||e.uid||e.date+e.name),e);return [...m.values()];}
function completed(e){const t=e?.status?.type;return t?.completed===true||t?.name==="STATUS_FINAL"||t?.name==="STATUS_FULL_TIME"||t?.state==="post";}
function teamIds(e){return(e?.competitions?.[0]?.competitors||[]).map(c=>c?.team?.id||c?.id).filter(Boolean).map(String);}
function teamNames(e){return(e?.competitions?.[0]?.competitors||[]).map(c=>c?.team?.displayName||c?.team?.name||c?.id||"unknown");}
function within(e,w){const d=String(e.date||"").slice(0,10).replaceAll("-","");return d>=w.start&&d<=w.end;}
function statusOf(xs){if(!xs.length)return"N/A";const bad=xs.filter(x=>x.status!==200);return bad.length===0?"200":bad.length===xs.length?String(bad[0].status):"PARTIAL";}
const rows=leagues.map(league=>{
 const fut=results.get(league.slug+"|future")||[];
 const currentYears=results.get(league.slug+"|year")||[];
 const allYearEvents=dedupe(currentYears.flatMap(x=>x.events));
 const futureEvents=dedupe(fut.flatMap(x=>x.events)).filter(e=>within(e,{start:key(day),end:key(addDays(day,13))})&&!completed(e));
 const current=allYearEvents.filter(e=>within(e,seasonWindows.current));
 const previous=allYearEvents.filter(e=>within(e,seasonWindows.previous));
 // Year requests are shared for adjacent seasons; count each match only in the matching date window.
 const curDone=current.filter(completed), prevDone=previous.filter(completed);
 const teamCounts=new Map();
 for(const e of [...current,...futureEvents])for(const id of teamIds(e))if(!teamCounts.has(id))teamCounts.set(id,0);
 for(const e of curDone)for(const id of teamIds(e))teamCounts.set(id,(teamCounts.get(id)||0)+1);
 const min=teamCounts.size?Math.min(...teamCounts.values()):null;
 const yearStatus=currentYears;
 return {
  league:league.name,slug:league.slug,
  http:{
   next14d:statusOf(fut),
   currentSeason:statusOf(yearStatus.filter(x=>["2026","2027"].includes(x.dates))),
   previousSeason:statusOf(yearStatus.filter(x=>["2025","2026"].includes(x.dates))),
  },
  upcoming14d:futureEvents.length,
  completedCurrentSeason:curDone.length,
  completedPreviousSeason:prevDone.length,
  minPriorMatchesAnyTeamCurrentSeason:min,
  teamsAtMinimum:min===null?[]:[...teamCounts.entries()].filter(([,n])=>n===min).map(([id])=>id),
  evidence:{
   futureSample:futureEvents.slice(0,5).map(e=>({date:e.date,name:e.name,teams:teamNames(e)})),
   currentSample:curDone.slice(-4).map(e=>({date:e.date,name:e.name,teams:teamNames(e),status:e.status?.type?.name})),
   previousSample:prevDone.slice(-4).map(e=>({date:e.date,name:e.name,teams:teamNames(e),status:e.status?.type?.name})),
   yearRequests:yearStatus.map(x=>({dates:x.dates,status:x.status,eventCount:x.events.length,error:x.error})),
  }
 };
});
const report={catalog:{status:catalog.status,count:catalog.count,itemCount:catalog.itemCount,targets:Object.fromEntries(leagues.map(l=>[l.slug,catalog.slugs?.includes(l.slug)??false])),error:catalog.error},generatedAt:now.toISOString(),futureWindowUTC:{from:key(day),through:key(addDays(day,13))},seasonWindows,method:"Upcoming fixtures queried one date at a time. Historical scoreboards queried by calendar year (2025, 2026, 2027), then events filtered to the July-June season windows.",completedDefinition:"ESPN status.type.completed=true, STATUS_FINAL, STATUS_FULL_TIME, or state=post.",rows};
console.log("ESPN_EIGHT_LEAGUES_REPORT_BEGIN");
console.log(JSON.stringify(report,null,2));
console.log("ESPN_EIGHT_LEAGUES_REPORT_END");
const summary=[
"# ESPN coverage probe",
`Upcoming window UTC: ${report.futureWindowUTC.from} to ${report.futureWindowUTC.through}`,"",
"| League | HTTP next14d/current/previous | Upcoming 14d | Completed current | Completed previous | Min prior matches/team |",
"|---|---:|---:|---:|---:|---:|",
...rows.map(r=>`| ${r.league} (${r.slug}) | ${r.http.next14d}/${r.http.currentSeason}/${r.http.previousSeason} | ${r.upcoming14d} | ${r.completedCurrentSeason} | ${r.completedPreviousSeason} | ${r.minPriorMatchesAnyTeamCurrentSeason??"N/A"} |`),
"",
"Per-year ESPN HTTP status and sample events are available in the job logs."
].join("\n");
if(process.env.GITHUB_STEP_SUMMARY){const fs=await import("node:fs/promises");await fs.appendFile(process.env.GITHUB_STEP_SUMMARY,summary+"\n");}
