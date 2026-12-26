import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

type Fixture = {
  fixtureId: string; matchDate: string; kickoffUtc: string; lambdaHome: number; lambdaAway: number;
  actualHomeGoals: number; actualAwayGoals: number; sourceCohort: string; walkForwardAsOf: boolean; historyCutoffUtc: string;
};
type Model = 'Poisson' | 'BivariatePoisson' | 'NegativeBinomial' | 'ZeroInflatedPoisson' | 'DiscreteWeibull';
type Params = { shape?: number; pi?: number; beta?: number; common?: number };
const INPUT = 'research-data/top5-exact-score-frozen-933.json';
const MANIFEST = 'research-data/top5-exact-score-frozen-933-manifest.json';
const OUTPUT = 'artifacts/over-under-20-benchmark-100.json';
const EPS = 1e-12;

function fail(message: string): never { throw new Error('[OVER_UNDER_25_BENCHMARK] ' + message); }
function mean(values: number[]): number { return values.reduce((s, x) => s + x, 0) / Math.max(1, values.length); }
function poissonPmf(lambda: number): number[] {
  const out = [Math.exp(-lambda)];
  for (let k = 1; k < 5000; k++) {
    out.push(out[k - 1] * lambda / k);
    if (k > lambda + 10 && 1 - out.reduce((s, x) => s + x, 0) < 1e-13) break;
  }
  return normalize(out);
}
function negativeBinomialPmf(mu: number, shape: number): number[] {
  const out = [Math.pow(shape / (shape + mu), shape)];
  for (let k = 1; k < 5000; k++) {
    out.push(out[k - 1] * ((shape + k - 1) / k) * (mu / (shape + mu)));
    if (k > mu + 10 && 1 - out.reduce((s, x) => s + x, 0) < 1e-13) break;
  }
  return normalize(out);
}
const discreteWeibullCache = new Map<string, number[]>();
function discreteWeibullPmf(mu: number, beta: number): number[] {
  const cacheKey = mu.toFixed(4) + ':' + beta;
  const cached = discreteWeibullCache.get(cacheKey);
  if (cached) return cached;
  let low = 1e-8, high = 50;
  for (let i = 0; i < 55; i++) {
    const s = (low + high) / 2;
    let expected = 0;
    for (let k = 1; k < 3000; k++) {
      const tail = Math.exp(-s * Math.pow(k, beta));
      expected += tail;
      if (tail < 1e-12) break;
    }
    if (expected > mu) low = s; else high = s;
  }
  const scale = (low + high) / 2, out: number[] = [];
  for (let k = 0; k < 3000; k++) {
    const p = Math.exp(-scale * Math.pow(k, beta)) - Math.exp(-scale * Math.pow(k + 1, beta));
    out.push(Math.max(0, p));
    if (k > mu + 20 && Math.exp(-scale * Math.pow(k + 1, beta)) < 1e-12) break;
  }
  const result = normalize(out);
  discreteWeibullCache.set(cacheKey, result);
  return result;
}
function normalize(values: number[]): number[] {
  const total = values.reduce((s, x) => s + x, 0);
  if (!(total > 0) || !Number.isFinite(total)) fail('invalid probability mass');
  return values.map(x => x / total);
}
function convolve(a: number[], b: number[]): number[] {
  const out = Array(a.length + b.length - 1).fill(0) as number[];
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  return normalize(out);
}
function overProbability(f: Fixture, model: Model, params: Params = {}): number {
  const marginal = (mu: number): number[] => {
    if (model === 'NegativeBinomial') return negativeBinomialPmf(mu, params.shape ?? 10);
    if (model === 'DiscreteWeibull') return discreteWeibullPmf(mu, params.beta ?? 1);
    if (model === 'ZeroInflatedPoisson') {
      const pi = params.pi ?? 0, p = poissonPmf(mu).map(x => x * (1 - pi));
      p[0] += pi;
      return normalize(p);
    }
    return poissonPmf(mu);
  };
  if (model === 'BivariatePoisson') {
    const common = Math.max(0, Math.min(params.common ?? 0, Math.min(f.lambdaHome, f.lambdaAway) * 0.95));
    const h = poissonPmf(f.lambdaHome - common), a = poissonPmf(f.lambdaAway - common), c = poissonPmf(common);
    const independent = convolve(h, a), total = Array(independent.length + 2 * c.length).fill(0) as number[];
    for (let i = 0; i < independent.length; i++) for (let j = 0; j < c.length; j++) total[i + 2 * j] += independent[i] * c[j];
    const p = normalize(total);
    const over = Math.max(0, 1 - p[0] - p[1] - p[2]);
    return over / Math.max(EPS, 1 - p[2]);
  }
  const total = convolve(marginal(f.lambdaHome), marginal(f.lambdaAway));
  const over = Math.max(0, 1 - total[0] - total[1] - total[2]);
  return over / Math.max(EPS, 1 - total[2]);
}
function actualOver(f: Fixture): number { return Number(f.actualHomeGoals + f.actualAwayGoals >= 3); }
function logLoss(p: number, y: number): number { return -Math.log(Math.max(EPS, y ? p : 1 - p)); }
function score(rows: Fixture[], probabilities: number[], threshold = 0.5) {
  const decisive = rows.map((f, i) => ({ fixture: f, probability: probabilities[i] }))
    .filter(x => x.fixture.actualHomeGoals + x.fixture.actualAwayGoals !== 2);
  const labels = decisive.map(x => actualOver(x.fixture));
  const predictions = decisive.map(x => Number(x.probability >= threshold));
  const probs = decisive.map(x => x.probability);
  const tp = labels.filter((y, i) => y === 1 && predictions[i] === 1).length;
  const tn = labels.filter((y, i) => y === 0 && predictions[i] === 0).length;
  const fp = predictions.filter((p, i) => p === 1 && labels[i] === 0).length;
  const fn = predictions.filter((p, i) => p === 0 && labels[i] === 1).length;
  return {
    n: decisive.length, pushes: rows.length - decisive.length,
    accuracyPct: 100 * mean(predictions.map((p, i) => Number(p === labels[i]))),
    brier: mean(probs.map((p, i) => (p - labels[i]) ** 2)),
    logLoss: mean(probs.map((p, i) => logLoss(p, labels[i]))),
    actualOver: labels.filter(x => x === 1).length, actualUnder: labels.filter(x => x === 0).length,
    predictedOver: predictions.filter(x => x === 1).length, predictedUnder: predictions.filter(x => x === 0).length,
    overRecallPct: tp + fn ? 100 * tp / (tp + fn) : null,
    underRecallPct: tn + fp ? 100 * tn / (tn + fp) : null,
    balancedAccuracyPct: 50 * ((tp + fn ? tp / (tp + fn) : 0) + (tn + fp ? tn / (tn + fp) : 0)),
    confusion: { trueOver: tp, falseOver: fp, trueUnder: tn, missedOver: fn },
  };
}
function fitThreshold(rows: Fixture[], probabilities: number[], objective: 'accuracy' | 'balancedAccuracy') {
  let best = { threshold: 0.5, value: -1 };
  for (let step = 30; step <= 70; step++) {
    const threshold = step / 100;
    const metrics = score(rows, probabilities, threshold);
    const value = objective === 'accuracy' ? metrics.accuracyPct : metrics.balancedAccuracyPct;
    if (value > best.value + 1e-9 || (Math.abs(value - best.value) < 1e-9 && Math.abs(threshold - 0.5) < Math.abs(best.threshold - 0.5))) best = { threshold, value };
  }
  return best.threshold;
}
function selectiveScore(rows: Fixture[], probabilities: number[], confidenceThreshold: number) {
  const selected = rows.map((f, i) => ({ actual: actualOver(f), probability: probabilities[i], total: f.actualHomeGoals + f.actualAwayGoals }))
    .filter(x => x.total !== 2 && (x.probability >= confidenceThreshold || x.probability <= 1 - confidenceThreshold))
    .map(x => ({ ...x, pick: x.probability >= confidenceThreshold ? 1 : 0 }));
  const over = selected.filter(x => x.pick === 1), under = selected.filter(x => x.pick === 0);
  const correct = selected.filter(x => x.pick === x.actual).length;
  return {
    selected: selected.length, coveragePct: 100 * selected.length / Math.max(1, rows.filter(f => f.actualHomeGoals + f.actualAwayGoals !== 2).length),
    accuracyPct: selected.length ? 100 * correct / selected.length : null,
    overPicks: over.length, overPrecisionPct: over.length ? 100 * over.filter(x => x.actual === 1).length / over.length : null,
    underPicks: under.length, underPrecisionPct: under.length ? 100 * under.filter(x => x.actual === 0).length / under.length : null,
  };
}
function classifierFeatures(f: Fixture[], variant: 'total' | 'split' | 'full') {
  return f.map(row => {
    const h = row.lambdaHome, a = row.lambdaAway, total = h + a, diff = h - a;
    if (variant === 'total') return [Math.log(total), total * total / 10];
    if (variant === 'split') return [Math.log(total), diff, diff * diff];
    return [Math.log(h), Math.log(a), total, diff, total * total / 10, h * a];
  });
}
function fitLogistic(train: Fixture[], variant: 'total' | 'split' | 'full', ridge: number) {
  const raw = classifierFeatures(train, variant), width = raw[0].length;
  const means = Array.from({length: width}, (_,j) => mean(raw.map(x => x[j])));
  const scales = Array.from({length: width}, (_,j) => Math.sqrt(mean(raw.map(x => (x[j]-means[j])**2))) || 1);
  const x = raw.map(row => [1, ...row.map((v,j) => (v-means[j])/scales[j])]);
  const y = train.map(actualOver), dim = width+1;
  let b = Array(dim).fill(0) as number[];
  const sigmoid = (v:number) => 1/(1+Math.exp(-Math.max(-30,Math.min(30,v))));
  for(let iter=0;iter<100;iter++){
    const g=Array(dim).fill(0) as number[], h=Array.from({length:dim},()=>Array(dim).fill(0) as number[]);
    for(let i=0;i<x.length;i++){
      const p=sigmoid(x[i].reduce((s,v,j)=>s+v*b[j],0)), w=Math.max(1e-8,p*(1-p)), e=p-y[i];
      for(let j=0;j<dim;j++){g[j]+=x[i][j]*e;for(let k=0;k<dim;k++)h[j][k]+=w*x[i][j]*x[i][k];}
    }
    for(let j=1;j<dim;j++){g[j]+=ridge*b[j];h[j][j]+=ridge;}
    const delta=solveLinear(h,g);
    let change=0;for(let j=0;j<dim;j++){b[j]-=delta[j];change+=Math.abs(delta[j]);}
    if(change<1e-7)break;
  }
  return {variant,ridge,b,means,scales};
}
function solveLinear(matrix:number[][], vector:number[]) {
  const n=vector.length, a=matrix.map((row,i)=>[...row,vector[i]]);
  for(let i=0;i<n;i++){
    let pivot=i;for(let r=i+1;r<n;r++)if(Math.abs(a[r][i])>Math.abs(a[pivot][i]))pivot=r;
    [a[i],a[pivot]]=[a[pivot],a[i]];
    const div=a[i][i];if(Math.abs(div)<1e-12)continue;
    for(let j=i;j<=n;j++)a[i][j]/=div;
    for(let r=0;r<n;r++)if(r!==i){const m=a[r][i];for(let j=i;j<=n;j++)a[r][j]-=m*a[i][j];}
  }
  return a.map(row=>row[n]);
}
function predictLogistic(model:ReturnType<typeof fitLogistic>, rows:Fixture[]) {
  const sigmoid=(v:number)=>1/(1+Math.exp(-Math.max(-30,Math.min(30,v))));
  return classifierFeatures(rows,model.variant).map(row=>sigmoid([1,...row.map((v,j)=>(v-model.means[j])/model.scales[j])].reduce((s,v,j)=>s+v*model.b[j],0)));
}

