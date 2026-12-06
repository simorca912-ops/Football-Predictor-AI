export interface PredictionGuardInput {
  marketKey: string;
  probabilityPct: number;
  drawProbabilityPct: number;
  modelFormAlignmentPct: number;
  empiricalProbabilityPct: number | null;
  lambdaHome: number;
  lambdaAway: number;
}

export const MIN_WIN_MARKET_PROBABILITY_PCT = 65;
export const MIN_WIN_EDGE_OVER_DRAW_PCT = 12;
export const MAX_DIRECT_WIN_DRAW_PROBABILITY_PCT = 60;
export const MIN_MARKET_FORM_ALIGNMENT_PCT = 60;
export const MAX_MODEL_EMPIRICAL_GAP_PCT = 16;

/**
 * Shared pre-selection guard for single-match recommendations and daily slips.
 * This does not alter Poisson probabilities; it refuses weak or draw-prone picks.
 */
export function getPredictionGuardReason(input: PredictionGuardInput): string | null {
  const { marketKey, probabilityPct, drawProbabilityPct, modelFormAlignmentPct, empiricalProbabilityPct, lambdaHome, lambdaAway } = input;
  if (!Number.isFinite(probabilityPct) || probabilityPct < 0 || probabilityPct > 100) return 'احتمال السوق غير صالح حسابياً.';
  if (modelFormAlignmentPct < MIN_MARKET_FORM_ALIGNMENT_PCT) return `توافق احتمال السوق مع نتائج آخر 5 مباريات ضعيف (${modelFormAlignmentPct}%؛ يلزم ${MIN_MARKET_FORM_ALIGNMENT_PCT}% على الأقل).`;
  if (empiricalProbabilityPct !== null && Math.abs(probabilityPct - empiricalProbabilityPct) > MAX_MODEL_EMPIRICAL_GAP_PCT) return `تعارض واضح بين Poisson (${probabilityPct}%) ومعدل آخر 5 مباريات (${empiricalProbabilityPct}%).`;
  if (marketKey === 'home_win' || marketKey === 'away_win') {
    if (!Number.isFinite(drawProbabilityPct) || drawProbabilityPct < 0 || drawProbabilityPct > 100) return 'احتمال التعادل غير صالح حسابياً؛ تم إيقاف ترشيح الفوز المباشر.';
    if (probabilityPct < MIN_WIN_MARKET_PROBABILITY_PCT) return `احتمال الفوز المباشر (${probabilityPct}%) أقل من الحد المشدد (${MIN_WIN_MARKET_PROBABILITY_PCT}%).`;
    const edgeOverDraw = probabilityPct - drawProbabilityPct;
    if (edgeOverDraw < MIN_WIN_EDGE_OVER_DRAW_PCT) return `احتمال التعادل قريب من احتمال الفوز (الفارق ${edgeOverDraw.toFixed(1)} نقطة فقط؛ يلزم ${MIN_WIN_EDGE_OVER_DRAW_PCT} نقطة على الأقل).`;
    if (drawProbabilityPct > MAX_DIRECT_WIN_DRAW_PROBABILITY_PCT) return `خطر التعادل مرتفع (${drawProbabilityPct}%؛ الحد الأقصى لترشيح الفوز المباشر ${MAX_DIRECT_WIN_DRAW_PROBABILITY_PCT}%).`;
    if (marketKey === 'home_win' && lambdaHome <= lambdaAway) return 'قوة الأهداف المتوقعة لا تدعم فوز الفريق المضيف.';
    if (marketKey === 'away_win' && lambdaAway <= lambdaHome) return 'قوة الأهداف المتوقعة لا تدعم فوز الفريق الضيف.';
  }
  return null;
}


/** Manual comparisons without a verified fixture ID must not auto-register as official fixtures. */
export function shouldDiscoverUpcomingFixture(options?: {
  knownUpcomingMatchId?: string;
  allowFixtureDiscovery?: boolean;
}): boolean {
  return !options?.knownUpcomingMatchId && options?.allowFixtureDiscovery !== false;
}
