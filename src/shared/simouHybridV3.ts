/**
 * Research-only inference for the frozen Simou Hybrid V3 challenger.
 * This module is deliberately not imported by the production prediction path.
 */
export interface HybridFeatureTeam {
  id: string;
  playedBeforeCutoff: number;
  goalsFor: number;
  goalsAgainst: number;
  pointsPerMatch: number | null;
  last5: Array<{ gf: number; ga: number }>;
  homeSplit: { played: number; goalsFor: number; goalsAgainst: number };
  awaySplit: { played: number; goalsFor: number; goalsAgainst: number };
  opponentStrength: { meanOpponentPointsPerMatch: number | null };
  observedSeasonRank: number | null;
  seasonTableTeams: number;
  elo: number;
}
export interface HybridFeatureSnapshot {
  home: HybridFeatureTeam;
  away: HybridFeatureTeam;
  league: { avgHomeGoals: number | null; avgAwayGoals: number | null };
}
export interface HybridSideModel {
  b: number[];
  mean: number[];
  sd: number[];
  n: number;
}
export interface FrozenHybridV3Model {
  modelId: string;
  status: string;
  calibration: { temperature: number };
  engine: {
    alpha: number;
    lambdaBlendGamma: number;
    dixonColesRho: number;
    scoreGridMaxGoals: number;
    home: HybridSideModel;
    away: HybridSideModel;
  };
}
export interface HybridV3Result {
  modelId: string;
  lambdaHome: number;
  lambdaAway: number;
  markets: { home: number; draw: number; away: number; over25: number; btts: number };
  topCorrectScores: Array<{ homeGoals: number; awayGoals: number; probability: number }>;
  probabilityMass: number;
}

const HOME_FEATURES = [
  'home_venue_attack','away_venue_concession','elo_diff','rank_diff','ppm_diff',
  'home_last5_attack','away_last5_concession','opponent_strength_diff',
  'home_overall_attack','away_overall_concession',
] as const;
const AWAY_FEATURES = [
  'away_venue_attack','home_venue_concession','elo_diff','rank_diff','ppm_diff',
  'away_last5_attack','home_last5_concession','opponent_strength_diff',
  'away_overall_attack','home_overall_concession',
] as const;

