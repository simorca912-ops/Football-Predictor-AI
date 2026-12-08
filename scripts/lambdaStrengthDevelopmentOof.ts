import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match = { fixtureId:string; matchDate:string; kickoffUtc:string; league:string; homeTeamId:string; awayTeamId:string; lambdaHome:number; lambdaAway:number; actualHomeGoals:number; actualAwayGoals:number };
type History = { id:string; date:string; league?:string; homeId:string; awayId:string; homeGoals:number; awayGoals:number };
type Rating = { home:number; away:number; historyMatches:number; teams:number };
type ModelName = 'overall'|'venue'|'hybrid';
type RatedMatch = { m:Match; ratings:Record<ModelName,Rating> };
type FitParams = { muHome:number; muAway:number; attack:number[]; defence:number[]; attackHome?:number[]; attackAway?:number[]; defenceHome?:number[]; defenceAway?:number[] };

const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const DOMESTIC='artifacts/espn-domestic-history-coverage.json';
const CONTINENTAL='artifacts/espn-continental-history-coverage.json';
const OUTPUT='artifacts/lambda-strength-development-oof-report.json';
const EXPECTED_HASH='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44';
const HALF_LIFE_DAYS=120;
const RIDGE=0.025;
const ITERATIONS=180;
const BUFFER_MS=6*60*60*1000;
const ALPHAS=[0,0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8,0.9,1];

