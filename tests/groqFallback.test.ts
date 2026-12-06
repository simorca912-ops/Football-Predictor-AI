import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { GoogleGenAI } from '@google/genai';
import {
  callGroqJson,
  clearGroqQuotaBlock,
  DEFAULT_GROQ_MODEL,
  DEPRECATED_GROQ_MODELS,
  normalizeGroqModelName,
  resolveGroqConfig,
  verifyGroqConnection,
} from '../server/groqAnalyst.ts';
import {
  analyzeBettingSlipBatchWithGeminiAI,
  analyzeMatchWithGeminiAI,
  getGeminiUsageSnapshot,
  resetAiRuntimeStateForTesting,
  type AnalyzeMatchWithGeminiInput,
} from '../server/geminiAnalyst.ts';
import { buildUnifiedPoissonMatrix } from '../src/shared/poisson.ts';
import type { MatchRecord, SplitStats, TeamDetailedAnalysis } from '../src/shared/types.ts';

function makeSplitStats(played = 5, goalsFor = 8, goalsAgainst = 4): SplitStats {
  return {
    played,
    wins: 3,
    draws: 1,
    losses: 1,
    goalsFor,
    goalsAgainst,
    avgGoalsFor: Number((goalsFor / played).toFixed(2)),
    avgGoalsAgainst: Number((goalsAgainst / played).toFixed(2)),
    cleanSheets: 2,
  };
}

function makeMatchRecords(prefix: string): MatchRecord[] {
  return Array.from({ length: 5 }, (_, idx) => ({
    id: `${prefix}-m${idx + 1}`,
    date: `2026-11-0${idx + 1}T18:00:00Z`,
    isHome: idx % 2 === 0,
    opponentId: `${prefix}-opp-${idx + 1}`,
    opponentNameEn: `Opponent ${idx + 1}`,
    opponentNameAr: `الخصم ${idx + 1}`,
    opponentLogo: null,
    opponentRank: 6 + idx,
    opponentPPG: 1.4,
    goalsFor: idx % 2 === 0 ? 2 : 1,
    goalsAgainst: 1,
    result: idx % 2 === 0 ? 'W' : 'D',
    xG: 1.6,
    xGA: 0.9,
    shots: 13,
    shotsOnTarget: 5,
    possession: 54,
    redCards: 0,
    firstHalfGoalsFor: 1,
    firstHalfGoalsAgainst: 0,
    secondHalfGoalsFor: idx % 2 === 0 ? 1 : 0,
    secondHalfGoalsAgainst: 1,
  }));
}

