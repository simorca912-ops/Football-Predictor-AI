import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { poissonPmf, poissonTailSafeMaxGoals } from '../src/shared/poisson.ts';
import { holmAdjust, pairedBootstrapDifference } from '../src/shared/forecastEvaluation.ts';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; league: string;
  lambdaHome: number; lambdaAway: number; actualHomeGoals: number; actualAwayGoals: number;
  sourceCohort: string; walkForwardAsOf: boolean; historyCutoffUtc: string;
};
type Cell = { home: number; away: number; probability: number };
type Score = { logLoss: number; brier: number; top1: boolean; top3: boolean; top5: boolean };

const INPUT = 'artifacts/forecast-audit-v2-exploratory-933.json';
const MANIFEST = 'artifacts/forecast-audit-v2-exploratory-933-manifest.json';
const OUTPUT = 'artifacts/exact-score-negative-binomial-933-report.json';
const TRAIN_N = 594, VALID_N = 339, MIN_LOCAL_TRAIN = 60, EPS = 1e-12;
const SHAPES = Array.from({ length: 121 }, (_, i) => 10 ** (-1 + i * 4 / 120));

function abort(message: string): never { throw new Error('[NEGATIVE_BINOMIAL_933_ABORTED] ' + message); }
function logFactorial(n: number): number {
  let x = 0; for (let i = 2; i <= n; i++) x += Math.log(i); return x;
}
function logGammaIntegerShift(y: number, r: number): number {
  // log Gamma(r+y) - log Gamma(r), valid for integer y >= 0 and real r > 0.
  let x = 0; for (let i = 0; i < y; i++) x += Math.log(r + i); return x;
}
function nbPmf(y: number, mu: number, shape: number): number {
  if (y < 0 || !Number.isInteger(y) || !(mu > 0) || !(shape > 0)) return 0;
  const logP = logGammaIntegerShift(y, shape) - logFactorial(y)
    + shape * Math.log(shape / (shape + mu))
    + y * Math.log(mu / (shape + mu));
  return Math.exp(logP);
}
function logNbPmf(y: number, mu: number, shape: number): number {
  if (y < 0 || !Number.isInteger(y) || !(mu > 0) || !(shape > 0)) return Number.NEGATIVE_INFINITY;
  return logGammaIntegerShift(y, shape) - logFactorial(y)
    + shape * Math.log(shape / (shape + mu))
    + y * Math.log(mu / (shape + mu));
}
function fitShape(rows: Fixture[]) {
  let bestShape = 1e6, bestLL = Number.NEGATIVE_INFINITY;
  for (const shape of [...SHAPES, 1e6]) {
    let ll = 0;
    for (const r of rows) {
      ll += logNbPmf(r.actualHomeGoals, r.lambdaHome, shape);
      ll += logNbPmf(r.actualAwayGoals, r.lambdaAway, shape);
    }
    if (ll > bestLL) { bestLL = ll; bestShape = shape; }
  }
  return { shape: bestShape, n: rows.length, logLikelihood: bestLL };
}
function maxNbGoals(mu: number, shape: number): number {
  let p = nbPmf(0, mu, shape), cumulative = p, y = 0;
  while (1 - cumulative > 1e-12 && y < 250) {
    y++;
    p *= ((y - 1 + shape) / y) * (mu / (shape + mu));
    cumulative += p;
  }
  if (!Number.isFinite(cumulative) || cumulative < 0.999999999) abort('Negative-binomial tail did not converge.');
  return y;
}
function distribution(r: Fixture, shape: number): Cell[] {
  const maxH = Math.max(poissonTailSafeMaxGoals(r.lambdaHome), maxNbGoals(r.lambdaHome, shape));
  const maxA = Math.max(poissonTailSafeMaxGoals(r.lambdaAway), maxNbGoals(r.lambdaAway, shape));
  const hp = Array.from({ length: maxH + 1 }, (_, y) => nbPmf(y, r.lambdaHome, shape));
  const ap = Array.from({ length: maxA + 1 }, (_, y) => nbPmf(y, r.lambdaAway, shape));
  const cells: Cell[] = []; let mass = 0;
  for (let h = 0; h <= maxH; h++) for (let a = 0; a <= maxA; a++) {
    const p = hp[h] * ap[a];
    if (!Number.isFinite(p) || p < 0) abort('Invalid score probability for ' + r.fixtureId);
    cells.push({ home: h, away: a, probability: p }); mass += p;
  }
  if (!Number.isFinite(mass) || Math.abs(1 - mass) > 1e-8) abort('Score matrix tail mass failed for ' + r.fixtureId + ': ' + mass);
  for (const c of cells) c.probability /= mass;
  return cells;
}
function score(r: Fixture, shape: number): Score {
  const cells = distribution(r, shape);
  const actualKey = r.actualHomeGoals + '-' + r.actualAwayGoals;
  const actual = cells.find(c => c.home + '-' + c.away === actualKey);
  const logLoss = -Math.log(Math.max(EPS, actual?.probability ?? 0));
  let brier = 0;
  for (const c of cells) {
    const y = c.home + '-' + c.away === actualKey ? 1 : 0;
    brier += (c.probability - y) ** 2;
  }
  const top = [...cells].sort((a,b) => b.probability - a.probability || a.home - b.home || a.away - b.away)
    .slice(0, 5).map(c => c.home + '-' + c.away);
  return { logLoss, brier, top1: top[0] === actualKey, top3: top.slice(0,3).includes(actualKey), top5: top.includes(actualKey) };
}
function summarize(rows: Fixture[], shapes: Map<string, number>) {
  const base = rows.map(r => score(r, 1e6));
  const cand = rows.map(r => score(r, shapes.get(r.league) ?? 1e6));
  const avg = (xs: number[]) => xs.reduce((a,b) => a+b, 0) / Math.max(1, xs.length);
  const bLL = base.map(x => x.logLoss), cLL = cand.map(x => x.logLoss);
  const bBr = base.map(x => x.brier), cBr = cand.map(x => x.brier);
  return {
    n: rows.length,
    poisson: { exactScoreLogLoss: avg(bLL), multiclassBrier: avg(bBr),
      top1Pct: 100*avg(base.map(x=>Number(x.top1))), top3Pct: 100*avg(base.map(x=>Number(x.top3))),
      top5Pct: 100*avg(base.map(x=>Number(x.top5))) },
    candidate: { exactScoreLogLoss: avg(cLL), multiclassBrier: avg(cBr),
      top1Pct: 100*avg(cand.map(x=>Number(x.top1))), top3Pct: 100*avg(cand.map(x=>Number(x.top3))),
      top5Pct: 100*avg(cand.map(x=>Number(x.top5))) },
    paired: { logLoss: pairedBootstrapDifference(bLL,cLL,{replicates:10000,seed:20261221}),
      brier: pairedBootstrapDifference(bBr,cBr,{replicates:10000,seed:20261222}),
      top1DeltaPct:100*avg(cand.map((x,i)=>Number(x.top1)-Number(base[i].top1))),
      top3DeltaPct:100*avg(cand.map((x,i)=>Number(x.top3)-Number(base[i].top3))),
      top5DeltaPct:100*avg(cand.map((x,i)=>Number(x.top5)-Number(base[i].top5))) },
    raw:{baselineLogLoss:bLL,candidateLogLoss:cLL}
  };
}
function clean(x: ReturnType<typeof summarize>) { const {raw:_raw,...rest}=x; return rest; }

