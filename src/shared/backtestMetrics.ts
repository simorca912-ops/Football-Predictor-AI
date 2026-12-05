import type {
  BacktestActualResult,
  BacktestBeforeAfterComparison,
  BacktestBestBetLeagueBreakdown,
  BacktestBestBetMarketBreakdown,
  BacktestBestBetSummary,
  BacktestCalibrationMarket,
  BacktestLeagueBreakdown,
  BacktestPredictionRecord,
  BacktestSingleModelEval,
  BacktestSummaryMetrics,
  BacktestTeamVenueBreakdown,
  BestBetMarketKey,
  PoissonPrediction,
} from './types.ts';
import { evaluateBestBetOutcome } from './bestBet.ts';

export const ABSENCE_ATTACK_UNREPLACED_FACTOR = 0.5;
export const ABSENCE_DEFENSE_UNREPLACED_FACTOR = 0.35;
export const MIN_SAMPLE_FOR_TUNING = 30;

export function buildCalibrationBuckets(
  samples: Array<{ probabilityPct: number; hit: boolean }>
): BacktestCalibrationMarket['buckets'] {
  const buckets = Array.from({ length: 10 }, (_, index) => ({
    lowerBoundPct: index * 10,
    upperBoundPct: (index + 1) * 10,
    sampleCount: 0,
    probabilitySum: 0,
    hits: 0,
  }));
  for (const sample of samples) {
    if (!Number.isFinite(sample.probabilityPct) || sample.probabilityPct < 0 || sample.probabilityPct > 100) continue;
    const bucketIndex = Math.min(9, Math.max(0, Math.floor(sample.probabilityPct / 10)));
    const bucket = buckets[bucketIndex];
    bucket.sampleCount++;
    bucket.probabilitySum += sample.probabilityPct;
    if (sample.hit) bucket.hits++;
  }
  return buckets.map((bucket) => ({
    lowerBoundPct: bucket.lowerBoundPct,
    upperBoundPct: bucket.upperBoundPct,
    sampleCount: bucket.sampleCount,
    averagePredictedPct: bucket.sampleCount > 0
      ? Number((bucket.probabilitySum / bucket.sampleCount).toFixed(1))
      : null,
    observedHitPct: bucket.sampleCount > 0
      ? Number(((bucket.hits / bucket.sampleCount) * 100).toFixed(1))
      : null,
  }));
}

function clampProb(p: number): number {
  return Math.max(1e-6, Math.min(1 - 1e-6, p));
}

