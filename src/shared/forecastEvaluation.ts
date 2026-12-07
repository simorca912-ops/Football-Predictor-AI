export type BinaryForecast = { probability: number; actual: 0 | 1 };
export type ThreeWayForecast = { probabilities: [number, number, number]; actual: 0 | 1 | 2 };
export type DatedFixture<T> = { date: string; value: T };
export type ChronologicalPartitions<T> = { tuning: T[]; calibration: T[]; holdout: T[]; cutoffs: { tuningEnd: string; calibrationEnd: string; holdoutStart: string } };
const EPS = 1e-12;
const clamp = (p: number) => Math.max(EPS, Math.min(1 - EPS, p));

export function binaryForecastMetrics(rows: BinaryForecast[]) {
  if (!rows.length) throw new Error('Binary metrics require at least one forecast');
  let logLoss = 0, brier = 0, correct = 0;
  for (const row of rows) {
    if (!Number.isFinite(row.probability) || row.probability < 0 || row.probability > 1) throw new Error('Invalid binary probability');
    logLoss -= row.actual ? Math.log(clamp(row.probability)) : Math.log(clamp(1 - row.probability));
    brier += (row.probability - row.actual) ** 2;
    if ((row.probability >= 0.5 ? 1 : 0) === row.actual) correct++;
  }
  return { n: rows.length, logLoss: logLoss / rows.length, brier: brier / rows.length, accuracy: correct / rows.length };
}

export function threeWayForecastMetrics(rows: ThreeWayForecast[]) {
  if (!rows.length) throw new Error('1X2 metrics require at least one forecast');
  let logLoss = 0, brier = 0, rps = 0, correct = 0;
  for (const row of rows) {
    const ps = row.probabilities;
    if (ps.some(p => !Number.isFinite(p) || p < 0 || p > 1) || Math.abs(ps.reduce((a,b)=>a+b,0)-1) > 1e-6) throw new Error('Invalid 1X2 probability vector');
    logLoss -= Math.log(Math.max(EPS, ps[row.actual]));
    brier += ps.reduce((sum,p,i)=>sum+(p-(i===row.actual?1:0))**2,0);
    const c0 = ps[0] - (row.actual <= 0 ? 1 : 0);
    const c1 = ps[0] + ps[1] - (row.actual <= 1 ? 1 : 0);
    rps += (c0*c0 + c1*c1) / 2;
    if (ps.indexOf(Math.max(...ps)) === row.actual) correct++;
  }
  return { n: rows.length, logLoss: logLoss / rows.length, brier: brier / rows.length, rps: rps / rows.length, accuracy: correct / rows.length };
}

export function chronologicalPartitions<T>(rows: DatedFixture<T>[], tuningShare = 0.6, calibrationShare = 0.2): ChronologicalPartitions<T> {
  if (!(tuningShare > 0 && calibrationShare > 0 && tuningShare + calibrationShare < 1)) throw new Error('Invalid chronological split shares');
  const sorted = [...rows].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
  if (sorted.some(r=>!Number.isFinite(Date.parse(r.date)))) throw new Error('Invalid fixture date');
  const days = [...new Set(sorted.map(r=>r.date.slice(0,10)))].sort();
  if (days.length < 3) throw new Error('At least three distinct fixture dates are required');
  const t = Math.max(1, Math.min(days.length-2, Math.floor(days.length*tuningShare)));
  const c = Math.max(t+1, Math.min(days.length-1, Math.floor(days.length*(tuningShare+calibrationShare))));
  const tuningDays = new Set(days.slice(0,t)), calibrationDays = new Set(days.slice(t,c)), holdoutDays = new Set(days.slice(c));
  const tuning=sorted.filter(r=>tuningDays.has(r.date.slice(0,10))).map(r=>r.value);
  const calibration=sorted.filter(r=>calibrationDays.has(r.date.slice(0,10))).map(r=>r.value);
  const holdout=sorted.filter(r=>holdoutDays.has(r.date.slice(0,10))).map(r=>r.value);
  if (!tuning.length || !calibration.length || !holdout.length) throw new Error('Chronological split produced an empty partition');
  return { tuning, calibration, holdout, cutoffs: { tuningEnd: days[t-1], calibrationEnd: days[c-1], holdoutStart: days[c] } };
}