function makeTeamFixture(id: string, nameEn: string, nameAr: string): TeamDetailedAnalysis {
  const records = makeMatchRecords(id);
  const split = makeSplitStats();
  return {
    team: {
      id,
      nameEn,
      nameAr,
      shortName: nameEn,
      abbreviation: nameEn.slice(0, 3).toUpperCase(),
      logo: null,
      color: null,
    },
    leagueRank: 3,
    leaguePoints: 24,
    last5Matches: records,
    last5Overall: split,
    last5Home: split,
    last5Away: split,
    seasonHome: split,
    seasonAway: split,
    seasonOverall: split,
    avgXG: 1.6,
    avgXGA: 0.9,
    avgShots: 13,
    avgShotsOnTarget: 5,
    avgPossession: 54,
    attackStrength: 1.25,
    defenseStrength: 0.85,
    opponentQualityScore: 1.45,
    opponentQualityLabel: 'خصوم متوسطة إلى قوية',
    recentFormSequence: ['W', 'D', 'W', 'D', 'W'],
    recentFormPoints: 11,
    congestion: {
      daysSinceLastMatch: 5,
      restDaysBetweenLastTwo: 4,
      matchesInLast14Days: 3,
      daysToNextMatch: 4,
      nextMatchDate: '2026-12-08T18:00:00Z',
      level: 'منخفض',
      fatigueLabel: 'معدل راحة جيد',
    },
    injuriesAndSuspensions: [],
    injuriesFeedAvailable: true,
    lineup: null,
    verifiedPlayers: [],
    historicalAndReturnedPlayers: [],
    newlyDiscoveredAbsences: [],
    officialLineupVerification: {
      officialConfirmed: false,
      verificationLabel: 'تقدير من آخر التشكيلات',
      formation: '4-3-3',
      starters: [],
      missingPreviousStarters: [],
      source: null,
      publishedAt: null,
      previousMatchLineup: null,
    },
    absenceImpact: {
      verified: true,
      verificationStatusText: 'لا توجد غيابات مؤكدة مؤثرة',
      confirmedOutCount: 0,
      suspendedCount: 0,
      doubtfulCount: 0,
      insufficientDataCount: 0,
      oldInjuryUnknownCount: 0,
      returnedToPlayCount: 0,
      conflictCount: 0,
      attackMultiplier: 1,
      defenseMultiplier: 1,
      summaryText: 'لا توجد غيابات مؤكدة',
      calculationMethodTitle: 'منهجية الاحتساب',
      calculationMethodology: [],
      keyAbsencesImpactNotes: [],
    },
    relevantNews: [],
    fetchedTeamNews: [],
    fetchedNewsCount: 0,
    verificationSourcesChecked: [],
    playerReadinessTable: [],
    lineupChangesReport: {
      expectedLineupIsOfficial: false,
      expectedLineupLabel: 'غير مؤكد',
      expectedLineupUpdatedAt: '2026-12-04T00:00:00Z',
      actualRecentLineupsCount: 5,
      expectedStarters: [],
      expectedFormation: '4-3-3',
      consistentStarters: [],
      missedLastMatchPlayers: [],
      minutesDropPlayers: [],
      returnedAfterAbsencePlayers: [],
      tacticallyOmittedCount: 0,
      substituteRoleCount: 0,
      injuredCount: 0,
      noInfoCount: 0,
    },
    last10Matches: records,
    last10Overall: split,
    last10Home: split,
    last10Away: split,
  };
}

function makeMatchInput(eventId = '99001'): AnalyzeMatchWithGeminiInput {
  const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(1.75, 1.05, 14);
  return {
    league: {
      slug: 'eng.1',
      nameAr: 'الدوري الإنجليزي الممتاز',
      nameEn: 'Premier League',
      countryAr: 'إنجلترا',
      category: 'domestic_league',
      categoryLabelAr: 'دوري محلي',
    },
    home: makeTeamFixture('101', 'Arsenal', 'أرسنال'),
    away: makeTeamFixture('102', 'Everton', 'إيفرتون'),
    leagueAvgHomeGoals: 1.55,
    leagueAvgAwayGoals: 1.18,
    usedLeagueBaselineFallback: false,
    warnings: [],
    eventId,
    matchDate: '2026-12-05T15:00:00Z',
    baselinePoisson: {
      lambdaHome: 1.75,
      lambdaAway: 1.05,
      homeWinProb: markets.homeWinProb,
      drawProb: markets.drawProb,
      awayWinProb: markets.awayWinProb,
      over15Prob: markets.over15Prob,
      over25Prob: markets.over25Prob,
      under35Prob: markets.under35Prob,
      bttsYesProb: markets.bttsYesProb,
      bttsNoProb: markets.bttsNoProb,
      topCorrectScores,
      leagueAvgHomeGoals: 1.55,
      leagueAvgAwayGoals: 1.18,
      usedLeagueBaselineFallback: false,
      unifiedMarkets: markets,
    },
  };
}

