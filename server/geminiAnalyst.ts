import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  buildUnifiedPoissonMatrix,
  calculateHtFtPoissonPrediction,
} from '../src/shared/poisson.ts';
import type {
  AiBettingAnalysisReport,
  AiMarketEvaluation,
  BettingSlipMarketKey,
  HeadToHeadSummary,
  HtFtAiAnalysis,
  HtFtCode,
  HtFtMatrixSummary,
  LeagueInfo,
  MissingDataWarning,
  PoissonPrediction,
  TeamDetailedAnalysis,
} from '../src/shared/types.ts';

const GEMINI_MODEL = 'gemini-4-hydrogen';
const AI_CACHE_TTL_MS = 10 * 60 * 1000;

interface AiCacheEntry {
  expiresAt: number;
  report: AiBettingAnalysisReport;
}

const aiAnalysisCache = new Map<string, AiCacheEntry>();
const aiInFlight = new Map<string, Promise<AiBettingAnalysisReport>>();

export class GeminiAnalystError extends Error {
  public readonly code: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';

  constructor(
    message: string,
    code: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR'
  ) {
    super(message);
    this.name = 'GeminiAnalystError';
    this.code = code;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new GeminiAnalystError(
      'مفتاح Gemini API (GEMINI_API_KEY) غير مضبوط في إعدادات الخادم (Settings > Secrets). يرجى إضافته لتشغيل محرك التحليل الذكي.',
      'MISSING_API_KEY'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 22000,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface GeminiConnectionCheck {
  connected: boolean;
  configured: boolean;
  model: string;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
  checkedAt: string;
}

interface CachedConnectionEntry {
  keyLength: number;
  keyTail: string;
  expiresAt: number;
  result: GeminiConnectionCheck;
}

let cachedGeminiConn: CachedConnectionEntry | null = null;
let inFlightGeminiConn: Promise<GeminiConnectionCheck> | null = null;

export async function verifyGeminiConnection(options?: {
  bypassCache?: boolean;
}): Promise<GeminiConnectionCheck> {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const checkedAt = new Date().toISOString();

  if (!apiKey) {
    return {
      connected: false,
      configured: false,
      model: GEMINI_MODEL,
      errorCode: 'MISSING_API_KEY',
      errorMessage:
        'مفتاح Gemini API (GEMINI_API_KEY) غير مضبوط في إعدادات الخادم (Settings > Secrets). يرجى إضافته لتشغيل محرك التحليل الذكي.',
      checkedAt,
    };
  }

  const keyTail = apiKey.slice(-4);
  if (
    !options?.bypassCache &&
    cachedGeminiConn &&
    cachedGeminiConn.keyLength === apiKey.length &&
    cachedGeminiConn.keyTail === keyTail &&
    cachedGeminiConn.expiresAt > Date.now()
  ) {
    return cachedGeminiConn.result;
  }

  if (!options?.bypassCache && inFlightGeminiConn) {
    return inFlightGeminiConn;
  }

  const job = (async (): Promise<GeminiConnectionCheck> => {
    try {
      const ai = getGeminiClient();
      try {
        await ai.models.get({
          model: GEMINI_MODEL,
          config: { abortSignal: AbortSignal.timeout(8000) },
        });
      } catch (getErr) {
        const status =
          typeof (getErr as { status?: unknown })?.status === 'number'
            ? (getErr as { status: number }).status
            : null;
        // Fallback lightweight check if proxy only routes generateContent
        if (status === 404 || status === 405) {
          await ai.models.generateContent({
            model: GEMINI_MODEL,
            contents: 'ping',
            config: {
              maxOutputTokens: 1,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              abortSignal: AbortSignal.timeout(8000),
            },
          });
        } else {
          throw getErr;
        }
      }

      const okResult: GeminiConnectionCheck = {
        connected: true,
        configured: true,
        model: GEMINI_MODEL,
        errorMessage: null,
        checkedAt: new Date().toISOString(),
      };
      cachedGeminiConn = {
        keyLength: apiKey.length,
        keyTail,
        expiresAt: Date.now() + 60_000,
        result: okResult,
      };
      return okResult;
    } catch (err) {
      const wrapped = classifyAndWrapGeminiError(err);
      console.error('[GeminiConnection] Verification failed:', {
        code: wrapped.code,
        message: wrapped.message,
      });
      const failResult: GeminiConnectionCheck = {
        connected: false,
        configured: true,
        model: GEMINI_MODEL,
        errorCode: wrapped.code,
        errorMessage: wrapped.message,
        checkedAt: new Date().toISOString(),
      };
      cachedGeminiConn = {
        keyLength: apiKey.length,
        keyTail,
        expiresAt: Date.now() + 10_000,
        result: failResult,
      };
      return failResult;
    }
  })();

  inFlightGeminiConn = job;
  try {
    return await job;
  } finally {
    inFlightGeminiConn = null;
  }
}

function classifyAndWrapGeminiError(err: unknown): GeminiAnalystError {
  if (err instanceof GeminiAnalystError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? ((err as { status: number }).status)
      : null;

  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(msg)
  ) {
    return new GeminiAnalystError(
      'مفتاح Gemini API غير صالح أو يفتقد الصلاحيات المطلوبة. يرجى التحقق من GEMINI_API_KEY في لوحة Settings > Secrets.',
      'INVALID_API_KEY'
    );
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return new GeminiAnalystError(
      'تم تجاوز حد الطلبات المؤقت لمحرك التحليل الذكي. يرجى المحاولة مرة أخرى بعد قليل.',
      'RATE_LIMITED'
    );
  }

  if (status === 503 || /UNAVAILABLE|high demand|overloaded/i.test(msg)) {
    return new GeminiAnalystError(
      'خدمة نموذج Gemini تشهد ضغطاً مؤقتاً حالياً (503). يرجى إعادة المحاولة بعد لحظات.',
      'UPSTREAM_ERROR'
    );
  }

  return new GeminiAnalystError(
    `تعذر إتمام التحليل عبر نموذج Gemini (${msg})`,
    'UPSTREAM_ERROR'
  );
}

function isRetryableError(err: unknown): boolean {
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? ((err as { status: number }).status)
      : null;
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false;
  }
  if (status === 429 || (status !== null && status >= 500)) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /429|500|502|503|504|UNAVAILABLE|high demand|timeout|network|ECONNRESET|ETIMEDOUT|fetch failed/i.test(msg);
}

async function callGeminiJsonWithRetry<T>(
  ai: GoogleGenAI,
  params: {
    systemInstruction: string;
    contents: string;
    responseSchema: Record<string, unknown>;
  }
): Promise<{ data: T; modelUsed: string }> {
  const attempts: Array<{ model: string; delayMs: number }> = [
    { model: GEMINI_MODEL, delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', delayMs: 600 },
  ];
  let lastErr: unknown = null;

  for (let i = 0; i < attempts.length; i++) {
    const { model, delayMs } = attempts[i];
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    try {
      const response = await ai.models.generateContent({
        model,
        contents: params.contents,
        config: {
          systemInstruction: params.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: params.responseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          abortSignal: AbortSignal.timeout(22000),
        },
      });
      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('استجابة فارغة من نموذج Gemini');
      }
      return { data: JSON.parse(rawText) as T, modelUsed: model };
    } catch (err) {
      lastErr = err;
      if (!isRetryableError(err) || i === attempts.length - 1) {
        throw classifyAndWrapGeminiError(err);
      }
    }
  }

  throw classifyAndWrapGeminiError(lastErr);
}

function formatMarketLabelAr(
  marketKey: BettingSlipMarketKey,
  homeNameAr: string,
  awayNameAr: string
): string {
  switch (marketKey) {
    case 'home_win':
      return `فوز ${homeNameAr}`;
    case 'away_win':
      return `فوز ${awayNameAr}`;
    case 'over_25':
      return 'أكثر من 2.5 هدف (Over 2.5 Goals)';
    case 'btts_yes':
      return 'كلا الفريقين يسجل (BTTS - YES)';
  }
}

function summarizeTeamRawFacts(team: TeamDetailedAnalysis, venue: 'home' | 'away') {
  const last10 = team.last10Matches ?? team.last5Matches;
  const confirmedAbsences = team.verifiedPlayers
    .filter((p) => p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended')
    .map((p) => ({
      name: p.playerName,
      position: p.position,
      status: p.finalStatus === 'suspended' ? 'suspended' : 'confirmed_injury',
      reason: p.reason,
      isKeyPlayer: p.isKeyPlayer,
      recentStartsInLast5: p.recentStartsInLast5,
    }));

  const unconfirmedOrDoubtfulCount = team.verifiedPlayers.filter(
    (p) =>
      p.finalStatus === 'doubtful' ||
      p.finalStatus === 'insufficient_data' ||
      p.hasConflict
  ).length;

  return {
    teamNameAr: team.team.nameAr,
    teamNameEn: team.team.nameEn,
    upcomingVenue: venue,
    leagueRank: team.leagueRank,
    leaguePoints: team.leaguePoints,
    last5Summary: team.last5Overall,
    last5HomeSplit: team.last5Home,
    last5AwaySplit: team.last5Away,
    last10Summary: team.last10Overall ?? team.last5Overall,
    last10HomeSplit: team.last10Home ?? team.last5Home,
    last10AwaySplit: team.last10Away ?? team.last5Away,
    seasonHomeSplit: team.seasonHome,
    seasonAwaySplit: team.seasonAway,
    avgXG: team.avgXG,
    avgXGA: team.avgXGA,
    avgShots: team.avgShots,
    avgShotsOnTarget: team.avgShotsOnTarget,
    avgPossession: team.avgPossession,
    attackStrength: team.attackStrength,
    defenseStrength: team.defenseStrength,
    opponentQualityAvgPPG: team.opponentQualityScore,
    opponentQualityLabel: team.opponentQualityLabel,
    congestion: {
      daysSinceLastMatch: team.congestion.daysSinceLastMatch,
      restDaysBetweenLastTwo: team.congestion.restDaysBetweenLastTwo,
      matchesInLast14Days: team.congestion.matchesInLast14Days,
      level: team.congestion.level,
    },
    officialUpcomingLineupConfirmed: team.officialLineupVerification.officialConfirmed,
    confirmedAbsencesCount: confirmedAbsences.length,
    confirmedAbsences,
    unconfirmedOrDoubtfulAbsencesCount: unconfirmedOrDoubtfulCount,
    recentMatchesChronologicalOldestToNewest: last10.map((m) => ({
      date: m.date.slice(0, 10),
      venue: m.isHome ? 'home' : 'away',
      opponent: m.opponentNameEn,
      opponentRank: m.opponentRank,
      opponentPPG: m.opponentPPG,
      goalsFor: m.goalsFor,
      goalsAgainst: m.goalsAgainst,
      result: m.result,
      xG: m.xG,
      xGA: m.xGA,
      shots: m.shots,
      shotsOnTarget: m.shotsOnTarget,
      possession: m.possession,
    })),
  };
}

interface Stage1GeminiOutput {
  homeAttackEvaluation: string;
  homeDefenseEvaluation: string;
  awayAttackEvaluation: string;
  awayDefenseEvaluation: string;
  formAndOpponentQualityAnalysis: string;
  scoringAndConcedingPatterns: string;
  absenceImpactAssessment: string;
  misleadingResultsAndGaps: string;
  strongerAttackComparisonAr: string;
  strongerDefenseComparisonAr: string;
  venuePerformanceComparisonAr: string;
  opponentStrengthComparisonAr: string;
  moreLikelyWinnerComparisonAr: string;
  expectedGoalsOutlookAr: string;
  estimatedLambdaHome: number;
  estimatedLambdaAway: number;
  dataConfidenceScore: number;
  dataConfidenceLabel: string;
  sufficientData: boolean;
}

interface Stage2GeminiOutput {
  selectedMarket: 'home_win' | 'away_win' | 'over_25' | 'btts_yes' | 'none';
  shortExplanationAr: string;
  detailedReasoningAr: string;
  noBetReasonAr: string;
  homeOrAwayWinNoteAr: string;
  over25NoteAr: string;
  bttsYesNoteAr: string;
}

const STAGE1_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    homeAttackEvaluation: {
      type: Type.STRING,
      description: 'تقييم هجوم المضيف بالعربية استناداً للبيانات الفعلية.',
    },
    homeDefenseEvaluation: {
      type: Type.STRING,
      description: 'تقييم دفاع المضيف بالعربية استناداً للبيانات الفعلية.',
    },
    awayAttackEvaluation: {
      type: Type.STRING,
      description: 'تقييم هجوم الضيف بالعربية استناداً للبيانات الفعلية.',
    },
    awayDefenseEvaluation: {
      type: Type.STRING,
      description: 'تقييم دفاع الضيف بالعربية استناداً للبيانات الفعلية.',
    },
    formAndOpponentQualityAnalysis: {
      type: Type.STRING,
      description: 'تحليل الفورمة الأخيرة للطرفين مع وزن قوة الخصوم واللعب داخل/خارج الأرض بالعربية.',
    },
    scoringAndConcedingPatterns: {
      type: Type.STRING,
      description: 'أنماط التسجيل والاستقبال وإيقاع الأهداف لدى الفريقين بالعربية.',
    },
    absenceImpactAssessment: {
      type: Type.STRING,
      description: 'تقييم أثر الغيابات المؤكدة أو حالة نقص أخبار الإصابات والتشكيلات بالعربية.',
    },
    misleadingResultsAndGaps: {
      type: Type.STRING,
      description: 'ذكر النتائج المضللة أو نقاط الضعف والفجوات في البيانات المتاحة بالعربية.',
    },
    strongerAttackComparisonAr: {
      type: Type.STRING,
      description: 'مقارنة مباشرة تحدد أي الفريقين يملك الهجوم الأقوى ولماذا (جملة موجزة بالعربية).',
    },
    strongerDefenseComparisonAr: {
      type: Type.STRING,
      description: 'مقارنة مباشرة تحدد أي الفريقين يملك الدفاع الأقوى ولماذا (جملة موجزة بالعربية).',
    },
    venuePerformanceComparisonAr: {
      type: Type.STRING,
      description: 'مقارنة أداء المضيف على أرضه مقابل أداء الضيف خارج أرضه (جملة موجزة بالعربية).',
    },
    opponentStrengthComparisonAr: {
      type: Type.STRING,
      description: 'مقارنة مستوى الخصوم الذين واجههم كل فريق مؤخراً (أقوى أم أضعف) بالعربية.',
    },
    moreLikelyWinnerComparisonAr: {
      type: Type.STRING,
      description: 'تحديد أي الفريقين أقرب للفوز أو وجود تكافؤ استناداً للبيانات بالعربية.',
    },
    expectedGoalsOutlookAr: {
      type: Type.STRING,
      description: 'ملخص موجز بالعربية حول عدد الأهداف المتوقع أن يسجلها كل فريق.',
    },
    estimatedLambdaHome: {
      type: Type.NUMBER,
      description: 'تقدير الأهداف المتوقعة للمضيف (λ Home) كرقم بين 0.25 و 4.20.',
    },
    estimatedLambdaAway: {
      type: Type.NUMBER,
      description: 'تقدير الأهداف المتوقعة للضيف (λ Away) كرقم بين 0.25 و 4.20.',
    },
    dataConfidenceScore: {
      type: Type.INTEGER,
      description: 'درجة جودة واكتمال البيانات من 0 إلى 100 (لا تعني احتمال الفوز).',
    },
    dataConfidenceLabel: {
      type: Type.STRING,
      description: 'يجب أن يكون أحد القيم فقط: عالية أو متوسطة أو محدودة.',
    },
    sufficientData: {
      type: Type.BOOLEAN,
      description: 'true إذا كانت البيانات التاريخية والإحصائية كافية لبناء تقدير موثوق، وfalse إذا كانت غير كافية.',
    },
  },
  required: [
    'homeAttackEvaluation',
    'homeDefenseEvaluation',
    'awayAttackEvaluation',
    'awayDefenseEvaluation',
    'formAndOpponentQualityAnalysis',
    'scoringAndConcedingPatterns',
    'absenceImpactAssessment',
    'misleadingResultsAndGaps',
    'strongerAttackComparisonAr',
    'strongerDefenseComparisonAr',
    'venuePerformanceComparisonAr',
    'opponentStrengthComparisonAr',
    'moreLikelyWinnerComparisonAr',
    'expectedGoalsOutlookAr',
    'estimatedLambdaHome',
    'estimatedLambdaAway',
    'dataConfidenceScore',
    'dataConfidenceLabel',
    'sufficientData',
  ],
};

const STAGE2_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    selectedMarket: {
      type: Type.STRING,
      description: 'أحد القيم الخمس فقط: home_win أو away_win أو over_25 أو btts_yes أو none.',
    },
    shortExplanationAr: {
      type: Type.STRING,
      description: 'تفسير مختصر ومباشر في جملة أو جملتين بالعربية يشرح سبب اختيار السوق.',
    },
    detailedReasoningAr: {
      type: Type.STRING,
      description: 'تفسير تفصيلي بالعربية يوضح مقارنة الأسواق الثلاثة وأسباب تفضيل الخيار المختار أو عدم التوصية.',
    },
    noBetReasonAr: {
      type: Type.STRING,
      description: 'سبب عدم التوصية إذا كان selectedMarket هو none، وإلا نص فارغ.',
    },
    homeOrAwayWinNoteAr: {
      type: Type.STRING,
      description: 'تقييم الذكاء الاصطناعي لسوق الفائز (المضيف أو الضيف دون التعادل) بناءً على نسب بواسون والمعطيات.',
    },
    over25NoteAr: {
      type: Type.STRING,
      description: 'تقييم الذكاء الاصطناعي لسوق أكثر من 2.5 هدف بناءً على نسب بواسون والمعطيات.',
    },
    bttsYesNoteAr: {
      type: Type.STRING,
      description: 'تقييم الذكاء الاصطناعي لسوق كلا الفريقين يسجل بناءً على نسب بواسون والمعطيات.',
    },
  },
  required: [
    'selectedMarket',
    'shortExplanationAr',
    'detailedReasoningAr',
    'noBetReasonAr',
    'homeOrAwayWinNoteAr',
    'over25NoteAr',
    'bttsYesNoteAr',
  ],
};

