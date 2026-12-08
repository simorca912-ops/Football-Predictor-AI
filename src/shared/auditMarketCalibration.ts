export type BinaryCalibrationPoint = { probability: number; outcome: 0 | 1 };
export type ThreeWayCalibrationPoint = { probabilities: [number, number, number]; outcome: 0 | 1 | 2 };

const EPS = 1e-12;
const clamp = (p: number) => Math.max(EPS, Math.min(1 - EPS, p));
const logit = (p: number) => Math.log(clamp(p) / (1 - clamp(p)));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));

/** Binary temperature scaling; the temperature is selected only from supplied tuning observations. */
export function applyBinaryTemperature(probability: number, temperature: number): number {
  if (!Number.isFinite(temperature) || temperature <= 0) throw new Error('Temperature must be positive');
  return sigmoid(logit(probability) / temperature);
}

export function fitBinaryTemperature(points: BinaryCalibrationPoint[]): number {
  if (points.length < 2 || points.some(x => !Number.isFinite(x.probability) || x.probability < 0 || x.probability > 1 || (x.outcome !== 0 && x.outcome !== 1))) {
    throw new Error('Invalid binary temperature tuning sample');
  }
  if (new Set(points.map(x => x.outcome)).size < 2) return 1;
  let best = 1, bestLoss = Infinity;
  for (let t = 0.6; t <= 1.6001; t += 0.025) {
    const temperature = Number(t.toFixed(3));
    const loss = points.reduce((sum, x) => {
      const p = clamp(applyBinaryTemperature(x.probability, temperature));
      return sum - (x.outcome ? Math.log(p) : Math.log(1 - p));
    }, 0) / points.length;
    if (loss < bestLoss) { bestLoss = loss; best = temperature; }
  }
  return best;
}

export function applyThreeWayTemperature(probabilities: [number, number, number], temperature: number): [number, number, number] {
  if (!Number.isFinite(temperature) || temperature <= 0) throw new Error('Temperature must be positive');
  const powered = probabilities.map(p => Math.pow(clamp(p), 1 / temperature));
  const total = powered.reduce((sum, p) => sum + p, 0);
  return powered.map(p => p / total) as [number, number, number];
}

export function fitThreeWayTemperature(points: ThreeWayCalibrationPoint[]): number {
  if (points.length < 2 || points.some(x => x.probabilities.length !== 3 || x.probabilities.some(p => !Number.isFinite(p) || p < 0 || p > 1) || ![0,1,2].includes(x.outcome))) {
    throw new Error('Invalid 1X2 temperature tuning sample');
  }
  let best = 1, bestLoss = Infinity;
  for (let t = 0.6; t <= 1.6001; t += 0.025) {
    const temperature = Number(t.toFixed(3));
    const loss = points.reduce((sum, x) => sum - Math.log(clamp(applyThreeWayTemperature(x.probabilities, temperature)[x.outcome])), 0) / points.length;
    if (loss < bestLoss) { bestLoss = loss; best = temperature; }
  }
  return best;
}