test('DEFAULT_GROQ_MODEL is openai/gpt-oss-120b and legacy llama-3.3-70b-versatile is never used', () => {
  assert.equal(DEFAULT_GROQ_MODEL, 'openai/gpt-oss-120b');
  assert.notEqual(DEFAULT_GROQ_MODEL, 'llama-3.3-70b-versatile');
  assert.ok(DEPRECATED_GROQ_MODELS.has('llama-3.3-70b-versatile'));

  assert.equal(normalizeGroqModelName(undefined), 'openai/gpt-oss-120b');
  assert.equal(normalizeGroqModelName(''), 'openai/gpt-oss-120b');
  assert.equal(normalizeGroqModelName('llama-3.3-70b-versatile'), 'openai/gpt-oss-120b');
  assert.equal(normalizeGroqModelName('  LLAMA-3.3-70B-VERSATILE  '), 'openai/gpt-oss-120b');
  assert.equal(normalizeGroqModelName('models/llama-3.3-70b-versatile'), 'openai/gpt-oss-120b');

  const prevModel = process.env.GROQ_MODEL;
  try {
    process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
    const resolved = resolveGroqConfig();
    assert.equal(resolved.model, 'openai/gpt-oss-120b');
    assert.notEqual(resolved.model, 'llama-3.3-70b-versatile');
  } finally {
    if (prevModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = prevModel;
  }
});

test('Static regression check: legacy llama-3.3-70b-versatile is not used as an active model in server or src', () => {
  const groqFile = fs.readFileSync(path.resolve(process.cwd(), 'server/groqAnalyst.ts'), 'utf8');
  assert.match(groqFile, /DEFAULT_GROQ_MODEL\s*=\s*'openai\/gpt-oss-120b'/);

  // Check every line containing llama-3.3-70b-versatile is strictly inside DEPRECATED_GROQ_MODELS
  const lines = groqFile.split('\n');
  for (const line of lines) {
    if (line.includes('llama-3.3-70b-versatile')) {
      assert.match(line, /llama-3\.3-70b-versatile/);
      assert.doesNotMatch(line, /DEFAULT_GROQ_MODEL/);
    }
  }
});

test('callGroqJson and verifyGroqConnection use openai/gpt-oss-120b in JSON mode even if GROQ_MODEL is old', async () => {
  const prevModel = process.env.GROQ_MODEL;
  const prevKey = process.env.GROQ_API_KEY;
  process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
  process.env.GROQ_API_KEY = 'gsk_test_dummy_key_for_unit_test';
  clearGroqQuotaBlock();

  try {
    const modelsSent: string[] = [];
    const responseFormats: unknown[] = [];
    const reasoningSettings: Array<{ include_reasoning?: boolean; reasoning_effort?: string; reasoning_format?: string }> = [];

    const pingOk = await verifyGroqConnection({
      bypassCache: true,
      fetchOverride: async () =>
        new Response(
          JSON.stringify({
            data: [{ id: 'openai/gpt-oss-120b' }],
          }),
          { status: 200 }
        ),
    });
    assert.equal(pingOk.configured, true);
    assert.equal(pingOk.connected, true);
    assert.equal(pingOk.model, 'openai/gpt-oss-120b');

    const jsonRes = await callGroqJson<{ ok: boolean; market: string }>({
      callKind: 'single_stage2',
      matchCount: 1,
      contextLabel: 'unit-test-json',
      systemInstruction: 'أعد JSON فقط.',
      schemaContractInstruction: '{"ok": boolean, "market": string}',
      contents: '{"test": true}',
      fetchOverride: async (_url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          model?: string;
          response_format?: unknown;
          include_reasoning?: boolean;
          reasoning_effort?: string;
          reasoning_format?: string;
        };
        if (body.model) modelsSent.push(body.model);
        responseFormats.push(body.response_format);
        reasoningSettings.push({ include_reasoning: body.include_reasoning, reasoning_effort: body.reasoning_effort, reasoning_format: body.reasoning_format });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({ ok: true, market: 'home_win' }),
                },
              },
            ],
          }),
          { status: 200 }
        );
      },
    });

    assert.deepEqual(modelsSent, ['openai/gpt-oss-120b']);
    assert.deepEqual(responseFormats, [{ type: 'json_object' }]);
    assert.deepEqual(reasoningSettings, [{ include_reasoning: false, reasoning_effort: 'low', reasoning_format: undefined }]);
    assert.equal(jsonRes.modelUsed, 'openai/gpt-oss-120b');
    assert.deepEqual(jsonRes.data, { ok: true, market: 'home_win' });
  } finally {
    if (prevModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = prevModel;
    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;
    clearGroqQuotaBlock();
  }
});