function finite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function rate(goals: number, played: number, baseline: number, prior: number): number {
  return played + prior > 0 ? (goals + prior * baseline) / (played + prior) : baseline;
}
function logRatio(value: number, baseline: number): number {
  return Math.log(Math.max(0.05, value) / Math.max(0.05, baseline));
}
function teamFeatures(snapshot: HybridFeatureSnapshot): [number[], number[]] {
  const h = snapshot.home, a = snapshot.away, league = snapshot.league;
  const leagueHome = Math.max(0.2, finite(league.avgHomeGoals, 1.45));
  const leagueAway = Math.max(0.2, finite(league.avgAwayGoals, 1.15));
  const hs = h.homeSplit, aws = a.awaySplit;
  const homeVenueAttack = rate(finite(hs.goalsFor), finite(hs.played), leagueHome, 5);
  const awayVenueConcession = rate(finite(aws.goalsAgainst), finite(aws.played), leagueHome, 5);
  const awayVenueAttack = rate(finite(aws.goalsFor), finite(aws.played), leagueAway, 5);
  const homeVenueConcession = rate(finite(hs.goalsAgainst), finite(hs.played), leagueAway, 5);
  const h5 = Array.isArray(h.last5) ? h.last5 : [];
  const a5 = Array.isArray(a.last5) ? a.last5 : [];
  const h5Attack = rate(h5.reduce((sum, x) => sum + finite(x.gf), 0), h5.length, leagueHome, 3);
  const h5Concession = rate(h5.reduce((sum, x) => sum + finite(x.ga), 0), h5.length, leagueAway, 3);
  const a5Attack = rate(a5.reduce((sum, x) => sum + finite(x.gf), 0), a5.length, leagueAway, 3);
  const a5Concession = rate(a5.reduce((sum, x) => sum + finite(x.ga), 0), a5.length, leagueHome, 3);
  const tableSize = Math.max(2, finite(h.seasonTableTeams, 18));
  const rankDiff = (finite(a.observedSeasonRank) - finite(h.observedSeasonRank)) / tableSize;
  const ppmDiff = (finite(h.pointsPerMatch) - finite(a.pointsPerMatch)) / 3;
  const opponentDiff = (
    finite(h.opponentStrength.meanOpponentPointsPerMatch, 1.3) -
    finite(a.opponentStrength.meanOpponentPointsPerMatch, 1.3)
  ) / 3;
  const eloDiff = (finite(h.elo, 1500) - finite(a.elo, 1500)) / 400;
  const homeOverallAttack = rate(finite(h.goalsFor), finite(h.playedBeforeCutoff), leagueHome, 8);
  const awayOverallConcession = rate(finite(a.goalsAgainst), finite(a.playedBeforeCutoff), leagueHome, 8);
  const awayOverallAttack = rate(finite(a.goalsFor), finite(a.playedBeforeCutoff), leagueAway, 8);
  const homeOverallConcession = rate(finite(h.goalsAgainst), finite(h.playedBeforeCutoff), leagueAway, 8);
  return [
    [
      logRatio(homeVenueAttack, leagueHome), logRatio(awayVenueConcession, leagueHome),
      eloDiff, rankDiff, ppmDiff, logRatio(h5Attack, leagueHome),
      logRatio(a5Concession, leagueHome), opponentDiff,
      logRatio(homeOverallAttack, leagueHome), logRatio(awayOverallConcession, leagueHome),
    ],
    [
      logRatio(awayVenueAttack, leagueAway), logRatio(homeVenueConcession, leagueAway),
      eloDiff, rankDiff, ppmDiff, logRatio(a5Attack, leagueAway),
      logRatio(h5Concession, leagueAway), opponentDiff,
      logRatio(awayOverallAttack, leagueAway), logRatio(homeOverallConcession, leagueAway),
    ],
  ];
}

function adjustedLambda(baseLambda: number, features: number[], side: HybridSideModel, gamma: number): number {
  if (side.b.length !== 10 || side.mean.length !== 10 || side.sd.length !== 10 ||
      ![...side.b, ...side.mean, ...side.sd].every(Number.isFinite) ||
      side.sd.some(value => value <= 0)) {
    throw new Error('Frozen Hybrid V3 coefficient schema is invalid.');
  }
  const base = Math.max(0.05, finite(baseLambda, 0.05));
  const z = features.map((value, index) => (value - side.mean[index]) / side.sd[index]);
  const linear = Math.max(-4, Math.min(3, Math.log(base) + z.reduce((sum, value, index) => sum + value * side.b[index], 0)));
  const result = base * Math.pow(Math.exp(linear) / base, gamma);
  if (!Number.isFinite(result) || result <= 0) throw new Error('Hybrid V3 produced an invalid expected-goals value.');
  return result;
}
function poissonPmf(lambda: number, maxGoals: number): number[] {
  const values = [Math.exp(-lambda)];
  for (let goals = 1; goals <= maxGoals; goals += 1) values.push(values[goals - 1] * lambda / goals);
  return values;
}
function scoreMatrix(lambdaHome: number, lambdaAway: number, rho: number, temperature: number, maxGoals: number): number[][] {
  if (!Number.isFinite(lambdaHome) || lambdaHome <= 0 || !Number.isFinite(lambdaAway) || lambdaAway <= 0 ||
      !Number.isFinite(rho) || Math.abs(rho) > 0.15 || !Number.isFinite(temperature) || temperature <= 0 ||
      !Number.isInteger(maxGoals) || maxGoals < 1) {
    throw new Error('Hybrid V3 score-grid inputs are invalid.');
  }
  const home = poissonPmf(lambdaHome, maxGoals), away = poissonPmf(lambdaAway, maxGoals);
  const matrix = home.map((pHome, h) => away.map((pAway, a) => {
    let probability = pHome * pAway;
    if (h === 0 && a === 0) probability *= 1 - lambdaHome * lambdaAway * rho;
    else if (h === 0 && a === 1) probability *= 1 + lambdaHome * rho;
    else if (h === 1 && a === 0) probability *= 1 + lambdaAway * rho;
    else if (h === 1 && a === 1) probability *= 1 - rho;
    if (!Number.isFinite(probability) || probability < -1e-12) {
      throw new Error('Hybrid V3 Dixon-Coles grid contains an invalid probability.');
    }
    return Math.max(0, probability);
  }));
  const rawMass = matrix.reduce((sum, row) => sum + row.reduce((a, b) => a + b, 0), 0);
  if (!Number.isFinite(rawMass) || rawMass <= 0) throw new Error('Hybrid V3 score grid has no probability mass.');
  const adjusted = matrix.map(row => row.map(value => value / rawMass));
  if (temperature !== 1) {
    const tempered = adjusted.map(row => row.map(value => value === 0 ? 0 : Math.pow(value, 1 / temperature)));
    const mass = tempered.reduce((sum, row) => sum + row.reduce((a, b) => a + b, 0), 0);
    return tempered.map(row => row.map(value => value / mass));
  }
  return adjusted;
}