function logGamma(z: number): number {
  const c = [
    76.18009172947146,
    -86.50532032941677,
    24.01409824083091,
    -1.231739572450155,
    0.1208650973866179e-2,
    -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < c.length; j++) {
    y += 1;
    ser += c[j] / y;
  }
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/**
 * Exact two-sided p-value for Student's t-distribution via cosine substitution
 * over [arctan(|t|/sqrt(df)), pi/2] using composite Simpson's rule.
 */
export function studentTTwoSidedPValue(tAbs: number, df: number): number {
  if (!Number.isFinite(tAbs) || df < 1) return 1;
  if (tAbs <= 0) return 1;

  const a = Math.atan(tAbs / Math.sqrt(df));
  const b = Math.PI / 2;
  const n = 200; // even number of intervals
  const h = (b - a) / n;

  const f = (theta: number) => Math.pow(Math.max(0, Math.cos(theta)), df - 1);
  let sum = f(a) + f(b);
  for (let i = 1; i < n; i++) {
    const theta = a + i * h;
    sum += (i % 2 === 0 ? 2 : 4) * f(theta);
  }
  const integral = (h / 3) * sum;
  const coef = Math.exp(logGamma((df + 1) / 2) - logGamma(df / 2)) / Math.sqrt(Math.PI);
  const p = 2 * coef * integral;
  return Math.max(0, Math.min(1, Number(p.toFixed(4))));
}

export function evaluateSingleModel(
  poisson: PoissonPrediction,
  actual: BacktestActualResult
): BacktestSingleModelEval {
  const raw1 = Math.max(1e-6, poisson.homeWinProb / 100);
  const rawX = Math.max(1e-6, poisson.drawProb / 100);
  const raw2 = Math.max(1e-6, poisson.awayWinProb / 100);
  const sum = raw1 + rawX + raw2;
  const p1 = raw1 / sum;
  const px = rawX / sum;
  const p2 = raw2 / sum;

  let predictedOutcome: '1' | 'X' | '2' = '1';
  if (px > p1 && px >= p2) predictedOutcome = 'X';
  else if (p2 > p1 && p2 > px) predictedOutcome = '2';

  const y1 = actual.outcome === '1' ? 1 : 0;
  const yx = actual.outcome === 'X' ? 1 : 0;
  const y2 = actual.outcome === '2' ? 1 : 0;

  const brierScore1X2 = Number(
    ((p1 - y1) ** 2 + (px - yx) ** 2 + (p2 - y2) ** 2).toFixed(4)
  );
  const pActualOutcome = clampProb(
    actual.outcome === '1' ? p1 : actual.outcome === 'X' ? px : p2
  );
  const logLoss1X2 = Number((-Math.log(pActualOutcome)).toFixed(4));

  const pOver25 = clampProb(poisson.over25Prob / 100);
  const yOver25 = actual.totalGoals > 2.5 ? 1 : 0;
  const brierOver25 = Number(((pOver25 - yOver25) ** 2).toFixed(4));

  const pBtts = clampProb(poisson.bttsYesProb / 100);
  const yBtts = actual.btts ? 1 : 0;
  const brierBtts = Number(((pBtts - yBtts) ** 2).toFixed(4));

  const hit1X2 = predictedOutcome === actual.outcome;
  const hitHomeWin = predictedOutcome === '1' ? actual.outcome === '1' : null;
  const hitDraw = predictedOutcome === 'X' ? actual.outcome === 'X' : null;
  const hitAwayWin = predictedOutcome === '2' ? actual.outcome === '2' : null;

  const hitOver15 = (poisson.over15Prob >= 50) === (actual.totalGoals > 1.5);
  const hitOver25 = (poisson.over25Prob >= 50) === (actual.totalGoals > 2.5);
  const hitUnder35 = (poisson.under35Prob >= 50) === (actual.totalGoals < 3.5);
  const hitBtts = (poisson.bttsYesProb >= 50) === actual.btts;
  const hitTop5Score = poisson.topCorrectScores.some(
    (cs) => cs.homeGoals === actual.homeGoals && cs.awayGoals === actual.awayGoals
  );

  return {
    predictedOutcome,
    hit1X2,
    hitHomeWin,
    hitDraw,
    hitAwayWin,
    hitOver15,
    hitOver25,
    hitUnder35,
    hitBtts,
    hitTop5Score,
    brierScore1X2,
    logLoss1X2,
    brierOver25,
    brierBtts,
    absErrorHomeGoals: Number(Math.abs(poisson.lambdaHome - actual.homeGoals).toFixed(3)),
    absErrorAwayGoals: Number(Math.abs(poisson.lambdaAway - actual.awayGoals).toFixed(3)),
  };
}

function pctOrNull(hits: number, total: number): number | null {
  if (total === 0) return null;
  return Number(((hits / total) * 100).toFixed(1));
}

function avgOrNull(values: number[], decimals = 4): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return Number((sum / values.length).toFixed(decimals));
}

