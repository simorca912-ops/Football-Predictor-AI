import type { BacktestPredictionRecord, PredictionResponse } from './types.ts';

export function buildHistoricalPredictionResponse(record: BacktestPredictionRecord): PredictionResponse | null {
  const snapshot = record.historicalSnapshot;
  if (!snapshot) return null;

  const unavailableReason =
    'غير متاح في السجل التاريخي: لا توجد مصادر موثوقة ومؤرخة قبل انطلاق هذه المباراة لهذه البيانات.';
  const reliabilityScore = Math.min(snapshot.dataQualityScore, 55);
  const historicalBestBet = {
    ...snapshot.bestBet,
    hasClearBet: false,
    haltedByValidation: true,
    haltReason: 'تم إيقاف توصية الرهان لأن بيانات الإصابات والتشكيلات التاريخية غير متاحة للتحقق.',
    headline: 'تحليل تاريخي إحصائي فقط، دون توصية رهان',
    supportTier: 'لا يوجد اختيار مناسب' as const,
    selectedMarketKey: null,
    selectedMarketLabel: null,
    selectedCategoryLabel: null,
    modelSourceLabel: 'Poisson تاريخي',
    poissonProbPct: null,
    empiricalProbPct: null,
    historicalHitRatePct: null,
    modelFormAlignmentPct: null,
    compositeScore: null,
    keyPlayerSensitivityPct: null,
    reasons: [],
    alternatives: [],
    noBetReasons: ['بيانات الإصابات والتشكيلات التاريخية غير متاحة للتحقق قبل موعد المباراة.'],
    unavailableMarketsNote: [unavailableReason],
  };

  return {
    league: snapshot.league,
    home: snapshot.home,
    away: snapshot.away,
    poisson: record.adjustedPoisson,
    recalculation: {
      recalculated: record.hasAbsenceAdjustment,
      reason: record.absenceSummaryNote,
      baselinePoisson: record.baselinePoisson,
      adjustedPoisson: record.adjustedPoisson,
      lambdaHomeDelta: Number((record.adjustedPoisson.lambdaHome - record.baselinePoisson.lambdaHome).toFixed(3)),
      lambdaAwayDelta: Number((record.adjustedPoisson.lambdaAway - record.baselinePoisson.lambdaAway).toFixed(3)),
    },
    uncertainKeyPlayerScenarios: [],
    bestBet: historicalBestBet,
    probabilityValidation: {
      overallStatus: 'passed_with_warnings',
      haltBestBet: true,
      haltReason: historicalBestBet.haltReason,
      tests: [],
      detectedErrors: [],
      originalVsAdjustedAudit: {
        baselinePoisson: record.baselinePoisson,
        adjustedPoisson: record.adjustedPoisson,
        rawMatrixMassPct: record.adjustedPoisson.unifiedMarkets?.rawMatrixMassPct ?? 100,
        truncationResidualPct: record.adjustedPoisson.unifiedMarkets?.truncationResidualPct ?? 0,
        absenceAdjustmentApplied: record.hasAbsenceAdjustment,
      },
      validatedAt: record.predictedAt,
    },
    confidenceBreakdown: {
      matchDataQuality: {
        score: snapshot.dataQualityScore,
        label: snapshot.dataQualityScore >= 70 ? 'جيدة' : 'محدودة',
        detail: 'مبنية على نتائج مكتملة قبل موعد انطلاق المباراة فقط.',
      },
      injuryDataQuality: { score: 0, label: 'غير متاح', detail: unavailableReason },
      lineupDataQuality: { score: 0, label: 'غير متاح', detail: unavailableReason },
      footballMetricsQuality: { score: 0, label: 'غير متاح', detail: 'مؤشرات xG والتسديدات التاريخية غير متوفرة ضمن هذا السجل.' },
      finalPredictionReliability: {
        score: reliabilityScore,
        label: 'محدودة',
        detail: 'تم تقييد الثقة بسبب غياب بيانات تاريخية موثقة للإصابات والتشكيلات.',
      },
      explicitDisclaimer: 'هذا تحليل تاريخي وليس توقعاً حياً، ولا يستخدم نتيجة المباراة المستهدفة في حساب الاحتمالات.',
    },
    dataQuality: {
      score: reliabilityScore,
      reliabilityLabel: 'موثوقية محدودة',
      cappedByMissingInjuryOrLineup: true,
      capReason: unavailableReason,
      checks: [
        { key: 'prior_fixtures', label: 'المباريات السابقة المكتملة', available: true, detail: 'استُخدمت المباريات السابقة قبل موعد الانطلاق فقط.' },
        { key: 'injuries', label: 'الإصابات والتوقيفات التاريخية', available: false, detail: unavailableReason },
        { key: 'lineups', label: 'التشكيلات التاريخية', available: false, detail: unavailableReason },
        { key: 'live_target_data', label: 'بيانات المباراة المستهدفة', available: false, detail: 'مستبعدة من حساب التوقع.' },
      ],
    },
    injuryDataQuality: {
      score: 0,
      levelLabel: 'جودة منخفضة',
      sourcesWithActualDataCount: 0,
      connectedHttpSourcesCount: 0,
      news7dChecked: false,
      news7dArticlesCount: 0,
      freshNews7dCount: 0,
      officialLineupsAvailable: false,
      confirmedMultiSourceCount: 0,
      conflictOrDoubtCount: 0,
      oldOrReturnedExcludedCount: 0,
      recheckedUnconfirmedCount: 0,
      returnedToTrainingOrMatchCount: 0,
      summary: unavailableReason,
      factors: [],
    },
    warnings: [
      { code: 'HISTORICAL_INJURIES_UNAVAILABLE', title: 'الإصابات التاريخية غير متاحة', message: unavailableReason, severity: 'warning' },
      { code: 'HISTORICAL_LINEUPS_UNAVAILABLE', title: 'التشكيلات التاريخية غير متاحة', message: unavailableReason, severity: 'warning' },
      { code: 'HISTORICAL_ANALYSIS', title: 'تحليل تاريخي', message: 'النتيجة والبيانات الحية للمباراة المستهدفة لم تدخل في حساب Poisson.', severity: 'info' },
    ],
    generatedAt: record.predictedAt,
    sourcesUsed: ['ESPN historical completed fixtures'],
    sourceRecords: [{
      name: 'ESPN',
      scope: 'نتائج المباريات المكتملة قبل موعد انطلاق المباراة',
      status: 'بيانات مسترجعة',
      updatedAt: record.predictedAt,
    }],
    analysisAudit: {
      probabilityEngine: 'Poisson',
      cacheStatus: 'refreshed',
      fixtureClassification: 'official',
      officialRecordEligible: false,
      fixtureLabelAr: 'تحليل تاريخي، ماشي توقع حي',
    },
  };
}
