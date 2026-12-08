import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Match = { fixtureId:string; matchDate:string; kickoffUtc:string; league:string; homeTeamId:string; awayTeamId:string; lambdaHome:number; lambdaAway:number; actualHomeGoals:number; actualAwayGoals:number };
type History = { id:string; date:string; league?:string; homeId:string; awayId:string; homeGoals:number; awayGoals:number };
type Rating = { home:number; away:number; historyMatches:number; teams:number };
type ModelName = 'overall120'|'overall240'|'overall365'|'venue240'|'hybrid240';
type RatedMatch = { m:Match; ratings:Record<ModelName,Rating> };
type FitParams = { muHome:number; muAway:number; attack:number[]; defence:number[]; attackHome?:number[]; attackAway?:number[]; defenceHome?:number[]; defenceAway?:number[] };

const INPUT='artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST='artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const TWO_SEASON='artifacts/espn-two-season-history.json';
const OUTPUT='artifacts/lambda-two-season-rank-position-audit-report.json';
const EXPECTED_HASH='139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44';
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
 let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0,reciprocalRank=0,baselineReciprocalRank=0;
 const rankCounts=[0,0,0,0,0],baselineRankCounts=[0,0,0,0,0];
 const pairs:Array<{llDiff:number;hitDiff:number;top5Diff:number;mrrDiff:number}>=[];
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
  const ranked=(lh:number,la:number)=>Array.from({length:100},(_,i)=>{const h=Math.floor(i/10),a=i%10;return {score:h+'-'+a,p:pmf(lh,h)*pmf(la,a)}}).sort((x,y)=>y.p-x.p);
  const rank=ranked(lh,la).findIndex(x=>x.score===actual)+1,baseRank=ranked(row.m.lambdaHome,row.m.lambdaAway).findIndex(x=>x.score===actual)+1;
  if(rank>=1&&rank<=5)rankCounts[rank-1]++;if(baseRank>=1&&baseRank<=5)baselineRankCounts[baseRank-1]++;
  const hit=Number(newTop===actual),bhit=Number(baseTop===actual),top5Hit=Number(rank<=5),baseTop5Hit=Number(baseRank<=5),mrrDiff=(rank>0?1/rank:0)-(baseRank>0?1/baseRank:0);
  hits+=hit;baseHits+=bhit;ll+=l;baseLl+=bl;brier+=bs;baseBrier+=bbs;reciprocalRank+=rank>0?1/rank:0;baselineReciprocalRank+=baseRank>0?1/baseRank:0;pairs.push({llDiff:l-bl,hitDiff:hit-bhit,top5Diff:top5Hit-baseTop5Hit,mrrDiff});
 }
 const n=Math.max(1,rows.length);
 return {matches:rows.length,alpha,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),rankCounts,baselineRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baselineRankCounts.reduce((a,b)=>a+b,0),meanReciprocalRank:+(reciprocalRank/n).toFixed(6),baselineMeanReciprocalRank:+(baselineReciprocalRank/n).toFixed(6),deltaMeanReciprocalRank:+((reciprocalRank-baselineReciprocalRank)/n).toFixed(6),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),pairs};
}
function chooseAlphaByLogLoss(rows:RatedMatch[],model:ModelName){
 let best={alpha:0,loss:Infinity};
 for(const alpha of ALPHAS){const loss=metrics(rows,model,alpha).meanExactScoreLogLoss;if(loss<best.loss)best={alpha,loss};}
 return best;
}
function predictRating(domestic:History[],continental:History[],m:Match,venue:boolean,halfLifeDays:number):Rating{
 const source=isContinental(m.league)?continental:domestic;
 const rows=source.filter(r=>(isContinental(m.league)?true:r.league===m.league)&&r.date.slice(0,10)<m.matchDate);
 const ids=[...new Set(rows.flatMap(r=>[r.homeId,r.awayId]))].sort(),ix=new Map(ids.map((id,i)=>[id,i])),n=ids.length;
 if(rows.length<8||!ix.has(m.homeTeamId)||!ix.has(m.awayTeamId))return {home:m.lambdaHome,away:m.lambdaAway,historyMatches:rows.length,teams:n};
 const weights=rows.map(r=>Math.pow(.5,Math.max(0,(Date.parse(m.matchDate+'T00:00:00Z')-Date.parse(r.date))/86400000)/halfLifeDays));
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
  const key=m.fixtureId;
  let values=cache.get(key);
  if(!values){
   const overall120=predictRating(domestic,continental,m,false,120);
   const overall240=predictRating(domestic,continental,m,false,240);
   const overall365=predictRating(domestic,continental,m,false,365);
   const venue240=predictRating(domestic,continental,m,true,240);
   values={overall120,overall240,overall365,venue240,hybrid240:{home:Math.sqrt(overall240.home*venue240.home),away:Math.sqrt(overall240.away*venue240.away),historyMatches:Math.min(overall240.historyMatches,venue240.historyMatches),teams:Math.max(overall240.teams,venue240.teams)}};
   cache.set(key,values);
  }
  return {m,ratings:values};
 });
}
function chooseAlpha(rows:RatedMatch[],model:ModelName){
 let best={alpha:0,top1Hits:-1,loss:Infinity};
 for(const alpha of ALPHAS){
  const score=metrics(rows,model,alpha);
  if(score.top1Hits>best.top1Hits||(score.top1Hits===best.top1Hits&&score.meanExactScoreLogLoss<best.loss))best={alpha,top1Hits:score.top1Hits,loss:score.meanExactScoreLogLoss};
 }
 return best;
}
function meanSe(xs:number[]){const n=xs.length,mean=xs.reduce((a,b)=>a+b,0)/Math.max(1,n),variance=n>1?xs.reduce((s,x)=>s+(x-mean)**2,0)/(n-1):0;return {mean,se:Math.sqrt(variance/Math.max(1,n))};}
function bootstrapCI(pairs:Array<{llDiff:number;hitDiff:number;top5Diff:number;mrrDiff:number}>){
 const n=pairs.length;if(!n)return null;
 let seed=20261208;const rand=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296;};
 const ll:number[]=[],hit:number[]=[],top5:number[]=[],mrr:number[]=[];
 for(let b=0;b<1200;b++){let l=0,h=0,t=0,r=0;for(let i=0;i<n;i++){const p=pairs[Math.floor(rand()*n)];l+=p.llDiff;h+=p.hitDiff;t+=p.top5Diff;r+=p.mrrDiff;}ll.push(l/n);hit.push(h/n);top5.push(t/n);mrr.push(r/n);}
 const ci=(x:number[])=>{x.sort((a,b)=>a-b);return [+x[Math.floor(.025*x.length)].toFixed(6),+x[Math.floor(.975*x.length)].toFixed(6)];};
 return {logLossDelta95CI:ci(ll),top1RateDelta95CI:ci(hit),top5RateDelta95CI:ci(top5),meanReciprocalRankDelta95CI:ci(mrr)};
}
async function main(){
 const raw=await readFile(INPUT,'utf8'),manifest=JSON.parse(await readFile(MANIFEST,'utf8')),all=JSON.parse(raw) as Match[];
 const archive=JSON.parse(await readFile(TWO_SEASON,'utf8'));
 const history=archive.matches as History[],domestic=history.filter(r=>!isContinental(r.league??'')),continental=history.filter(r=>isContinental(r.league??'')),hash=createHash('sha256').update(raw).digest('hex');
 if(all.length!==933||manifest.fixtureCount!==933||hash!==EXPECTED_HASH||manifest.inputSha256!==hash)abort('frozen 933 snapshot hash/count mismatch');
 if(archive.status!=='ESPN_TWO_SEASON_HISTORY_COMPLETE'||archive.previousSeason?.matches<1000||archive.currentSeason?.matches<500)abort('validated two-season history archive missing');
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
 const models:ModelName[]=['overall120','overall240','overall365','venue240','hybrid240'];
 const foldReports:any[]=[],oof:Record<ModelName,RatedMatch[]>={overall120:[],overall240:[],overall365:[],venue240:[],hybrid240:[]};
 for(let fi=0;fi<folds.length;fi++){
  const ds=new Set(folds[fi]);if(!ds.size)continue;
  const test=train.filter(x=>ds.has(x.matchDate)),first=Math.min(...test.map(x=>Date.parse(x.kickoffUtc)));
  const past=train.filter(x=>!ds.has(x.matchDate)&&Date.parse(x.kickoffUtc)+BUFFER_MS<=first).sort((a,b)=>a.kickoffUtc.localeCompare(b.kickoffUtc));
  if(past.length<100)abort('walk-forward fold has fewer than 100 prior training matches');
  const cut=Math.max(80,Math.floor(past.length*.8)),innerTrain=past.slice(0,cut),innerValidation=past.slice(cut);
  const testRated=test.map(m=>byFixture.get(m.fixtureId)!);
  const tuning=innerTrain.map(m=>byFixture.get(m.fixtureId)!);
  const selection=innerValidation.map(m=>byFixture.get(m.fixtureId)!);
  const selected:any={},selectedLogLoss:any={},validationScores:any={};
  for(const model of models){
   const fit=chooseAlpha(tuning,model),fitLL=chooseAlphaByLogLoss(tuning,model);
   selected[model]={...fit,innerTrainingMatches:tuning.length,innerValidationMatches:selection.length,selectionSource:'innerTrainingTop1Only'};
   selectedLogLoss[model]={...fitLL,innerTrainingMatches:tuning.length,innerValidationMatches:selection.length,selectionSource:'innerTrainingLogLossOnly'};
   validationScores[model+'|top1']=metrics(selection,model,fit.alpha);
   validationScores[model+'|logLoss']=metrics(selection,model,fitLL.alpha);
   oof[model].push(...testRated);
  }
  const candidateKeys=Object.keys(validationScores);
  const championKey=candidateKeys.reduce((best,current)=>{
   const a=validationScores[current],b=validationScores[best];
   if(a.top1Hits>b.top1Hits)return current;
   if(a.top1Hits===b.top1Hits&&a.meanExactScoreLogLoss<b.meanExactScoreLogLoss-1e-12)return current;
   if(a.top1Hits===b.top1Hits&&Math.abs(a.meanExactScoreLogLoss-b.meanExactScoreLogLoss)<=1e-12&&a.meanExactScoreBrier<b.meanExactScoreBrier)return current;
   return best;
  },candidateKeys[0]);
  const [championModelRaw,championObjective]=championKey.split('|') as [ModelName,'top1'|'logLoss'];
  const championAlphaRaw=championObjective==='top1'?selected[championModelRaw].alpha:selectedLogLoss[championModelRaw].alpha;
  const championValidation=validationScores[championKey];
  const championHit=meanSe(championValidation.pairs.map((p:any)=>p.hitDiff)),championLoss=meanSe(championValidation.pairs.map((p:any)=>p.llDiff));
  const passedOneSEGuard=championHit.mean>championHit.se&&championLoss.mean<=championLoss.se;
  const championModelGuarded=passedOneSEGuard?championModelRaw:'overall120' as ModelName;
  const championAlphaGuarded=passedOneSEGuard?championAlphaRaw:0;
  const championSelection={model:championModelRaw,tuningObjective:championObjective,alpha:championAlphaRaw,validationTop1Hits:championValidation.top1Hits,validationTop5Hits:championValidation.top5Hits,validationLogLoss:championValidation.meanExactScoreLogLoss,candidateCount:candidateKeys.length};
  const championGuard={passedOneSEGuard,fallbackToPoisson:!passedOneSEGuard,pairedTop1Improvement:championHit.mean,pairedTop1SE:championHit.se,pairedLogLossDelta:championLoss.mean,pairedLogLossSE:championLoss.se,guardedModel:championModelGuarded,guardedAlpha:championAlphaGuarded};
  const foldModel:any={};
  for(const model of models)foldModel[model]=metrics(testRated,model,selected[model].alpha);
  const championHeldOut=metrics(testRated,championModelRaw,championAlphaRaw);
  const championHeldOutGuarded=metrics(testRated,championModelGuarded,championAlphaGuarded);
  foldReports.push({fold:fi+1,priorTrainingMatches:past.length,innerTrainingMatches:innerTrain.length,innerValidationMatches:innerValidation.length,testMatches:test.length,selected,selectedLogLoss,validationScores,championSelection,championGuard,heldOut:foldModel,championHeldOut,championHeldOutGuarded});
 }
 if(Object.values(oof).some(x=>x.length!==479))abort('expected exactly 479 OOF test predictions per model');
 const baselineRows=oof.overall120;
 const overallBase=metrics(baselineRows,'overall120',0);
 // Recompute pooled metrics with each fold's own alpha, rather than the weighted mean alpha.
 const pooled:any={};
 for(const model of models){
  const selectedRows:RatedMatch[]=[];let offset=0;
  for(const fr of foldReports){const block=oof[model].slice(offset,offset+fr.testMatches);offset+=fr.testMatches;selectedRows.push(...block);}
  let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0,mrr=0,baseMrr=0,rankCounts=[0,0,0,0,0],baselineRankCounts=[0,0,0,0,0],pairs:Array<{llDiff:number;hitDiff:number;top5Diff:number;mrrDiff:number}>=[];
  let offset2=0;
  for(let fi=0;fi<foldReports.length;fi++){
   const fr=foldReports[fi],block=oof[model].slice(offset2,offset2+fr.testMatches);offset2+=fr.testMatches;
   const mm=metrics(block,model,fr.selected[model].alpha);
   hits+=mm.top1Hits;baseHits+=mm.baselineTop1Hits;rankCounts=rankCounts.map((v,i)=>v+mm.rankCounts[i]);baselineRankCounts=baselineRankCounts.map((v,i)=>v+mm.baselineRankCounts[i]);ll+=mm.meanExactScoreLogLoss*mm.matches;baseLl+=mm.baselineMeanExactScoreLogLoss*mm.matches;brier+=mm.meanExactScoreBrier*mm.matches;baseBrier+=mm.baselineMeanExactScoreBrier*mm.matches;mrr+=mm.meanReciprocalRank*mm.matches;baseMrr+=mm.baselineMeanReciprocalRank*mm.matches;pairs.push(...mm.pairs);
  }
  const n=479;pooled[model]={matches:n,top1Hits:hits,baselineTop1Hits:baseHits,rankCounts,baselineRankCounts,top5Hits:rankCounts.reduce((a,b)=>a+b,0),baselineTop5Hits:baselineRankCounts.reduce((a,b)=>a+b,0),meanReciprocalRank:+(mrr/n).toFixed(6),baselineMeanReciprocalRank:+(baseMrr/n).toFixed(6),deltaMeanReciprocalRank:+((mrr-baseMrr)/n).toFixed(6),top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),bootstrap:bootstrapCI(pairs),foldAlphas:foldReports.map(r=>r.selected[model].alpha)};
 }
 let championHits=0,championBaseHits=0,championLl=0,championBaseLl=0,championBrier=0,championBaseBrier=0,championMrr=0,championBaseMrr=0;
 const championRanks=[0,0,0,0,0],championBaseRanks=[0,0,0,0,0],championPairs:Array<{llDiff:number;hitDiff:number;top5Diff:number;mrrDiff:number}>=[];
 for(const fr of foldReports){
  const mm=fr.championHeldOut as ReturnType<typeof metrics>;
  championHits+=mm.top1Hits;championBaseHits+=mm.baselineTop1Hits;
  championLl+=mm.meanExactScoreLogLoss*mm.matches;championBaseLl+=mm.baselineMeanExactScoreLogLoss*mm.matches;
  championBrier+=mm.meanExactScoreBrier*mm.matches;championBaseBrier+=mm.baselineMeanExactScoreBrier*mm.matches;championMrr+=mm.meanReciprocalRank*mm.matches;championBaseMrr+=mm.baselineMeanReciprocalRank*mm.matches;
  for(let i=0;i<5;i++){championRanks[i]+=mm.rankCounts[i];championBaseRanks[i]+=mm.baselineRankCounts[i];}
  championPairs.push(...mm.pairs);
 }
 const championN=479;
 const exactScoreChampion={matches:championN,top1Hits:championHits,baselineTop1Hits:championBaseHits,top1Rate:+(championHits/championN).toFixed(6),baselineTop1Rate:+(championBaseHits/championN).toFixed(6),rankCounts:championRanks,baselineRankCounts:championBaseRanks,top5Hits:championRanks.reduce((a,b)=>a+b,0),baselineTop5Hits:championBaseRanks.reduce((a,b)=>a+b,0),meanReciprocalRank:+(championMrr/championN).toFixed(6),baselineMeanReciprocalRank:+(championBaseMrr/championN).toFixed(6),deltaMeanReciprocalRank:+((championMrr-championBaseMrr)/championN).toFixed(6),meanExactScoreLogLoss:+(championLl/championN).toFixed(6),baselineMeanExactScoreLogLoss:+(championBaseLl/championN).toFixed(6),meanExactScoreBrier:+(championBrier/championN).toFixed(6),baselineMeanExactScoreBrier:+(championBaseBrier/championN).toFixed(6),deltaLogLoss:+((championLl-championBaseLl)/championN).toFixed(6),deltaBrier:+((championBrier-championBaseBrier)/championN).toFixed(6),bootstrap:bootstrapCI(championPairs),foldSelections:foldReports.map(fr=>fr.championSelection)};
 function aggregateChampion(field:'championHeldOut'|'championHeldOutGuarded'){
  let hits=0,baseHits=0,ll=0,baseLl=0,brier=0,baseBrier=0,mrr=0,baseMrr=0;
  const ranks=[0,0,0,0,0],baseRanks=[0,0,0,0,0],pairs:Array<{llDiff:number;hitDiff:number;top5Diff:number;mrrDiff:number}>=[];
  for(const fr of foldReports){
   const mm=fr[field] as ReturnType<typeof metrics>;
   hits+=mm.top1Hits;baseHits+=mm.baselineTop1Hits;ll+=mm.meanExactScoreLogLoss*mm.matches;baseLl+=mm.baselineMeanExactScoreLogLoss*mm.matches;
   brier+=mm.meanExactScoreBrier*mm.matches;baseBrier+=mm.baselineMeanExactScoreBrier*mm.matches;mrr+=mm.meanReciprocalRank*mm.matches;baseMrr+=mm.baselineMeanReciprocalRank*mm.matches;
   for(let i=0;i<5;i++){ranks[i]+=mm.rankCounts[i];baseRanks[i]+=mm.baselineRankCounts[i];}
   pairs.push(...mm.pairs);
  }
  const n=479;
  return {matches:n,top1Hits:hits,baselineTop1Hits:baseHits,top1Rate:+(hits/n).toFixed(6),baselineTop1Rate:+(baseHits/n).toFixed(6),rankCounts:ranks,baselineRankCounts:baseRanks,top5Hits:ranks.reduce((a,b)=>a+b,0),baselineTop5Hits:baseRanks.reduce((a,b)=>a+b,0),meanReciprocalRank:+(mrr/n).toFixed(6),baselineMeanReciprocalRank:+(baseMrr/n).toFixed(6),deltaMeanReciprocalRank:+((mrr-baseMrr)/n).toFixed(6),meanExactScoreLogLoss:+(ll/n).toFixed(6),baselineMeanExactScoreLogLoss:+(baseLl/n).toFixed(6),meanExactScoreBrier:+(brier/n).toFixed(6),baselineMeanExactScoreBrier:+(baseBrier/n).toFixed(6),deltaLogLoss:+((ll-baseLl)/n).toFixed(6),deltaBrier:+((brier-baseBrier)/n).toFixed(6),bootstrap:bootstrapCI(pairs),foldSelections:foldReports.map(fr=>({selection:fr.championSelection,guard:fr.championGuard}))};
 }
 const exactScoreChampion=aggregateChampion('championHeldOut');
 const exactScoreChampionGuarded=aggregateChampion('championHeldOutGuarded');
 const report={status:'LAMBDA_TWO_SEASON_RANK_POSITION_AUDIT_COMPLETE',snapshot:{rows:933,trainingRows:594,validationRowsExcluded:339,holdoutOpened:false,sha256:hash},archives:{previousSeasonMatches:archive.previousSeason.matches,currentSeasonMatches:archive.currentSeason.matches,previousSeasonTeams:archive.previousSeason.teams,currentSeasonTeams:archive.currentSeason.teams,matchesByLeague:archive.matchesByLeague,archiveSha256:archive.sha256},method:{family:'two-season opponent-adjusted dynamic attack/defence Poisson ratings',halfLifeVariantsDays:[120,240,365],venueModelSeparateHomeAwayAttackAndDefence:true,hybridIsGeometricMeanOfOverall240AndVenue240Rates:true,blendFormula:'lambda_final = lambda_original^(1-alpha) * lambda_rating^alpha',alphaGrid:ALPHAS,alphaSelectedByTop1HitsAndLogLossOnEarlierInnerTrainingOnly:true,exactScoreFamilySelectedOnSeparateInnerValidationAcross10CandidatesByTop1WithLogLossTieBreak:true,exactScoreChampionHasPairedOneSEGuard:true,rankPositionCountsForActualExactScore:true,pairedBootstrapForTop1Top5AndMeanReciprocalRank:true,historyStrictlyBeforeFixtureCalendarDate:true,sameDayResultsExcluded:true,domesticAndContinentalHistorySeparated:true,originalPoissonLambdasUnmodified:true,trainingFeaturesDoNotReadValidationOrHoldout:true,validationUsedOnlyForExactScoreFamilySelection:true},scoredMatches:479,baseline:overallBase,pooled,exactScoreChampion,exactScoreChampionGuarded,folds:foldReports,guardrails:{productionChanged:false,merged:false,validationUsedOnlyForFamilySelection:true,holdoutOpened:false,rankingAlgorithmChanged:false,sourceSnapshotChanged:false,allModelsUseSame479Fixtures:true,allExactScoreChampionAlphaTuningUsesEarlierInnerTrainingOnly:true,exactScoreChampionFamilySelectionUsesSeparateInnerValidationOnly:true,exactScoreChampionOneSEGuardFallsBackToPoisson:true,outerOofScoredOnce:true}};
 await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');console.log('[LAMBDA_STRENGTH_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
