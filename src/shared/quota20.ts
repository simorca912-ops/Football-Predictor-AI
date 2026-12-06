import type { BettingSlipAiReviewFacts, BettingSlipMatchDiagnostic, DailyMatchItem } from './types.ts';

export type Quota20MarketKey =
  | 'home_win'
  | 'away_win'
  | 'over_25'
  | 'btts_yes'
  | 'home_win_over25'
  | 'away_win_over25';

export interface Quota20OddsQuote {
  decimalOdds: number;
  bookmakerName: string;
}

export interface Quota20AiPickReview {
  aiProbabilityPct: number;
  confidencePct: number;
  verdict: 'supports' | 'caution' | 'reject';
  explanationAr: string;
}

export interface Quota20AiReviewSummary {
  status: 'reviewed' | 'unavailable' | 'not_needed';
  provider: 'gemini' | 'groq' | 'cloudflare' | 'openrouter' | null;
  modelName: string | null;
  fallbackOccurred: boolean;
  fallbackReason: string | null;
  errorMessage: string | null;
  reviewedAt: string | null;
  apiCalls: {
    gemini: number;
    groq: number;
    cloudflare: number;
    openrouter: number;
  };
}

export interface Quota20Candidate {
  eventId: string;
  date: string;
  competitionNameAr: string;
  competitionNameEn: string;
  homeTeamNameAr: string;
  homeTeamNameEn: string;
  homeLogo: string | null;
  awayTeamNameAr: string;
  awayTeamNameEn: string;
  awayLogo: string | null;
  marketKey: Quota20MarketKey;
  marketLabelAr: string;
  poissonProbPct: number;
  lambdaHome: number;
  lambdaAway: number;
  decimalOdds: number;
  bookmakerName: string;
  aiReview?: Quota20AiPickReview | null;
  aiReviewFacts?: BettingSlipAiReviewFacts;
}

export interface Quota20Report {
  date: string;
  targetOdds: number;
  totalOdds: number;
  selections: Quota20Candidate[];
  /** Every Poisson-qualified market with a real, exact-match bookmaker quote, independent of the 20.00 target. */
  availableSelections: Quota20Candidate[];
  selectionCount: number;
  targetReached: boolean;
  oddsSource: string;
  oddsFetchedAt: string | null;
  oddsUnavailableReason: string | null;
  qualifiedMatchesCount: number;
  skippedWithoutOddsCount: number;
  statusMessage: string;
  methodologyNote: string;
  generatedAt: string;
  aiReview?: Quota20AiReviewSummary;
}

interface MarketProbability {
  marketKey: Quota20MarketKey;
  marketLabelAr: string;
  probabilityPct: number;
}

interface SearchState {
  selections: Quota20Candidate[];
  product: number;
  probabilityTotal: number;
}

function poissonPmf(goals: number, lambda: number): number {
  if (!Number.isFinite(lambda) || lambda < 0 || lambda > 15) return 0;
  let factorial = 1;
  for (let i = 2; i <= goals; i++) factorial *= i;
  return (Math.exp(-lambda) * Math.pow(lambda, goals)) / factorial;
}