function normalizeConfidenceLabel(
  raw: string,
  score: number
): 'عالية' | 'متوسطة' | 'محدودة' {
  const cleaned = raw.trim();
  if (cleaned === 'عالية' && score >= 72) return 'عالية';
  if (cleaned === 'متوسطة' && score >= 48) return 'متوسطة';
  if (cleaned === 'محدودة') return 'محدودة';
  if (score >= 72) return 'عالية';
  if (score >= 48) return 'متوسطة';
  return 'محدودة';
}

export interface AnalyzeMatchWithGeminiInput {
  league: LeagueInfo;
  home: TeamDetailedAnalysis;
  away: TeamDetailedAnalysis;
  headToHead?: HeadToHeadSummary;
  leagueAvgHomeGoals: number;
  leagueAvgAwayGoals: number;
  usedLeagueBaselineFallback: boolean;
  warnings: MissingDataWarning[];
  eventId?: string | null;
  matchDate?: string | null;
  baselinePoisson?: PoissonPrediction;
  baselineHtFtMatrix?: HtFtMatrixSummary;
}

export async function analyzeMatchWithGeminiAI(
  input: AnalyzeMatchWithGeminiInput
): Promise<AiBettingAnalysisReport> {
  const cacheKey = `${input.league.slug}::${input.home.team.id}::${input.away.team.id}::${input.eventId ?? ''}::${input.matchDate?.slice(0, 10) ?? ''}`;
  const cached = aiAnalysisCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.report;
  }
  const existing = aiInFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const job = (async (): Promise<AiBettingAnalysisReport> => {
    const conn = await verifyGeminiConnection();
    if (!conn.connected) {
      throw new GeminiAnalystError(
        conn.errorMessage || 'تعذر التحقق من الاتصال بمحرك Gemini API.',
        conn.errorCode || 'UPSTREAM_ERROR'
      );
    }
    const ai = getGeminiClient();

    // STRICTLY RAW FACTUAL FOOTBALL DATA ONLY — ZERO odds, ZERO pre-computed Poisson predictions, ZERO external betting tips
    const rawFactualPayload = {
      competition: {
        slug: input.league.slug,
        nameAr: input.league.nameAr,
        nameEn: input.league.nameEn,
        countryAr: input.league.countryAr,
        leagueAvgHomeGoalsPerMatch: input.leagueAvgHomeGoals,
        leagueAvgAwayGoalsPerMatch: input.leagueAvgAwayGoals,
        usedLeagueBaselineFallback: input.usedLeagueBaselineFallback,
      },
      matchDate: input.matchDate ?? null,
      homeTeam: summarizeTeamRawFacts(input.home, 'home'),
      awayTeam: summarizeTeamRawFacts(input.away, 'away'),
      headToHead: input.headToHead ?? {
        matchesCount: 0,
        homeWins: 0,
        draws: 0,
        awayWins: 0,
        avgTotalGoals: null,
        bttsCount: 0,
        matches: [],
        note: 'لا توجد مواجهات مباشرة مسجلة حديثاً بين الفريقين.',
      },
      explicitMissingDataWarnings: input.warnings.map((w) => w.message),
    };

    const stage1SystemInstruction = `أنت محلل كرة قدم إحصائي محترف ومستقل.
القواعد الصارمة:
1. ستتلقى بيانات إحصائية خام وحقيقية فقط (نتائج آخر 5 إلى 10 مباريات، أهداف مسجلة ومستقبلة، أداء الأرض والخارج، قوة الخصوم عبر النقاط والترتيب، xG/xGA إن توفرت أو null إن لم تتوفر، الغيابات المؤكدة، أيام الراحة والضغط، والمواجهات المباشرة).
2. لا تفترض أو تخترع أي إحصائيات أو إصابات أو أخبار غير موجودة في JSON. إذا كانت قيمة null أو ناقصة، اعتبرها معلومة غير متاحة (لا تساوي صفراً) واذكرها بوضوح ضمن الفجوات.
3. قم بتقييم: القوة الهجومية والدفاعية لكل فريق، الفورمة مع وزن جودة الخصوم، فصل الأداء داخل وخارج الديار، أنماط التسجيل والاستقبال، أثر الغيابات المؤكدة فقط، وأي نتائج خادعة (مثل فوز كبير على خصم ضعيف أو نتائج شاذة).
4. قدّر الأهداف المتوقعة للمضيف (estimatedLambdaHome) وللضيف (estimatedLambdaAway) بدقة وموضوعية استناداً للمعطيات الواقعية ومتوسط أهداف المسابقة.
5. قيّم جودة البيانات المتاحة عبر dataConfidenceScore (0..100) وdataConfidenceLabel ('عالية' أو 'متوسطة' أو 'محدودة') بشكل منفصل تماماً عن احتمال الفوز، واجعل sufficientData = false إذا كانت البيانات ناقصة بشكل يمنع التقدير الموثوق (مثل أقل من 4 مباريات مكتملة لأحد الفريقين).
6. أعد JSON مطابقاً تماماً للمخطط المطلوب وباللغة العربية الواضحة.`;

    const { data: stage1, modelUsed: stage1Model } =
      await callGeminiJsonWithRetry<Stage1GeminiOutput>(ai, {
        systemInstruction: stage1SystemInstruction,
        contents: `حلل البيانات التاريخية الخام التالية للمباراة وأنتج التقييم الكروي وتقديرات الأهداف المتوقعة:\n${JSON.stringify(rawFactualPayload)}`,
        responseSchema: STAGE1_SCHEMA,
      });

    const lambdaHome = Number(
      Math.max(0.25, Math.min(4.2, Number(stage1.estimatedLambdaHome) || input.leagueAvgHomeGoals)).toFixed(2)
    );
    const lambdaAway = Number(
      Math.max(0.25, Math.min(4.2, Number(stage1.estimatedLambdaAway) || input.leagueAvgAwayGoals)).toFixed(2)
    );
    const dataConfidenceScore = Math.max(
      0,
      Math.min(100, Math.round(Number(stage1.dataConfidenceScore) || 50))
    );
    const dataConfidenceLabel = normalizeConfidenceLabel(
      stage1.dataConfidenceLabel || '',
      dataConfidenceScore
    );
    const minCompletedMatches = Math.min(
      input.home.last5Matches.length,
      input.away.last5Matches.length
    );
    const sufficientData = Boolean(stage1.sufficientData) && minCompletedMatches >= 3;

    // Independent mathematical Poisson matrix computed strictly from AI's estimated lambdas
    const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14);

    const aiPoisson: PoissonPrediction = {
      lambdaHome,
      lambdaAway,
      homeWinProb: markets.homeWinProb,
      drawProb: markets.drawProb,
      awayWinProb: markets.awayWinProb,
      over15Prob: markets.over15Prob,
      over25Prob: markets.over25Prob,
      under35Prob: markets.under35Prob,
      bttsYesProb: markets.bttsYesProb,
      bttsNoProb: markets.bttsNoProb,
      topCorrectScores,
      leagueAvgHomeGoals: Number(input.leagueAvgHomeGoals.toFixed(2)),
      leagueAvgAwayGoals: Number(input.leagueAvgAwayGoals.toFixed(2)),
      usedLeagueBaselineFallback: input.usedLeagueBaselineFallback,
      unifiedMarkets: markets,
    };

    const bestWinnerKey: 'home_win' | 'away_win' =
      markets.homeWinProb > markets.awayWinProb
        ? 'home_win'
        : markets.awayWinProb > markets.homeWinProb
          ? 'away_win'
          : lambdaHome >= lambdaAway
            ? 'home_win'
            : 'away_win';
    const bestWinnerProb =
      bestWinnerKey === 'home_win' ? markets.homeWinProb : markets.awayWinProb;

    const stage2InputPayload = {
      match: {
        homeTeamNameAr: input.home.team.nameAr,
        awayTeamNameAr: input.away.team.nameAr,
        leagueNameAr: input.league.nameAr,
      },
      aiStage1FootballEvaluation: {
        homeAttackEvaluation: stage1.homeAttackEvaluation,
        homeDefenseEvaluation: stage1.homeDefenseEvaluation,
        awayAttackEvaluation: stage1.awayAttackEvaluation,
        awayDefenseEvaluation: stage1.awayDefenseEvaluation,
        formAndOpponentQualityAnalysis: stage1.formAndOpponentQualityAnalysis,
        scoringAndConcedingPatterns: stage1.scoringAndConcedingPatterns,
        absenceImpactAssessment: stage1.absenceImpactAssessment,
        misleadingResultsAndGaps: stage1.misleadingResultsAndGaps,
        sufficientData,
        dataConfidenceScore,
        dataConfidenceLabel,
      },
      poissonCalculationsFromAiLambdas: {
        lambdaHome,
        lambdaAway,
        expectedTotalGoals: markets.expectedTotalGoals,
        drawProbPct: markets.drawProb,
        allowedMarketsProbabilities: {
          home_win: markets.homeWinProb,
          away_win: markets.awayWinProb,
          best_winner_side_excluding_draw: {
            marketKey: bestWinnerKey,
            probPct: bestWinnerProb,
          },
          over_25: markets.over25Prob,
          btts_yes: markets.bttsYesProb,
        },
        top3CorrectScores: topCorrectScores.slice(0, 3),
      },
    };

    const stage2SystemInstruction = `أنت صانع قرار خبير في أسواق كرة القدم الإحصائية.
مهمتك في المرحلة الثانية: مقارنة الأسواق الثلاثة المسموحة فقط استناداً إلى تحليلك في المرحلة الأولى وإلى نسب بواسون الرياضية المرفقة:
1. فوز المضيف (home_win) أو فوز الضيف (away_win) — مع استبعاد التعادل دائماً.
2. أكثر من 2.5 هدف (over_25).
3. كلا الفريقين يسجل (btts_yes).

القواعد الحاسمة:
- قارن الأسواق الثلاثة بعدالة تامة دون تفضيل افتراضي لسوق أكثر من 2.5 هدف.
- لا تختر home_win إذا كان فوز الضيف أعلى احتمالاً، ولا تختر away_win إذا كان فوز المضيف أعلى احتمالاً.
- لا تفرض أي رهان: إذا كانت sufficientData = false أو dataConfidenceScore < 45 أو لم يبلغ أي سوق من الثلاثة مستوى دعم معقول ومستقر (مثلاً كل الاحتمالات دون 52% مع تعارض واضح أو بيانات هزيلة)، أعد selectedMarket = "none" واشرح السبب بوضوح في noBetReasonAr وshortExplanationAr.
- اكتب shortExplanationAr بشكل موجز جداً وواضح بالعربية (جملة إلى جملتين) يذكر السبب الكروي الفعلي لاختيار السوق (أو سبب عدم وجود رهان).
- في homeOrAwayWinNoteAr وover25NoteAr وbttsYesNoteAr قيّم كل سوق من الأسواق الثلاثة بموضوعية اعتماداً على الأرقام.
- لا تذكر كوط مراهنات إطلاقاً.`;

    const { data: stage2, modelUsed: stage2Model } =
      await callGeminiJsonWithRetry<Stage2GeminiOutput>(ai, {
        systemInstruction: stage2SystemInstruction,
        contents: `قارن الأسواق الثلاثة المسموحة واتخذ القرار النهائي للمباراة التالية:\n${JSON.stringify(stage2InputPayload)}`,
        responseSchema: STAGE2_SCHEMA,
      });

    const validMarkets: Array<Stage2GeminiOutput['selectedMarket']> = [
      'home_win',
      'away_win',
      'over_25',
      'btts_yes',
      'none',
    ];
    let normalizedSelected: Stage2GeminiOutput['selectedMarket'] = validMarkets.includes(
      stage2.selectedMarket
    )
      ? stage2.selectedMarket
      : 'none';

    // Server-side guardrails: never contradict matrix side or force bets on insufficient data
    if (!sufficientData || dataConfidenceScore < 45) {
      normalizedSelected = 'none';
    } else if (normalizedSelected === 'home_win' && markets.awayWinProb > markets.homeWinProb) {
      normalizedSelected = 'none';
    } else if (normalizedSelected === 'away_win' && markets.homeWinProb > markets.awayWinProb) {
      normalizedSelected = 'none';
    }

    const probMap: Record<BettingSlipMarketKey, number> = {
      home_win: markets.homeWinProb,
      away_win: markets.awayWinProb,
      over_25: markets.over25Prob,
      btts_yes: markets.bttsYesProb,
    };

    const hasRecommendation = normalizedSelected !== 'none';
    const selectedMarketKey: BettingSlipMarketKey | null = hasRecommendation
      ? (normalizedSelected as BettingSlipMarketKey)
      : null;
    const aiEstimatedProbPct = selectedMarketKey ? probMap[selectedMarketKey] : null;

    if (selectedMarketKey && aiEstimatedProbPct !== null && aiEstimatedProbPct < 45) {
      // Avoid nonsensical <45% single recommendations
      normalizedSelected = 'none';
    }

    const finalHasRec = normalizedSelected !== 'none';
    const finalMarketKey: BettingSlipMarketKey | null = finalHasRec
      ? (normalizedSelected as BettingSlipMarketKey)
      : null;
    const finalProbPct = finalMarketKey ? probMap[finalMarketKey] : null;
    const finalMarketLabelAr = finalMarketKey
      ? formatMarketLabelAr(finalMarketKey, input.home.team.nameAr, input.away.team.nameAr)
      : null;

    const evaluatedThreeMarkets: AiMarketEvaluation[] = [
      {
        marketKey: bestWinnerKey,
        marketLabelAr: formatMarketLabelAr(
          bestWinnerKey,
          input.home.team.nameAr,
          input.away.team.nameAr
        ),
        poissonProbPct: bestWinnerProb,
        aiSupportNote: stage2.homeOrAwayWinNoteAr || '',
      },
      {
        marketKey: 'over_25',
        marketLabelAr: formatMarketLabelAr(
          'over_25',
          input.home.team.nameAr,
          input.away.team.nameAr
        ),
        poissonProbPct: markets.over25Prob,
        aiSupportNote: stage2.over25NoteAr || '',
      },
      {
        marketKey: 'btts_yes',
        marketLabelAr: formatMarketLabelAr(
          'btts_yes',
          input.home.team.nameAr,
          input.away.team.nameAr
        ),
        poissonProbPct: markets.bttsYesProb,
        aiSupportNote: stage2.bttsYesNoteAr || '',
      },
    ];

    const report: AiBettingAnalysisReport = {
      modelName: stage2Model || stage1Model || GEMINI_MODEL,
      generatedAt: new Date().toISOString(),
      stage1RawAnalysis: {
        homeAttackEvaluation: stage1.homeAttackEvaluation,
        homeDefenseEvaluation: stage1.homeDefenseEvaluation,
        awayAttackEvaluation: stage1.awayAttackEvaluation,
        awayDefenseEvaluation: stage1.awayDefenseEvaluation,
        formAndOpponentQualityAnalysis: stage1.formAndOpponentQualityAnalysis,
        scoringAndConcedingPatterns: stage1.scoringAndConcedingPatterns,
        absenceImpactAssessment: stage1.absenceImpactAssessment,
        misleadingResultsAndGaps: stage1.misleadingResultsAndGaps,
        teamComparison: {
          strongerAttackAr: stage1.strongerAttackComparisonAr,
          strongerDefenseAr: stage1.strongerDefenseComparisonAr,
          venuePerformanceEdgeAr: stage1.venuePerformanceComparisonAr,
          opponentStrengthComparisonAr: stage1.opponentStrengthComparisonAr,
          moreLikelyWinnerAr: stage1.moreLikelyWinnerComparisonAr,
          expectedGoalsOutlookAr: stage1.expectedGoalsOutlookAr,
        },
        estimatedLambdaHome: lambdaHome,
        estimatedLambdaAway: lambdaAway,
        dataConfidenceScore,
        dataConfidenceLabel,
        sufficientData,
      },
      aiPoisson,
      stage2Decision: {
        hasRecommendation: finalHasRec,
        selectedMarketKey: finalMarketKey,
        selectedMarketLabelAr: finalMarketLabelAr,
        aiEstimatedProbPct: finalProbPct,
        shortExplanationAr:
          stage2.shortExplanationAr ||
          (finalHasRec
            ? 'تم ترشيح السوق استناداً إلى تقييم الذكاء الاصطناعي للمعطيات وحسابات بواسون.'
            : 'البيانات الحالية لا تدعم ترشيح رهان واضح ومستقر لهذه المباراة.'),
        detailedReasoningAr:
          stage2.detailedReasoningAr || stage2.shortExplanationAr || '',
        noBetReasonAr: finalHasRec
          ? null
          : stage2.noBetReasonAr ||
            'لم تتوفر أفضلية إحصائية أو بيانات كافية لإصدار ترشيح موثوق.',
        evaluatedThreeMarkets,
      },
    };

    aiAnalysisCache.set(cacheKey, {
      expiresAt: Date.now() + AI_CACHE_TTL_MS,
      report,
    });
    return report;
  })();

  aiInFlight.set(cacheKey, job);
  try {
    return await job;
  } finally {
    aiInFlight.delete(cacheKey);
  }
}