export function computeBacktestMetrics(
  rawRecords: BacktestPredictionRecord[],
  lastSyncedAt: string | null
): BacktestSummaryMetrics {
  // Defensive deduplication so no match is ever counted twice
  const dedupMap = new Map<string, BacktestPredictionRecord>();
  for (const r of rawRecords) {
    dedupMap.set(r.id, r);
  }
  const records = Array.from(dedupMap.values()).sort(
    (a, b) => new Date(b.matchDate).getTime() - new Date(a.matchDate).getTime()
  );

  const completed = records.filter(
    (r) => r.status === 'completed' && r.actualResult !== null && r.evaluation !== null
  );
  const pendingCount = records.filter((r) => r.status === 'pending').length;
  const incompleteCount = records.filter((r) => r.status === 'incomplete').length;
  const preKickoffCount = records.filter((r) => r.recordOrigin === 'pre_kickoff_saved').length;
  const walkForwardCount = records.filter((r) => r.recordOrigin === 'historical_walk_forward').length;

  let hits1X2 = 0;
  let winPreds = 0;
  let winHits = 0;
  let drawPreds = 0;
  let drawHits = 0;
  let homePreds = 0;
  let homeHits = 0;
  let awayPreds = 0;
  let awayHits = 0;
  let over15Hits = 0;
  let over25Hits = 0;
  let under35Hits = 0;
  let bttsHits = 0;
  let top5Hits = 0;

  const briers1X2: number[] = [];
  const logLosses1X2: number[] = [];
  const briersOver25: number[] = [];
  const briersBtts: number[] = [];
  const homeErrors: number[] = [];
  const awayErrors: number[] = [];

  for (const r of completed) {
    const ev = r.evaluation!.adjusted;
    if (ev.hit1X2) hits1X2++;
    if (ev.predictedOutcome === '1' || ev.predictedOutcome === '2') {
      winPreds++;
      if (ev.hit1X2) winHits++;
    }
    if (ev.hitHomeWin !== null) {
      homePreds++;
      if (ev.hitHomeWin) homeHits++;
    }
    if (ev.hitDraw !== null) {
      drawPreds++;
      if (ev.hitDraw) drawHits++;
    }
    if (ev.hitAwayWin !== null) {
      awayPreds++;
      if (ev.hitAwayWin) awayHits++;
    }
    if (ev.hitOver15) over15Hits++;
    if (ev.hitOver25) over25Hits++;
    if (ev.hitUnder35) under35Hits++;
    if (ev.hitBtts) bttsHits++;
    if (ev.hitTop5Score) top5Hits++;

    briers1X2.push(ev.brierScore1X2);
    logLosses1X2.push(ev.logLoss1X2);
    briersOver25.push(ev.brierOver25);
    briersBtts.push(ev.brierBtts);
    homeErrors.push(ev.absErrorHomeGoals);
    awayErrors.push(ev.absErrorAwayGoals);
  }

  // League breakdown
  const leagueMap = new Map<
    string,
    {
      leagueSlug: string;
      leagueNameAr: string;
      completed: BacktestPredictionRecord[];
      pendingOrIncomplete: number;
    }
  >();

  for (const r of records) {
    const entry = leagueMap.get(r.leagueSlug) ?? {
      leagueSlug: r.leagueSlug,
      leagueNameAr: r.leagueNameAr,
      completed: [],
      pendingOrIncomplete: 0,
    };
    if (r.status === 'completed' && r.evaluation !== null) {
      entry.completed.push(r);
    } else {
      entry.pendingOrIncomplete++;
    }
    leagueMap.set(r.leagueSlug, entry);
  }

  const byLeague: BacktestLeagueBreakdown[] = Array.from(leagueMap.values())
    .map((g) => {
      const n = g.completed.length;
      return {
        leagueSlug: g.leagueSlug,
        leagueNameAr: g.leagueNameAr,
        completedCount: n,
        pendingOrIncompleteCount: g.pendingOrIncomplete,
        accuracy1X2Pct: pctOrNull(
          g.completed.filter((r) => r.evaluation!.adjusted.hit1X2).length,
          n
        ),
        over25AccuracyPct: pctOrNull(
          g.completed.filter((r) => r.evaluation!.adjusted.hitOver25).length,
          n
        ),
        bttsAccuracyPct: pctOrNull(
          g.completed.filter((r) => r.evaluation!.adjusted.hitBtts).length,
          n
        ),
        avgBrier1X2: avgOrNull(g.completed.map((r) => r.evaluation!.adjusted.brierScore1X2)),
        avgLogLoss1X2: avgOrNull(g.completed.map((r) => r.evaluation!.adjusted.logLoss1X2)),
      };
    })
    .sort((a, b) => b.completedCount - a.completedCount);

  // Team & Home/Away Venue Breakdown
  const teamMap = new Map<
    string,
    {
      teamId: string;
      teamNameAr: string;
      leagueNameAr: string;
      homeHits: number;
      homeCount: number;
      awayHits: number;
      awayCount: number;
      homeErrors: number[];
      awayErrors: number[];
      briers: number[];
    }
  >();

  for (const r of completed) {
    const ev = r.evaluation!.adjusted;

    const hEntry = teamMap.get(`${r.leagueSlug}::${r.homeTeamId}`) ?? {
      teamId: r.homeTeamId,
      teamNameAr: r.homeTeamNameAr,
      leagueNameAr: r.leagueNameAr,
      homeHits: 0,
      homeCount: 0,
      awayHits: 0,
      awayCount: 0,
      homeErrors: [],
      awayErrors: [],
      briers: [],
    };
    hEntry.homeCount++;
    if (ev.hit1X2) hEntry.homeHits++;
    hEntry.homeErrors.push(ev.absErrorHomeGoals);
    hEntry.briers.push(ev.brierScore1X2);
    teamMap.set(`${r.leagueSlug}::${r.homeTeamId}`, hEntry);

    const aEntry = teamMap.get(`${r.leagueSlug}::${r.awayTeamId}`) ?? {
      teamId: r.awayTeamId,
      teamNameAr: r.awayTeamNameAr,
      leagueNameAr: r.leagueNameAr,
      homeHits: 0,
      homeCount: 0,
      awayHits: 0,
      awayCount: 0,
      homeErrors: [],
      awayErrors: [],
      briers: [],
    };
    aEntry.awayCount++;
    if (ev.hit1X2) aEntry.awayHits++;
    aEntry.awayErrors.push(ev.absErrorAwayGoals);
    aEntry.briers.push(ev.brierScore1X2);
    teamMap.set(`${r.leagueSlug}::${r.awayTeamId}`, aEntry);
  }

  const byTeam: BacktestTeamVenueBreakdown[] = Array.from(teamMap.values())
    .map((t) => ({
      teamId: t.teamId,
      teamNameAr: t.teamNameAr,
      leagueNameAr: t.leagueNameAr,
      totalCompleted: t.homeCount + t.awayCount,
      homeMatches: t.homeCount,
      awayMatches: t.awayCount,
      homeAccuracy1X2Pct: pctOrNull(t.homeHits, t.homeCount),
      awayAccuracy1X2Pct: pctOrNull(t.awayHits, t.awayCount),
      homeGoalsMAE: avgOrNull(t.homeErrors, 2),
      awayGoalsMAE: avgOrNull(t.awayErrors, 2),
      avgBrierOverall: avgOrNull(t.briers, 4),
    }))
    .sort((a, b) => b.totalCompleted - a.totalCompleted || a.teamNameAr.localeCompare(b.teamNameAr, 'ar'));

  // Before vs After Absence Adjustments & Statistical Significance Gate
  const adjustedCompleted = completed.filter((r) => r.hasAbsenceAdjustment);
  const adjCount = adjustedCompleted.length;

  const baseHits1X2 = adjustedCompleted.filter((r) => r.evaluation!.baseline.hit1X2).length;
  const adjHits1X2 = adjustedCompleted.filter((r) => r.evaluation!.adjusted.hit1X2).length;
  const baseBriers = adjustedCompleted.map((r) => r.evaluation!.baseline.brierScore1X2);
  const adjBriers = adjustedCompleted.map((r) => r.evaluation!.adjusted.brierScore1X2);
  const baseLogLosses = adjustedCompleted.map((r) => r.evaluation!.baseline.logLoss1X2);
  const adjLogLosses = adjustedCompleted.map((r) => r.evaluation!.adjusted.logLoss1X2);

  const baselineAvgBrier = avgOrNull(baseBriers);
  const adjustedAvgBrier = avgOrNull(adjBriers);
  const brierDelta =
    baselineAvgBrier !== null && adjustedAvgBrier !== null
      ? Number((adjustedAvgBrier - baselineAvgBrier).toFixed(4))
      : null;

  const baselineAvgLogLoss = avgOrNull(baseLogLosses);
  const adjustedAvgLogLoss = avgOrNull(adjLogLosses);
  const logLossDelta =
    baselineAvgLogLoss !== null && adjustedAvgLogLoss !== null
      ? Number((adjustedAvgLogLoss - baselineAvgLogLoss).toFixed(4))
      : null;

  let improvedCount = 0;
  let worsenedCount = 0;
  let tiedCount = 0;
  const logLossImprovements: number[] = [];

  for (const r of adjustedCompleted) {
    const d = r.evaluation!.baseline.logLoss1X2 - r.evaluation!.adjusted.logLoss1X2;
    logLossImprovements.push(d);
    if (d > 1e-4) improvedCount++;
    else if (d < -1e-4) worsenedCount++;
    else tiedCount++;
  }

  let pairedTStat: number | null = null;
  let pValue: number | null = null;

  if (adjCount >= 2) {
    const meanD = logLossImprovements.reduce((a, b) => a + b, 0) / adjCount;
    const variance =
      logLossImprovements.reduce((acc, d) => acc + (d - meanD) ** 2, 0) / (adjCount - 1);
    const sd = Math.sqrt(variance);
    if (sd > 1e-9) {
      pairedTStat = Number((meanD / (sd / Math.sqrt(adjCount))).toFixed(3));
      pValue = studentTTwoSidedPValue(Math.abs(pairedTStat), adjCount - 1);
    } else if (Math.abs(meanD) < 1e-9) {
      pairedTStat = 0;
      pValue = 1;
    }
  }

  const statisticallySignificant = adjCount >= MIN_SAMPLE_FOR_TUNING && pValue !== null && pValue < 0.05;
  const autoTuneAllowed =
    statisticallySignificant && logLossDelta !== null && logLossDelta < 0;

  let governanceMessage: string;
  if (adjCount < MIN_SAMPLE_FOR_TUNING) {
    governanceMessage = `تعديل المعاملات مقفل إحصائياً: العينة المكتملة المتأثرة بالغيابات حالياً (${adjCount} من أصل ${MIN_SAMPLE_FOR_TUNING} مباراة مطلوبة على الأقل). يُحافظ النظام على المعاملين (0.50 هجوم / 0.35 دفاع) دون تغيير تلقائي حتى اكتمال العينة ونجاح اختبار الدلالة.`;
  } else if (!statisticallySignificant) {
    governanceMessage = `تعديل المعاملات مقفل: رغم بلوغ ${adjCount} مباراة، لم يحقق الفارق دلالة إحصائية كافية (p = ${pValue ?? '—'} >= 0.05). تبقى المعاملات ثابتة عند 0.50 و0.35 منعاً للضبط العشوائي.`;
  } else if (logLossDelta !== null && logLossDelta < 0) {
    governanceMessage = `تم استيفاء شرط العينة (${adjCount} >= 30) والدلالة الإحصائية (p = ${pValue}) مع تحسن فعلي في Log Loss (${logLossDelta}). المعاملات (0.50 / 0.35) أثبتت جدواها إحصائياً ويمكن اعتماد المعايرة الموثقة.`;
  } else {
    governanceMessage = `تنبيه إحصائي: الفارق في العينة (${adjCount} مباراة، p = ${pValue}) لم يُظهر تحسناً موجباً لصالح الغيابات؛ يُمنع التعديل التلقائي العشوائي قبل المراجعة البشرية.`;
  }

  const beforeVsAfterAbsences: BacktestBeforeAfterComparison = {
    adjustedCompletedCount: adjCount,
    minSampleRequired: MIN_SAMPLE_FOR_TUNING,
    baselineAccuracy1X2Pct: pctOrNull(baseHits1X2, adjCount),
    adjustedAccuracy1X2Pct: pctOrNull(adjHits1X2, adjCount),
    baselineAvgBrier,
    adjustedAvgBrier,
    brierDelta,
    baselineAvgLogLoss,
    adjustedAvgLogLoss,
    logLossDelta,
    improvedCount,
    worsenedCount,
    tiedCount,
    pairedTStat,
    pValue,
    statisticallySignificant,
    autoTuneAllowed,
    currentAttackFactor: ABSENCE_ATTACK_UNREPLACED_FACTOR,
    currentDefenseFactor: ABSENCE_DEFENSE_UNREPLACED_FACTOR,
    governanceMessage,
  };

  const totalCompleted = completed.length;

  // Best Bet AI Backtest Aggregation (ROI, Accuracy, Brier Score, Log Loss, Market & League Breakdown)
  const recordsWithBestBet = records.filter((r) => Boolean(r.bestBet));
  const clearBetRecords = recordsWithBestBet.filter((r) => r.bestBet?.hasClearBet);
  const noClearBetCount = recordsWithBestBet.filter((r) => r.bestBet && !r.bestBet.hasClearBet).length;

  let bbEvaluatedCount = 0;
  let bbHits = 0;
  let bbMisses = 0;
  const bbBriers: number[] = [];
  const bbLogLosses: number[] = [];
  const bbProfits: number[] = [];

  const bbMarketMap = new Map<
    BestBetMarketKey,
    {
      marketKey: BestBetMarketKey;
      marketLabel: string;
      totalSelected: number;
      evaluatedCount: number;
      hits: number;
      misses: number;
      briers: number[];
      logLosses: number[];
      profits: number[];
    }
  >();

  const bbLeagueMap = new Map<
    string,
    {
      leagueSlug: string;
      leagueNameAr: string;
      totalSelected: number;
      evaluatedCount: number;
      hits: number;
      misses: number;
      briers: number[];
      logLosses: number[];
      profits: number[];
    }
  >();

  const genericMarketLabel = (key: BestBetMarketKey, fallback: string): string => {
    switch (key) {
      case 'home_win':
        return 'فوز المضيف (1)';
      case 'away_win':
        return 'فوز الضيف (2)';
      case 'over_15':
        return 'أكثر من 1.5 هدف (Over 1.5)';
      case 'under_15':
        return 'أقل من 1.5 هدف (Under 1.5)';
      case 'over_25':
        return 'أكثر من 2.5 هدف (Over 2.5)';
      case 'under_25':
        return 'أقل من 2.5 هدف (Under 2.5)';
      case 'over_35':
        return 'أكثر من 3.5 هدف (Over 3.5)';
      case 'under_35':
        return 'أقل من 3.5 هدف (Under 3.5)';
      case 'home_score_1plus':
        return 'المضيف يسجل هدفاً أو أكثر';
      case 'away_score_1plus':
        return 'الضيف يسجل هدفاً أو أكثر';
      case 'btts_yes':
        return 'كلا الفريقين يسجل: نعم (BTTS)';
      case 'btts_no':
        return 'كلا الفريقين يسجل: لا (BTTS No)';
      case 'home_over_15':
        return 'أهداف المضيف: أكثر من 1.5';
      case 'home_under_15':
        return 'أهداف المضيف: أقل من 1.5';
      case 'away_over_15':
        return 'أهداف الضيف: أكثر من 1.5';
      case 'away_under_15':
        return 'أهداف الضيف: أقل من 1.5';
      case 'fh_over_05':
        return 'الشوط الأول: أكثر من 0.5 هدف';
      case 'fh_over_15':
        return 'الشوط الأول: أكثر من 1.5 هدف';
      case 'fh_under_15':
        return 'الشوط الأول: أقل من 1.5 هدف';
      case 'fh_home_score_1plus':
        return 'الشوط الأول: المضيف يسجل 1+';
      case 'fh_away_score_1plus':
        return 'الشوط الأول: الضيف يسجل 1+';
      case 'fh_home_more_goals':
        return 'الشوط الأول: أفضلية المضيف تهديفياً';
      case 'fh_away_more_goals':
        return 'الشوط الأول: أفضلية الضيف تهديفياً';
      case 'home_win_either_half':
        return 'المضيف يفوز بأحد الشوطين';
      case 'away_win_either_half':
        return 'الضيف يفوز بأحد الشوطين';
      default:
        return fallback;
    }
  };

  for (const r of clearBetRecords) {
    const bb = r.bestBet!;
    if (!bb.marketKey) continue;

    const mEntry = bbMarketMap.get(bb.marketKey) ?? {
      marketKey: bb.marketKey,
      marketLabel: genericMarketLabel(bb.marketKey, bb.marketLabel),
      totalSelected: 0,
      evaluatedCount: 0,
      hits: 0,
      misses: 0,
      briers: [],
      logLosses: [],
      profits: [],
    };
    mEntry.totalSelected++;

    const lEntry = bbLeagueMap.get(r.leagueSlug) ?? {
      leagueSlug: r.leagueSlug,
      leagueNameAr: r.leagueNameAr,
      totalSelected: 0,
      evaluatedCount: 0,
      hits: 0,
      misses: 0,
      briers: [],
      logLosses: [],
      profits: [],
    };
    lEntry.totalSelected++;

    let bbEval = r.evaluation?.bestBet ?? null;
    if (!bbEval && r.status === 'completed' && r.actualResult) {
      bbEval = evaluateBestBetOutcome(bb, r.actualResult);
    }

    if (bbEval?.evaluated && bbEval.hit !== null) {
      bbEvaluatedCount++;
      mEntry.evaluatedCount++;
      lEntry.evaluatedCount++;
      if (bbEval.hit) {
        bbHits++;
        mEntry.hits++;
        lEntry.hits++;
      } else {
        bbMisses++;
        mEntry.misses++;
        lEntry.misses++;
      }
      if (bbEval.brierScore !== null) {
        bbBriers.push(bbEval.brierScore);
        mEntry.briers.push(bbEval.brierScore);
        lEntry.briers.push(bbEval.brierScore);
      }
      if (bbEval.logLoss !== null) {
        bbLogLosses.push(bbEval.logLoss);
        mEntry.logLosses.push(bbEval.logLoss);
        lEntry.logLosses.push(bbEval.logLoss);
      }
      if (bbEval.profitUnits !== null) {
        bbProfits.push(bbEval.profitUnits);
        mEntry.profits.push(bbEval.profitUnits);
        lEntry.profits.push(bbEval.profitUnits);
      }
    }

    bbMarketMap.set(bb.marketKey, mEntry);
    bbLeagueMap.set(r.leagueSlug, lEntry);
  }

  const calcRoi = (profits: number[]): number | null => {
    if (profits.length === 0) return null;
    const sum = profits.reduce((a, b) => a + b, 0);
    return Number(((sum / profits.length) * 100).toFixed(1));
  };

  const byMarket: BacktestBestBetMarketBreakdown[] = Array.from(bbMarketMap.values())
    .map((m) => ({
      marketKey: m.marketKey,
      marketLabel: m.marketLabel,
      totalSelected: m.totalSelected,
      evaluatedCount: m.evaluatedCount,
      hits: m.hits,
      misses: m.misses,
      accuracyPct: pctOrNull(m.hits, m.evaluatedCount),
      avgBrier: avgOrNull(m.briers),
      avgLogLoss: avgOrNull(m.logLosses),
      settledWithOddsCount: m.profits.length,
      roiPct: calcRoi(m.profits),
    }))
    .sort((a, b) => b.totalSelected - a.totalSelected);

  const bbByLeague: BacktestBestBetLeagueBreakdown[] = Array.from(bbLeagueMap.values())
    .map((l) => ({
      leagueSlug: l.leagueSlug,
      leagueNameAr: l.leagueNameAr,
      totalSelected: l.totalSelected,
      evaluatedCount: l.evaluatedCount,
      hits: l.hits,
      misses: l.misses,
      accuracyPct: pctOrNull(l.hits, l.evaluatedCount),
      avgBrier: avgOrNull(l.briers),
      avgLogLoss: avgOrNull(l.logLosses),
      settledWithOddsCount: l.profits.length,
      roiPct: calcRoi(l.profits),
    }))
    .sort((a, b) => b.totalSelected - a.totalSelected);

  const roiPct = calcRoi(bbProfits);
  const roiNote =
    bbProfits.length > 0
      ? `حُسب العائد على الاستثمار (ROI) فعلياً من ${bbProfits.length} رهانات توفرت لها أسعار كوط حقيقية قبل الانطلاق (رهان وحدة واحدة لكل اختيار).`
      : 'لم تتوفر أسعار كوط حقيقية مسجلة مسبقاً لأي من الاختيارات المكتملة — لا يُحسب ROI دون كوط حقيقي.';

  const bestBetSummary: BacktestBestBetSummary = {
    totalWithBestBet: recordsWithBestBet.length,
    clearBetSelectedCount: clearBetRecords.length,
    noClearBetCount,
    evaluatedCount: bbEvaluatedCount,
    hits: bbHits,
    misses: bbMisses,
    accuracyPct: pctOrNull(bbHits, bbEvaluatedCount),
    avgBrierScore: avgOrNull(bbBriers),
    avgLogLoss: avgOrNull(bbLogLosses),
    settledWithOddsCount: bbProfits.length,
    roiPct,
    roiNote,
    byMarket,
    byLeague: bbByLeague,
  };

  // Reliability buckets compare each stored probability with the observed frequency.
  // They are computed from the frozen pre-kickoff prediction, never from odds or post-match inputs.
  const calibrationSpecs = [
    { marketKey: 'home_win' as const, labelAr: 'فوز المضيف', probability: (r: BacktestPredictionRecord) => r.adjustedPoisson.homeWinProb, hit: (r: BacktestPredictionRecord) => r.actualResult?.outcome === '1' },
    { marketKey: 'draw' as const, labelAr: 'التعادل', probability: (r: BacktestPredictionRecord) => r.adjustedPoisson.drawProb, hit: (r: BacktestPredictionRecord) => r.actualResult?.outcome === 'X' },
    { marketKey: 'away_win' as const, labelAr: 'فوز الضيف', probability: (r: BacktestPredictionRecord) => r.adjustedPoisson.awayWinProb, hit: (r: BacktestPredictionRecord) => r.actualResult?.outcome === '2' },
    { marketKey: 'over25' as const, labelAr: 'أكثر من 2.5', probability: (r: BacktestPredictionRecord) => r.adjustedPoisson.over25Prob, hit: (r: BacktestPredictionRecord) => (r.actualResult?.totalGoals ?? 0) >= 3 },
    { marketKey: 'btts' as const, labelAr: 'كلا الفريقين يسجلان', probability: (r: BacktestPredictionRecord) => r.adjustedPoisson.bttsYesProb, hit: (r: BacktestPredictionRecord) => r.actualResult?.btts === true },
  ];

  const calibrationByMarket: BacktestCalibrationMarket[] = calibrationSpecs.map((spec) => ({
    marketKey: spec.marketKey,
    labelAr: spec.labelAr,
    buckets: buildCalibrationBuckets(completed.map((record) => ({
      probabilityPct: spec.probability(record),
      hit: spec.hit(record),
    }))),
  }));

  return {
    totalRecords: records.length,
    completedCount: totalCompleted,
    pendingCount,
    incompleteCount,
    preKickoffCount,
    walkForwardCount,
    accuracy1X2Pct: pctOrNull(hits1X2, totalCompleted),
    winPredictionAccuracyPct: pctOrNull(winHits, winPreds),
    drawPredictionAccuracyPct: pctOrNull(drawHits, drawPreds),
    homeWinHitPct: pctOrNull(homeHits, homePreds),
    awayWinHitPct: pctOrNull(awayHits, awayPreds),
    over15AccuracyPct: pctOrNull(over15Hits, totalCompleted),
    over25AccuracyPct: pctOrNull(over25Hits, totalCompleted),
    under35AccuracyPct: pctOrNull(under35Hits, totalCompleted),
    bttsAccuracyPct: pctOrNull(bttsHits, totalCompleted),
    top5ScoreAccuracyPct: pctOrNull(top5Hits, totalCompleted),
    avgBrierScore1X2: avgOrNull(briers1X2),
    avgLogLoss1X2: avgOrNull(logLosses1X2),
    avgBrierOver25: avgOrNull(briersOver25),
    avgBrierBtts: avgOrNull(briersBtts),
    calibrationByMarket,
    homeLambdaMAE: avgOrNull(homeErrors, 2),
    awayLambdaMAE: avgOrNull(awayErrors, 2),
    byLeague,
    byTeam,
    beforeVsAfterAbsences,
    bestBetSummary,
    records,
    lastSyncedAt,
  };
}