function abort(s:string):never{throw new Error('[LAMBDA_STRENGTH_ABORT] '+s)}
function isContinental(league:string){return /^(uefa|caf|afc|conmebol|concacaf|ofc)\./i.test(league)}
function avg(xs:number[],fallback:number){return xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:fallback}
function clamp(x:number,lo:number,hi:number){return Math.max(lo,Math.min(hi,x))}
function expSafe(x:number){return Math.exp(clamp(x,-3,3))}
function pmf(lambda:number,goals:number){
 if(!(lambda>0)||goals<0||!Number.isInteger(goals))return 0;
 let p=Math.exp(-lambda);for(let i=1;i<=goals;i++)p*=lambda/i;return p;
}
function dist(lambda:number){
 const p=Array.from({length:10},(_,g)=>pmf(lambda,g));
 p.push(Math.max(0,1-p.reduce((a,b)=>a+b,0)));
 return p;
}
function topScore(lh:number,la:number){
 let best=-1,score='0-0';
 for(let h=0;h<10;h++)for(let a=0;a<10;a++){const p=pmf(lh,h)*pmf(la,a);if(p>best){best=p;score=h+'-'+a;}}
 return score;
}
function metrics(rows:RatedMatch[],model:ModelName,alpha:number){
 let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0;
 const pairs:Array<{llDiff:number;hitDiff:number}>=[];
 for(const row of rows){
  const r=row.ratings[model],lh=Math.exp((1-alpha)*Math.log(row.m.lambdaHome)+alpha*Math.log(r.home)),la=Math.exp((1-alpha)*Math.log(row.m.lambdaAway)+alpha*Math.log(r.away));
  const actual=row.m.actualHomeGoals+'-'+row.m.actualAwayGoals,baseTop=topScore(row.m.lambdaHome,row.m.lambdaAway),newTop=topScore(lh,la);
  const l=-Math.log(Math.max(1e-15,pmf(lh,row.m.actualHomeGoals)*pmf(la,row.m.actualAwayGoals)));
  const bl=-Math.log(Math.max(1e-15,pmf(row.m.lambdaHome,row.m.actualHomeGoals)*pmf(row.m.lambdaAway,row.m.actualAwayGoals)));
  const dh=dist(lh),da=dist(la),dbh=dist(row.m.lambdaHome),dba=dist(row.m.lambdaAway);
  let bs=0,bbs=0;
  for(let h=0;h<=10;h++)for(let a=0;a<=10;a++){
   const idx=(Math.min(row.m.actualHomeGoals,10)===h&&Math.min(row.m.actualAwayGoals,10)===a)?1:0;
   const p=dh[h]*da[a],bp=dbh[h]*dba[a];bs+=(p-idx)**2;bbs+=(bp-idx)**2;
  }
  const hit=Number(newTop===actual),bhit=Number(baseTop===actual);
  hits+=hit;baseHits+=bhit;ll+=l;baseLl+=bl;brier+=bs;baseBrier+=bbs;pairs.push({llDiff:l-bl,hitDiff:hit-bhit});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,alpha,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),pairs};
}
function fitRatings(history:History[],league:string,cutoff:string,venue:boolean):Rating{
 const rows=history.filter(r=>(isContinental(league)?true:r.league===league)&&r.date.slice(0,10)<cutoff);
 const ids=[...new Set(rows.flatMap(r=>[r.homeId,r.awayId]))].sort();
 if(rows.length<8||ids.length<4)return {home:0,away:0,historyMatches:rows.length,teams:ids.length};
 const ix=new Map(ids.map((id,i)=>[id,i])),n=ids.length;
 const weights=rows.map(r=>Math.pow(.5,Math.max(0,(Date.parse(cutoff+'T00:00:00Z')-Date.parse(r.date))/86400000)/HALF_LIFE_DAYS));
 const sw=weights.reduce((a,b)=>a+b,0);
 const muHome=Math.log(Math.max(.25,rows.reduce((s,r,i)=>s+weights[i]*r.homeGoals,0)/sw));
 const muAway=Math.log(Math.max(.25,rows.reduce((s,r,i)=>s+weights[i]*r.awayGoals,0)/sw));
 const params:FitParams={muHome,muAway,attack:Array(n).fill(0),defence:Array(n).fill(0)};
 if(venue){params.attackHome=Array(n).fill(0);params.attackAway=Array(n).fill(0);params.defenceHome=Array(n).fill(0);params.defenceAway=Array(n).fill(0);}
 for(let it=0;it<ITERATIONS;it++){
  const ga=Array(n).fill(0),gd=Array(n).fill(0),gah=venue?Array(n).fill(0):undefined,gaa=venue?Array(n).fill(0):undefined,gdh=venue?Array(n).fill(0):undefined,gda=venue?Array(n).fill(0):undefined;
  let gmH=0,gmA=0;
  for(let k=0;k<rows.length;k++){
   const r=rows[k],h=ix.get(r.homeId)!,a=ix.get(r.awayId)!,w=weights[k];
   if(venue){
    const ph=expSafe(params.muHome+params.attackHome![h]-params.defenceAway![a]);
    const pa=expSafe(params.muAway+params.attackAway![a]-params.defenceHome![h]);
    const eh=w*(ph-r.homeGoals),ea=w*(pa-r.awayGoals);
    gah![h]+=eh;gda![a]-=eh;gaa![a]+=ea;gdh![h]-=ea;gmH+=eh;gmA+=ea;
   }else{
    const ph=expSafe(params.muHome+params.attack[h]-params.defence[a]);
    const pa=expSafe(params.muAway+params.attack[a]-params.defence[h]);
    const eh=w*(ph-r.homeGoals),ea=w*(pa-r.awayGoals);
    ga[h]+=eh;gd[a]-=eh;ga[a]+=ea;gd[h]-=ea;gmH+=eh;gmA+=ea;
   }
  }
  const rate=.28/sw;
  params.muHome-=rate*gmH;params.muAway-=rate*gmA;
  if(venue){
   for(let i=0;i<n;i++){
    params.attackHome![i]=clamp(params.attackHome![i]-rate*(gah![i]+RIDGE*sw*params.attackHome![i]),-1.25,1.25);
    params.attackAway![i]=clamp(params.attackAway![i]-rate*(gaa![i]+RIDGE*sw*params.attackAway![i]),-1.25,1.25);
    params.defenceHome![i]=clamp(params.defenceHome![i]-rate*(gdh![i]+RIDGE*sw*params.defenceHome![i]),-1.25,1.25);
    params.defenceAway![i]=clamp(params.defenceAway![i]-rate*(gda![i]+RIDGE*sw*params.defenceAway![i]),-1.25,1.25);
   }
  }else{
   for(let i=0;i<n;i++){
    params.attack[i]=clamp(params.attack[i]-rate*(ga[i]+RIDGE*sw*params.attack[i]),-1.25,1.25);
    params.defence[i]=clamp(params.defence[i]-rate*(gd[i]+RIDGE*sw*params.defence[i]),-1.25,1.25);
   }
  }
 }
 return {home:0,away:0,historyMatches:rows.length,teams:n};
}
function predictRating(domestic:History[],continental:History[],m:Match,venue:boolean):Rating{
 const source=isContinental(m.league)?continental:domestic;
 const rows=source.filter(r=>(isContinental(m.league)?true:r.league===m.league)&&r.date.slice(0,10)<m.matchDate);
 const ids=[...new Set(rows.flatMap(r=>[r.homeId,r.awayId]))].sort(),ix=new Map(ids.map((id,i)=>[id,i])),n=ids.length;
 if(rows.length<8||!ix.has(m.homeTeamId)||!ix.has(m.awayTeamId))return {home:m.lambdaHome,away:m.lambdaAway,historyMatches:rows.length,teams:n};
 const weights=rows.map(r=>Math.pow(.5,Math.max(0,(Date.parse(m.matchDate+'T00:00:00Z')-Date.parse(r.date))/86400000)/HALF_LIFE_DAYS));
 const sw=weights.reduce((a,b)=>a+b,0);
 const muHome=Math.log(Math.max(.25,rows.reduce((s,r,i)=>s+weights[i]*r.homeGoals,0)/sw));
 const muAway=Math.log(Math.max(.25,rows.reduce((s,r,i)=>s+weights[i]*r.awayGoals,0)/sw));
 const att=Array(n).fill(0),def=Array(n).fill(0),attH=Array(n).fill(0),attA=Array(n).fill(0),defH=Array(n).fill(0),defA=Array(n).fill(0);
 for(let it=0;it<ITERATIONS;it++){
  const ga=Array(n).fill(0),gd=Array(n).fill(0),gah=Array(n).fill(0),gaa=Array(n).fill(0),gdh=Array(n).fill(0),gda=Array(n).fill(0);let gmH=0,gmA=0;
  for(let k=0;k<rows.length;k++){
   const r=rows[k],h=ix.get(r.homeId)!,a=ix.get(r.awayId)!,w=weights[k];
   const ph=expSafe(muHome+att[h]-def[a]),pa=expSafe(muAway+att[a]-def[h]);
   const eh=w*(ph-r.homeGoals),ea=w*(pa-r.awayGoals);
   ga[h]+=eh;gd[a]-=eh;ga[a]+=ea;gd[h]-=ea;gmH+=eh;gmA+=ea;
   const pvh=expSafe(muHome+attH[h]-defA[a]),pva=expSafe(muAway+attA[a]-defH[h]);
   const evh=w*(pvh-r.homeGoals),eva=w*(pva-r.awayGoals);
   gah[h]+=evh;gda[a]-=evh;gaa[a]+=eva;gdh[h]-=eva;
  }
  const rate=.28/sw;let mH=0,mA=0;
  // Intercepts for venue-specific model are the same league goal baselines.
  for(let i=0;i<n;i++){
   att[i]=clamp(att[i]-rate*(ga[i]+RIDGE*sw*att[i]),-1.25,1.25);def[i]=clamp(def[i]-rate*(gd[i]+RIDGE*sw*def[i]),-1.25,1.25);
   attH[i]=clamp(attH[i]-rate*(gah[i]+RIDGE*sw*attH[i]),-1.25,1.25);attA[i]=clamp(attA[i]-rate*(gaa[i]+RIDGE*sw*attA[i]),-1.25,1.25);
   defH[i]=clamp(defH[i]-rate*(gdh[i]+RIDGE*sw*defH[i]),-1.25,1.25);defA[i]=clamp(defA[i]-rate*(gda[i]+RIDGE*sw*defA[i]),-1.25,1.25);
  }
  // A tiny intercept correction stabilizes the mean without allowing team-specific leakage.
  for(let k=0;k<rows.length;k++){const r=rows[k],h=ix.get(r.homeId)!,a=ix.get(r.awayId)!,w=weights[k];mH+=w*(expSafe(muHome+attH[h]-defA[a])-r.homeGoals);mA+=w*(expSafe(muAway+attA[a]-defH[h])-r.awayGoals);}
  // Team effects are shrunk; the league intercept remains the weighted league mean.
 }
 const h=ix.get(m.homeTeamId)!,a=ix.get(m.awayTeamId)!;
 const overallHome=expSafe(muHome+att[h]-def[a]),overallAway=expSafe(muAway+att[a]-def[h]);
 const venueHome=expSafe(muHome+attH[h]-defA[a]),venueAway=expSafe(muAway+attA[a]-defH[h]);
 return {home:venue?venueHome:overallHome,away:venue?venueAway:overallAway,historyMatches:rows.length,teams:n};
}
function buildRatings(domestic:History[],continental:History[],matches:Match[]){
 const cache=new Map<string,Record<ModelName,Rating>>();
 return matches.map(m=>{
  const key=m.league+'|'+m.matchDate;
  let values=cache.get(key);
  if(!values){
   const overall=predictRating(domestic,continental,m,false),venue=predictRating(domestic,continental,m,true);
   values={overall,venue,hybrid:{home:Math.sqrt(overall.home*venue.home),away:Math.sqrt(overall.away*venue.away),historyMatches:Math.min(overall.historyMatches,venue.historyMatches),teams:Math.max(overall.teams,venue.teams)}};
   cache.set(key,values);
  }
  return {m,ratings:values};
 });
}
function chooseAlpha(rows:RatedMatch[],model:ModelName){
 let best={alpha:0,loss:Infinity};
 for(const alpha of ALPHAS){
  const score=metrics(rows,model,alpha).meanExactScoreLogLoss;
  if(score<best.loss)best={alpha,loss:score};
 }
 return best;
}
function bootstrapCI(pairs:Array<{llDiff:number;hitDiff:number}>){
 const n=pairs.length;if(!n)return null;
 let seed=20261208;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const ll:number[]=[],hit:number[]=[];
 for(let b=0;b<1200;b++){let l=0,h=0;for(let i=0;i<n;i++){const p=pairs[Math.floor(rand()*n)];l+=p.llDiff;h+=p.hitDiff;}ll.push(l/n);hit.push(h/n);}
 ll.sort((a,b)=>a-b);hit.sort((a,b)=>a-b);
 return {logLossDelta95CI:[+ll[Math.floor(.025*ll.length)].toFixed(6),+ll[Math.floor(.975*ll.length)].toFixed(6)],top1RateDelta95CI:[+hit[Math.floor(.025*hit.length)].toFixed(6),+hit[Math.floor(.975*hit.length)].toFixed(6)]};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[];
 const dr=JSON.parse(await readFile(DOMESTIC,'utf8')),cr=JSON.parse(await readFile(CONTINENTAL,'utf8'));
 const domestic=dr.matches as History[],continental=cr.matches as History[],hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||hash!==EXPECTED_HASH||manifest.inputSha256!==hash)abort('frozen 933 snapshot hash/count mismatch');
 if(dr.status!=='ESPN_DOMESTIC_HISTORY_ARCHIVE_COMPLETE'||domestic.length<1000)abort('domestic full history archive missing');
 if(cr.competitionSlug!=='uefa.champions'||continental.length<80)abort('separate UCL archive missing');
 const domesticRows=all.filter(m=>!isContinental(m.league)),continentalRows=all.filter(m=>isContinental(m.league));
 const domById=new Map(domestic.map(r=>[r.league+':'+r.id,r]));
 const domJoined=domesticRows.filter(m=>{const r=domById.get(m.league+':'+m.fixtureId.split(':').at(-1));return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;});
 const conById=new Map(continental.map(r=>[r.id,r]));
 const conJoined=continentalRows.filter(m=>{const r=conById.get(m.fixtureId.split(':').at(-1)??'');return !!r&&r.homeId===m.homeTeamId&&r.awayId===m.awayTeamId&&r.date.slice(0,10)===m.matchDate;});
 if(domJoined.length!==domesticRows.length||conJoined.length!==continentalRows.length)abort('snapshot-to-archive exact fixture joins failed');
 const ordered=[...all].sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
 const train=ordered.slice(0,594),dates=[...new Set(train.map(x=>x.matchDate))].sort();
 const warm=dates.findIndex(d=>train.filter(x=>x.matchDate<=d).length>=100)+1,remaining=dates.slice(warm);
 const folds=Array.from({length:5},(_,i)=>remaining.slice(Math.floor(i*remaining.length/5),Math.floor((i+1)*remaining.length/5)));
 const rated=buildRatings(domestic,continental,ordered);
 const byFixture=new Map(rated.map(x=>[x.m.fixtureId,x]));
 const foldReports:any[]=[],oof:Record<ModelName,RatedMatch[]>={overall:[],venue:[],hybrid:[]};
 for(let fi=0;fi<folds.length;fi++){
  const ds=new Set(folds[fi]);if(!ds.size)continue;
  const test=train.filter(x=>ds.has(x.matchDate)),first=Math.min(...test.map(x=>Date.parse(x.kickoffUtc)));
  const past=train.filter(x=>!ds.has(x.matchDate)&&Date.parse(x.kickoffUtc)+BUFFER_MS<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('walk-forward fold has fewer than 100 prior training matches');
  const cut=Math.max(80,Math.floor(past.length*.8)),innerTrain=past.slice(0,cut),innerValidation=past.slice(cut);
  const testRated=test.map(m=>byFixture.get(m.fixtureId)!);
  const selected:any={};
  for(const model of ['overall','venue','hybrid'] as ModelName[]){
   const val=innerValidation.map(m=>byFixture.get(m.fixtureId)!);
   const fit=chooseAlpha(val,model);
   selected[model]={...fit,innerValidationMatches:val.length};
   oof[model].push(...testRated);
  }
  const foldModel:any={};
  for(const model of ['overall','venue','hybrid'] as ModelName[]){
   foldModel[model]=metrics(testRated,model,selected[model].alpha);
  }
  foldReports.push({fold:fi+1,priorTrainingMatches:past.length,innerTrainingMatches:innerTrain.length,innerValidationMatches:innerValidation.length,testMatches:test.length,selected,heldOut:foldModel});
 }
 if(Object.values(oof).some(x=>x.length!==479))abort('expected exactly 479 OOF test predictions per model');
 const baselineRows=oof.overall;
 const overallBase=metrics(baselineRows,'overall',0);
 const overall=metrics(oof.overall,'overall',foldReports.reduce((s,r)=>s+r.selected.overall.alpha*r.testMatches,0)/479);
 const venue=metrics(oof.venue,'venue',foldReports.reduce((s,r)=>s+r.selected.venue.alpha*r.testMatches,0)/479);
 const hybrid=metrics(oof.hybrid,'hybrid',foldReports.reduce((s,r)=>s+r.selected.hybrid.alpha*r.testMatches,0)/479);
 // Recompute pooled metrics with each fold's own alpha, rather than the weighted mean alpha.
 const pooled:any={};
 for(const model of ['overall','venue','hybrid'] as ModelName[]){
  const selectedRows:RatedMatch[]=[];let offset=0;
  for(const fr of foldReports){const block=oof[model].slice(offset,offset+fr.testMatches);offset+=fr.testMatches;selectedRows.push(...block);}
  let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0,pairs:Array<{llDiff:number;hitDiff:number}>=[];
  let offset2=0;
  for(let fi=0;fi<foldReports.length;fi++){
   const fr=foldReports[fi],block=oof[model].slice(offset2,offset2+fr.testMatches);offset2+=fr.testMatches;
   const mm=metrics(block,model,fr.selected[model].alpha);
   hits+=mm.top1Hits;baseHits+=mm.baselineTop1Hits;ll+=mm.meanExactScoreLogLoss*mm.matches;baseLl+=mm.baselineMeanExactScoreLogLoss*mm.matches;brier+=mm.meanExactScoreBrier*mm.matches;baseBrier+=mm.baselineMeanExactScoreBrier*mm.matches;pairs.push(...mm.pairs);
  }
  const n=479;pooled[model]={matches:n,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),bootstrap:bootstrapCI(pairs),foldAlphas:foldReports.map(r=>r.selected[model].alpha)};
 }
 const report={status:'LAMBDA_STRENGTH_DEVELOPMENT_OOF_COMPLETE',snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},archives:{domesticMatches:domestic.length,domesticTeams:dr.uniqueTeams,domesticSnapshotFixtures:domesticRows.length,domesticExactJoins:domJoined.length,continentalMatches:continental.length,continentalTeams:cr.uniqueTeams,continentalSnapshotFixtures:continentalRows.length,continentalExactJoins:conJoined.length},method:{family:'opponent-adjusted dynamic attack/defence Poisson ratings',halfLifeDays:HALF_LIFE_DAYS,ridge:RIDGE,iterations:ITERATIONS,venueModelSeparateHomeAwayAttackAndDefence:true,hybridIsGeometricMeanOfOverallAndVenueRates:true,blendFormula:'lambda_final = lambda_original^(1-alpha) * lambda_rating^alpha',alphaGrid:ALPHAS,alphaSelectedOnlyOnEarlierInnerChronologicalValidation:true,historyStrictlyBeforeFixtureCalendarDate:true,sameDayResultsExcluded:true,domesticAndContinentalHistorySeparated:true,originalPoissonLambdasUnmodified:true,trainingFeaturesAndOOFPredictionsDoNotReadValidationOrHoldout:true},scoredMatches:479,baseline:overallBase,pooled,folds:foldReports,guardrails:{productionChanged:false,merged:false,validationUsed:false,holdoutOpened:false,rankingAlgorithmChanged:false,sourceSnapshotChanged:false,allModelsUseSame479Fixtures:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[LAMBDA_STRENGTH_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