export interface HtFtAiCacheEntry {
  expiresAt: number;
  result: {
    htFtMatrix: HtFtMatrixSummary;
    aiAnalysis: HtFtAiAnalysis;
  };
}

const htFtAiCache = new Map<string, HtFtAiCacheEntry>();
const htFtAiInFlight = new Map<
  string,
  Promise<{ htFtMatrix: HtFtMatrixSummary; aiAnalysis: HtFtAiAnalysis }>
>();

interface HtFtCombinedGeminiOutput {
  teamStrengthEvaluationAr: string;
  firstHalfTempoAnalysisAr: string;
  secondHalfDynamicsAnalysisAr: string;
  homeHalfProfileAr: string;
  awayHalfProfileAr: string;
  combinationsAnalysisAr: string;
  absenceAndCongestionNoteAr: string;
  dataGapsAr: string;
  dataConfidenceScore: number;
  dataConfidenceLabel: string;
  sufficientData: boolean;
  strongestCode: string;
  shortSummaryAr: string;
  reasoningAr: string;
  noPickReasonAr: string;
}

const HT_FT_COMBINED_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    teamStrengthEvaluationAr: {
      type: Type.STRING,
      description: 'تقييم ومقارنة قوة الفريقين الهجومية والدفاعية وجودة الخصوم استناداً إلى الإحصاءات الفعلية المرفقة فقط بالعربية.',
    },
    firstHalfTempoAnalysisAr: {
      type: Type.STRING,
      description: 'تحليل أداء الفريقين وإيقاع اللعب في الشوط الأول استناداً للنتائج الفعلية ومعدلات بواسون للشوط الأول بالعربية.',
    },
    secondHalfDynamicsAnalysisAr: {
      type: Type.STRING,
      description: 'تحليل الشوط الثاني وتبدلات الأداء البدني والتهديف المتأخر للفريقين بالعربية.',
    },
    homeHalfProfileAr: {
      type: Type.STRING,
      description: 'ملخص سلوك المضيف بين الشوط الأول والثاني (أهداف له وعليه في كل شوط) بالعربية.',
    },
    awayHalfProfileAr: {
      type: Type.STRING,
      description: 'ملخص سلوك الضيف بين الشوط الأول والثاني (أهداف له وعليه في كل شوط) بالعربية.',
    },
    combinationsAnalysisAr: {
      type: Type.STRING,
      description: 'تفسير توزيع احتمالات التركيبات التسع (1/1 إلى 2/2) المحسوبة في مصفوفة بواسون دون تعديل أي نسبة رقمية بالعربية.',
    },
    absenceAndCongestionNoteAr: {
      type: Type.STRING,
      description: 'تقييم تأثير الغيابات المؤكدة وضغط المباريات على الشوطين الأول والثاني بالعربية.',
    },
    dataGapsAr: {
      type: Type.STRING,
      description: 'بيان الفجوات إن وجدت (نقص تفاصيل الأشواط، عدم توفر xG، إلخ) بالعربية.',
    },
    dataConfidenceScore: {
      type: Type.INTEGER,
      description: 'جودة واكتمال بيانات الشوطين من 0 إلى 100.',
    },
    dataConfidenceLabel: {
      type: Type.STRING,
      description: 'يجب أن يكون أحد القيم فقط: عالية أو متوسطة أو محدودة.',
    },
    sufficientData: {
      type: Type.BOOLEAN,
      description: 'true فقط إذا توفرت بيانات حقيقية كافية للشوط الأول والثاني لكلا الفريقين.',
    },
    strongestCode: {
      type: Type.STRING,
      description: 'أحد الرموز العشرة فقط: 1/1 أو 1/X أو 1/2 أو X/1 أو X/X أو X/2 أو 2/1 أو 2/X أو 2/2 أو none.',
    },
    shortSummaryAr: {
      type: Type.STRING,
      description: 'خلاصة قصيرة (جملة إلى جملتين) بالعربية للترشيح الأقوى أو سبب الحجب.',
    },
    reasoningAr: {
      type: Type.STRING,
      description: 'شرح واضح بالعربية لنتائج الاحتمالات الـ9 المحسوبة عبر بواسون وأسباب تقييم الاختيار الأفضل.',
    },
    noPickReasonAr: {
      type: Type.STRING,
      description: 'سبب عدم إصدار ترشيح قوي إذا كانت القيمة none وإلا نص فارغ.',
    },
  },
  required: [
    'teamStrengthEvaluationAr',
    'firstHalfTempoAnalysisAr',
    'secondHalfDynamicsAnalysisAr',
    'homeHalfProfileAr',
    'awayHalfProfileAr',
    'combinationsAnalysisAr',
    'absenceAndCongestionNoteAr',
    'dataGapsAr',
    'dataConfidenceScore',
    'dataConfidenceLabel',
    'sufficientData',
    'strongestCode',
    'shortSummaryAr',
    'reasoningAr',
    'noPickReasonAr',
  ],
};