function fitPlatt(rows: Fixture[], probabilities: number[]) {
  const xs = probabilities.map(p => Math.log(Math.max(EPS, p) / Math.max(EPS, 1 - p)));
  const ys = rows.map(actualOver);
  let intercept = 0, slope = 1;
  const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
  for (let iter = 0; iter < 100; iter++) {
    let g0 = 0, g1 = 0, h00 = 1e-6, h01 = 0, h11 = 1e-6;
    for (let i = 0; i < xs.length; i++) {
      const p = sigmoid(intercept + slope * xs[i]), error = p - ys[i], weight = p * (1 - p);
      g0 += error; g1 += error * xs[i]; h00 += weight; h01 += weight * xs[i]; h11 += weight * xs[i] * xs[i];
    }
    const det = h00 * h11 - h01 * h01;
    const d0 = (h11 * g0 - h01 * g1) / det, d1 = (-h01 * g0 + h00 * g1) / det;
    intercept -= d0; slope -= d1;
    if (Math.abs(d0) + Math.abs(d1) < 1e-8) break;
  }
  return { intercept, slope, apply: (p: number) => sigmoid(intercept + slope * Math.log(Math.max(EPS, p) / Math.max(EPS, 1 - p))) };
}
function fitByLogLoss(train: Fixture[], model: Model, grid: Params[]): Params {
  return grid.map(params => ({ params, loss: mean(train.map(f => logLoss(overProbability(f, model, params), actualOver(f)))) }))
    .sort((a, b) => a.loss - b.loss)[0].params;
}

