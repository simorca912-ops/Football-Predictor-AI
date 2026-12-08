import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match = { fixtureId:string; matchDate:string; kickoffUtc:string; league:string; homeTeam:string; awayTeam:string; homeTeamId:string; awayTeamId:string; lambdaHome:number; lambdaAway:number; actualHomeGoals:number; actualAwayGoals:number; sourceCohort:string; walkForwardAsOf:boolean; historyCutoffUtc:string };
type Team = { mp:number; pts:number; gf:number; ga:number; opponents:string[] };
type HistoricalMatch = { id:string; date:string; homeId:string; awayId:string; homeGoals:number; awayGoals:number };
type Feature = { competitionType:'domestic'|'continental'; homePpm:number; awayPpm:number; homeSos:number; awaySos:number; pointsDiff:number; sosDiff:number; homeMatches:number; awayMatches:number };

const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const HISTORY='artifacts/espn-continental-history-coverage.json';
const OUTPUT='artifacts/competition-context-espn-history-report.json';
const BUFFER=6*60*60*1000;

function abort(s:string):never { throw new Error('[COMPETITION_CONTEXT_ESPN_ABORT] '+s); }
function key(comp:string,id:string){ return comp+'|'+id; }
function get(map:Map<string,Team>,comp:string,id:string){
 const k=key(comp,id);
 if(!map.has(k)) map.set(k,{mp:0,pts:0,gf:0,ga:0,opponents:[]});
 return map.get(k)!;
}
function competitionType(comp:string):'domestic'|'continental' {
 return /^(uefa|caf|afc|conmebol|concacaf|ofc)\./i.test(comp)?'continental':'domestic';
}
function teamPpm(t:Team|undefined){ return t&&t.mp?t.pts/t.mp:1; }
function teamSos(t:Team|undefined,map:Map<string,Team>,comp:string){
 if(!t||!t.opponents.length) return 1;
 return t.opponents.reduce((s,id)=>s+teamPpm(map.get(key(comp,id))),0)/t.opponents.length;
}
function updateResult(comp:string,homeId:string,awayId:string,homeGoals:number,awayGoals:number,map:Map<string,Team>){
 const h=get(map,comp,homeId),a=get(map,comp,awayId);
 h.mp++; a.mp++; h.gf+=homeGoals; h.ga+=awayGoals; a.gf+=awayGoals; a.ga+=homeGoals;
 if(homeGoals>awayGoals) h.pts+=3;
 else if(homeGoals<awayGoals) a.pts+=3;
 else { h.pts++; a.pts++; }
 h.opponents.push(awayId); a.opponents.push(homeId);
}
function update(m:Match,map:Map<string,Team>){
 updateResult(m.league,m.homeTeamId,m.awayTeamId,m.actualHomeGoals,m.actualAwayGoals,map);
}
function feature(m:Match,map:Map<string,Team>,archive:HistoricalMatch[]):Feature{
 let sourceMap=map;
 if(competitionType(m.league)==='continental'){
  sourceMap=new Map<string,Team>();
  const cutoff=Date.parse(m.kickoffUtc);
  for(const r of archive){
   if(Date.parse(r.date)<cutoff) updateResult(m.league,r.homeId,r.awayId,r.homeGoals,r.awayGoals,sourceMap);
  }
 }
 const h=sourceMap.get(key(m.league,m.homeTeamId)),a=sourceMap.get(key(m.league,m.awayTeamId));
 const hp=teamPpm(h),ap=teamPpm(a),hs=teamSos(h,sourceMap,m.league),as=teamSos(a,sourceMap,m.league);
 return {competitionType:competitionType(m.league),homePpm:hp,awayPpm:ap,homeSos:hs,awaySos:as,pointsDiff:hp-ap,sosDiff:hs-as,homeMatches:h?.mp||0,awayMatches:a?.mp||0};
}
function pmf(l:number,g:number){ if(!(l>0)||g<0)return 0; let p=Math.exp(-l); for(let i=1;i<=g;i++)p*=l/i; return p; }
function score(m:Match,f:Feature,kp:number,ks:number){
 const exponent=Math.max(-1.2,Math.min(1.2,kp*f.pointsDiff+ks*f.sosDiff)),factor=Math.exp(exponent);
 const lh=m.lambdaHome*factor,la=m.lambdaAway/factor;
 let best=-1,top='';
 for(let h=0;h<=9;h++) for(let a=0;a<=9;a++){ const p=pmf(lh,h)*pmf(la,a); if(p>best){best=p;top=h+'-'+a;} }
 const actual=pmf(lh,m.actualHomeGoals)*pmf(la,m.actualAwayGoals);
 return {top,logLoss:-Math.log(Math.max(actual,1e-15))};
}
function fit(rows:{m:Match;f:Feature}[]){
 let best={kp:0,ks:0,ll:Infinity};
 for(let i=-10;i<=10;i++) for(let j=-10;j<=10;j++){
  const kp=i*.05,ks=j*.05;
  const ll=rows.reduce((s,x)=>s+score(x.m,x.f,kp,ks).logLoss,0)/Math.max(1,rows.length);
  if(ll<best.ll) best={kp,ks,ll};
 }
 return best;
}
function summarize(rows:{m:Match;f:Feature}[],kp:number,ks:number){
 let hits=0,ll=0,baseHits=0,baseLl=0,dom=0,con=0,domHits=0,conHits=0,domBaseHits=0,conBaseHits=0,domLl=0,conLl=0,domBaseLl=0,conBaseLl=0;
 for(const x of rows){
  const z=score(x.m,x.f,kp,ks),b=score(x.m,x.f,0,0),actual=x.m.actualHomeGoals+'-'+x.m.actualAwayGoals;
  if(z.top===actual)hits++; if(b.top===actual)baseHits++; ll+=z.logLoss; baseLl+=b.logLoss;
  if(x.f.competitionType==='domestic'){dom++;if(z.top===actual)domHits++;if(b.top===actual)domBaseHits++;domLl+=z.logLoss;domBaseLl+=b.logLoss;}
  else {con++;if(z.top===actual)conHits++;if(b.top===actual)conBaseHits++;conLl+=z.logLoss;conBaseLl+=b.logLoss;}
 }
 return {matches:rows.length,top1Hits:hits,top1Rate:+(hits/Math.max(1,rows.length)).toFixed(5),baselineTop1Hits:baseHits,baselineTop1Rate:+(baseHits/Math.max(1,rows.length)).toFixed(5),meanExactScoreLogLoss:+(ll/Math.max(1,rows.length)).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/Math.max(1,rows.length)).toFixed(6),domestic:{matches:dom,adjustedHits:domHits,baselineHits:domBaseHits,adjustedMeanLogLoss:+(domLl/Math.max(1,dom)).toFixed(6),baselineMeanLogLoss:+(domBaseLl/Math.max(1,dom)).toFixed(6)},continental:{matches:con,adjustedHits:conHits,baselineHits:conBaseHits,adjustedMeanLogLoss:+(conLl/Math.max(1,con)).toFixed(6),baselineMeanLogLoss:+(conBaseLl/Math.max(1,con)).toFixed(6)}};
}
async function main(){
 const raw=await readFile(INPUT,'utf8');
 const manifest=JSON.parse(await readFile(MANIFEST,'utf8'));
 const all=JSON.parse(raw) as Match[];
 const historyReport=JSON.parse(await readFile(HISTORY,'utf8'));
 const archive=historyReport.matches as HistoricalMatch[];
 const hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==hash||hash!=='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44') abort('frozen snapshot hash/count mismatch');
 if(historyReport.competitionSlug!=='uefa.champions'||archive.length<80) abort('continental historical archive is missing or too small');
 if(new Set(archive.map(x=>x.id)).size!==archive.length) abort('duplicate continental archive fixture IDs');
 const archiveById=new Map(archive.map(x=>[x.id,x]));
 const snapshotContinental=all.filter(x=>competitionType(x.league)==='continental');
 const joined=snapshotContinental.filter(m=>{
  const id=m.fixtureId.split(':').at(-1)??'';
  const r=archiveById.get(id);
  return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;
 });
 if(joined.length!==snapshotContinental.length) abort('snapshot continental fixtures failed exact ESPN event/team/date join');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=ordered.slice(0,594);
 const dates=[...new Set(train.map(x=>x.matchDate))].sort();
 const warmIdx=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1;
 const remaining=dates.slice(warmIdx);
 const foldDates=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const allOof:{m:Match;f:Feature;fold:number;kp:number;ks:number}[]=[];
 const foldReports:any[]=[];
 for(let fi=0;fi<foldDates.length;fi++){
  const ds=new Set(foldDates[fi]); if(!ds.size)continue;
  const test=train.filter(x=>ds.has(x.matchDate));
  const first=Math.min(...test.map(x=>Date.parse(x.kickoffUtc)));
  const past=train.filter(x=>!ds.has(x.matchDate)&&Date.parse(x.kickoffUtc)+BUFFER<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('fold has fewer than 100 prior matches');
  const map=new Map<string,Team>(),fitRows:{m:Match;f:Feature}[]=[];
  for(const m of past){ const f=feature(m,map,archive); fitRows.push({m,f}); update(m,map); }
  const fitted=fit(fitRows);
  const testMap=new Map<string,Team>(); for(const m of past)update(m,testMap);
  const testRows=test.map(m=>({m,f:feature(m,testMap,archive)}));
  for(const x of testRows)allOof.push({...x,fold:fi+1,kp:fitted.kp,ks:fitted.ks});
  foldReports.push({fold:fi+1,priorMatches:past.length,testMatches:test.length,fit:{kp:fitted.kp,ks:fitted.ks,trainingMeanLogLoss:+fitted.ll.toFixed(6)},test:summarize(testRows,fitted.kp,fitted.ks),continentalFixtures:testRows.filter(x=>x.f.competitionType==='continental').length});
 }
 let adjustedHits=0,adjustedLl=0,baseHits=0,baseLl=0;
 const coverage={homeHistory:0,awayHistory:0,bothTeamsHaveCompetitionHistory:0,continentalFixtures:0,continentalBothTeamsHistory:0};
 for(const x of allOof){
  const z=score(x.m,x.f,x.kp,x.ks),b=score(x.m,x.f,0,0),actual=x.m.actualHomeGoals+'-'+x.m.actualAwayGoals;
  if(z.top===actual)adjustedHits++; if(b.top===actual)baseHits++; adjustedLl+=z.logLoss; baseLl+=b.logLoss;
  if(x.f.homeMatches)coverage.homeHistory++; if(x.f.awayMatches)coverage.awayHistory++;
  if(x.f.homeMatches&&x.f.awayMatches)coverage.bothTeamsHaveCompetitionHistory++;
  if(x.f.competitionType==='continental'){coverage.continentalFixtures++;if(x.f.homeMatches&&x.f.awayMatches)coverage.continentalBothTeamsHistory++;}
 }
 const typeCounts=allOof.reduce((a,x)=>{a[x.f.competitionType]++;return a;},{domestic:0,continental:0});
 const report={
  status:'COMPETITION_CONTEXT_ENGINE_ESPN_HISTORY_OOF_COMPLETE',
  snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},
  continentalHistory:{source:'ESPN public soccer scoreboard archive, queried one calendar day at a time',completedMatches:archive.length,uniqueTeams:historyReport.uniqueTeams,firstMatch:historyReport.firstMatch?.date,lastMatch:historyReport.lastMatch?.date,snapshotFixtureJoin:{snapshotContinentalFixtures:snapshotContinental.length,exactIdTeamAndDateMatches:joined.length},asOfRule:'only results with kickoff strictly earlier than the target fixture are used'},
  engine:{features:['competition-specific points per match from competition start','opponent strength as mean PPM of prior opponents','strict pre-kickoff history','separate domestic and continental histories'],coefficientFit:'each fold fitted only on earlier eligible training matches',adjustment:'exp(k_points*PPM_difference + k_opponent*opponent_strength_difference), clipped to exp(-1.2)..exp(1.2)',originalPoissonLambdasPreserved:true},
  scoredMatches:allOof.length,competitionTypeCounts:typeCounts,featureCoverage:coverage,
  overall:{baselineTop1Hits:baseHits,baselineTop1Rate:+(baseHits/Math.max(1,allOof.length)).toFixed(5),adjustedTop1Hits:adjustedHits,adjustedTop1Rate:+(adjustedHits/Math.max(1,allOof.length)).toFixed(5),baselineMeanExactScoreLogLoss:+(baseLl/Math.max(1,allOof.length)).toFixed(6),adjustedMeanExactScoreLogLoss:+(adjustedLl/Math.max(1,allOof.length)).toFixed(6)},
  folds:foldReports,
  guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,rankingAlgorithmIntroduced:false,domesticAndContinentalHistoriesNeverMixed:true}
 };
 await mkdir('artifacts',{recursive:true});
 await writeFile(OUTPUT,JSON.stringify(report,null,2));
 console.log('[COMPETITION_CONTEXT_ESPN_HISTORY]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