const VALID_HTFT_CODES: HtFtCode[] = [
  '1/1',
  '1/X',
  '1/2',
  'X/1',
  'X/X',
  'X/2',
  '2/1',
  '2/X',
  '2/2',
];

function summarizeTeamHalfFacts(team: TeamDetailedAnalysis, venue: 'home' | 'away') {
  const baseFacts = summarizeTeamRawFacts(team, venue);
  const last10 = team.last10Matches ?? team.last5Matches;
  return {
    ...baseFacts,
    halfTimeStatsSummary: team.halfTimeStats ?? {
      available: false,
      matchesWithHalfData: 0,
      totalMatchesChecked: last10.length,
      avg1HGoalsFor: null,
      avg1HGoalsAgainst: null,
      avg2HGoalsFor: null,
      avg2HGoalsAgainst: null,
      firstHalfScoringShare: null,
      firstHalfScoredInCount: 0,
      firstHalfWonCount: 0,
      eitherHalfWonCount: 0,
      note: 'لا تتوفر إحصاءات تفصيلية للأشواط من المصدر لهذه المباريات.',
    },
    recentMatchesWithHalfSplits: last10.map((m) => ({
      date: m.date.slice(0, 10),
      venue: m.isHome ? 'home' : 'away',
      opponent: m.opponentNameEn,
      opponentRank: m.opponentRank,
      goalsForFT: m.goalsFor,
      goalsAgainstFT: m.goalsAgainst,
      firstHalfGoalsFor: m.firstHalfGoalsFor ?? null,
      firstHalfGoalsAgainst: m.firstHalfGoalsAgainst ?? null,
      secondHalfGoalsFor: m.secondHalfGoalsFor ?? null,
      secondHalfGoalsAgainst: m.secondHalfGoalsAgainst ?? null,
    })),
  };
}

