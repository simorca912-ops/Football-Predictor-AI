export type FrozenFixture = { fixtureId: string; matchDate: string };
export type DevelopmentSplit<T> = {
  tuning: T[];
  validation: T[];
  holdoutCount: number;
  cutoffs: { tuningEnd: string; validationStart: string; validationEnd: string; holdoutStart: string };
};

export const CORE_EXPERIMENTS = [
  { id: "temperature", label: "Poisson + Temperature calibration" },
  { id: "isotonic", label: "Poisson + Isotonic calibration" },
  { id: "blend50", label: "50/50 Poisson + best tuning engine" },
  { id: "weighted-ensemble", label: "Tuning-weighted ensemble" },
  { id: "time-decay-shrinkage", label: "Time-decay + Shrinkage" },
  { id: "dixon-coles-time", label: "Time-weighted Dixon-Coles" },
  { id: "bivariate-poisson", label: "Bivariate Poisson" },
  { id: "elo-xg", label: "Elo, then verified pre-kickoff xG when available" }
] as const;

export const OPTIONAL_ODDS_EXPERIMENT = {
  id: "poisson-odds",
  label: "Poisson + verified historical pre-kickoff Odds",
  requires: "complete 1X2 odds or de-vigged fair probabilities with timestamp before kickoff"
} as const;

export const REQUIRED_MARKETS = ["1X2", "Over 2.5", "BTTS", "Exact Score"] as const;

function assertDate(value: string, id: string) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value) || !Number.isFinite(Date.parse(value + "T00:00:00Z"))) {
    throw new Error("Invalid UTC matchDate for " + id);
  }
}

function uniqueDateGroups<T extends FrozenFixture>(rows: T[]) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    assertDate(row.matchDate, row.fixtureId);
    const group = groups.get(row.matchDate) ?? [];
    group.push(row);
    groups.set(row.matchDate, group);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * Creates a development-only view. Hold-out rows are deliberately never returned,
 * copied into a result object, or passed to a model callback.
 */
export function splitFrozenDevelopment<T extends FrozenFixture>(
  input: T[],
  frozenHoldoutStartDate: string,
  expectedTotal = 931,
  expectedHoldout = 189,
  tuningShareOfDevelopment = 0.7
): DevelopmentSplit<T> {
  if (!Array.isArray(input) || input.length !== expectedTotal) {
    throw new Error("Frozen dataset row count mismatch: expected " + expectedTotal + ", received " + (input?.length ?? 0));
  }
  assertDate(frozenHoldoutStartDate, "frozen holdout manifest");
  if (!(tuningShareOfDevelopment > 0 && tuningShareOfDevelopment < 1)) throw new Error("Invalid tuning share");
  const ids = new Set<string>();
  for (const row of input) {
    if (!row.fixtureId || ids.has(row.fixtureId)) throw new Error("Missing or duplicate fixtureId");
    ids.add(row.fixtureId);
  }
  const sorted = [...input].sort((a, b) => a.matchDate.localeCompare(b.matchDate) || a.fixtureId.localeCompare(b.fixtureId));
  const groups = uniqueDateGroups(sorted);
  const developmentGroups = groups.filter(([date]) => date < frozenHoldoutStartDate);
  const holdoutGroups = groups.filter(([date]) => date >= frozenHoldoutStartDate);
  const holdoutCount = holdoutGroups.reduce((sum, [, rows]) => sum + rows.length, 0);
  if (holdoutCount !== expectedHoldout || developmentGroups.reduce((sum, [, rows]) => sum + rows.length, 0) !== expectedTotal - expectedHoldout) {
    throw new Error("Frozen holdout manifest does not reproduce the registered " + expectedHoldout + "/" + (expectedTotal - expectedHoldout) + " split; hold-out remains sealed");
  }
  const devDates = developmentGroups.map(([date]) => date);
  const tuningDateCount = Math.max(1, Math.min(devDates.length - 1, Math.floor(devDates.length * tuningShareOfDevelopment)));
  const tuningDates = new Set(devDates.slice(0, tuningDateCount));
  const tuning = developmentGroups.filter(([date]) => tuningDates.has(date)).flatMap(([, rows]) => rows);
  const validation = developmentGroups.filter(([date]) => !tuningDates.has(date)).flatMap(([, rows]) => rows);
  if (!tuning.length || !validation.length) throw new Error("Tuning/Validation split is empty");
  return {
    tuning,
    validation,
    holdoutCount,
    cutoffs: {
      tuningEnd: devDates[tuningDateCount - 1],
      validationStart: devDates[tuningDateCount],
      validationEnd: devDates[devDates.length - 1],
      holdoutStart: frozenHoldoutStartDate
    }
  };
}
export type PairedComparison = {
  n: number;
  meanImprovement: number;
  confidence95: [number, number];
  pValue: number;
  holmAdjustedP?: number;
};

export function pairedBootstrapImprovement(
  baselineLoss: number[],
  candidateLoss: number[],
  seed = 20261207,
  replicates = 10000
): PairedComparison {
  if (!baselineLoss.length || baselineLoss.length !== candidateLoss.length) throw new Error("Paired loss arrays must have equal non-zero lengths");
  if (replicates < 1000 || !Number.isInteger(replicates)) throw new Error("At least 1000 bootstrap replicates required");
  if ([...baselineLoss, ...candidateLoss].some(x => !Number.isFinite(x))) throw new Error("Loss arrays must be finite");
  const differences = baselineLoss.map((x, i) => x - candidateLoss[i]);
  const mean = differences.reduce((s, x) => s + x, 0) / differences.length;
  let state = seed >>> 0;
  const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
  const samples = new Array<number>(replicates);
  let lessOrEqual = 0, greaterOrEqual = 0;
  for (let r = 0; r < replicates; r++) {
    let sum = 0;
    for (let i = 0; i < differences.length; i++) sum += differences[Math.floor(random() * differences.length)];
    const value = sum / differences.length;
    samples[r] = value;
    if (value <= 0) lessOrEqual++;
    if (value >= 0) greaterOrEqual++;
  }
  samples.sort((a, b) => a - b);
  const q = (p: number) => samples[Math.max(0, Math.min(replicates - 1, Math.floor(p * (replicates - 1))))];
  return {
    n: differences.length,
    meanImprovement: mean,
    confidence95: [q(0.025), q(0.975)],
    pValue: Math.min(1, 2 * Math.min((lessOrEqual + 1) / (replicates + 1), (greaterOrEqual + 1) / (replicates + 1)))
  };
}

export function holmAdjustComparisons(comparisons: PairedComparison[]): PairedComparison[] {
  const sorted = comparisons.map((x, index) => ({ x, index })).sort((a, b) => a.x.pValue - b.x.pValue);
  let running = 0;
  const adjusted = new Array<number>(comparisons.length).fill(1);
  sorted.forEach(({ x, index }, rank) => {
    running = Math.max(running, Math.min(1, (comparisons.length - rank) * x.pValue));
    adjusted[index] = running;
  });
  return comparisons.map((x, i) => ({ ...x, holmAdjustedP: adjusted[i] }));
}

export function candidatePassesFourMarketGate(
  marketComparisons: Record<(typeof REQUIRED_MARKETS)[number], PairedComparison>
) {
  const wins = REQUIRED_MARKETS.filter(m => {
    const x = marketComparisons[m];
    return x.meanImprovement > 0 && x.confidence95[0] > 0 && (x.holmAdjustedP ?? 1) < 0.05;
  });
  return { passes: wins.length >= 3, significantImprovedMarkets: wins, required: 3 };
}
