export type HalfLambdaSplit = { first: number; second: number };

export function splitLambdaByHalf(
  fullLambda: number,
  ownFirstHalfGoalsFor: number,
  opponentFirstHalfGoalsAgainst: number
): HalfLambdaSplit | null {
  if (
    !Number.isFinite(fullLambda) ||
    !Number.isFinite(ownFirstHalfGoalsFor) ||
    !Number.isFinite(opponentFirstHalfGoalsAgainst) ||
    fullLambda < 0 ||
    ownFirstHalfGoalsFor < 0 ||
    opponentFirstHalfGoalsAgainst < 0
  ) return null;

  const firstHalfEstimate = (ownFirstHalfGoalsFor + opponentFirstHalfGoalsAgainst) / 2;
  const ratio = Math.min(0.75, Math.max(0.25, firstHalfEstimate / Math.max(0.01, fullLambda)));
  const first = fullLambda * ratio;
  return { first, second: Math.max(0, fullLambda - first) };
}

type ScoreEvent = (homeGoals: number, awayGoals: number) => boolean;

function pmf(k: number, lambda: number): number {
  if (lambda <= 0) return k === 0 ? 1 : 0;
  let factorial = 1;
  for (let i = 2; i <= k; i += 1) factorial *= i;
  return Math.exp(-lambda) * Math.pow(lambda, k) / factorial;
}

function probability(homeLambda: number, awayLambda: number, predicate: ScoreEvent): number {
  let value = 0;
  for (let home = 0; home <= 12; home += 1) {
    for (let away = 0; away <= 12; away += 1) {
      if (predicate(home, away)) value += pmf(home, homeLambda) * pmf(away, awayLambda);
    }
  }
  return Number((Math.max(0, Math.min(1, value)) * 100).toFixed(1));
}

const scoreChance = (lambda: number) => Number(((1 - Math.exp(-lambda)) * 100).toFixed(1));
const complement = (value: number) => Number((100 - value).toFixed(1));

export function calculateTeamHalfMarketProbabilities(
  firstHome: number,
  firstAway: number,
  secondHome: number,
  secondAway: number
): number[] {
  const homeWinFirst = probability(firstHome, firstAway, (home, away) => home > away);
  const homeWinSecond = probability(secondHome, secondAway, (home, away) => home > away);
  const awayWinFirst = probability(firstHome, firstAway, (home, away) => home < away);
  const awayWinSecond = probability(secondHome, secondAway, (home, away) => home < away);
  const homeWinEither = complement(Number((((1 - homeWinFirst / 100) * (1 - homeWinSecond / 100)) * 100).toFixed(1)));
  const awayWinEither = complement(Number((((1 - awayWinFirst / 100) * (1 - awayWinSecond / 100)) * 100).toFixed(1)));
  const homeBoth = Number((scoreChance(firstHome) * scoreChance(secondHome) / 100).toFixed(1));
  const awayBoth = Number((scoreChance(firstAway) * scoreChance(secondAway) / 100).toFixed(1));

  return [
    homeBoth, complement(homeBoth), awayBoth, complement(awayBoth),
    homeWinEither, complement(homeWinEither), awayWinEither, complement(awayWinEither),
    scoreChance(secondHome), complement(scoreChance(secondHome)),
    scoreChance(secondAway), complement(scoreChance(secondAway)),
  ];
}