function marketProbabilities(
  lambdaHome: number,
  lambdaAway: number,
  homeName: string,
  awayName: string
): MarketProbability[] {
  let mass = 0;
  let homeWin = 0;
  let awayWin = 0;
  let over25 = 0;
  let btts = 0;
  let homeWinOver25 = 0;
  let awayWinOver25 = 0;

  for (let homeGoals = 0; homeGoals <= 14; homeGoals++) {
    const homeP = poissonPmf(homeGoals, lambdaHome);
    for (let awayGoals = 0; awayGoals <= 14; awayGoals++) {
      const probability = homeP * poissonPmf(awayGoals, lambdaAway);
      mass += probability;
      const totalGoals = homeGoals + awayGoals;
      if (homeGoals > awayGoals) homeWin += probability;
      if (awayGoals > homeGoals) awayWin += probability;
      if (totalGoals >= 3) over25 += probability;
      if (homeGoals > 0 && awayGoals > 0) btts += probability;
      if (homeGoals > awayGoals && totalGoals >= 3) homeWinOver25 += probability;
      if (awayGoals > homeGoals && totalGoals >= 3) awayWinOver25 += probability;
    }
  }

  const pct = (value: number) => Number(((value / (mass || 1)) * 100).toFixed(1));
  return [
    { marketKey: 'home_win', marketLabelAr: `فوز ${homeName}`, probabilityPct: pct(homeWin) },
    { marketKey: 'away_win', marketLabelAr: `فوز ${awayName}`, probabilityPct: pct(awayWin) },
    { marketKey: 'over_25', marketLabelAr: 'أكثر من 2.5 هدف', probabilityPct: pct(over25) },
    { marketKey: 'btts_yes', marketLabelAr: 'الفريقان يسجلان', probabilityPct: pct(btts) },
    {
      marketKey: 'home_win_over25',
      marketLabelAr: `فوز ${homeName} + أكثر من 2.5 هدف`,
      probabilityPct: pct(homeWinOver25),
    },
    {
      marketKey: 'away_win_over25',
      marketLabelAr: `فوز ${awayName} + أكثر من 2.5 هدف`,
      probabilityPct: pct(awayWinOver25),
    },
  ];
}

/** Build exactly one highest-probability Poisson market per match. Odds are not read here. */
export function buildQuota20Candidates(
  diagnostics: BettingSlipMatchDiagnostic[],
  matches: DailyMatchItem[],
  minimumProbabilityPct = 75
): Array<Omit<Quota20Candidate, 'decimalOdds' | 'bookmakerName'>> {
  const matchById = new Map(matches.map((match) => [match.eventId, match]));
  const seen = new Set<string>();
  const candidates: Array<Omit<Quota20Candidate, 'decimalOdds' | 'bookmakerName'>> = [];

  for (const diagnostic of diagnostics) {
    if (
      (diagnostic.status !== 'selected' && diagnostic.status !== 'qualified_not_top6') ||
      seen.has(diagnostic.eventId) ||
      !Number.isFinite(diagnostic.lambdaHome) ||
      !Number.isFinite(diagnostic.lambdaAway)
    ) continue;

    const match = matchById.get(diagnostic.eventId);
    if (!match || match.statusState !== 'pre' || !match.verifiedTeamsData) continue;
    seen.add(match.eventId);

    const best = marketProbabilities(
      diagnostic.lambdaHome,
      diagnostic.lambdaAway,
      match.homeTeamNameAr,
      match.awayTeamNameAr
    )
      .filter((market) => Number.isFinite(market.probabilityPct) && market.probabilityPct >= minimumProbabilityPct)
      .sort((a, b) => b.probabilityPct - a.probabilityPct)[0];

    if (!best) continue;
    candidates.push({
      eventId: match.eventId,
      date: match.date,
      competitionNameAr: match.competitionNameAr,
      competitionNameEn: match.competitionNameEn,
      homeTeamNameAr: match.homeTeamNameAr,
      homeTeamNameEn: match.homeTeamNameEn,
      homeLogo: match.homeLogo,
      awayTeamNameAr: match.awayTeamNameAr,
      awayTeamNameEn: match.awayTeamNameEn,
      awayLogo: match.awayLogo,
      marketKey: best.marketKey,
      marketLabelAr: best.marketLabelAr,
      poissonProbPct: best.probabilityPct,
      lambdaHome: diagnostic.lambdaHome,
      lambdaAway: diagnostic.lambdaAway,
      aiReviewFacts: diagnostic.aiReviewFacts,
    });
  }

  return candidates.sort((a, b) => b.poissonProbPct - a.poissonProbPct);
}

function stateScore(state: SearchState, targetOdds: number): number {
  const averageProbability = state.selections.length
    ? state.probabilityTotal / state.selections.length
    : 0;
  return (
    Math.abs(Math.log(state.product / targetOdds)) * 100 +
    Math.abs(state.selections.length - 12) * 0.12 -
    averageProbability * 0.015
  );
}