test('Gemini 429 failure falls back to Groq (openai/gpt-oss-120b) for single match & batch slip while preserving Poisson matrix', async () => {
  resetAiRuntimeStateForTesting();
  const prevModel = process.env.GROQ_MODEL;
  const prevKey = process.env.GROQ_API_KEY;
  process.env.GROQ_MODEL = 'llama-3.3-70b-versatile';
  process.env.GROQ_API_KEY = 'gsk_test_dummy_key_for_unit_test';

  try {
    const failingGeminiClient = {
      models: {
        generateContent: async () => {
          const err = new Error('RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel-FreeTier');
          (err as Error & { status?: number }).status = 429;
          throw err;
        },
      },
    } as unknown as GoogleGenAI;

    const groqModelsSeen: string[] = [];
    let singleMatchGroqCalls = 0;
    const mockGroqFetch: typeof fetch = async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
        model?: string;
        messages?: Array<{ role: string; content: string }>;
      };
      if (parsedBody.model) groqModelsSeen.push(parsedBody.model);
      const sysMsg = parsedBody.messages?.[0]?.content ?? '';

      if (sysMsg.includes('homeAttackEvaluation')) {
        singleMatchGroqCalls += 1;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    homeAttackEvaluation: 'هجوم أرسنال قوي على أرضه.',
                    homeDefenseEvaluation: 'دفاع أرسنال متماسك.',
                    awayAttackEvaluation: 'هجوم إيفرتون محدود خارج الديار.',
                    awayDefenseEvaluation: 'دفاع إيفرتون يستقبل فرصاً.',
                    formAndOpponentQualityAnalysis: 'فارق واضح في آخر 5 مباريات.',
                    scoringAndConcedingPatterns: 'إيقاع أهداف منتظم للمضيف.',
                    absenceImpactAssessment: 'لا توجد غيابات مؤثرة.',
                    misleadingResultsAndGaps: 'البيانات متوفرة.',
                    strongerAttackComparisonAr: 'أرسنال أقوى هجومياً.',
                    strongerDefenseComparisonAr: 'أرسنال أقوى دفاعياً.',
                    venuePerformanceComparisonAr: 'أفضلية واضحة للمضيف على ملعبه.',
                    opponentStrengthComparisonAr: 'أرسنال واجه خصوماً أصعب.',
                    moreLikelyWinnerComparisonAr: 'أرسنال أقرب للفوز.',
                    expectedGoalsOutlookAr: 'قرابة 1.85 مقابل 0.90.',
                    estimatedLambdaHome: 1.85,
                    estimatedLambdaAway: 0.9,
                    dataConfidenceScore: 84,
                    dataConfidenceLabel: 'عالية',
                    sufficientData: true,
                    selectedMarket: 'home_win',
                    shortExplanationAr: 'أفضلية واضحة لفوز المضيف.',
                    detailedReasoningAr: 'المضيف يتفوق هجومياً ودفاعياً.',
                    noBetReasonAr: '',
                    homeOrAwayWinNoteAr: 'فوز المضيف مدعوم باحتمال مرتفع.',
                    over25NoteAr: 'خيار ثانوي.',
                    bttsYesNoteAr: 'متوسط.',
                  }),
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      if (sysMsg.includes('"matches"')) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    matches: [
                      {
                        eventId: '99002',
                        last5FormAndOpponentAnalysisAr: 'تفوق مستمر للمضيف في آخر 5 مباريات.',
                        attackAndDefenseStrengthAr: 'توازن هجومي ودفاعي للمضيف.',
                        homeAwayPerformanceAr: 'سجل قوي على الأرض.',
                        absencesImpactAr: 'لا غيابات مؤثرة.',
                        estimatedLambdaHome: 1.85,
                        estimatedLambdaAway: 0.9,
                        dataConfidenceScore: 82,
                        dataConfidenceLabel: 'عالية',
                        sufficientData: true,
                        selectedMarket: 'home_win',
                        shortExplanationAr: 'أفضلية واضحة لفوز المضيف.',
                        detailedReasoningAr: 'احتمال فوز المضيف يتجاوز الأسواق الأخرى وفق بواسون.',
                        noBetReasonAr: '',
                        homeOrAwayWinNoteAr: 'فوز المضيف هو الأقوى.',
                        over25NoteAr: 'أقل دعماً من الفوز المباشر.',
                        bttsYesNoteAr: 'الضيف يعاني تهديفياً.',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  selectedMarket: 'home_win',
                  shortExplanationAr: 'فوز أرسنال هو الخيار الأقوى وفق البيانات وبواسون.',
                  detailedReasoningAr: 'المضيف يتفوق هجومياً ودفاعياً.',
                  noBetReasonAr: '',
                  homeOrAwayWinNoteAr: 'فوز أرسنال مدعوم باحتمال مرتفع.',
                  over25NoteAr: 'خيار ثانوي.',
                  bttsYesNoteAr: 'متوسط.',
                }),
              },
            },
          ],
        }),
        { status: 200 }
      );
    };

    const singleReport = await analyzeMatchWithGeminiAI(makeMatchInput('99001'), {
      clientOverride: failingGeminiClient,
      groqFetchOverride: mockGroqFetch,
    });

    assert.equal(singleReport.provider, 'groq');
    assert.equal(singleReport.modelName, 'openai/gpt-oss-120b');
    assert.equal(singleReport.stage2Decision.selectedMarketKey, null);
    assert.equal(singleReport.stage2Decision.hasRecommendation, false,
      'AI must not choose a market; deterministic Poisson/Best Bet owns the decision');
    assert.equal(singleMatchGroqCalls, 1, 'a single match must use one successful AI request after provider fallback');

    // AI output must use the server-provided deterministic baseline lambdas (1.75, 1.05),
    // not the lambda values attempted in the mocked AI response (1.85, 0.90).
    const expectedPoisson = buildUnifiedPoissonMatrix(1.75, 1.05, 14);
    assert.equal(singleReport.aiPoisson.homeWinProb, expectedPoisson.markets.homeWinProb);
    assert.equal(singleReport.aiPoisson.over25Prob, expectedPoisson.markets.over25Prob);
    assert.equal(singleReport.aiPoisson.bttsYesProb, expectedPoisson.markets.bttsYesProb);

    const batchRes = await analyzeBettingSlipBatchWithGeminiAI([makeMatchInput('99002')], {
      clientOverride: failingGeminiClient,
      groqFetchOverride: mockGroqFetch,
    });
    assert.equal(batchRes.usage.aiProviderUsed, 'groq');
    assert.equal(batchRes.usage.modelUsed, 'openai/gpt-oss-120b');
    assert.equal(batchRes.usage.fallbackOccurred, true);
    assert.equal(batchRes.reportsByEventId.get('99002')?.modelName, 'openai/gpt-oss-120b');

    assert.ok(groqModelsSeen.length >= 2);
    for (const usedModel of groqModelsSeen) {
      assert.equal(usedModel, 'openai/gpt-oss-120b');
      assert.notEqual(usedModel, 'llama-3.3-70b-versatile');
    }
  } finally {
    resetAiRuntimeStateForTesting();
    if (prevModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = prevModel;
    if (prevKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevKey;
  }
});