export function assertStrictlyPrior(targetDate: string, sourceDates: string[], bufferMs = 0) {
  const target = Date.parse(targetDate);
  if (!Number.isFinite(target) || bufferMs < 0) throw new Error('Invalid target date or buffer');
  const cutoff = target - bufferMs;
  const targetDay = new Date(target).toISOString().slice(0,10);
  const violations = sourceDates.filter(date => {
    const sourceTime = Date.parse(date);
    if (!Number.isFinite(sourceTime)) return true;
    const sourceDay = new Date(sourceTime).toISOString().slice(0,10);
    return sourceDay >= targetDay || sourceTime >= cutoff;
  });
  if (violations.length) throw new Error('Data leakage: source records are not strictly prior to target cutoff: ' + violations.join(','));
  return { ok: true as const, cutoff: new Date(cutoff).toISOString(), checked: sourceDates.length };
}

export function calibrationBins(rows: BinaryForecast[], binCount = 10) {
  if (!rows.length || !Number.isInteger(binCount) || binCount < 2) throw new Error('Invalid calibration input');
  return Array.from({length:binCount},(_,i)=>{
    const lower=i/binCount, upper=(i+1)/binCount;
    const members=rows.filter(r=>r.probability>=lower && (i===binCount-1 ? r.probability<=upper : r.probability<upper));
    return { lower, upper, n:members.length, meanPredicted:members.length?members.reduce((s,r)=>s+r.probability,0)/members.length:null, observedRate:members.length?members.reduce((s,r)=>s+r.actual,0)/members.length:null };
  });
}

export function pairedBootstrapDifference(baselineLosses: number[], candidateLosses: number[], options: { replicates?: number; seed?: number } = {}) {
  if (!baselineLosses.length || baselineLosses.length !== candidateLosses.length) throw new Error('Paired losses must have equal non-zero lengths');
  if ([...baselineLosses,...candidateLosses].some(x=>!Number.isFinite(x))) throw new Error('Loss arrays must be finite');
  const n=baselineLosses.length, reps=options.replicates??10000;
  if (!Number.isInteger(reps)||reps<1000) throw new Error('At least 1000 bootstrap replicates are required');
  let state=(options.seed??20261207)>>>0;
  const random=()=>{state=(1664525*state+1013904223)>>>0;return state/4294967296;};
  const paired=baselineLosses.map((x,i)=>x-candidateLosses[i]);
  const observed=paired.reduce((a,b)=>a+b,0)/n;
  const samples:number[]=[];
  for(let r=0;r<reps;r++){let sum=0;for(let i=0;i<n;i++)sum+=paired[Math.floor(random()*n)];samples.push(sum/n);}
  samples.sort((a,b)=>a-b);
  const quantile=(q:number)=>samples[Math.min(reps-1,Math.max(0,Math.floor(q*(reps-1))))];
  const lower=quantile(.025),upper=quantile(.975);
  const pValue=Math.min(1,2*Math.min((samples.filter(x=>x<=0).length+1)/(reps+1),(samples.filter(x=>x>=0).length+1)/(reps+1)));
  return { n, observedMeanImprovement: observed, confidence95: [lower,upper] as [number,number], pValue, replicates: reps };
}

export function holmAdjust(pValues: number[]) {
  if (pValues.some(p=>!Number.isFinite(p)||p<0||p>1)) throw new Error('Invalid p-value');
  const order=pValues.map((p,index)=>({p,index})).sort((a,b)=>a.p-b.p);
  const adjusted=Array(pValues.length).fill(1);
  let running=0;
  order.forEach((item,rank)=>{running=Math.max(running,Math.min(1,(pValues.length-rank)*item.p));adjusted[item.index]=running;});
  return adjusted;
}
