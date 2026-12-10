/**
 * Research-only Engine C: independent Negative Binomial scoreline distribution.
 * The dispersion is fixed at r=6 by the experiment protocol. No fitting occurs.
 * Input lambdas are copied from frozen Engine A and are never modified here.
 */
export const ENGINE_C_DISPERSION_R = 6;
const TAIL_TOLERANCE = 1e-12;
const MAX_GOALS = 200;

export function negativeBinomialMarginal(lambda: number): number[] {
  const r = ENGINE_C_DISPERSION_R;
  if (!Number.isFinite(lambda) || lambda < 0) throw new Error('Engine C lambda must be finite and non-negative.');
  if (lambda === 0) return [1];
  const ratio = lambda / (r + lambda);
  let probability = Math.pow(r / (r + lambda), r);
  const probabilities = [probability];
  let cumulative = probability;
  for (let goals = 0; goals < MAX_GOALS && 1 - cumulative > TAIL_TOLERANCE; goals++) {
    probability *= ((goals + r) / (goals + 1)) * ratio;
    probabilities.push(probability);
    cumulative += probability;
  }
  if (1 - cumulative > TAIL_TOLERANCE) {
    throw new Error('Engine C Negative Binomial tail did not converge within the safety limit.');
  }
  const total = probabilities.reduce((sum, value) => sum + value, 0);
  return probabilities.map(value => value / total);
}

export function buildNegativeBinomialTopScores(lambdaHome: number, lambdaAway: number) {
  const home = negativeBinomialMarginal(lambdaHome);
  const away = negativeBinomialMarginal(lambdaAway);
  const matrix: Array<{ homeGoals: number; awayGoals: number; probability: number }> = [];
  for (let h = 0; h < home.length; h++) {
    for (let a = 0; a < away.length; a++) {
      matrix.push({ homeGoals: h, awayGoals: a, probability: home[h] * away[a] });
    }
  }
  const total = matrix.reduce((sum, item) => sum + item.probability, 0);
  matrix.sort((left, right) =>
    right.probability - left.probability ||
    left.homeGoals - right.homeGoals ||
    left.awayGoals - right.awayGoals
  );
  return matrix.slice(0, 5).map(item => ({
    homeGoals: item.homeGoals,
    awayGoals: item.awayGoals,
    probability: Number((100 * item.probability / total).toFixed(4)),
  }));
}
