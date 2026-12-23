import { mkdir, writeFile } from 'node:fs/promises';
import { runHistoricalWalkForwardBacktest } from '../server/footballData.ts';
import type { BacktestPredictionRecord } from '../src/shared/types.ts';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';

const LEAGUE = 'eng.1';
const BUFFER_MS = 6 * 60 * 60 * 1000;
const MIN_LEAGUE_HISTORY = 30;
const MIN_ROLE_MATCHES = 3;
const PRIOR_STRENGTH = 8;
const CLAMP = [0.75, 1.25] as const;
const ALPHAS = [0, 0.10, 0.20, 0.35, 0.50, 0.75, 1] as const;
const EPS = 1e-9;
type Outcome = '1' | 'X' | '2';
type Prob = { home: number; draw: number; away: number };
type Row = BacktestPredictionRecord & { actualResult: NonNullable<BacktestPredictionRecord['actualResult']> };
type Role = { scored: number; expected: number; conceded: number; concededExpected: number; n: number };
type Team = { home: Role; away: Role };
type Item = { row: Row; baseline: Prob; candidates: Record<string, Prob>; actual: Outcome; date: string };

function role(): Role { return { scored: 0, expected: 0, conceded: 0, concededExpected: 0, n: 0 }; }
function getTeam(map: Map<string, Team>, id: string): Team {
  let t = map.get(id);
  if (!t) { t = { home: role(), away: role() }; map.set(id, t); }
  return t;
}
function add(r: Role, scored: number, expected: number, conceded: number, concededExpected: number) {
  r.scored += scored; r.expected += expected; r.conceded += conceded; r.concededExpected += concededExpected; r.n++;
}
function rawFactor(goals: number, expected: number, n: number): number {
  if (n < MIN_ROLE_MATCHES || expected <= 0) return 1;
  return Math.max(CLAMP[0], Math.min(CLAMP[1], (goals + PRIOR_STRENGTH) / (expected + PRIOR_STRENGTH)));
}
function probs(lh: number, la: number): Prob {
  if (![lh, la].every(x => Number.isFinite(x) && x >= 0)) throw new Error('Invalid adjusted lambda');
  const max = Math.max(14, poissonTailSafeMaxGoals(lh), poissonTailSafeMaxGoals(la));
  let h=0,d=0,a=0,m=0;
  for(let i=0;i<=max;i++) for(let j=0;j<=max;j++) {
    const v=poissonPmf(i,lh)*poissonPmf(j,la); m+=v;
    if(i>j) h+=v; else if(i===j) d+=v; else a+=v;
  }
  if(!(m>0)) throw new Error('Invalid Poisson grid');
  return {home:h/m,draw:d/m,away:a/m};
}
function baseline(r: Row): Prob {
  return {home:r.baselinePoisson.homeWinProb/100,draw:r.baselinePoisson.drawProb/100,away:r.baselinePoisson.awayWinProb/100};
}
function adjusted(r: Row, prior: Row[], alpha: number): Prob {
  // Alpha zero must be the exact saved production probabilities, not a reconstructed score grid.
  if (alpha === 0) return baseline(r);
  const map=new Map<string,Team>();
  for(const p of prior) {
    add(getTeam(map,p.homeTeamId).home,p.actualResult.homeGoals,p.baselinePoisson.lambdaHome,p.actualResult.awayGoals,p.baselinePoisson.lambdaAway);
    add(getTeam(map,p.awayTeamId).away,p.actualResult.awayGoals,p.baselinePoisson.lambdaAway,p.actualResult.homeGoals,p.baselinePoisson.lambdaHome);
  }
  const ht=map.get(r.homeTeamId), at=map.get(r.awayTeamId);
  const ha=ht?.home??role(), hd=ht?.home??role(), aa=at?.away??role(), ad=at?.away??role();
  const attenuate=(f:number)=>1+alpha*(f-1);
  const homeAttack=attenuate(rawFactor(ha.scored,ha.expected,ha.n));
  const homeDefence=attenuate(rawFactor(hd.conceded,hd.concededExpected,hd.n));
  const awayAttack=attenuate(rawFactor(aa.scored,aa.expected,aa.n));
  const awayDefence=attenuate(rawFactor(ad.conceded,ad.concededExpected,ad.n));
  return probs(r.baselinePoisson.lambdaHome*homeAttack*awayDefence,r.baselinePoisson.lambdaAway*awayAttack*homeDefence);
}
function actual(r: Row): Outcome { return r.actualResult.outcome; }
function index(o: Outcome): number { return o==='1'?0:o==='X'?1:2; }
function top(p: Prob): Outcome { return p.home>=p.draw&&p.home>=p.away?'1':p.draw>=p.away?'X':'2'; }
function confidence(p: Prob): number { return Math.max(p.home,p.draw,p.away); }
function brier(p: Prob,o: Outcome): number { return [p.home,p.draw,p.away].reduce((s,v,i)=>s+(v-Number(i===index(o)))**2,0); }
function ll(p: Prob,o: Outcome): number { return -Math.log(Math.max(EPS,p[o==='1'?'home':o==='X'?'draw':'away'])); }
function mean(a:number[]):number { return a.length?a.reduce((s,v)=>s+v,0)/a.length:0; }
function ece(items:Array<{p:number;hit:number}>):number {
  let total=0;
  for(let b=0;b<10;b++){const part=items.filter(x=>x.p>=b/10&&(b===9?x.p<=1:x.p<(b+1)/10));if(part.length)total+=part.length/items.length*Math.abs(mean(part.map(x=>x.p))-mean(part.map(x=>x.hit)));}
  return total;
}
function metrics(items:Item[], key:'baseline'|string) {
  const ps=items.map(x=>key==='baseline'?x.baseline:x.candidates[key]);
  const hits=items.map((x,i)=>Number(top(ps[i])===x.actual));
  return {n:items.length,accuracyPct:100*mean(hits),brier:mean(items.map((x,i)=>brier(ps[i],x.actual))),logLoss:mean(items.map((x,i)=>ll(ps[i],x.actual))),ece:ece(ps.map((p,i)=>({p:confidence(p),hit:hits[i]})))};
}
function weekly(items:Item[],key:'baseline'|string,threshold:number) {
  const weeks=new Map<string,Item[]>();
  for(const x of items){const d=new Date(x.row.matchDate),day=d.getUTCDay()||7;d.setUTCDate(d.getUTCDate()+4-day);const y=d.getUTCFullYear(),s=new Date(Date.UTC(y,0,1));const w=y+'-W'+String(Math.ceil((((d.getTime()-s.getTime())/86400000)+1)/7)).padStart(2,'0');weeks.set(w,[...(weeks.get(w)??[]),x]);}
  const picks=[...weeks.values()].map(group=>[...group].sort((a,b)=>confidence(key==='baseline'?b.baseline:b.candidates[key])-confidence(key==='baseline'?a.baseline:a.candidates[key]))[0]).filter(x=>confidence(key==='baseline'?x.baseline:x.candidates[key])>=threshold);
  const hits=picks.filter(x=>top(key==='baseline'?x.baseline:x.candidates[key])===x.actual).length;
  return {weeksAvailable:weeks.size,picks:picks.length,hits,accuracyPct:picks.length?100*hits/picks.length:null};
}
async function main(){
  const audit={delayed:new Set<string>(),incomplete:new Set<string>(),invalid_date:new Set<string>(),time_buffer:new Set<string>(),insufficient_prior_history:new Set<string>()};
  const result=await runHistoricalWalkForwardBacktest(LEAGUE,120,{persist:false,audit:{priorBufferMs:BUFFER_MS,homeHistoryLimit:1000,excludedByReason:audit}});
  const rows=(result.previewRecords??[]).filter((r):r is Row=>r.leagueSlug===LEAGUE&&r.status==='completed'&&r.actualResult!==null&&Number.isFinite(Date.parse(r.matchDate))&&Number.isFinite(Date.parse(r.predictedAt))&&Math.abs(Date.parse(r.predictedAt)-(Date.parse(r.matchDate)-BUFFER_MS))<=1000&&[r.baselinePoisson.lambdaHome,r.baselinePoisson.lambdaAway,r.baselinePoisson.homeWinProb,r.baselinePoisson.drawProb,r.baselinePoisson.awayWinProb].every(Number.isFinite)).sort((a,b)=>Date.parse(a.matchDate)-Date.parse(b.matchDate)||a.eventId.localeCompare(b.eventId));
  const unique=[...new Map(rows.map(r=>[r.eventId,r])).values()];
  if(unique.length<70)throw new Error('Need at least 70 strict fixtures; found '+unique.length);
  const scored:Item[]=[];
  for(const r of unique){
    const cutoff=Date.parse(r.matchDate)-BUFFER_MS;
    // Treat every UTC calendar day as one batch: never let an earlier same-day result enter a later same-day fixture.\n    const targetDay=r.matchDate.slice(0,10);\n    const prior=unique.filter(p=>p.matchDate.slice(0,10)<targetDay&&Date.parse(p.matchDate)<=cutoff&&p.eventId!==r.eventId);
    if(prior.length<MIN_LEAGUE_HISTORY)continue;
    const candidates:Record<string,Prob>={};
    for(const alpha of ALPHAS)candidates[alpha.toFixed(2)]=adjusted(r,prior,alpha);
    scored.push({row:r,baseline:baseline(r),candidates,actual:actual(r),date:r.matchDate.slice(0,10)});
  }
  if(scored.length<50)throw new Error('Need at least 50 paired fixtures after warm-up; found '+scored.length);
  const split=Math.floor(scored.length*0.65);
  const development=scored.slice(0,split),holdout=scored.slice(split);
  if(development.length<25||holdout.length<15)throw new Error('Insufficient development/holdout split');
  const devScores=ALPHAS.map(a=>({alpha:a,metrics:metrics(development,a.toFixed(2))})).sort((a,b)=>a.metrics.logLoss-b.metrics.logLoss);
  const selected=devScores[0].alpha.toFixed(2);
  const baselineHoldout=metrics(holdout,'baseline'),candidateHoldout=metrics(holdout,selected);
  const report={
    status:'EPL_SPECIALIST_ATTENUATION_HOLDOUT_COMPLETE',league:LEAGUE,source:'ESPN historical walk-forward',
    fixtureCollection:result.evaluatedFixtures,strictEligibleFixtures:unique.length,evaluatedPrequentialFixtures:scored.length,
    developmentFixtures:development.length,untouchedChronologicalHoldoutFixtures:holdout.length,
    firstDate:unique[0]?.matchDate,lastDate:unique.at(-1)?.matchDate,
    protocol:{baseline:'Saved pre-kickoff production Poisson',candidate:'Team-profile residual correction multiplied by attenuation alpha',alphaGrid:ALPHAS,
      alphaSelection:'Lowest development LogLoss only; alpha frozen before holdout evaluation',developmentFraction:0.65,
      priorStrength:PRIOR_STRENGTH,factorClamp:CLAMP,minimumLeagueWarmup:MIN_LEAGUE_HISTORY,minimumTeamRoleMatches:MIN_ROLE_MATCHES,
      strictPriorOnly:true,sixHourCompletionBuffer:true,sameDayBatching:true,noOdds:true,persist:false,productionChanged:false,activation:false},
    developmentSelection:{allAlphaScores:devScores,selectedAlpha:Number(selected),baseline:metrics(development,'baseline')},
    untouchedHoldout:{baseline:baselineHoldout,selectedCandidate:candidateHoldout,
      deltaCandidateMinusBaseline:{accuracyPp:candidateHoldout.accuracyPct-baselineHoldout.accuracyPct,brier:candidateHoldout.brier-baselineHoldout.brier,logLoss:candidateHoldout.logLoss-baselineHoldout.logLoss,ece:candidateHoldout.ece-baselineHoldout.ece},
      weeklyOnePick:[0.55,0.60,0.65,0.70].map(t=>({threshold:t,baseline:weekly(holdout,'baseline',t),candidate:weekly(holdout,selected,t)}))},
    diagnosticOnlyHoldoutAllAlphas:ALPHAS.map(a=>({alpha:a,metrics:metrics(holdout,a.toFixed(2))})),
    auditExclusions:Object.fromEntries(Object.entries(audit).map(([k,v])=>[k,v.size])),
    guardrails:{oddsUsed:false,persistedBacktestRecords:false,productionChanged:false,modelActivated:false,merged:false}
  };
  await mkdir('artifacts',{recursive:true});
  await writeFile('artifacts/epl-specialist-attenuation-holdout.json',JSON.stringify(report,null,2)+'\n');
  console.log('[EPL_SPECIALIST_ATTENUATION_HOLDOUT_REPORT]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