/** Feature order exactly matches simouHybridV1WalkForward.py. */
export function buildHybridV3FeatureVectors(snapshot: HybridFeatureSnapshot): { home: number[]; away: number[] } {
  const [home, away] = teamFeatures(snapshot);
  return { home, away };
}

/** Pure inference. baselinePoisson lambdas are inputs and are never mutated. */
export function predictSimouHybridV3(
  snapshot: HybridFeatureSnapshot,
  baselinePoisson: { lambdaHome: number; lambdaAway: number },
  model: FrozenHybridV3Model,
): HybridV3Result {
  if (model.status !== 'FROZEN_FOR_PROSPECTIVE_TEST_ONLY') {
    throw new Error('Hybrid V3 package is not frozen for prospective testing.');
  }
  const vectors = buildHybridV3FeatureVectors(snapshot);
  const lambdaHome = adjustedLambda(baselinePoisson.lambdaHome, vectors.home, model.engine.home, model.engine.lambdaBlendGamma);
  const lambdaAway = adjustedLambda(baselinePoisson.lambdaAway, vectors.away, model.engine.away, model.engine.lambdaBlendGamma);
  const matrix = scoreMatrix(lambdaHome, lambdaAway, model.engine.dixonColesRho, model.calibration.temperature, model.engine.scoreGridMaxGoals);
  let home = 0, draw = 0, away = 0, over25 = 0, btts = 0;
  const scores: Array<{ homeGoals: number; awayGoals: number; probability: number }> = [];
  for (let h = 0; h < matrix.length; h += 1) {
    for (let a = 0; a < matrix[h].length; a += 1) {
      const p = matrix[h][a];
      if (h > a) home += p; else if (h === a) draw += p; else away += p;
      if (h + a >= 3) over25 += p;
      if (h > 0 && a > 0) btts += p;
      scores.push({ homeGoals: h, awayGoals: a, probability: p * 100 });
    }
  }
  scores.sort((x, y) => y.probability - x.probability || y.homeGoals - x.homeGoals || y.awayGoals - x.awayGoals);
  return {
    modelId: model.modelId,
    lambdaHome,
    lambdaAway,
    markets: { home, draw, away, over25, btts },
    topCorrectScores: scores.slice(0, 5),
    probabilityMass: matrix.reduce((sum, row) => sum + row.reduce((a, b) => a + b, 0), 0),
  };
}

export const SIMOU_HYBRID_V3_FEATURE_NAMES = { home: HOME_FEATURES, away: AWAY_FEATURES } as const;
