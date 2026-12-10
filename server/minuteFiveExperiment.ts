import { liveMarketProbabilities } from './liveMatchRadar.ts';

export type MinuteFiveMarketKey =
  | 'home_exactly_one'
  | 'away_exactly_one'
  | 'under_2_5'
  | 'over_2_5'
  | 'home_win'
  | 'away_win'
  | 'home_exactly_two'
  | 'away_exactly_two';

export type MinuteFiveMarketProbabilities = Record<MinuteFiveMarketKey, number>;

export interface MinuteFivePrediction {
  schemaVersion: 1;
  eventId: string;
  capturedAt: string;
  minute: 5;
  scoreAtCapture: { home: number; away: number };
  probabilities: MinuteFiveMarketProbabilities;
  pick: { market: MinuteFiveMarketKey; probability: number };
  finalScore?: { home: number; away: number };
  settledAt?: string;
  outcome?: 'won' | 'lost';
}

function poissonPmf(goals: number, lambda: number): number {
  if (!Number.isInteger(goals) || goals < 0) return 0;
  let probability = Math.exp(-lambda);
  for (let index = 1; index <= goals; index++) probability *= lambda / index;
  return probability;
}

function poissonCdf(maxGoals: number, lambda: number): number {
  if (maxGoals < 0) return 0;
  let total = 0;
  for (let goals = 0; goals <= maxGoals; goals++) total += poissonPmf(goals, lambda);
  return Math.max(0, Math.min(1, total));
}

function exactTeamGoalsProbability(finalGoals: number, currentGoals: number, remainingLambda: number): number {
  return currentGoals > finalGoals ? 0 : poissonPmf(finalGoals - currentGoals, remainingLambda) * 100;
}

/** Independent minute-five market calculation. It does not modify the pre-match Poisson engine. */
export function calculateMinuteFiveMarketProbabilities(input: {
  homeScore: number;
  awayScore: number;
  lambdaHome: number;
  lambdaAway: number;
}): MinuteFiveMarketProbabilities {
  const { homeScore, awayScore, lambdaHome, lambdaAway } = input;
  const remainingFraction = Math.max(0, Math.min(1, (95 - 5) / 90));
  const remainingHomeLambda = lambdaHome * remainingFraction;
  const remainingAwayLambda = lambdaAway * remainingFraction;
  const totalGoals = homeScore + awayScore;
  const maxAdditionalGoalsForUnder = 2 - totalGoals;
  const under25 = poissonCdf(maxAdditionalGoalsForUnder, remainingHomeLambda + remainingAwayLambda) * 100;
  const result = liveMarketProbabilities(homeScore, awayScore, lambdaHome, lambdaAway, 5);

  return {
    home_exactly_one: exactTeamGoalsProbability(1, homeScore, remainingHomeLambda),
    away_exactly_one: exactTeamGoalsProbability(1, awayScore, remainingAwayLambda),
    under_2_5: under25,
    over_2_5: 100 - under25,
    home_win: result.homeWin,
    away_win: result.awayWin,
    home_exactly_two: exactTeamGoalsProbability(2, homeScore, remainingHomeLambda),
    away_exactly_two: exactTeamGoalsProbability(2, awayScore, remainingAwayLambda),
  };
}

const MARKET_ORDER: MinuteFiveMarketKey[] = [
  'home_exactly_one',
  'away_exactly_one',
  'under_2_5',
  'over_2_5',
  'home_win',
  'away_win',
  'home_exactly_two',
  'away_exactly_two',
];

export function createMinuteFivePrediction(input: {
  eventId: string;
  state: 'pre' | 'in' | 'post' | 'unknown';
  minute: number | null;
  homeScore: number | null;
  awayScore: number | null;
  lambdaHome: number;
  lambdaAway: number;
  capturedAt?: string;
}): MinuteFivePrediction {
  if (!/^\d{1,12}$/.test(input.eventId)) throw new Error('Invalid event ID for minute-five experiment');
  if (input.state !== 'in' || input.minute !== 5) throw new Error('A prediction can only be captured while the match is live at minute 5');
  if (typeof input.homeScore !== 'number' || typeof input.awayScore !== 'number' ||
      !Number.isSafeInteger(input.homeScore) || !Number.isSafeInteger(input.awayScore) ||
      input.homeScore < 0 || input.awayScore < 0) {
    throw new Error('A valid minute-five score is required');
  }
  if (!Number.isFinite(input.lambdaHome) || !Number.isFinite(input.lambdaAway) ||
      input.lambdaHome < 0 || input.lambdaAway < 0 || input.lambdaHome > 6 || input.lambdaAway > 6) {
    throw new Error('Invalid Poisson rates for minute-five experiment');
  }

  const probabilities = calculateMinuteFiveMarketProbabilities({
    homeScore: input.homeScore!,
    awayScore: input.awayScore!,
    lambdaHome: input.lambdaHome,
    lambdaAway: input.lambdaAway,
  });
  const pick = MARKET_ORDER.reduce((best, market) =>
    probabilities[market] > probabilities[best] ? market : best, MARKET_ORDER[0]);

  return {
    schemaVersion: 1,
    eventId: input.eventId,
    capturedAt: input.capturedAt ?? new Date().toISOString(),
    minute: 5,
    scoreAtCapture: { home: input.homeScore!, away: input.awayScore! },
    probabilities,
    pick: { market: pick, probability: probabilities[pick] },
  };
}

export function settleMinuteFivePrediction(
  prediction: MinuteFivePrediction,
  finalScore: { home: number; away: number },
  settledAt = new Date().toISOString(),
): MinuteFivePrediction {
  if (!Number.isSafeInteger(finalScore.home) || !Number.isSafeInteger(finalScore.away) ||
      finalScore.home < 0 || finalScore.away < 0) {
    throw new Error('A valid final score is required to settle the prediction');
  }
  if (prediction.finalScore || prediction.outcome) {
    throw new Error('This minute-five prediction has already been settled');
  }
  const total = finalScore.home + finalScore.away;
  const won = (() => {
    switch (prediction.pick.market) {
      case 'home_exactly_one': return finalScore.home === 1;
      case 'away_exactly_one': return finalScore.away === 1;
      case 'under_2_5': return total < 3;
      case 'over_2_5': return total > 2;
      case 'home_win': return finalScore.home > finalScore.away;
      case 'away_win': return finalScore.away > finalScore.home;
      case 'home_exactly_two': return finalScore.home === 2;
      case 'away_exactly_two': return finalScore.away === 2;
    }
  })();
  return { ...prediction, finalScore, settledAt, outcome: won ? 'won' : 'lost' };
}
