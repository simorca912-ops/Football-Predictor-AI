import fs from 'node:fs/promises';

const SITE='https://site.api.espn.com/apis/site/v2/sports/soccer';
const CORE='https://sports.core.api.espn.com/v2/sports/soccer';
const YEARS=[2026,2025,2024,2023];
const MATCHES_PER_LEAGUE=120;
const TARGET_LEAGUES=25;
const CANDIDATES=["afc.asian.cup","afc.champions","afc.cup","afc.w.asian.cup","aff.championship","arg.1","arg.copa","aus.w.1","bra.camp.paulista","bra.copa_do_brazil","caf.champions","caf.confed","caf.nations","caf.nations_qual","caf.w.nations","can.w.nsl","chi.copa_chi","concacaf.central.american.cup","concacaf.gold","concacaf.leagues.cup","concacaf.nations.league","concacaf.w.champions_cup","concacaf.w.gold","conmebol.america","conmebol.america.femenina","conmebol.libertadores","conmebol.sudamericana","eng.league_cup","eng.trophy","eng.w.1","eng.w.fa","eng.w.league_cup","esp.copa_del_rey","esp.w.1","fifa.cwc","fifa.olympics","fifa.shebelieves","fifa.w.olympics","fifa.world","fifa.world.u17","fifa.worldq.uefa","fifa.wwc","fifa.wworld.u17","fifa.wworldq.uefa","fra.coupe_de_france","fra.w.1","ger.dfb_pokal","ita.coppa_italia","ksa.kings.cup","mex.w.1","ned.cup","uefa.champions_qual","uefa.euro","uefa.euro_u21","uefa.euro.u19","uefa.europa_qual","uefa.europa.conf","uefa.europa.conf_qual","uefa.euroq","uefa.nations","uefa.w.nations","uefa.wchampions","uefa.weuro","usa.nwsl","usa.open","usa.usl.1","usa.usl.l1","usa.usl.l1.cup","usa.w.usl.1"];
const EXCLUDED=new Set(["eng.1","eng.2","eng.3","eng.4","esp.1","esp.2","ger.1","ger.2","ita.1","ita.2","fra.1","fra.2","ned.1","por.1","sco.1","usa.1","bra.1","uefa.champions","uefa.europa","ksa.1","nor.1","aut.1","bel.1","den.1","tur.1","mex.1","aus.1","rus.1","gre.1","chn.1","eng.5","sco.2","ned.2","swe.1","arg.2","bra.2","chi.1","uru.1","col.1","per.1","par.1","ecu.1","ven.1","bol.1","jpn.1","hon.1","crc.1","gua.1","slv.1","ind.1","arg.3","bra.3","col.2","eng.fa","ind.2","irl.1","mex.2","mys.1","ned.3","rou.1","rsa.1","sco.3","sco.4","sui.1","tha.1"]);
const LEAGUES=[...new Set(CANDIDATES)].filter(x=>!EXCLUDED.has(x));

