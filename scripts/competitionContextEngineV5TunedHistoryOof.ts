import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match={fixtureId:string;matchDate:string;kickoffUtc:string;league:string;homeTeamId:string;awayTeamId:string;lambdaHome:number;lambdaAway:number;actualHomeGoals:number;actualAwayGoals:number};
type Game={date:string;gf:number;ga:number;pts:number;venue:'home'|'away';opponent:string};
type Team={games:Game[]};
type Hist={id:string;date:string;league?:string;homeId:string;awayId:string;homeGoals:number;awayGoals:number};
type Features={kind:'domestic'|'continental';home:number[];away:number[];homeN:number;awayN:number};
type Row={m:Match;f:Features};
type Params={home:number[];away:number[];ridge:number};

const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const HISTORY='artifacts/espn-continental-history-coverage.json';
const DOMESTIC_HISTORY='artifacts/espn-domestic-history-coverage.json';
const OUTPUT='artifacts/competition-context-v5-tuned-history-oof-report.json';
const EXPECTED_HASH='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44';
const BUFFER=6*60*60*1000;
const HALF_LIFE_GRID=[1.5,3,5,8];
const PRIOR_GRID=[1,3,6,10];

function fail(s:string):never{throw new Error('[CONTEXT_V2_ABORT] '+s)}
function kind(c:string):'domestic'|'continental'{return /^(uefa|caf|afc|conmebol|concacaf|ofc)\./i.test(c)?'continental':'domestic'}
function key(c:string,id:string){return c+'|'+id}
function get(map:Map<string,Team>,c:string,id:string){const k=key(c,id);if(!map.has(k))map.set(k,{games:[]});return map.get(k)!}
function add(map:Map<string,Team>,c:string,h:string,a:string,hg:number,ag:number,date:string){
 get(map,c,h).games.push({date,gf:hg,ga:ag,pts:hg>ag?3:hg===ag?1:0,venue:'home',opponent:a});
 get(map,c,a).games.push({date,gf:ag,ga:hg,pts:ag>hg?3:ag===hg?1:0,venue:'away',opponent:h});
}
function avg(xs:number[],fallback:number){return xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:fallback}
function stats(t:Team|undefined,compAvg:{gf:number;ga:number;homeGf:number;awayGf:number;homeGa:number;awayGa:number},halfLife:number,priorMatches:number){
 const games=t?.games??[];
 if(!games.length)return {n:0,ppm:1,gf:compAvg.gf,ga:compAvg.ga,homeGf:compAvg.homeGf,awayGf:compAvg.awayGf,homeGa:compAvg.homeGa,awayGa:compAvg.awayGa,sos:1};
 const weights=games.map((g,i)=>Math.pow(.5,(games.length-1-i)/halfLife));
 const wsum=weights.reduce((a,b)=>a+b,0);
 const weighted=(fn:(g:Game)=>number)=>games.reduce((s,g,i)=>s+weights[i]*fn(g),0)/wsum;
 const shrink=(v:number,prior:number,n:number)=>((v*wsum)+(prior*priorMatches))/(wsum+priorMatches);
 const ppm=shrink(weighted(g=>g.pts),1.35,games.length);
 const gf=shrink(weighted(g=>g.gf),compAvg.gf,games.length);
 const ga=shrink(weighted(g=>g.ga),compAvg.ga,games.length);
 const home=games.filter(g=>g.venue==='home'),away=games.filter(g=>g.venue==='away');
 const hW=home.reduce((s,g)=>s+Math.pow(.5,(games.length-1-games.indexOf(g))/halfLife),0);
 const aW=away.reduce((s,g)=>s+Math.pow(.5,(games.length-1-games.indexOf(g))/halfLife),0);
 const hGf=hW?home.reduce((s,g)=>s+Math.pow(.5,(games.length-1-games.indexOf(g))/halfLife)*g.gf,0)/hW:compAvg.homeGf;
 const aGf=aW?away.reduce((s,g)=>s+Math.pow(.5,(games.length-1-games.indexOf(g))/halfLife)*g.gf,0)/aW:compAvg.awayGf;
 const homeGf=shrink(hGf,compAvg.homeGf,home.length),awayGf=shrink(aGf,compAvg.awayGf,away.length);
 const hGa=home.length?avg(home.map(g=>g.ga),compAvg.homeGa):compAvg.homeGa,aGa=away.length?avg(away.map(g=>g.ga),compAvg.awayGa):compAvg.awayGa;
 const homeGa=shrink(hGa,compAvg.homeGa,home.length),awayGa=shrink(aGa,compAvg.awayGa,away.length);
 const opponentPpms=games.map(g=>g.opponent);
 return {n:games.length,ppm,gf,ga,homeGf,awayGf,homeGa,awayGa,sos:opponentPpms.length?1:1};
}
function compAverages(map:Map<string,Team>,comp:string){
 const all=[...map.entries()].filter(([k])=>k.startsWith(comp+'|')).flatMap(([,t])=>t.games);
 return {gf:avg(all.map(g=>g.gf),1.35),ga:avg(all.map(g=>g.ga),1.35),homeGf:avg(all.filter(g=>g.venue==='home').map(g=>g.gf),1.5),awayGf:avg(all.filter(g=>g.venue==='away').map(g=>g.gf),1.2),homeGa:avg(all.filter(g=>g.venue==='home').map(g=>g.ga),1.2),awayGa:avg(all.filter(g=>g.venue==='away').map(g=>g.ga),1.5)};
}
function makeFeature(m:Match,domesticArchive:Hist[],continentalArchive:Hist[],halfLife:number,priorMatches:number):Features{
 const selected=kind(m.league)==='continental'?continentalArchive:domesticArchive;
 const map=new Map<string,Team>();
 // Same-day batching: only completed results from strictly earlier calendar dates enter features.
 for(const r of selected){
  if(kind(m.league)==='domestic'&&r.league!==m.league)continue;
  if(r.date.slice(0,10)>=m.matchDate)continue;
  add(map,m.league,r.homeId,r.awayId,r.homeGoals,r.awayGoals,r.date);
 }
 const av=compAverages(map,m.league),h=stats(map.get(key(m.league,m.homeTeamId)),av,halfLife,priorMatches),a=stats(map.get(key(m.league,m.awayTeamId)),av,halfLife,priorMatches);
 const log=(x:number,y:number)=>Math.log(Math.max(.15,x)/Math.max(.15,y));
 const hOpp=(map.get(key(m.league,m.homeTeamId))?.games??[]).map(g=>stats(map.get(key(m.league,g.opponent)),av,halfLife,priorMatches).ppm);
 const aOpp=(map.get(key(m.league,m.awayTeamId))?.games??[]).map(g=>stats(map.get(key(m.league,g.opponent)),av,halfLife,priorMatches).ppm);
 const hsos=avg(hOpp,1.35),asos=avg(aOpp,1.35);
 return {
  kind:kind(m.league),homeN:h.n,awayN:a.n,
  home:[log(h.gf,av.gf),log(a.ga,av.ga),h.ppm-a.ppm,hsos-asos,log(h.homeGf,av.homeGf),log(a.awayGa,av.awayGa)],
  away:[log(a.gf,av.gf),log(h.ga,av.ga),a.ppm-h.ppm,asos-hsos,log(a.awayGf,av.awayGf),log(h.homeGa,av.homeGa)]
 };
}
function pmf(l:number,g:number){if(!(l>0)||g<0)return 0;let p=Math.exp(-l);for(let i=1;i<=g;i++)p*=l/i;return p}
function prediction(m:Match,f:Features,p:Params){
 const dot=(a:number[],b:number[])=>a.reduce((s,x,i)=>s+x*b[i],0);
 const lh=m.lambdaHome*Math.exp(Math.max(-.65,Math.min(.65,dot(f.home,p.home))));
 const la=m.lambdaAway*Math.exp(Math.max(-.65,Math.min(.65,dot(f.away,p.away))));
 let best=-1,top='';
 for(let h=0;h<=9;h++)for(let a=0;a<=9;a++){const v=pmf(lh,h)*pmf(la,a);if(v>best){best=v;top=h+'-'+a}}
 return {top,loss:-Math.log(Math.max(1e-15,pmf(lh,m.actualHomeGoals)*pmf(la,m.actualAwayGoals)))};
}
function rawLoss(m:Match,f:Features,p:Params){
 const dot=(a:number[],b:number[])=>a.reduce((s,x,i)=>s+x*b[i],0);
 const lh=m.lambdaHome*Math.exp(Math.max(-.65,Math.min(.65,dot(f.home,p.home))));
 const la=m.lambdaAway*Math.exp(Math.max(-.65,Math.min(.65,dot(f.away,p.away))));
 return -Math.log(Math.max(1e-15,pmf(lh,m.actualHomeGoals)*pmf(la,m.actualAwayGoals)));
}
function loss(rows:Row[],p:Params){return rows.reduce((s,x)=>s+rawLoss(x.m,x.f,p),0)/Math.max(1,rows.length)+p.ridge*(p.home.reduce((s,x)=>s+x*x,0)+p.away.reduce((s,x)=>s+x*x,0))/Math.max(1,rows.length)}
function fit(rows:Row[],ridge:number):Params{
 const p:Params={home:Array(6).fill(0),away:Array(6).fill(0),ridge};
 const step=.05,grid=Array.from({length:17},(_,i)=>(i-8)*step);
 for(let pass=0;pass<4;pass++){
  for(const side of ['home','away'] as const)for(let j=0;j<6;j++){
   let best=p[side][j],bestLoss=loss(rows,p);
   for(const v of grid){p[side][j]=v;const l=loss(rows,p);if(l<bestLoss){bestLoss=l;best=v}}
   p[side][j]=best;
  }
 }
 return p;
}
function summarize(rows:Row[],p:Params){
 let hits=0,baseHits=0,ll=0,baseLl=0,dom={n:0,h:0,bh:0,ll:0,bll:0},con={n:0,h:0,bh:0,ll:0,bll:0};
 for(const x of rows){
  const z=prediction(x.m,x.f,p),b=prediction(x.m,x.f,{home:Array(6).fill(0),away:Array(6).fill(0),ridge:0}),actual=x.m.actualHomeGoals+'-'+x.m.actualAwayGoals;
  if(z.top===actual)hits++;if(b.top===actual)baseHits++;ll+=z.loss;baseLl+=b.loss;
  const q=x.f.kind==='domestic'?dom:con;q.n++;if(z.top===actual)q.h++;if(b.top===actual)q.bh++;q.ll+=z.loss;q.bll+=b.loss;
 }
 const fmt=(q:any)=>({matches:q.n,top1Hits:q.h,baselineTop1Hits:q.bh,meanLogLoss:+(q.ll/Math.max(1,q.n)).toFixed(6),baselineMeanLogLoss:+(q.bll/Math.max(1,q.n)).toFixed(6)});
 return {matches:rows.length,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/Math.max(1,rows.length)).toFixed(5),baselineTop1Rate:+(baseHits/Math.max(1,rows.length)).toFixed(5),meanLogLoss:+(ll/Math.max(1,rows.length)).toFixed(6),baselineMeanLogLoss:+(baseLl/Math.max(1,rows.length)).toFixed(6),domestic:fmt(dom),continental:fmt(con)};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[];
 const hr=JSON.parse(await readFile(HISTORY,'utf8')),archive=hr.matches as Hist[],dr=JSON.parse(await readFile(DOMESTIC_HISTORY,'utf8')),domesticArchive=dr.matches as Hist[],hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||hash!==EXPECTED_HASH||manifest.inputSha256!==hash)fail('snapshot hash/count mismatch');
 if(hr.competitionSlug!=='uefa.champions'||archive.length<80)fail('continental archive missing');
 if(dr.status!=='ESPN_DOMESTIC_HISTORY_ARCHIVE_COMPLETE'||domesticArchive.length<1000)fail('domestic archive missing or incomplete');
 const archiveIds=new Set(archive.map(x=>x.id));if(archiveIds.size!==archive.length)fail('duplicate continental archive IDs');
 const archiveById=new Map(archive.map(x=>[x.id,x]));
 const european=all.filter(x=>kind(x.league)==='continental');
 const joined=european.filter(m=>{const id=m.fixtureId.split(':').at(-1)??'';const r=archiveById.get(id);return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;});
 if(joined.length!==european.length)fail('continental snapshot fixture exact ID/team/date join failed');
 const domesticRows=all.filter(x=>kind(x.league)==='domestic');
 const domesticById=new Map(domesticArchive.map(x=>[x.league+':'+x.id,x]));
 const domesticJoined=domesticRows.filter(m=>{const id=m.fixtureId.split(':').at(-1)??'';const r=domesticById.get(m.league+':'+id);return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;});
 if(domesticJoined.length!==domesticRows.length)fail('domestic snapshot fixture exact ID/team/date join failed');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=ordered.slice(0,594),dates=[...new Set(train.map(x=>x.matchDate))].sort();
 const warm=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1,remaining=dates.slice(warm);
 const folds=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const oof:Row[]=[],reports:any[]=[];
 for(let fi=0;fi<folds.length;fi++){
  const ds=new Set(folds[fi]);if(!ds.size)continue;
  const test=train.filter(x=>ds.has(x.matchDate)),first=Math.min(...test.map(x=>Date.parse(x.kickoffUtc)));
  const past=train.filter(x=>!ds.has(x.matchDate)&&Date.parse(x.kickoffUtc)+BUFFER<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)fail('fold prior history below 100');
  const pastDates=[...new Set(past.map(x=>x.matchDate))].sort();
  const cut=Math.max(80,Math.floor(past.length*.8));
  let chosen={ridge:1,halfLife:3,priorMatches:3,score:Infinity};
  for(const halfLife of HALF_LIFE_GRID)for(const priorMatches of PRIOR_GRID){
   const candidateRows:Row[]=[];
   for(const d of pastDates){const day=past.filter(x=>x.matchDate===d);for(const m of day)candidateRows.push({m,f:makeFeature(m,domesticArchive,archive,halfLife,priorMatches)});}
   const innerTrain=candidateRows.slice(0,cut),innerVal=candidateRows.slice(cut);
   for(const ridge of [.1,1,5,20]){const p=fit(innerTrain,ridge),v=loss(innerVal,p);if(v<chosen.score)chosen={ridge,halfLife,priorMatches,score:v};}
  }
  const fitRows:Row[]=[];
  for(const d of pastDates){const day=past.filter(x=>x.matchDate===d);for(const m of day)fitRows.push({m,f:makeFeature(m,domesticArchive,archive,chosen.halfLife,chosen.priorMatches)});}
  const params=fit(fitRows,chosen.ridge);
  const testRows:Row[]=[];
  const testDates=[...new Set(test.map(x=>x.matchDate))].sort();
  for(const d of testDates){const day=test.filter(x=>x.matchDate===d);for(const m of day)testRows.push({m,f:makeFeature(m,domesticArchive,archive,chosen.halfLife,chosen.priorMatches)});}
  oof.push(...testRows);
  reports.push({fold:fi+1,priorMatches:past.length,testMatches:test.length,selectedRidge:chosen.ridge,selectedHalfLife:chosen.halfLife,selectedPriorMatches:chosen.priorMatches,innerValidationLoss:+chosen.score.toFixed(6),test:summarize(testRows,params),homeCoefficients:params.home,awayCoefficients:params.away});
 }
 // Aggregate V2 using fold-specific fitted parameters is calculated below from each fold report's held-out rows.
 let v2Hits=0,v2Loss=0,baseHits=0,baseLoss=0;
 for(const r of reports){const foldRows=oof.slice(reports.slice(0,reports.indexOf(r)).reduce((s,x)=>s+x.testMatches,0),reports.slice(0,reports.indexOf(r)+1).reduce((s,x)=>s+x.testMatches,0));const p={home:r.homeCoefficients,away:r.awayCoefficients,ridge:r.selectedRidge};for(const x of foldRows){const z=prediction(x.m,x.f,p),b=prediction(x.m,x.f,{home:Array(6).fill(0),away:Array(6).fill(0),ridge:0}),actual=x.m.actualHomeGoals+'-'+x.m.actualAwayGoals;if(z.top===actual)v2Hits++;if(b.top===actual)baseHits++;v2Loss+=z.loss;baseLoss+=b.loss;}}
 const total=oof.length;
 const report={status:'COMPETITION_CONTEXT_V4_FULL_HISTORY_OOF_COMPLETE',snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},method:{tunedRecencyHalfLifeGrid:HALF_LIFE_GRID,tunedBayesianPriorGrid:PRIOR_GRID,features:['separate attack and defensive concession rates','competition-specific PPM','opponent PPM strength','home/away venue scoring splits','exponential recency weighting','Bayesian shrinkage toward competition averages'],homeAndAwayLambdasAdjustedSeparately:true,originalPoissonLambdasPreserved:true,featuresUseStrictPreKickoffHistory:true,domesticHistoryUsesFullESPNArchive:true,continentalHistoryUsesSeparateUCLArchive:true,sameDayResultsExcluded:true,foldsUseSameDayBatching:true,innerChronologicalValidation:true},domesticArchive:{matches:domesticArchive.length,teams:dr.uniqueTeams,snapshotFixtures:domesticRows.length,exactFixtureJoins:domesticJoined.length,exactFixtureJoinRate:+(domesticJoined.length/Math.max(1,domesticRows.length)).toFixed(6)},continentalArchive:{matches:archive.length,teams:hr.uniqueTeams,first:hr.firstMatch?.date,last:hr.lastMatch?.date,snapshotFixtures:european.length,exactFixtureJoins:joined.length},scoredMatches:total,overall:{baselineTop1Hits:baseHits,v2Top1Hits:v2Hits,baselineTop1Rate:+(baseHits/Math.max(1,total)).toFixed(5),v2Top1Rate:+(v2Hits/Math.max(1,total)).toFixed(5),baselineMeanExactScoreLogLoss:+(baseLoss/Math.max(1,total)).toFixed(6),v2MeanExactScoreLogLoss:+(v2Loss/Math.max(1,total)).toFixed(6)},folds:reports,guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,rankingAlgorithmChanged:false,domesticAndContinentalHistoryKeptSeparate:true,domesticArchiveExactJoins:domesticJoined.length,allDomesticSnapshotRowsJoined:domesticJoined.length===domesticRows.length}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2));console.log('[CONTEXT_V2_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1});