export async function analyzeHtFtWithGeminiAI(
  input: AnalyzeMatchWithGeminiInput
): Promise<{ htFtMatrix: HtFtMatrixSummary; aiAnalysis: HtFtAiAnalysis }> {
  const cacheKey = `HTFT::${input.league.slug}::${input.home.team.id}::${input.away.team.id}::${input.eventId ?? ''}::${input.matchDate?.slice(0, 10) ?? ''}`;
  const cached = htFtAiCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }
  const existing = htFtAiInFlight.get(cacheKey);
  if (existing) {
    return existing;
  }

  const job = (async (): Promise<{
    htFtMatrix: HtFtMatrixSummary;
    aiAnalysis: HtFtAiAnalysis;
  }> => {
    try {
      // 1. Pre-flight Gemini connection & secret validation before sending match analysis
      const conn = await verifyGeminiConnection();
      if (!conn.connected) {
        throw new GeminiAnalystError(
          conn.errorMessage || 'تعذر التحقق من الاتصال بمحرك Gemini API.',
          conn.errorCode || 'UPSTREAM_ERROR'
        );
      }

      const ai = getGeminiClient();

      // 2. Poisson HT/FT matrix is ALWAYS the immutable numerical reference
      const fixedHtFtMatrix: HtFtMatrixSummary =
        input.baselineHtFtMatrix ??
        calculateHtFtPoissonPrediction({
          lambdaHomeFullTime:
            input.baselinePoisson?.lambdaHome ?? Math.max(0.4, input.leagueAvgHomeGoals),
          lambdaAwayFullTime:
            input.baselinePoisson?.lambdaAway ?? Math.max(0.4, input.leagueAvgAwayGoals),
          homeHalfTimeStats: input.home.halfTimeStats,
          awayHalfTimeStats: input.away.halfTimeStats,
          homeNameAr: input.home.team.nameAr,
          awayNameAr: input.away.team.nameAr,
        });

      const homeHalfCount = input.home.halfTimeStats?.matchesWithHalfData ?? 0;
      const awayHalfCount = input.away.halfTimeStats?.matchesWithHalfData ?? 0;
      const minCompletedMatches = Math.min(
        input.home.last5Matches.length,
        input.away.last5Matches.length
      );
      const minHalfDataMatches = Math.min(homeHalfCount, awayHalfCount);

      const groundedMatchPayload = {
        competition: {
          slug: input.league.slug,
          nameAr: input.league.nameAr,
          nameEn: input.league.nameEn,
          countryAr: input.league.countryAr,
          leagueAvgHomeGoalsPerMatch: input.leagueAvgHomeGoals,
          leagueAvgAwayGoalsPerMatch: input.leagueAvgAwayGoals,
        },
        matchDate: input.matchDate ?? null,
        homeTeam: summarizeTeamHalfFacts(input.home, 'home'),
        awayTeam: summarizeTeamHalfFacts(input.away, 'away'),
        headToHead: input.headToHead ?? null,
        poissonReferenceFullTime: input.baselinePoisson
          ? {
              lambdaHome: input.baselinePoisson.lambdaHome,
              lambdaAway: input.baselinePoisson.lambdaAway,
              homeWinProbPct: input.baselinePoisson.homeWinProb,
              drawProbPct: input.baselinePoisson.drawProb,
              awayWinProbPct: input.baselinePoisson.awayWinProb,
              over25ProbPct: input.baselinePoisson.over25Prob,
              bttsYesProbPct: input.baselinePoisson.bttsYesProb,
            }
          : null,
        poissonReferenceHtFtMatrix: fixedHtFtMatrix,
        explicitMissingDataWarnings: input.warnings.map((w) => w.message),
        verifiedHalfCoverage: {
          homeMatchesCompleted: input.home.last5Matches.length,
          awayMatchesCompleted: input.away.last5Matches.length,
          homeMatchesWithHalfSplits: homeHalfCount,
          awayMatchesWithHalfSplits: awayHalfCount,
        },
      };

      const systemInstruction = `أنت محلل كرة قدم إحصائي متخصص في سوق الشوط الأول والنتيجة النهائية (HT/FT).
القواعد الصارمة:
1. ستتلقى بيانات المباراة الحقيقية للفريقين (قوة الهجوم والدفاع، آخر 5-10 مباريات، تفصيل أهداف الشوط الأول والثاني، قوة الخصوم، الأرض/الخارج، الغيابات المؤكدة، وضغط المباريات) بالإضافة إلى النسب الرياضية المحسوبة عبر محرك بواسون الثنائي (poissonReferenceHtFtMatrix).
2. المرجع الرقمي الثابت: النسب والأهداف المتوقعة المحسوبة عبر محرك بواسون هي المرجع الرقمي النهائي. ممنوع تغيير أي احتمال أو تعديل نسب التركيبات الـ9، وممنوع اختراع أي إحصاءات أو نتائج غير موجودة في JSON.
3. إذا كانت قيمة ما null أو مفقودة (مثل xG أو تفاصيل شوط)، صرّح بوضوح أنها غير متوفرة في dataGapsAr.
4. دورك حصراً هو تحليل قوة الفريقين، تفسير الأداء في الشوط الأول والشوط الثاني، قراءة دلالات التركيبات التسع المحسوبة عبر بواسون، وتقييم الاختيار الأفضل.
5. قيّم جودة البيانات عبر dataConfidenceScore (0..100) وdataConfidenceLabel ('عالية' أو 'متوسطة' أو 'محدودة') وsufficientData.
   اجعل sufficientData = false إذا كانت بيانات الأشواط أقل من 3 مباريات لأحد الفريقين أو أقل من 4 مباريات مكتملة.
6. لاختيار strongestCode:
   - الرموز الصالحة: 1/1, 1/X, 1/2, X/1, X/X, X/2, 2/1, 2/X, 2/2, أو none (حيث 1=المضيف، X=تعادل، 2=الضيف).
   - إذا كانت sufficientData = false أو dataConfidenceScore < 48 أو كان أعلى احتمال في مصفوفة بواسون أقل من 18%: أعد strongestCode = "none" دون أي ترشيح مضلل.
   - إذا كانت البيانات كافية: اختر التركيبة الأقوى والمدعومة حسابياً دون مناقضة مصفوفة بواسون.
7. أجب بالعربية الواضحة ووفق JSON المطلوب فقط دون ذكر أي كوط مراهنات.`;

      const { data: aiOut, modelUsed } =
        await callGeminiJsonWithRetry<HtFtCombinedGeminiOutput>(ai, {
          systemInstruction,
          contents: `فسّر بيانات الفريقين، سلوك الشوطين الأول والثاني، ومصفوفة احتمالات بواسون الـ9 التالية وقيّم الاختيار الأفضل في JSON:\n${JSON.stringify(groundedMatchPayload)}`,
          responseSchema: HT_FT_COMBINED_SCHEMA,
        });

      const rawConfidenceScore = Math.max(
        0,
        Math.min(
          100,
          Math.round(Number.isFinite(Number(aiOut.dataConfidenceScore)) ? Number(aiOut.dataConfidenceScore) : 50)
        )
      );
      const cappedConfidenceScore =
        minHalfDataMatches < 3
          ? Math.min(rawConfidenceScore, 42)
          : minHalfDataMatches < 5
            ? Math.min(rawConfidenceScore, 68)
            : rawConfidenceScore;
      const dataConfidenceLabel = normalizeConfidenceLabel(
        aiOut.dataConfidenceLabel || '',
        cappedConfidenceScore
      );
      const sufficientData =
        Boolean(aiOut.sufficientData) && minCompletedMatches >= 4 && minHalfDataMatches >= 3;

      const sortedCombos = [...fixedHtFtMatrix.combinations].sort(
        (a, b) => b.probabilityPct - a.probabilityPct
      );
      const top1Combo = sortedCombos[0];
      const top2Combo = sortedCombos[1];

      const cleanedRawCode = String(aiOut.strongestCode ?? '')
        .replace(/\s+/g, '')
        .toUpperCase();
      let chosenCode: HtFtCode | 'none' = VALID_HTFT_CODES.includes(cleanedRawCode as HtFtCode)
        ? (cleanedRawCode as HtFtCode)
        : 'none';

      if (!sufficientData || cappedConfidenceScore < 48 || top1Combo.probabilityPct < 18) {
        chosenCode = 'none';
      } else if (chosenCode !== 'none') {
        const chosenEntry = fixedHtFtMatrix.combinations.find((c) => c.code === chosenCode);
        if (
          !chosenEntry ||
          chosenEntry.probabilityPct < 18 ||
          top1Combo.probabilityPct - chosenEntry.probabilityPct > 2.0
        ) {
          chosenCode = top1Combo.code;
        }
      }

      const finalCombo =
        chosenCode !== 'none'
          ? fixedHtFtMatrix.combinations.find((c) => c.code === chosenCode) ?? top1Combo
          : null;
      const hasStrongRecommendation = finalCombo !== null;

      const defaultNoPickReason = !sufficientData
        ? `البيانات الفعلية لتفصيل الشوط الأول والثاني غير مكتملة بما يكفي (توفرت تفاصيل الأشواط في ${homeHalfCount} مباريات للمضيف و${awayHalfCount} للضيف فقط)، لذلك يحجب النظام الترشيح النهائي لتجنب أي توقع مضلل.`
        : cappedConfidenceScore < 48
          ? 'درجة ثقة البيانات الحالية منخفضة لإصدار ترشيح حاسم في سوق الشوط الأول/النهاية.'
          : 'احتمالات التركيبات متقاربة دون أفضلية إحصائية واضحة تدعم ترشيحاً واحداً مستقراً.';

      const aiAnalysis: HtFtAiAnalysis = {
        modelName: modelUsed || GEMINI_MODEL,
        generatedAt: new Date().toISOString(),
        stage1HalfAnalysis: {
          teamStrengthEvaluationAr: aiOut.teamStrengthEvaluationAr,
          firstHalfTempoAnalysisAr: aiOut.firstHalfTempoAnalysisAr,
          secondHalfDynamicsAnalysisAr: aiOut.secondHalfDynamicsAnalysisAr,
          homeHalfProfileAr: aiOut.homeHalfProfileAr,
          awayHalfProfileAr: aiOut.awayHalfProfileAr,
          combinationsAnalysisAr: aiOut.combinationsAnalysisAr,
          absenceAndCongestionNoteAr: aiOut.absenceAndCongestionNoteAr,
          dataGapsAr: aiOut.dataGapsAr,
          estimatedLambdaHome1H: fixedHtFtMatrix.lambdaHome1H,
          estimatedLambdaAway1H: fixedHtFtMatrix.lambdaAway1H,
          estimatedLambdaHome2H: fixedHtFtMatrix.lambdaHome2H,
          estimatedLambdaAway2H: fixedHtFtMatrix.lambdaAway2H,
          dataConfidenceScore: cappedConfidenceScore,
          dataConfidenceLabel,
          sufficientData,
        },
        stage2Decision: {
          hasStrongRecommendation,
          strongestCode: finalCombo ? finalCombo.code : null,
          strongestLabelAr: finalCombo ? finalCombo.descriptionAr : null,
          strongestProbPct: finalCombo ? finalCombo.probabilityPct : null,
          shortSummaryAr: hasStrongRecommendation
            ? aiOut.shortSummaryAr ||
              `أقوى سيناريو مدعوم حسابياً هو ${finalCombo!.code} (${finalCombo!.descriptionAr}) باحتمال ${finalCombo!.probabilityPct}%.`
            : aiOut.shortSummaryAr || defaultNoPickReason,
          reasoningAr:
            aiOut.reasoningAr ||
            (hasStrongRecommendation
              ? `يتصدر احتمال ${top1Combo.code} بنسبة ${top1Combo.probabilityPct}% يليه ${top2Combo.code} بنسبة ${top2Combo.probabilityPct}%.`
              : defaultNoPickReason),
          noPickReasonAr: hasStrongRecommendation
            ? null
            : aiOut.noPickReasonAr?.trim() || defaultNoPickReason,
        },
      };

      const result = { htFtMatrix: fixedHtFtMatrix, aiAnalysis };
      htFtAiCache.set(cacheKey, {
        expiresAt: Date.now() + AI_CACHE_TTL_MS,
        result,
      });
      return result;
    } catch (err) {
      console.error('[GeminiHTFT] Error analyzing HT/FT match:', {
        league: input.league.slug,
        homeId: input.home.team.id,
        awayId: input.away.team.id,
        error: err instanceof Error ? err.message : String(err),
      });
      throw classifyAndWrapGeminiError(err);
    }
  })();

  htFtAiInFlight.set(cacheKey, job);
  try {
    return await job;
  } finally {
    htFtAiInFlight.delete(cacheKey);
  }
}