async function getJson(url){
 const r=await fetch(url,{headers:{Accept:'application/json','User-Agent':'FootballPredictorAI-FourthConfirmation/1.0'},signal:AbortSignal.timeout(25000)});
 if(!r.ok)throw new Error('HTTP '+r.status+' '+url);
 return r.json();
}
async function mapLimit(items,limit,fn){
 const out=new Array(items.length);let next=0;
 await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{
  while(true){const i=next++;if(i>=items.length)return;try{out[i]=await fn(items[i],i)}catch(e){out[i]={slug:items[i],error:String(e)}}}
 }));
 return out;
}
function score(v){
 if(v===null||v===undefined||String(v).trim()==='')return null;
 const n=Number(String(v).replace(/,/g,'').trim());
 return Number.isInteger(n)&&n>=0?n:null;
}
function periods(c){
 if(!Array.isArray(c?.linescores)||!c.linescores.length)return null;
 return c.linescores.map((line,index)=>{
  const o=typeof line==='object'&&line!==null?line:{value:line};
  return {index,value:score(o.value??o.displayValue??o.score),
   period:o.period??o.periodNumber??null,displayValue:o.displayValue??null,name:o.name??o.abbreviation??null};
 });
}
function bySide(xs,side){return xs.find(x=>x.homeAway===side)}
async function discoverLeague(slug){
 let name=slug;try{name=(await getJson(CORE+'/leagues/'+slug)).name??slug}catch{}
 const ids=new Map(),errors=[];
 for(const year of YEARS){
  if(ids.size>=MATCHES_PER_LEAGUE)break;
  try{
   const board=await getJson(SITE+'/'+slug+'/scoreboard?limit=1000&dates='+year);
   for(const e of board.events??[]){
    const complete=e?.competitions?.[0]?.status?.type?.completed??e?.status?.type?.completed;
    if(complete&&e.id)ids.set(String(e.id),e);
   }
  }catch(e){errors.push({year,error:String(e)})}
 }
 const events=[...ids.values()].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,MATCHES_PER_LEAGUE);
 return {slug,name,events,discovered:ids.size,errors};
}
async function main(){
 const discovered=await mapLimit(LEAGUES,5,discoverLeague);
 const eligible=discovered.filter(x=>Array.isArray(x.events)&&x.events.length>=40).sort((a,b)=>b.events.length-a.events.length||a.slug.localeCompare(b.slug));
 const selectedLeagues=eligible.slice(0,TARGET_LEAGUES);
 const tasks=selectedLeagues.flatMap(league=>league.events.map(event=>({league,event})));
 const rows=await mapLimit(tasks,12,async({league,event})=>{
  try{
   const summary=await getJson(SITE+'/'+league.slug+'/summary?event='+event.id);
   const ec=event?.competitions?.[0]?.competitors??[];
   const sc=summary?.header?.competitions?.[0]?.competitors??[];
   const h=bySide(sc,'home')??bySide(ec,'home'),a=bySide(sc,'away')??bySide(ec,'away');
   const homeFT=score(h?.score??bySide(ec,'home')?.score),awayFT=score(a?.score??bySide(ec,'away')?.score);
   const hp=periods(h)??periods(bySide(ec,'home')),ap=periods(a)??periods(bySide(ec,'away'));
   const validTwoPeriods=homeFT!==null&&awayFT!==null&&hp?.length===2&&ap?.length===2&&
    hp.every(x=>x.value!==null)&&ap.every(x=>x.value!==null)&&
    hp.reduce((s,x)=>s+x.value,0)===homeFT&&ap.reduce((s,x)=>s+x.value,0)===awayFT;
   return {league:league.slug,leagueName:league.name,eventId:String(event.id),date:event.date,
    match:event.name??event.shortName??String(event.id),homeTeamId:String(h?.id??''),awayTeamId:String(a?.id??''),
    homeTeam:h?.team?.displayName??h?.team?.name??null,awayTeam:a?.team?.displayName??a?.team?.name??null,
    homeFT,awayFT,homePeriods:hp,awayPeriods:ap,validTwoPeriods,
    neutralSite:event?.competitions?.[0]?.neutralSite??null};
  }catch(e){return {league:league.slug,eventId:String(event.id),error:String(e)}}
 });
 const good=rows.filter(x=>!x.error&&x.homeFT!==null&&x.awayFT!==null&&x.homeTeamId&&x.awayTeamId);
 const byLeague=selectedLeagues.map(l=>{
  const ms=good.filter(x=>x.league===l.slug);
  return {league:l.slug,name:l.name,discovered:l.discovered,selected:l.events.length,
   validFullTime:ms.length,validTwoPeriods:ms.filter(x=>x.validTwoPeriods).length,
   twoPeriodCoveragePct:ms.length?Number((ms.filter(x=>x.validTwoPeriods).length/ms.length*100).toFixed(1)):null,
   scoreboardErrors:l.errors.length,summaryFailures:rows.filter(x=>x.league===l.slug&&x.error).length};
 });
 const report={generatedAt:new Date().toISOString(),source:'ESPN public soccer API only',
  independentFromAllPriorCohorts:true,
  cohortSelection:'Top 25 previously unused ESPN competitions excluding all prior cohorts with >=40 discovered completed fixtures; selected only by completed-fixture availability, before market outcomes are evaluated.',
  preregisteredPrimaryMarket:'Home Team Over 1.5 goals',legacyControl:'Full-time Home Win',
  noOddsOrBookmakerInputs:true,targetPerLeague:MATCHES_PER_LEAGUE,candidateCompetitionCount:LEAGUES.length,
  selectedCompetitionCount:selectedLeagues.length,calendarYears:YEARS,
  totals:{discoveredEvents:discovered.reduce((s,x)=>s+(x.discovered??0),0),selectedEvents:tasks.length,
   validFullTimeMatches:good.length,validTwoPeriodMatches:good.filter(x=>x.validTwoPeriods).length,
   summaryFailures:rows.filter(x=>x.error).length},
  candidateAudit:discovered.map(x=>({slug:x.slug,name:x.name??x.slug,discovered:x.discovered??0,
   selected:x.events?.length??0,scoreboardErrors:x.errors?.length??1})),
  leagues:byLeague,matches:good.sort((a,b)=>new Date(a.date)-new Date(b.date))
 };
 await fs.mkdir('artifacts',{recursive:true});
 await fs.writeFile('artifacts/market-discovery-fourth-confirmation-matches.json',JSON.stringify(report,null,2));
 const md=['# Fourth Independent Competition Cohort','',
  'Generated: '+report.generatedAt,'Source: ESPN public soccer API only. No odds/bookmaker inputs.',
  'Selection rule: 25 competitions unused by all three prior cohorts with the most completed-fixture availability, minimum 40 discovered fixtures; no market outcomes used for selection.',
  'Pre-registered primary market: Home Team Over 1.5 goals. Legacy control: Full-time Home Win.','',
  '| Competition | Selected | Full-time complete | Valid two-period | Errors |',
  '|---|---:|---:|---:|---:|',
  ...byLeague.map(x=>'| '+x.name+' ('+x.league+') | '+x.selected+' | '+x.validFullTime+' | '+x.validTwoPeriods+' ('+(x.twoPeriodCoveragePct??'n/a')+'%) | '+(x.scoreboardErrors+x.summaryFailures)+' |'),
  '','## Totals','',JSON.stringify(report.totals,null,2),'',
  'If fewer than 1,000 matches qualify for the primary-market evaluation, the replication is inconclusive and no market will be promoted.',
  'Missing outcomes remain missing, never zero-filled.'];
 await fs.writeFile('artifacts/market-discovery-fourth-confirmation-matches.md',md.join('\n'));
 console.log(md.join('\n'));
}
main().catch(e=>{console.error(e);process.exitCode=1});
