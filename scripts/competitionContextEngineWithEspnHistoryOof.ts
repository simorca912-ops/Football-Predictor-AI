import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;homeTeam:string;awayTeam:string;homeTeamId:string;awayTeamId:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number;sourceCohort:string;walkForwardAsOf:boolean;historyCutoffUtc:string};
type Team={mp:number;pts:number;gf:number;ga:number;opponents:string[]};\ntype HistoricalMatch={id:string;date:string;homeId:string;awayId:string;homeGoals:number;awayGoals:number};
type Feature={competitionType:'domestic'|'continental';homePpm:number;awayPpm:number;homeSos:number;awaySos:number;pointsDiff:number;sosDiff:number;homeMatches:number;awayMatches:number};
const INPUT='artifacts/forecast-audit-v2-exploratory-933.json', MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json', HISTORY='artifacts/espn-continental-history-coverage.json', OUTPUT='artifacts/competition-context-espn-history-report.json';
const BUFFER=6*60*60*1000, EPS=1e-12;
function abort(s:string):never{throw new Error('[COMPETITION_CONTEXT_ABORT] '+s)}
function key(comp:string,id:string){return comp+'|'+id}
function get(map:Map<string,Team>,comp:string,id:string){const k=key(comp,id);if(!map.has(k))map.set(k,{mp:0,pts:0,gf:0,ga:0,opponents:[]});return map.get(k)!}
function competitionType(comp:string):'domestic'|'continental'{return /^(uefa|caf|afc|conmebol|concacaf|ofc)\./i.test(comp)?'continental':'domestic'}
function teamPpm(t:Team|undefined){return t&&t.mp?t.pts/t.mp:1}
function teamSos(t:Team|undefined,map:Map<string,Team>,comp:string){if(!t||!t.opponents.length)return 1;return t.opponents.reduce((s,id)=>s+teamPpm(map.get(key(comp,id))),0)/t.opponents.length}
function feature(m:Match,map:Map<string,Team>):Feature{
 const h=map.get(key(m.league,m.homeTeamId)),a=map.get(key(m.league,m.awayTeamId));
 const hp=teamPpm(h),ap=teamPpm(a),hs=teamSos(h,sourceMap,m.league),as=teamSos(a,sourceMap,m.league);
 return {competitionType:competitionType(m.league),homePpm:hp,awayPpm:ap,homeSos:hs,awaySos:as,pointsDiff:hp-ap,sosDiff:hs-as,homeMatches:h?.mp||0,awayMatches:a?.mp||0};
}
function update(m:Match,map:Map<string,Team>){
 const h=get(map,m.league,m.homeTeamId),a=get(map,m.league,m.awayTeamId);
 h.mp++;a.mp++;h.gf+=m.actualHomeGoals;h.ga+=m.actualAwayGoals;a.gf+=m.actualAwayGoals;a.ga+=m.actualHomeGoals;
 if(m.actualHomeGoals>m.actualAwayGoals)h.pts+=3;else if(m.actualHomeGoals<m.actualAwayGoals)a.pts+=3;else{h.pts++;a.pts++}
 h.opponents.push(m.awayTeamId);a.opponents.push(m.homeTeamId);
}
function pmf(l:number,g:number){if(!(l>0)||g<0)return 0;let p=Math.exp(-l);for(let i=1;i<=g;i++)p*=l/i;return p}
function score(m:Match,f:Feature,kp:number,ks:number){
 const exponent=Math.max(-1.2,Math.min(1.2,kp*f.pointsDiff+ks*f.sosDiff)),factor=Math.exp(exponent);
 const lh=m.lambdaHome*factor,la=m.lambdaAway/factor;
 let best=-1,top='';for(let h=0;h<=9;h++)for(let a=0;a<=9;a++){const p=pmf(lh,h)*pmf(la,a);if(p>best){best=p;top=h+'-'+a}}
 const actual=pmf(lh,m.actualHomeGoals)*pmf(la,m.actualAwayGoals);
 return {top,logLoss:-Math.log(Math.max(actual,1e-15)),factor,adjustedLambdaHome:lh,adjustedLambdaAway:la};
}
function fit(rows:{m:Match;f:Feature}[]){
 let best={kp:0,ks:0,ll:Infinity};
 for(let i=-10;i<=10;i++)for(let j=-10;j<=10;j++){
  const kp=i*.05,ks=j*.05;
  const ll=rows.reduce((s,x)=>s+score(x.m,x.f,kp,ks).logLoss,0)/Math.max(1,rows.length);
  if(ll<best.ll)best={kp,ks,ll};
 }
 return best;
}
function summarize(rows:{m:Match;f:Feature}[],kp:number,ks:number){
 let hits=0,ll=0,baseHits=0,baseLl=0,dom=0,con=0,domHits=0,conHits=0;
 for(const x of rows){const z=score(x.m,x.f,kp,ks),b=score(x.m,x.f,0,0),actual=x.m.actualHomeGoals+'-'+x.m.actualAwayGoals;
  if(z.top===actual)hits++;if(b.top===actual)baseHits++;ll+=z.logLoss;baseLl+=b.logLoss;
  if(x.f.competitionType==='domestic'){dom++;if(z.top===actual)domHits++}else{con++;if(z.top===actual)conHits++}
 }
 return {matches:rows.length,top1Hits:hits,top1Rate:+(hits/Math.max(1,rows.length)).toFixed(5),baselineTop1Hits:baseHits,baselineTop1Rate:+(baseHits/Math.max(1,rows.length)).toFixed(5),meanExactScoreLogLoss:+(ll/Math.max(1,rows.length)).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/Math.max(1,rows.length)).toFixed(6),domestic:{matches:dom,hits:domHits},continental:{matches:con,hits:conHits}}
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[],historyReport=JSON.parse(await readFile(HISTORY,'utf8')),continentalArchive=historyReport.matches as HistoricalMatch[],hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||manifest.inputSha256!==hash||hash!=='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44')abort('frozen snapshot hash/count mismatch');\n if(historyReport.competitionSlug!=='uefa.champions'||continentalArchive.length<80)abort('continental historical archive is missing or too small');\n if(new Set(continentalArchive.map(x=>x.id)).size!==continentalArchive.length)abort('duplicate continental archive fixture IDs');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId)),train=ordered.slice(0,594);
 const dates=[...new Set(train.map(x=>x.matchDate))].sort(),warmIdx=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1;
 const remaining=dates.slice(warmIdx),foldDates=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const allOof:{m:Match;f:Feature;fold:number;kp:number;ks:number}[]=[],foldReports:any[]=[];
 for(let fi=0;fi<foldDates.length;fi++){
  const ds=new Set(foldDates[fi]);if(!ds.size)continue;
  const test=train.filter(x=>ds.has(x.matchDate)),first=Math.min(...test.map(x=>Date.parse(x.kickoffUtc)));
  const past=train.filter(x=>!ds.has(x.matchDate)&&Date.parse(x.kickoffUtc)+BUFFER<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('fold has fewer than 100 prior matches');
  // Build strictly pre-match training features, updating the competition table only after each result.
  const map=new Map<string,Team>(),fitRows:{m:Match;f:Feature}[]=[];
  for(const m of past){const f=feature(m,map,continentalArchive);if(m.homeTeamId&&m.awayTeamId)fitRows.push({m,f});update(m,map)}
  const fitted=fit(fitRows);
  // Test fold features use only the eligible past data. No test-fold results enter these features.
  const testMap=new Map<string,Team>();for(const m of past)update(m,testMap);
  const testRows=test.map(m=>({m,f:feature(m,testMap,continentalArchive)}));
  for(const x of testRows)allOof.push({...x,fold:fi+1,kp:fitted.kp,ks:fitted.ks});
  const s=summarize(testRows,fitted.kp,fitted.ks);
  foldReports.push({fold:fi+1,priorMatches:past.length,testMatches:test.length,trainingMatchesWithFeatures:fitRows.length,fit:{kp:fitted.kp,ks:fitted.ks,trainingMeanLogLoss:+fitted.ll.toFixed(6)},test:s,competitionTypes:{domestic:testRows.filter(x=>x.f.competitionType==='domestic').length,continental:testRows.filter(x=>x.f.competitionType==='continental').length}});
 }
 const aggregate=summarize(allOof,0,0);
 let adjustedHits=0,adjustedLl=0,baseHits=0,baseLl=0,coverage={bothTeamsHaveCompetitionHistory:0,homeHistory:0,awayHistory:0,continentalFixtures:0,continentalBothTeamsHistory:0};
 for(const x of allOof){const z=score(x.m,x.f,x.kp,x.ks),b=score(x.m,x.f,0,0),actual=x.m.actualHomeGoals+'-'+x.m.actualAwayGoals;if(z.top===actual)adjustedHits++;if(b.top===actual)baseHits++;adjustedLl+=z.logLoss;baseLl+=b.logLoss;if(x.f.homeMatches)coverage.homeHistory++;if(x.f.awayMatches)coverage.awayHistory++;if(x.f.homeMatches&&x.f.awayMatches)coverage.bothTeamsHaveCompetitionHistory++;if(x.f.competitionType==='continental'){coverage.continentalFixtures++;if(x.f.homeMatches&&x.f.awayMatches)coverage.continentalBothTeamsHistory++}}
 const typeCounts=allOof.reduce((a,x)=>{a[x.f.competitionType]++;return a},{domestic:0,continental:0});
 const report={status:'COMPETITION_CONTEXT_ENGINE_OOF_COMPLETE',snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},continentalHistory:{source:'ESPN public soccer scoreboard archive, queried one calendar day at a time',completedMatches:continentalArchive.length,uniqueTeams:historyReport.uniqueTeams,firstMatch:historyReport.firstMatch?.date,lastMatch:historyReport.lastMatch?.date,archiveCoverageBeforeEachFixture:true,asOfRule:'only archive results with kickoff strictly earlier than the target fixture are used'},engine:{classification:'competition namespace prefix (UEFA/CAF/AFC/CONMEBOL/CONCACAF/OFC) => continental; otherwise domestic',features:['competition-specific points per match from competition start','competition-specific opponent strength measured by mean points-per-match of opponents already faced','strict pre-kickoff history only','separate competition state per team and competition'],adjustment:'exp(k_points * home-away PPM difference + k_opponent * home-away opponent-strength difference), clipped to exp(-1.2)..exp(1.2); coefficients refit on earlier eligible matches per fold; original Poisson lambdas preserved as baseline'},scoredMatches:allOof.length,competitionTypeCounts:typeCounts,featureCoverage:coverage,overall:{baselineTop1Hits:baseHits,baselineTop1Rate:+(baseHits/Math.max(1,allOof.length)).toFixed(5),adjustedTop1Hits:adjustedHits,adjustedTop1Rate:+(adjustedHits/Math.max(1,allOof.length)).toFixed(5),baselineMeanExactScoreLogLoss:+(baseLl/Math.max(1,allOof.length)).toFixed(6),adjustedMeanExactScoreLogLoss:+(adjustedLl/Math.max(1,allOof.length)).toFixed(6)},folds:foldReports,guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,rankingAlgorithmIntroduced:false,continentalAndDomesticHistoriesNeverMixed:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[COMPETITION_CONTEXT_ENGINE]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1});