function fitLambdaLogistic(train: Fixture[], validation: Fixture[]) {
  const raw = (f: Fixture[]) => f.map(x => {
    const total = x.lambdaHome + x.lambdaAway, diff = Math.abs(x.lambdaHome - x.lambdaAway);
    return [x.lambdaHome, x.lambdaAway, total, diff, total * total, x.lambdaHome * x.lambdaAway];
  });
  const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));
  const fitModel = (rows: Fixture[], lambda: number, classWeighted: boolean) => {
    const trainRaw = raw(rows);
    const means = trainRaw[0].map((_, j) => mean(trainRaw.map(row => row[j])));
    const scales = trainRaw[0].map((_, j) => Math.sqrt(mean(trainRaw.map(row => (row[j] - means[j]) ** 2))) || 1);
    const transform = (items: number[][]) => items.map(row => [1, ...row.map((x, j) => (x - means[j]) / scales[j])]);
    const X = transform(trainRaw), ys = rows.map(actualOver);
    const positives = ys.filter(y => y === 1).length, negatives = ys.length - positives;
    if (positives === 0 || negatives === 0) fail('class-weighted fit requires both classes in every training fold');
    const weights = ys.map(y => classWeighted ? (y === 1 ? ys.length / (2 * positives) : ys.length / (2 * negatives)) : 1);
    const w = Array(X[0].length).fill(0) as number[];
    for (let iter = 0; iter < 2500; iter++) {
      const grad = Array(w.length).fill(0) as number[];
      for (let i = 0; i < X.length; i++) {
        const p = sigmoid(X[i].reduce((s, x, j) => s + x * w[j], 0)), err = (p - ys[i]) * weights[i];
        for (let j = 0; j < w.length; j++) grad[j] += err * X[i][j];
      }
      for (let j = 0; j < w.length; j++) {
        grad[j] = grad[j] / weights.reduce((a,b)=>a+b,0) + (j === 0 ? 0 : lambda * w[j]);
        w[j] -= 0.08 * grad[j];
      }
    }
    const trainProbabilities = X.map(row => sigmoid(row.reduce((sum, x, j) => sum + x * w[j], 0)));
    return {
      lambda, classWeighted, w, means, scales,
      trainLogLoss: mean(trainProbabilities.map((p, i) => logLoss(p, ys[i]))),
      trainWeightedLogLoss: mean(trainProbabilities.map((p, i) => logLoss(p, ys[i]) * weights[i])),
      classWeights: { over: ys.length / (2 * positives), under: ys.length / (2 * negatives) },
    };
  };
  const predict = (model: ReturnType<typeof fitModel>, rows: Fixture[]) => {
    const features = raw(rows).map(row => [1, ...row.map((x, j) => (x - model.means[j]) / model.scales[j])]);
    return features.map(row => sigmoid(row.reduce((s, x, j) => s + x * model.w[j], 0)));
  };
  const lambdas = [0.001, 0.01, 0.1, 1, 10];
  const foldStarts = [0.60, 0.70, 0.80, 0.90].map(x => Math.floor(train.length * x));
  const runVariant = (classWeighted: boolean) => {
    const cvByLambda = lambdas.map(lambda => {
      const oofRows: Fixture[] = [], oofProbabilities: number[] = [], foldReports = [];
      for (let fold = 0; fold < foldStarts.length; fold++) {
        const fitEnd = foldStarts[fold], validationEnd = fold + 1 < foldStarts.length ? foldStarts[fold + 1] : train.length;
        const fitRows = train.slice(0, fitEnd), validationRows = train.slice(fitEnd, validationEnd);
        if (fitRows.length < 30 || validationRows.length === 0) continue;
        const model = fitModel(fitRows, lambda, classWeighted), probabilities = predict(model, validationRows);
        oofRows.push(...validationRows); oofProbabilities.push(...probabilities);
        foldReports.push({
          fitRows: fitRows.length, validationRows: validationRows.length,
          fitOverRatePct: 100 * mean(fitRows.map(actualOver)),
          fitClassWeights: model.classWeights,
          logLoss: mean(probabilities.map((p, i) => logLoss(p, actualOver(validationRows[i])))),
          balancedAccuracyAt05: score(validationRows, probabilities, 0.5).balancedAccuracyPct,
        });
      }
      return { lambda, oofRows, oofProbabilities,
        oofLogLoss: mean(oofProbabilities.map((p, i) => logLoss(p, actualOver(oofRows[i])))), foldReports };
    }).sort((a, b) => a.oofLogLoss - b.oofLogLoss);
    const selected = cvByLambda[0];
    const threshold = fitThreshold(selected.oofRows, selected.oofProbabilities, 'balancedAccuracy');
    const finalModel = fitModel(train, selected.lambda, classWeighted);
    const valP = predict(finalModel, validation);
    const first100 = validation.slice(0, 100), first100P = valP.slice(0, 100);
    return {
      classWeighted,
      selectedL2: selected.lambda,
      selectionMethod: 'expanding-window walk-forward CV; L2 selected by unweighted out-of-fold LogLoss; class weights recalculated within each fold using training rows only',
      crossValidationRows: selected.oofRows.length,
      crossValidationLogLoss: selected.oofLogLoss,
      crossValidationBalancedThreshold: threshold,
      crossValidationMetricsAt05: score(selected.oofRows, selected.oofProbabilities, 0.5),
      crossValidationMetricsAtSelectedThreshold: score(selected.oofRows, selected.oofProbabilities, threshold),
      crossValidationByL2: cvByLambda.map(x => ({ lambda: x.lambda, oofLogLoss: x.oofLogLoss, folds: x.foldReports })),
      finalFitTrainingLogLoss: finalModel.trainLogLoss,
      finalFitTrainingWeightedLogLoss: finalModel.trainWeightedLogLoss,
      finalClassWeights: finalModel.classWeights,
      trainingDecisiveRows: train.length,
      trainingOverRatePct: 100 * mean(train.map(actualOver)),
      coefficients: finalModel.w,
      thresholdSelectedOnTrain: threshold,
      first100Raw: score(first100, first100P),
      first100BalancedThreshold: score(first100, first100P, threshold),
      fullValidation339Raw: score(validation, valP),
      fullValidation339BalancedThreshold: score(validation, valP, threshold),
      validationThresholdDiagnosticOnly: [0.50,0.55,0.60,0.65,0.68,0.70,0.75,0.80,0.85,0.90].map(t => ({ threshold: t, metrics: score(validation, valP, t) })),
      validationSelective: [0.55,0.60,0.65,0.70,0.75,0.80].map(t => ({ confidenceThreshold: t, ...selectiveScore(validation, valP, t) })),
    };
  };
  return {
    baseline: runVariant(false),
    classWeighted: runVariant(true),
    comparison: 'Both variants use identical frozen cohort, chronological split, expanding-window folds and validation rows. Class weights are calculated independently inside each training fold; odds are never read.',
  };
}