async function main() {
  const raw = await readFile(INPUT,'utf8');
  const manifest = JSON.parse(await readFile(MANIFEST,'utf8'));
  const rows = JSON.parse(raw) as Fixture[];
  const sha = createHash('sha256').update(raw).digest('hex');
  if (rows.length!==933 || manifest.fixtureCount!==933 || manifest.inputSha256!==sha) abort('Frozen 933 input or manifest hash mismatch.');
  const ids = new Set<string>();
  for (const r of rows) {
    if (!r.fixtureId || ids.has(r.fixtureId)) abort('Duplicate or missing fixture ID.');
    ids.add(r.fixtureId);
    if (r.sourceCohort!=='exploratory-933' || r.walkForwardAsOf!==true) abort('Non-walk-forward row found.');
    if (r.matchDate>=manifest.holdoutStartDate || Date.parse(r.historyCutoffUtc)>=Date.parse(r.kickoffUtc)) abort('Hold-out or post-kickoff information detected.');
    if (![r.lambdaHome,r.lambdaAway].every(x=>Number.isFinite(x)&&x>0)) abort('Invalid lambda.');
    if (![r.actualHomeGoals,r.actualAwayGoals].every(x=>Number.isInteger(x)&&x>=0)) abort('Invalid actual score.');
  }
  const sorted=[...rows].sort((a,b)=>a.matchDate.localeCompare(b.matchDate)||a.kickoffUtc.localeCompare(b.kickoffUtc)||a.fixtureId.localeCompare(b.fixtureId));
  const train=sorted.slice(0,TRAIN_N), valid=sorted.slice(TRAIN_N);
  if(train.length!==TRAIN_N||valid.length!==VALID_N||train.at(-1)!.matchDate>=valid[0].matchDate) abort('Frozen chronological 594/339 split changed.');
  const trainByLeague=new Map<string,Fixture[]>();
  for(const r of train) trainByLeague.set(r.league,[...(trainByLeague.get(r.league)??[]),r]);
  const pooledFit=fitShape(train), localFit:Record<string,unknown>={}, localShapes=new Map<string,number>(), pooledShapes=new Map<string,number>();
  for(const league of new Set(valid.map(r=>r.league))){
    const sample=trainByLeague.get(league)??[], useLocal=sample.length>=MIN_LOCAL_TRAIN;
    const fit=useLocal?fitShape(sample):pooledFit;
    localShapes.set(league,fit.shape); pooledShapes.set(league,pooledFit.shape);
    localFit[league]={trainingRows:sample.length,shape:fit.shape,fittedLocally:useLocal,
      varianceModel: 'Var(goals)=mu+mu^2/shape', fallback:useLocal?null:'Insufficient league training sample; pooled training-only shape used'};
  }
  const localOverall=summarize(valid,localShapes), pooledOverall=summarize(valid,pooledShapes);
  const leagues=[...new Set(valid.map(r=>r.league))].sort(), perLeague:Record<string,unknown>={}, localP:number[]=[], pooledP:number[]=[];
  for(const [i,league] of leagues.entries()){
    const subset=valid.filter(r=>r.league===league);
    const l=summarize(subset,new Map([[league,localShapes.get(league)??1e6]]));
    const p=summarize(subset,new Map([[league,pooledFit.shape]]));
    const lp=pairedBootstrapDifference(l.raw.baselineLogLoss,l.raw.candidateLogLoss,{replicates:10000,seed:20261250+i});
    const pp=pairedBootstrapDifference(p.raw.baselineLogLoss,p.raw.candidateLogLoss,{replicates:10000,seed:20261270+i});
    localP.push(lp.pValue); pooledP.push(pp.pValue);
    perLeague[league]={n:subset.length,trainingFit:localFit[league],local:{...clean(l),pairedLogLoss:lp},pooled:{...clean(p),pairedLogLoss:pp}};
  }
  const localHolm=holmAdjust(localP),pooledHolm=holmAdjust(pooledP);
  leagues.forEach((league,i)=>{(perLeague[league] as any).local.pairedLogLoss.holmAdjustedP=localHolm[i];(perLeague[league] as any).pooled.pairedLogLoss.holmAdjustedP=pooledHolm[i];});
  const overallHolm=holmAdjust([localOverall.paired.logLoss.pValue,pooledOverall.paired.logLoss.pValue]);
  const report={
    status:'NEGATIVE_BINOMIAL_EXACT_SCORE_FROZEN_933_COMPLETE',
    protocol:'Exact-score-only independent Negative Binomial goals with shared per-league shape; mean lambdas preserved; shape fitted by training likelihood on fixed 594 training rows only; untouched final 339 chronological validation rows; no hold-out opened.',
    input:{path:INPUT,sha256:sha,fixtureCount:rows.length,firstMatchDate:sorted[0].matchDate,lastMatchDate:sorted.at(-1)!.matchDate},
    split:{tuningRows:train.length,validationRows:valid.length,tuningFirstDate:train[0].matchDate,tuningLastDate:train.at(-1)!.matchDate,validationFirstDate:valid[0].matchDate,validationLastDate:valid.at(-1)!.matchDate,uniqueFixtureIds:ids.size,droppedRows:0},
    calibration:{pooledTrainingFit:pooledFit,leagueFits:localFit,shapeGrid:{min:0.1,max:1000,logSteps:121,includesPoissonLimit:true}},
    overall:{
      leagueSpecific:{...clean(localOverall),pairedLogLoss:localOverall.paired.logLoss,pairedBrier:localOverall.paired.brier,holmAdjustedLogLossP:overallHolm[0]},
      pooled:{...clean(pooledOverall),pairedLogLoss:pooledOverall.paired.logLoss,pairedBrier:pooledOverall.paired.brier,holmAdjustedLogLossP:overallHolm[1]}
    },
    perLeague,
    conclusions:{localLogLossImproved:localOverall.candidate.exactScoreLogLoss<localOverall.poisson.exactScoreLogLoss,
      pooledLogLossImproved:pooledOverall.candidate.exactScoreLogLoss<pooledOverall.poisson.exactScoreLogLoss,
      localStatisticallySupported:overallHolm[0]<0.05&&localOverall.paired.logLoss.confidence95[0]>0,
      pooledStatisticallySupported:overallHolm[1]<0.05&&pooledOverall.paired.logLoss.confidence95[0]>0,
      productionChanged:false,holdoutOpened:false}
  };
  await mkdir('artifacts',{recursive:true}); await writeFile(OUTPUT,JSON.stringify(report,null,2));
  console.log('[NEGATIVE_BINOMIAL_EXACT_SCORE_933_FINAL]',JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
