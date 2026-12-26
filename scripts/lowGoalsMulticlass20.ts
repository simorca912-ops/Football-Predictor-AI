import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; lambdaHome: number; lambdaAway: number;
  actualHomeGoals: number; actualAwayGoals: number; sourceCohort: string; walkForwardAsOf: boolean; historyCutoffUtc: string;
};
type Label = 0 | 1 | 2 | 3;
type Model = { ridge: number; weights: number[][]; means: number[]; scales: number[] };
const INPUT = 'research-data/top5-exact-score-frozen-933.json';
const MANIFEST = 'research-data/top5-exact-score-frozen-933-manifest.json';
const OUTPUT = 'artifacts/low-goals-multiclass-20.json';
const EPS = 1e-12;
const CLASSES: Label[] = [0, 1, 2, 3];

function fail(message: string): never { throw new Error('[LOW_GOALS_MULTICLASS] ' + message); }
function mean(values: number[]): number { return values.reduce((s, x) => s + x, 0) / Math.max(1, values.length); }
function label(f: Fixture): Label { const n = f.actualHomeGoals + f.actualAwayGoals; return (n >= 3 ? 3 : n) as Label; }
function features(f: Fixture): number[] {
  const h = f.lambdaHome, a = f.lambdaAway, t = h + a, d = h - a;
  return [Math.log(Math.max(EPS, h)), Math.log(Math.max(EPS, a)), t, d, t * t / 10, h * a, h * h / 10, a * a / 10];
}
function softmax(z: number[]): number[] {
  const m = Math.max(...z), e = z.map(v => Math.exp(Math.max(-40, Math.min(40, v - m))));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map(v => v / s);
}
function fit(rows: Fixture[], ridge: number): Model {
  if (rows.length < 30) fail('insufficient fit rows');
  const raw = rows.map(features), width = raw[0].length;
  const means = Array.from({ length: width }, (_, j) => mean(raw.map(r => r[j])));
  const scales = Array.from({ length: width }, (_, j) => Math.sqrt(mean(raw.map(r => (r[j] - means[j]) ** 2))) || 1);
  const X = raw.map(r => [1, ...r.map((v, j) => (v - means[j]) / scales[j])]);
  const weights = Array.from({ length: 4 }, () => Array(X[0].length).fill(0) as number[]);
  const ys = rows.map(label), lr = 0.025;
  for (let iter = 0; iter < 4500; iter++) {
    const grad = Array.from({ length: 4 }, () => Array(X[0].length).fill(0) as number[]);
    for (let i = 0; i < X.length; i++) {
      const p = softmax(weights.map(w => w.reduce((s, v, j) => s + v * X[i][j], 0)));
      for (let c = 0; c < 4; c++) {
        const err = p[c] - Number(ys[i] === c);
        for (let j = 0; j < X[i].length; j++) grad[c][j] += err * X[i][j];
      }
    }
    let change = 0;
    for (let c = 0; c < 4; c++) for (let j = 0; j < X[0].length; j++) {
      const g = grad[c][j] / X.length + (j === 0 ? 0 : ridge * weights[c][j]);
      const step = lr * g;
      weights[c][j] -= step;
      change += Math.abs(step);
    }
    if (change < 1e-7) break;
  }
  return { ridge, weights, means, scales };
}
function predict(model: Model, rows: Fixture[]): number[][] {
  return rows.map(f => {
    const x = [1, ...features(f).map((v, j) => (v - model.means[j]) / model.scales[j])];
    return softmax(model.weights.map(w => w.reduce((s, v, j) => s + v * x[j], 0)));
  });
}
function multiclassMetrics(rows: Fixture[], probs: number[][]) {
  const ys = rows.map(label), preds = probs.map(p => p.indexOf(Math.max(...p)));
  const perClass = CLASSES.map(c => {
    const tp = ys.filter((y, i) => y === c && preds[i] === c).length;
    const actual = ys.filter(y => y === c).length, predicted = preds.filter(y => y === c).length;
    return { class: c === 3 ? '3+' : String(c), actual, predicted, precisionPct: predicted ? 100 * tp / predicted : null, recallPct: actual ? 100 * tp / actual : null };
  });
  const recalls = perClass.map(x => x.recallPct).filter((x): x is number => x !== null);
  return {
    n: rows.length, accuracyPct: 100 * mean(preds.map((p, i) => Number(p === ys[i]))),
    macroRecallPct: mean(recalls),
    multiclassBrier: mean(probs.map((p, i) => p.reduce((s, v, c) => s + (v - Number(ys[i] === c)) ** 2, 0))),
    multiclassLogLoss: mean(probs.map((p, i) => -Math.log(Math.max(EPS, p[ys[i]])))),
    perClass, confusion: CLASSES.map(c => ({ actualClass: c === 3 ? '3+' : String(c), predictedCounts: CLASSES.map(k => preds.filter((p, i) => ys[i] === c && p === k).length) })),
  };
}
function binaryMetrics(rows: Fixture[], probs: number[], actuals: number[], threshold: number) {
  const pred = probs.map(p => Number(p >= threshold));
  const tp = actuals.filter((y, i) => y === 1 && pred[i] === 1).length;
  const tn = actuals.filter((y, i) => y === 0 && pred[i] === 0).length;
  const fp = pred.filter((p, i) => p === 1 && actuals[i] === 0).length;
  const fn = pred.filter((p, i) => p === 0 && actuals[i] === 1).length;
  return {
    n: rows.length, threshold, accuracyPct: 100 * mean(pred.map((p, i) => Number(p === actuals[i]))),
    balancedAccuracyPct: 50 * ((tp + fn ? tp / (tp + fn) : 0) + (tn + fp ? tn / (tn + fp) : 0)),
    precisionPct: tp + fp ? 100 * tp / (tp + fp) : null,
    recallPct: tp + fn ? 100 * tp / (tp + fn) : null,
    specificityPct: tn + fp ? 100 * tn / (tn + fp) : null,
    predictedPositive: pred.filter(x => x === 1).length, actualPositive: actuals.filter(x => x === 1).length,
    confusion: { tp, fp, tn, fn },
  };
}
function chooseThreshold(rows: Fixture[], probs: number[], actuals: number[]) {
  let best = { threshold: 0.5, value: -1, metrics: null as ReturnType<typeof binaryMetrics> | null };
  for (let step = 20; step <= 80; step++) {
    const t = step / 100, m = binaryMetrics(rows, probs, actuals, t);
    if (m.balancedAccuracyPct > best.value + 1e-9) best = { threshold: t, value: m.balancedAccuracyPct, metrics: m };
  }
  return best;
}
function poissonPmf(mu: number): number[] {
  const out = [Math.exp(-mu)];
  for (let k = 1; k < 100; k++) { out.push(out[k - 1] * mu / k); if (k > mu + 15 && out[k] < 1e-13) break; }
  return out;
}
function poissonClasses(f: Fixture): number[] {
  const h = poissonPmf(f.lambdaHome), a = poissonPmf(f.lambdaAway), total = Array(h.length + a.length - 1).fill(0) as number[];
  for (let i = 0; i < h.length; i++) for (let j = 0; j < a.length; j++) total[i + j] += h[i] * a[j];
  const p0 = total[0] ?? 0, p1 = total[1] ?? 0, p2 = total[2] ?? 0;
  return [p0, p1, p2, Math.max(EPS, 1 - p0 - p1 - p2)];
}
function evaluateTargets(rows: Fixture[], probs: number[][], thresholds: { under15: number; under20: number; zero: number }) {
  const under15Rows = rows, under15P = probs.map(p => p[0] + p[1]), under15Y = rows.map(f => Number(f.actualHomeGoals + f.actualAwayGoals <= 1));
  const decisive = rows.map((f, i) => ({ f, p: probs[i] })).filter(x => x.f.actualHomeGoals + x.f.actualAwayGoals !== 2);
  const under20P = decisive.map(x => (x.p[0] + x.p[1]) / Math.max(EPS, x.p[0] + x.p[1] + x.p[3]));
  const under20Y = decisive.map(x => Number(x.f.actualHomeGoals + x.f.actualAwayGoals <= 1));
  const zeroRows = rows, zeroP = probs.map(p => p[0]), zeroY = rows.map(f => Number(f.actualHomeGoals + f.actualAwayGoals === 0));
  return {
    under15: binaryMetrics(under15Rows, under15P, under15Y, thresholds.under15),
    asianUnder20ExPush: binaryMetrics(decisive.map(x => x.f), under20P, under20Y, thresholds.under20),
    exact00: binaryMetrics(zeroRows, zeroP, zeroY, thresholds.zero),
    pushesAtExactly2: rows.filter(f => f.actualHomeGoals + f.actualAwayGoals === 2).length,
  };
}
async function main() {
  const raw = await readFile(INPUT, 'utf8'), manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const fixtures = JSON.parse(raw) as Fixture[], hash = createHash('sha256').update(raw).digest('hex');
  if (fixtures.length !== manifest.fixtureCount || hash !== manifest.inputSha256 || manifest.holdoutRowsRead !== 0) fail('frozen cohort manifest/hash mismatch');
  const ids = new Set<string>();
  for (const f of fixtures) {
    if (!f.fixtureId || ids.has(f.fixtureId)) fail('duplicate/missing fixture id'); ids.add(f.fixtureId);
    if (!f.walkForwardAsOf || f.sourceCohort !== 'exploratory-933') fail('fixture is not marked walk-forward');
    if (Date.parse(f.historyCutoffUtc) >= Date.parse(f.kickoffUtc)) fail('pre-kickoff barrier violation');
    if (!(f.lambdaHome > 0 && f.lambdaAway > 0)) fail('invalid frozen lambda');
    if (![f.actualHomeGoals, f.actualAwayGoals].every(x => Number.isInteger(x) && x >= 0)) fail('invalid score');
  }
  fixtures.sort((a,b) => a.matchDate.localeCompare(b.matchDate) || a.kickoffUtc.localeCompare(b.kickoffUtc) || a.fixtureId.localeCompare(b.fixtureId));
  const train = fixtures.slice(0,594), validation = fixtures.slice(594);
  if (fixtures.length !== 933 || train.length !== 594 || validation.length !== 339 || train.at(-1)!.matchDate >= validation[0].matchDate) fail('chronological split mismatch');
  const ridges = [0.001,0.01,0.1,1,10], foldStarts = [0.6,0.7,0.8,0.9].map(x => Math.floor(train.length*x));
  const cv = ridges.map(ridge => {
    const allRows: Fixture[] = [], allProbs: number[][] = [], folds = [];
    for (let i=0;i<foldStarts.length;i++) {
      const fitEnd=foldStarts[i], end=i+1<foldStarts.length?foldStarts[i+1]:train.length;
      const fitRows=train.slice(0,fitEnd), valRows=train.slice(fitEnd,end);
      if (fitRows.length<100 || !valRows.length) continue;
      const m=fit(fitRows,ridge), p=predict(m,valRows);
      allRows.push(...valRows); allProbs.push(...p);
      folds.push({fitRows:fitRows.length,validationRows:valRows.length,metrics:multiclassMetrics(valRows,p)});
    }
    const loss=mean(allProbs.map((p,i)=>-Math.log(Math.max(EPS,p[label(allRows[i])]))));
    return {ridge,oofRows:allRows,oofProbabilities:allProbs,oofLogLoss:loss,folds};
  }).sort((a,b)=>a.oofLogLoss-b.oofLogLoss);
  const selected=cv[0], oof=selected.oofProbabilities, oofRows=selected.oofRows;
  const under15Threshold=chooseThreshold(oofRows,oof.map(p=>p[0]+p[1]),oofRows.map(f=>Number(f.actualHomeGoals+f.actualAwayGoals<=1))).threshold;
  const decisiveOof=oofRows.map((f,i)=>({f,p:oof[i]})).filter(x=>x.f.actualHomeGoals+x.f.actualAwayGoals!==2);
  const under20Threshold=chooseThreshold(decisiveOof.map(x=>x.f),decisiveOof.map(x=>(x.p[0]+x.p[1])/Math.max(EPS,x.p[0]+x.p[1]+x.p[3])),decisiveOof.map(x=>Number(x.f.actualHomeGoals+x.f.actualAwayGoals<=1))).threshold;
  const zeroThreshold=chooseThreshold(oofRows,oof.map(p=>p[0]),oofRows.map(f=>Number(f.actualHomeGoals+f.actualAwayGoals===0))).threshold;
  const model=fit(train,selected.ridge), valProbs=predict(model,validation), poissonProbs=validation.map(poissonClasses);
  const targetThresholds={under15:under15Threshold,under20:under20Threshold,zero:zeroThreshold};
  const report={
    status:'EXPLORATORY_ONLY',
    objective:'Learn total-goal classes 0, 1, 2, 3+; then derive exact 0-0, Under 1.5, and Asian Under 2.0 conditional on non-push. Exactly 2 goals remains a separate Push for Asian 2.0 scoring.',
    source:'Frozen 933 ESPN-derived pre-kickoff lambda cohort; no odds or bookmaker data.',
    split:{train:train.length,validation:validation.length,trainEnd:train.at(-1)!.matchDate,validationStart:validation[0].matchDate,validationEnd:validation.at(-1)!.matchDate,validationPushes:validation.filter(f=>f.actualHomeGoals+f.actualAwayGoals===2).length},
    modelSelection:{method:'Expanding-window walk-forward CV on training rows only; select ridge by multiclass OOF log loss.',selectedRidge:selected.ridge,cvRidges:cv.map(x=>({ridge:x.ridge,oofLogLoss:x.oofLogLoss,folds:x.folds})),oofRows:selected.oofRows.length,thresholdsFitFromTrainingOOF:targetThresholds},
    multiclass:{logisticMeta:multiclassMetrics(validation,valProbs),independentPoisson:multiclassMetrics(validation,poissonProbs)},
    targetMetrics:{logisticMeta:evaluateTargets(validation,valProbs,targetThresholds),independentPoisson:evaluateTargets(validation,poissonProbs,targetThresholds)},
    classProbabilities:{meanPredicted:CLASSES.map(c=>mean(valProbs.map(p=>p[c]))),actualRates:CLASSES.map(c=>mean(validation.map(f=>Number(label(f)===c))))},
    guardrails:{oddsUsed:false,holdoutUsedForFitting:false,productionChanged:false,poissonChanged:false,uiChanged:false,merged:false},
    limitations:['Exploratory 933-match cohort across 10 leagues; not enough for adoption.','Thresholds are selected only from expanding-window OOF predictions on training data.','Validation is used once for final reporting only.','The binary Asian Under 2.0 view excludes exactly two goals as Push; multiclass training still learns class 2.'],
  };
  await mkdir('artifacts',{recursive:true}); await writeFile(OUTPUT,JSON.stringify(report,null,2)+'\n');
  console.log('[LOW_GOALS_MULTICLASS]',JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