async function main() {
  const raw = await readFile(INPUT, 'utf8');
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const fixtures = JSON.parse(raw) as Fixture[];
  const hash = createHash('sha256').update(raw).digest('hex');
  if (fixtures.length !== manifest.fixtureCount || hash !== manifest.inputSha256 || manifest.holdoutRowsRead !== 0) fail('frozen cohort manifest/hash mismatch');
  const ids = new Set<string>();
  for (const f of fixtures) {
    if (!f.fixtureId || ids.has(f.fixtureId)) fail('duplicate or missing fixture id');
    ids.add(f.fixtureId);
    if (!f.walkForwardAsOf || f.sourceCohort !== 'exploratory-933') fail('fixture is not marked walk-forward');
    if (Date.parse(f.historyCutoffUtc) >= Date.parse(f.kickoffUtc)) fail('pre-kickoff barrier violation');
    if (!(f.lambdaHome > 0 && f.lambdaAway > 0)) fail('invalid frozen lambda');
    if (![f.actualHomeGoals, f.actualAwayGoals].every(x => Number.isInteger(x) && x >= 0)) fail('invalid final score');
  }
  fixtures.sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.kickoffUtc.localeCompare(b.kickoffUtc) || a.fixtureId.localeCompare(b.fixtureId));
  const train = fixtures.slice(0, 594), validation = fixtures.slice(594);
  const fitTrain = train.filter(f => f.actualHomeGoals + f.actualAwayGoals !== 2);
  if (train.length !== 594 || validation.length !== 339 || train.at(-1)!.matchDate >= validation[0].matchDate) fail('chronological split mismatch');
  const grids: Record<string, Params[]> = {
    Poisson: [{}],
    BivariatePoisson: Array.from({ length: 20 }, (_, i) => ({ common: i * 0.025 })),
    NegativeBinomial: [2, 3, 4, 6, 10, 20, 50, 100, 1000].map(shape => ({ shape })),
    ZeroInflatedPoisson: [0, 0.02, 0.04, 0.06, 0.08, 0.10, 0.15].map(pi => ({ pi })),
    DiscreteWeibull: [0.65, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.8, 2.1].map(beta => ({ beta })),
  };
  const models = Object.keys(grids) as Model[];
  const results: Record<string, unknown> = {};
  const logisticResults: Record<string, unknown> = {};
  for (const variant of ['total','split','full'] as const) {
    for (const ridge of [0.01,0.1,1,10,100]) {
      const model=fitLogistic(fitTrain,variant,ridge), trainP=predictLogistic(model,fitTrain);
      const trainLoss=mean(trainP.map((p,i)=>logLoss(p,actualOver(fitTrain[i]))));
      const first100=validation.slice(0,100), valP=predictLogistic(model,first100);
      const threshold=fitThreshold(fitTrain,trainP,'balancedAccuracy');
      logisticResults[variant+'_ridge_'+ridge]={trainLogLoss:trainLoss,threshold,first100:score(first100,valP,threshold),first100Raw:score(first100,valP)};
    }
  }
  for (const model of models) {
    const params = fitByLogLoss(fitTrain, model, grids[model]);
    const trainP = fitTrain.map(f => overProbability(f, model, params));
    const calibration = fitPlatt(fitTrain, trainP);
    const accuracyThreshold = fitThreshold(fitTrain, trainP, 'accuracy');
    const balancedThreshold = fitThreshold(fitTrain, trainP, 'balancedAccuracy');
    const first100 = validation.slice(0, 100);
    const valP = first100.map(f => overProbability(f, model, params));
    const calibratedP = valP.map(calibration.apply);
    results[model] = {
      selectedOnTrainOnly: params,
      trainOnlyPlatt: { intercept: calibration.intercept, slope: calibration.slope },
      first100Raw: score(first100, valP),
      trainSelectedThresholds: {
        accuracy: { threshold: accuracyThreshold, first100: score(first100, valP, accuracyThreshold) },
        balancedAccuracy: { threshold: balancedThreshold, first100: score(first100, valP, balancedThreshold) },
      },
      first100Platt: score(first100, calibratedP),
      first100SelectiveFrontier: [0.55, 0.60, 0.65, 0.70, 0.75, 0.80].map(t => ({ confidenceThreshold: t, ...selectiveScore(first100, valP, t) })),
      full339Raw: score(validation, validation.map(f => overProbability(f, model, params))),
    };
  }
  results['LambdaLogisticMeta'] = fitLambdaLogistic(fitTrain, validation);
  const report = {
    status: 'EXPLORATORY_ONLY',
    target: 'Asian total goals line 2.0: Over (3+) versus Under (0-1); exactly 2 goals is Push and excluded from binary model fitting and accuracy scoring.',
    source: 'Frozen 933 ESPN-derived pre-kickoff lambda cohort; no odds or bookmaker data',
    split: { train: train.length, trainDecisiveForFit: fitTrain.length, trainPushesExcluded: train.length - fitTrain.length, validation: validation.length, validationPushes: validation.filter(f => f.actualHomeGoals + f.actualAwayGoals === 2).length, trainEnd: train.at(-1)!.matchDate, validationStart: validation[0].matchDate, first100Start: validation[0].matchDate, first100End: validation[99].matchDate },
    modelSelection: 'Each distribution parameter and classifier fitted on decisive training rows only (0-1 or 3+ goals); exactly 2 goals is Push and excluded. Platt maps fitted only on decisive training rows. Validation is not used for fitting.',
    decisionThreshold: 0.5,
    results,
    trainedLogisticClassifiers: logisticResults,
    guardrails: { oddsUsed: false, holdoutUsedForFitting: false, productionChanged: false, poissonChanged: false, uiChanged: false, merged: false },
    limitations: ['Exactly 2 total goals is a Push: excluded from model fitting, threshold fitting, accuracy, Brier and LogLoss; report includes the Push count.', 'Only the first 100 chronological validation fixtures are the requested pilot; not enough for adoption.', 'The 933 cohort is exploratory and spans 10 leagues.', 'Bivariate dependence and zero-inflation parameters may select their null values; this is a valid no-gain outcome.', 'Dixon-Coles low-score corrections can alter the split between 0-1, exactly 2, and 3+ only if they change the 2-goal mass; standard tau corrections preserve the relevant aggregate low-score mass in common parameterizations.'],
  };
  await mkdir('artifacts', { recursive: true });
  await writeFile(OUTPUT, JSON.stringify(report, null, 2) + '\n');
  console.log('[OVER_UNDER_25_BENCHMARK_100]', JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