/**
 * Odds are used only after each match has one fixed Poisson pick.
 * A bounded deterministic beam search chooses a subset nearest to the target product.
 */
export function buildQuota20Report(params: {
  date: string;
  candidates: Array<Omit<Quota20Candidate, 'decimalOdds' | 'bookmakerName'>>;
  oddsByEvent: Map<string, Partial<Record<Quota20MarketKey, Quota20OddsQuote>>>;
  oddsFetchedAt: string | null;
  oddsUnavailableReason?: string | null;
  targetOdds?: number;
}): Quota20Report {
  const targetOdds = params.targetOdds ?? 20;
  const withOdds: Quota20Candidate[] = [];
  for (const candidate of params.candidates) {
    const quote = params.oddsByEvent.get(candidate.eventId)?.[candidate.marketKey];
    if (!quote || !Number.isFinite(quote.decimalOdds) || quote.decimalOdds <= 1.01) continue;
    withOdds.push({
      ...candidate,
      decimalOdds: quote.decimalOdds,
      bookmakerName: quote.bookmakerName,
    });
  }

  let states: SearchState[] = [{ selections: [], product: 1, probabilityTotal: 0 }];
  for (const candidate of withOdds) {
    const expanded = [...states];
    for (const state of states) {
      const product = state.product * candidate.decimalOdds;
      if (product <= targetOdds * 1.25) {
        expanded.push({
          selections: [...state.selections, candidate],
          product,
          probabilityTotal: state.probabilityTotal + candidate.poissonProbPct,
        });
      }
    }
    expanded.sort((a, b) => stateScore(a, targetOdds) - stateScore(b, targetOdds));
    states = expanded.slice(0, 1500);
  }

  const completed = states.filter((state) => state.selections.length > 0);
  completed.sort((a, b) => {
    const distance = Math.abs(a.product - targetOdds) - Math.abs(b.product - targetOdds);
    if (Math.abs(distance) > 0.000001) return distance;
    if ((a.product <= targetOdds) !== (b.product <= targetOdds)) return a.product <= targetOdds ? -1 : 1;
    return b.probabilityTotal / b.selections.length - a.probabilityTotal / a.selections.length;
  });
  const best = completed[0] ?? { selections: [], product: 1, probabilityTotal: 0 };
  const totalOdds = Number(best.product.toFixed(2));
  const targetReached = best.selections.length > 0 && Math.abs(totalOdds - targetOdds) <= targetOdds * 0.05;

  return {
    date: params.date,
    targetOdds,
    totalOdds: best.selections.length ? totalOdds : 0,
    selections: best.selections,
    availableSelections: withOdds,
    selectionCount: best.selections.length,
    targetReached,
    oddsSource: 'API-Football v3',
    oddsFetchedAt: params.oddsFetchedAt,
    oddsUnavailableReason: params.oddsUnavailableReason ?? null,
    qualifiedMatchesCount: params.candidates.length,
    skippedWithoutOddsCount: Math.max(0, params.candidates.length - withOdds.length),
    statusMessage: !best.selections.length
      ? params.candidates.length === 0
        ? 'لم نجد مباريات مؤهلة بنسبة Poisson تبلغ 75% أو أكثر'
        : params.oddsUnavailableReason || 'لم تتوفر كوطات موثقة للاختيارات المؤهلة'
      : targetReached
        ? 'تم الوصول إلى كوطا قريبة من 20.00 دون إضافة اختيارات ضعيفة'
        : `تم جمع أفضل الاختيارات المتاحة، لكن الكوطا لم تصل إلى 20.00 (الحالي ${totalOdds.toFixed(2)})`,
    methodologyNote:
      'اختيار السوق لكل مباراة تم أولاً من احتمالات Poisson الأصلية (75% كحد أدنى). بعد تثبيت اختيار واحد لكل مباراة، استُخدمت الكوطات الحقيقية فقط لاختيار مجموعة قريبة من 20.00. لا يتم تعديل احتمالات Poisson ولا إضافة مباريات لإكمال الهدف.',
    generatedAt: new Date().toISOString(),
  };
}