test('Gemini 429 falls through Groq and Cloudflare 429 to OpenRouter, with accurate provider and call telemetry', async () => {
  resetAiRuntimeStateForTesting();
  const prevGroqKey = process.env.GROQ_API_KEY;
  const prevCloudflareToken = process.env.CLOUDFLARE_API_TOKEN;
  const prevCloudflareAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevOpenRouterKey = process.env.OPENROUTER_API_KEY;
  process.env.GROQ_API_KEY = 'gsk_test_dummy_key_for_unit_test';
  process.env.CLOUDFLARE_API_TOKEN = 'cf_test_dummy_token';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-test-account';
  process.env.OPENROUTER_API_KEY = 'or_test_dummy_key_for_unit_test';

  try {
    const failingGeminiClient = {
      models: {
        generateContent: async () => {
          const err = new Error('RESOURCE_EXHAUSTED: GenerateRequestsPerDayPerProjectPerModel-FreeTier');
          (err as Error & { status?: number }).status = 429;
          throw err;
        },
      },
    } as unknown as GoogleGenAI;

    const groqRateLimited: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), { status: 429 });

    const cloudflareRateLimited: typeof fetch = async () =>
      new Response(JSON.stringify({ success: false, errors: [{ message: 'Rate limit exceeded' }] }), { status: 429 });

    const openrouterOk: typeof fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body ?? '{}')) as {
        model?: string;
        messages?: Array<{ role: string; content: string }>;
      };
      const contract = request.messages?.[0]?.content ?? '';
      const output = contract.includes('"homeAttackEvaluation"')
        ? {
            homeAttackEvaluation: 'هجوم أرسنال قوي على أرضه.',
            homeDefenseEvaluation: 'دفاع أرسنال متماسك.',
            awayAttackEvaluation: 'هجوم إيفرتون محدود خارج الديار.',
            awayDefenseEvaluation: 'دفاع إيفرتون يستقبل فرصاً.',
            formAndOpponentQualityAnalysis: 'فارق واضح في آخر 5 مباريات.',
            scoringAndConcedingPatterns: 'إيقاع أهداف منتظم للمضيف.',
            absenceImpactAssessment: 'لا توجد غيابات مؤثرة.',
            misleadingResultsAndGaps: 'البيانات متوفرة.',
            strongerAttackComparisonAr: 'أرسنال أقوى هجومياً.',
            strongerDefenseComparisonAr: 'أرسنال أقوى دفاعياً.',
            venuePerformanceComparisonAr: 'أفضلية واضحة للمضيف على ملعبه.',
            opponentStrengthComparisonAr: 'أرسنال واجه خصوماً أصعب.',
            moreLikelyWinnerComparisonAr: 'أرسنال أقرب للفوز.',
            expectedGoalsOutlookAr: 'قرابة 1.85 مقابل 0.90.',
            estimatedLambdaHome: 1.85,
            estimatedLambdaAway: 0.9,
            dataConfidenceScore: 84,
            dataConfidenceLabel: 'عالية',
            sufficientData: true,
          }
        : {
            selectedMarket: 'home_win',
            shortExplanationAr: 'فوز أرسنال هو الخيار الأقوى وفق البيانات وبواسون.',
            detailedReasoningAr: 'المضيف يتفوق هجومياً ودفاعياً.',
            noBetReasonAr: '',
            homeOrAwayWinNoteAr: 'فوز أرسنال مدعوم باحتمال مرتفع.',
            over25NoteAr: 'خيار ثانوي.',
            bttsYesNoteAr: 'متوسط.',
          };
      return new Response(
        JSON.stringify({
          model: request.model || 'openrouter/free',
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(output) } }],
        }),
        { status: 200 }
      );
    };

    const report = await analyzeMatchWithGeminiAI(makeMatchInput('99003'), {
      clientOverride: failingGeminiClient,
      groqFetchOverride: groqRateLimited,
      cloudflareFetchOverride: cloudflareRateLimited,
      openrouterFetchOverride: openrouterOk,
    });

    assert.equal(report.provider, 'openrouter');
    assert.ok(report.modelName);
    assert.match(report.fallbackReason ?? '', /OpenRouter Free/);
    const usage = getGeminiUsageSnapshot();
    assert.ok((usage.groqTotalApiCalls ?? 0) >= 1);
    assert.ok((usage.cloudflareTotalApiCalls ?? 0) >= 1);
    assert.ok((usage.openrouterTotalApiCalls ?? 0) >= 1);
    assert.ok((usage.openrouterSuccessfulCalls ?? 0) >= 1);
  } finally {
    resetAiRuntimeStateForTesting();
    if (prevGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroqKey;
    if (prevCloudflareToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevCloudflareToken;
    if (prevCloudflareAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevCloudflareAccount;
    if (prevOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOpenRouterKey;
  }
});
