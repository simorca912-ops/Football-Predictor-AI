import { createHash } from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  buildUnifiedPoissonMatrix,
  calculateHtFtPoissonPrediction,
} from '../src/shared/poisson.ts';
import {
  clearGroqQuotaBlock,
  DEFAULT_GROQ_MODEL,
  getActiveGroqQuotaBlock,
  GroqAnalystError,
  callGroqJson,
  resolveGroqConfig,
} from './groqAnalyst.ts';
import { callCloudflareJson, resolveCloudflareConfig } from './cloudflareAnalyst.ts';
import { callOpenRouterJson, resolveOpenRouterConfig, OpenRouterAnalystError } from './openrouterAnalyst.ts';
import type {
  AiBettingAnalysisReport,
  AiMarketEvaluation,
  AiProvider,
  BettingSlipGeminiUsage,
  BettingSlipMarketKey,
  GeminiCallKind,
  GeminiCallLogEntry,
  GeminiConnectionCheck,
  GeminiUsageSnapshot,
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
const AI_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_GEMINI_TIMEOUT_MS = 90_000;
const MIN_GEMINI_TIMEOUT_MS = 30_000;
const MAX_EXTENDABLE_GEMINI_TIMEOUT_MS = 180_000;
const DEFAULT_GEMINI_PING_TIMEOUT_MS = 45_000;
const MAX_GEMINI_RETRY_ATTEMPTS = 3;
const RETRY_BACKOFF_DELAYS_MS = [0, 1500, 3500];
const MAX_RECENT_CALL_LOGS = 30;
const DAILY_QUOTA_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const ALL_AI_PROVIDERS_COOLDOWN_MS = 24 * 60 * 60 * 1000;
let allAiProvidersBlockedUntilMs = 0;

export function getGeminiRequestTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs)) {
    return Math.max(
      MIN_GEMINI_TIMEOUT_MS,
      Math.min(MAX_EXTENDABLE_GEMINI_TIMEOUT_MS, Math.round(overrideMs))
    );
  }
  const rawEnv =
    process.env.GEMINI_REQUEST_TIMEOUT_MS ?? process.env.GEMINI_TIMEOUT_MS ?? '';
  const parsed = Number(rawEnv);
  if (rawEnv.trim() && Number.isFinite(parsed) && parsed > 0) {
    return Math.max(
      MIN_GEMINI_TIMEOUT_MS,
      Math.min(MAX_EXTENDABLE_GEMINI_TIMEOUT_MS, Math.round(parsed))
    );
  }
  return DEFAULT_GEMINI_TIMEOUT_MS;
}

interface AiCacheEntry {
  expiresAt: number;
  statsSignature: string;
  report: AiBettingAnalysisReport;
}

const aiAnalysisCache = new Map<string, AiCacheEntry>();
const aiInFlight = new Map<string, Promise<AiBettingAnalysisReport>>();

interface DailyQuotaBlockedState {
  keyTail: string;
  keyLength: number;
  sourceEnvVar: 'GEMINI_KEY' | 'GEMINI_API_KEY' | null;
  blockedAtMs: number;
  blockedUntilIso: string;
  errorMessage: string;
}

let dailyQuotaState: DailyQuotaBlockedState | null = null;
let totalApiCallsCounter = 0;
let successfulCallsCounter = 0;
let failedCallsCounter = 0;
let skippedDueToDailyQuotaCounter = 0;
let cacheHitsSavedCounter = 0;

let groqTotalApiCallsCounter = 0;
let groqSuccessfulCallsCounter = 0;
let groqFailedCallsCounter = 0;
let groqSkippedDueToQuotaCounter = 0;
let groqFallbackCountCounter = 0;
let cloudflareTotalApiCallsCounter = 0;
let cloudflareSuccessfulCallsCounter = 0;
let cloudflareFailedCallsCounter = 0;
let cloudflareSkippedDueToQuotaCounter = 0;
let cloudflareFallbackCountCounter = 0;
let openrouterTotalApiCallsCounter = 0;
let openrouterSuccessfulCallsCounter = 0;
let openrouterFailedCallsCounter = 0;
let openrouterFallbackCountCounter = 0;
let cloudflareQuotaBlock: { keyTail: string; keyLength: number; blockedUntilIso: string; errorMessage: string } | null = null;
let lastFallbackReasonState: string | null = null;

const recentGeminiCalls: GeminiCallLogEntry[] = [];

export function resetAiRuntimeStateForTesting(): void {
  aiAnalysisCache.clear();
  aiInFlight.clear();
  htFtAiCache.clear();
  htFtAiInFlight.clear();
  dailyQuotaState = null;
  allAiProvidersBlockedUntilMs = 0;
  cachedGeminiConn = null;
  inFlightGeminiConn = null;
  clearGroqQuotaBlock();
  totalApiCallsCounter = 0;
  successfulCallsCounter = 0;
  failedCallsCounter = 0;
  skippedDueToDailyQuotaCounter = 0;
  cacheHitsSavedCounter = 0;
  groqTotalApiCallsCounter = 0;
  groqSuccessfulCallsCounter = 0;
  groqFailedCallsCounter = 0;
  groqSkippedDueToQuotaCounter = 0;
  groqFallbackCountCounter = 0;
  cloudflareTotalApiCallsCounter = 0;
  cloudflareSuccessfulCallsCounter = 0;
  cloudflareFailedCallsCounter = 0;
  cloudflareSkippedDueToQuotaCounter = 0;
  cloudflareFallbackCountCounter = 0;
  openrouterTotalApiCallsCounter = 0;
  openrouterSuccessfulCallsCounter = 0;
  openrouterFailedCallsCounter = 0;
  openrouterFallbackCountCounter = 0;
  cloudflareQuotaBlock = null;
  lastFallbackReasonState = null;
  recentGeminiCalls.length = 0;
}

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

function resolveGeminiApiKey(): {
  apiKey: string;
  sourceEnvVar: 'GEMINI_KEY' | 'GEMINI_API_KEY' | null;
} {
  const primary = process.env.GEMINI_KEY?.trim();
  if (primary) {
    return { apiKey: primary, sourceEnvVar: 'GEMINI_KEY' };
  }
  const fallback = process.env.GEMINI_API_KEY?.trim();
  if (fallback) {
    return { apiKey: fallback, sourceEnvVar: 'GEMINI_API_KEY' };
  }
  return { apiKey: '', sourceEnvVar: null };
}

function isDailyQuota429Error(err: unknown): boolean {
  const status = extractHttpStatus(err);
  const msg = err instanceof Error ? err.message : String(err);
  if (status !== 429 && !/RESOURCE_EXHAUSTED|quota/i.test(msg)) {
    return false;
  }
  return /PerDay|GenerateRequestsPerDay|per day limit|RequestsPerDay/i.test(msg);
}

function getActiveDailyQuotaBlock(): DailyQuotaBlockedState | null {
  if (!dailyQuotaState) return null;
  const { apiKey, sourceEnvVar } = resolveGeminiApiKey();
  const keyTail = apiKey.slice(-4);
  if (
    !apiKey ||
    dailyQuotaState.sourceEnvVar !== sourceEnvVar ||
    dailyQuotaState.keyLength !== apiKey.length ||
    dailyQuotaState.keyTail !== keyTail ||
    Date.now() > Date.parse(dailyQuotaState.blockedUntilIso)
  ) {
    dailyQuotaState = null;
    return null;
  }
  return dailyQuotaState;
}

function markDailyQuotaBlocked(errorMessage: string): void {
  const { apiKey, sourceEnvVar } = resolveGeminiApiKey();
  const nowMs = Date.now();
  dailyQuotaState = {
    keyTail: apiKey.slice(-4),
    keyLength: apiKey.length,
    sourceEnvVar,
    blockedAtMs: nowMs,
    blockedUntilIso: new Date(nowMs + DAILY_QUOTA_COOLDOWN_MS).toISOString(),
    errorMessage,
  };
}

function clearDailyQuotaBlock(): void {
  dailyQuotaState = null;
}

function recordGeminiCall(entry: {
  provider?: AiProvider;
  model?: string;
  kind: GeminiCallKind;
  context: string;
  matchCount: number;
  outcome: 'success' | 'failed' | 'skipped_daily_quota';
  httpStatus: number | null;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
  fallbackReason?: string | null;
  latencyMs: number;
  cacheHitsSaved?: number;
}): void {
  const provider: AiProvider = entry.provider ?? 'gemini';
  const { sourceEnvVar } = resolveGeminiApiKey();
  const groqConfig = resolveGroqConfig();
  const cloudflareConfig = resolveCloudflareConfig();
  const openrouterConfig = resolveOpenRouterConfig();

  if (provider === 'cloudflare') {
    if (entry.outcome === 'skipped_daily_quota') {
      cloudflareSkippedDueToQuotaCounter += 1;
    } else if (entry.errorCode !== 'MISSING_API_KEY') {
      cloudflareTotalApiCallsCounter += 1;
      if (entry.outcome === 'success') cloudflareSuccessfulCallsCounter += 1;
      else cloudflareFailedCallsCounter += 1;
    }
    if (entry.fallbackReason) cloudflareFallbackCountCounter += 1;
    if (entry.fallbackReason) lastFallbackReasonState = entry.fallbackReason;
  } else if (provider === 'openrouter') {
    if (entry.outcome !== 'skipped_daily_quota' && entry.errorCode !== 'MISSING_API_KEY') {
      openrouterTotalApiCallsCounter += 1;
      if (entry.outcome === 'success') openrouterSuccessfulCallsCounter += 1;
      else openrouterFailedCallsCounter += 1;
    }
    if (entry.fallbackReason) {
      openrouterFallbackCountCounter += 1;
      lastFallbackReasonState = entry.fallbackReason;
    }
  } else if (provider === 'groq') {
    if (entry.outcome === 'skipped_daily_quota') {
      groqSkippedDueToQuotaCounter += 1;
    } else if (entry.errorCode !== 'MISSING_API_KEY') {
      groqTotalApiCallsCounter += 1;
      if (entry.outcome === 'success') {
        groqSuccessfulCallsCounter += 1;
      } else {
        groqFailedCallsCounter += 1;
      }
    }
    if (entry.fallbackReason) {
      groqFallbackCountCounter += 1;
      lastFallbackReasonState = entry.fallbackReason;
    }
  } else {
    if (entry.outcome === 'skipped_daily_quota') {
      skippedDueToDailyQuotaCounter += 1;
    } else if (entry.errorCode !== 'MISSING_API_KEY') {
      totalApiCallsCounter += 1;
      if (entry.outcome === 'success') {
        successfulCallsCounter += 1;
      } else {
        failedCallsCounter += 1;
      }
    }
  }

  recentGeminiCalls.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    provider,
    kind: entry.kind,
    context: entry.context,
    matchCount: entry.matchCount,
    model: entry.model ?? (provider === 'cloudflare' ? cloudflareConfig.model : provider === 'groq' ? groqConfig.model : provider === 'openrouter' ? openrouterConfig.model : GEMINI_MODEL),
    keySource: provider === 'cloudflare' ? (cloudflareConfig.configured ? 'CLOUDFLARE_API_TOKEN' : null) : provider === 'groq' ? (groqConfig.configured ? 'GROQ_API_KEY' : null) : provider === 'openrouter' ? (openrouterConfig.configured ? 'OPENROUTER_API_KEY' : null) : sourceEnvVar,
    outcome: entry.outcome,
    httpStatus: entry.httpStatus,
    errorCode: entry.errorCode,
    errorMessage: entry.errorMessage,
    fallbackReason: entry.fallbackReason ?? null,
    latencyMs: Math.max(0, Math.round(entry.latencyMs)),
    cacheHitsSaved: entry.cacheHitsSaved,
  });
  if (recentGeminiCalls.length > MAX_RECENT_CALL_LOGS) {
    recentGeminiCalls.length = MAX_RECENT_CALL_LOGS;
  }
}

function getActiveCloudflareQuotaBlock() {
  if (!cloudflareQuotaBlock) return null;
  const { apiKey } = resolveCloudflareConfig();
  if (
    !apiKey ||
    cloudflareQuotaBlock.keyLength !== apiKey.length ||
    cloudflareQuotaBlock.keyTail !== apiKey.slice(-4) ||
    Date.now() >= Date.parse(cloudflareQuotaBlock.blockedUntilIso)
  ) {
    cloudflareQuotaBlock = null;
    return null;
  }
  return cloudflareQuotaBlock;
}

function markCloudflareQuotaBlocked(errorMessage: string): void {
  const { apiKey } = resolveCloudflareConfig();
  const now = Date.now();
  // Avoid spending another request on every remaining match after a 429.
  // Re-check automatically after 24 hours or when the API key changes.
  cloudflareQuotaBlock = {
    keyTail: apiKey.slice(-4),
    keyLength: apiKey.length,
    blockedUntilIso: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
    errorMessage,
  };
}

export function getGeminiUsageSnapshot(): GeminiUsageSnapshot {
  const activeBlock = getActiveDailyQuotaBlock();
  const groqConfig = resolveGroqConfig();
  const cloudflareConfig = resolveCloudflareConfig();
  const openrouterConfig = resolveOpenRouterConfig();
  const cloudflareBlock = getActiveCloudflareQuotaBlock();
  const groqBlock = getActiveGroqQuotaBlock();
  return {
    totalApiCalls: totalApiCallsCounter,
    successfulCalls: successfulCallsCounter,
    failedCalls: failedCallsCounter,
    skippedDueToDailyQuota: skippedDueToDailyQuotaCounter,
    cacheHitsSaved: cacheHitsSavedCounter,
    dailyQuotaBlocked: Boolean(activeBlock),
    dailyQuotaBlockedUntil: activeBlock ? activeBlock.blockedUntilIso : null,
    dailyQuotaErrorMessage: activeBlock ? activeBlock.errorMessage : null,
    groqConfigured: groqConfig.configured,
    groqModel: groqConfig.model,
    groqTotalApiCalls: groqTotalApiCallsCounter,
    groqSuccessfulCalls: groqSuccessfulCallsCounter,
    groqFailedCalls: groqFailedCallsCounter,
    groqSkippedDueToQuota: groqSkippedDueToQuotaCounter,
    groqQuotaBlocked: Boolean(groqBlock),
    groqQuotaBlockedUntil: groqBlock ? groqBlock.blockedUntilIso : null,
    groqQuotaErrorMessage: groqBlock ? groqBlock.errorMessage : null,
    groqFallbackCount: groqFallbackCountCounter,
    cloudflareConfigured: cloudflareConfig.configured,
    cloudflareModel: cloudflareConfig.model,
    cloudflareTotalApiCalls: cloudflareTotalApiCallsCounter,
    cloudflareSuccessfulCalls: cloudflareSuccessfulCallsCounter,
    cloudflareFailedCalls: cloudflareFailedCallsCounter,
    cloudflareSkippedDueToQuota: cloudflareSkippedDueToQuotaCounter,
    cloudflareFallbackCount: cloudflareFallbackCountCounter,
    cloudflareQuotaBlocked: Boolean(cloudflareBlock),
    cloudflareQuotaBlockedUntil: cloudflareBlock?.blockedUntilIso ?? null,
    cloudflareQuotaErrorMessage: cloudflareBlock?.errorMessage ?? null,
    openrouterConfigured: openrouterConfig.configured,
    openrouterModel: openrouterConfig.model,
    openrouterTotalApiCalls: openrouterTotalApiCallsCounter,
    openrouterSuccessfulCalls: openrouterSuccessfulCallsCounter,
    openrouterFailedCalls: openrouterFailedCallsCounter,
    openrouterQuotaBlocked: recentGeminiCalls.some((call) => call.provider === 'openrouter' && call.outcome === 'failed' && call.httpStatus === 429),
    openrouterFallbackCount: openrouterFallbackCountCounter,
    lastFallbackReason: lastFallbackReasonState,
    recentCalls: [...recentGeminiCalls],
  };
}

function getGeminiClient(): GoogleGenAI {
  const { apiKey } = resolveGeminiApiKey();
  if (!apiKey) {
    throw new GeminiAnalystError(
      'مفتاح Gemini API غير مضبوط في إعدادات الخادم (Secrets: GEMINI_KEY). يرجى التحقق من ضبط GEMINI_KEY لتشغيل محرك التحليل الذكي.',
      'MISSING_API_KEY'
    );
  }
  // Set httpOptions.timeout to the max extendable ceiling so the SDK never aborts
  // prematurely before our per-request AbortController (90s default, extendable to 180s).
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: MAX_EXTENDABLE_GEMINI_TIMEOUT_MS,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const candidate = err as {
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
    cause?: unknown;
    message?: unknown;
  };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (candidate.response && typeof candidate.response.status === 'number') {
    return candidate.response.status;
  }
  if (candidate.cause && typeof candidate.cause === 'object') {
    const causeStatus = extractHttpStatus(candidate.cause);
    if (causeStatus !== null) return causeStatus;
  }
  const msg = typeof candidate.message === 'string' ? candidate.message : '';
  const match = msg.match(/\b(400|401|403|404|405|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  return /operation was aborted|aborted|abort|timed?\s*out|ETIMEDOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT/i.test(
    msg
  );
}

async function runWithAbortTimeout<T>(
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Gemini request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    return await fn(controller.signal);
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error(
        `Gemini request timed out after ${Math.round(timeoutMs / 1000)}s`
      );
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

interface CachedConnectionEntry {
  sourceEnvVar: 'GEMINI_KEY' | 'GEMINI_API_KEY' | null;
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
  const { apiKey, sourceEnvVar } = resolveGeminiApiKey();
  const checkedAt = new Date().toISOString();
  const configuredTimeoutMs = getGeminiRequestTimeoutMs();

  const groqConfig = resolveGroqConfig();
  const groqBlock = getActiveGroqQuotaBlock();

  if (!apiKey) {
    return {
      connected: false,
      configured: false,
      keySource: null,
      model: GEMINI_MODEL,
      groqConfigured: groqConfig.configured,
      groqModel: groqConfig.model,
      groqQuotaBlocked: Boolean(groqBlock),
      latencyMs: null,
      timeoutMs: configuredTimeoutMs,
      errorCode: 'MISSING_API_KEY',
      errorMessage:
        'مفتاح Gemini API غير مضبوط في إعدادات الخادم (Secrets: GEMINI_KEY). يرجى التحقق من ضبط GEMINI_KEY لتشغيل محرك التحليل الذكي.',
      checkedAt,
      usage: getGeminiUsageSnapshot(),
    };
  }

  const activeBlock = getActiveDailyQuotaBlock();
  if (activeBlock) {
    return {
      connected: false,
      configured: true,
      keySource: sourceEnvVar,
      model: GEMINI_MODEL,
      groqConfigured: groqConfig.configured,
      groqModel: groqConfig.model,
      groqQuotaBlocked: Boolean(groqBlock),
      latencyMs: 0,
      timeoutMs: configuredTimeoutMs,
      errorCode: 'RATE_LIMITED',
      errorMessage: activeBlock.errorMessage,
      checkedAt,
      usage: getGeminiUsageSnapshot(),
    };
  }

  const keyTail = apiKey.slice(-4);
  if (
    !options?.bypassCache &&
    cachedGeminiConn &&
    cachedGeminiConn.sourceEnvVar === sourceEnvVar &&
    cachedGeminiConn.keyLength === apiKey.length &&
    cachedGeminiConn.keyTail === keyTail &&
    cachedGeminiConn.expiresAt > Date.now()
  ) {
    return {
      ...cachedGeminiConn.result,
      usage: getGeminiUsageSnapshot(),
    };
  }

  if (!options?.bypassCache && inFlightGeminiConn) {
    return inFlightGeminiConn;
  }

  const job = (async (): Promise<GeminiConnectionCheck> => {
    const startMs = Date.now();
    const maxAttempts = options?.bypassCache ? MAX_GEMINI_RETRY_ATTEMPTS : 2;
    let lastErr: unknown = null;

    for (let attemptIdx = 0; attemptIdx < maxAttempts; attemptIdx++) {
      const delayMs = RETRY_BACKOFF_DELAYS_MS[attemptIdx] ?? 1500;
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      try {
        const ai = getGeminiClient();
        await runWithAbortTimeout(DEFAULT_GEMINI_PING_TIMEOUT_MS, async (signal) => {
          try {
            await ai.models.get({
              model: GEMINI_MODEL,
              config: { abortSignal: signal },
            });
          } catch (getErr) {
            const status = extractHttpStatus(getErr);
            if (status === 404 || status === 405) {
              await ai.models.generateContent({
                model: GEMINI_MODEL,
                contents: 'Reply with OK',
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  abortSignal: signal,
                },
              });
            } else {
              throw getErr;
            }
          }

          if (options?.bypassCache) {
            await ai.models.generateContent({
              model: GEMINI_MODEL,
              contents: 'Reply with OK',
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                abortSignal: signal,
              },
            });
          }
        });

        clearDailyQuotaBlock();
        const latencyMs = Date.now() - startMs;
        recordGeminiCall({
          kind: 'connection_ping',
          context: options?.bypassCache ? 'manual-connection-test' : 'startup-connection-check',
          matchCount: 0,
          outcome: 'success',
          httpStatus: 200,
          errorMessage: null,
          latencyMs,
        });

        const okResult: GeminiConnectionCheck = {
          connected: true,
          configured: true,
          keySource: sourceEnvVar,
          model: GEMINI_MODEL,
          groqConfigured: groqConfig.configured,
          groqModel: groqConfig.model,
          groqQuotaBlocked: Boolean(getActiveGroqQuotaBlock()),
          latencyMs,
          timeoutMs: configuredTimeoutMs,
          errorMessage: null,
          checkedAt: new Date().toISOString(),
          usage: getGeminiUsageSnapshot(),
        };
        cachedGeminiConn = {
          sourceEnvVar,
          keyLength: apiKey.length,
          keyTail,
          expiresAt: Date.now() + 60_000,
          result: okResult,
        };
        return okResult;
      } catch (err) {
        lastErr = err;
        const status = extractHttpStatus(err);
        console.error('[GeminiConnection] Verification attempt failed:', {
          attempt: attemptIdx + 1,
          maxAttempts,
          keySource: sourceEnvVar,
          model: GEMINI_MODEL,
          status,
          errorName: err instanceof Error ? err.name : typeof err,
          rawMessage: err instanceof Error ? err.message : String(err),
        });
        if (!isRetryableError(err) || attemptIdx === maxAttempts - 1) {
          break;
        }
      }
    }

    const wrapped = classifyAndWrapGeminiError(lastErr);
    const status = extractHttpStatus(lastErr);
    const latencyMs = Date.now() - startMs;
    if (isDailyQuota429Error(lastErr)) {
      markDailyQuotaBlocked(wrapped.message);
    }
    recordGeminiCall({
      kind: 'connection_ping',
      context: options?.bypassCache ? 'manual-connection-test' : 'connection-check',
      matchCount: 0,
      outcome: 'failed',
      httpStatus: status,
      errorCode: wrapped.code,
      errorMessage: wrapped.message,
      latencyMs,
    });

    const failResult: GeminiConnectionCheck = {
      connected: false,
      configured: true,
      keySource: sourceEnvVar,
      model: GEMINI_MODEL,
      groqConfigured: groqConfig.configured,
      groqModel: groqConfig.model,
      groqQuotaBlocked: Boolean(getActiveGroqQuotaBlock()),
      latencyMs,
      timeoutMs: configuredTimeoutMs,
      errorCode: wrapped.code,
      errorMessage: wrapped.message,
      checkedAt: new Date().toISOString(),
      usage: getGeminiUsageSnapshot(),
    };
    cachedGeminiConn = {
      sourceEnvVar,
      keyLength: apiKey.length,
      keyTail,
      expiresAt: Date.now() + 10_000,
      result: failResult,
    };
    return failResult;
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
  const status = extractHttpStatus(err);

  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(msg)
  ) {
    return new GeminiAnalystError(
      `مفتاح Gemini API غير صالح أو يفتقد الصلاحيات المطلوبة (${status ?? 'AUTH_ERROR'}). يرجى التحقق من GEMINI_KEY في إعدادات الخادم (Secrets).`,
      'INVALID_API_KEY'
    );
  }

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    const isDailyQuota = /PerDay|GenerateRequestsPerDay|per day limit/i.test(msg);
    return new GeminiAnalystError(
      isDailyQuota
        ? 'تم بلوغ الحد اليومي لطلبات Gemini API (رمز 429). يعرض النظام نتائج محرك Poisson الرياضي حتى تتجدد الحصة أو يُستخدم مفتاح بخطة أعلى.'
        : 'تم تجاوز حد الطلبات المؤقت لـ Gemini API (رمز 429). يرجى إعادة المحاولة بعد لحظات.',
      'RATE_LIMITED'
    );
  }

  if (status === 503 || /UNAVAILABLE|high demand|overloaded/i.test(msg)) {
    return new GeminiAnalystError(
      'خادم نموذج Gemini مزدحم أو غير متاح مؤقتاً (رمز 503). يرجى إعادة المحاولة بعد قليل.',
      'UPSTREAM_ERROR'
    );
  }

  if (status === 500 || status === 502 || status === 504 || /\bINTERNAL\b/i.test(msg)) {
    return new GeminiAnalystError(
      `حدث خطأ داخلي مؤقت في خادم Gemini API (رمز ${status ?? 500}). يرجى إعادة المحاولة.`,
      'UPSTREAM_ERROR'
    );
  }

  if (isAbortOrTimeoutError(err)) {
    return new GeminiAnalystError(
      `انتهت مهلة انتظار استجابة نموذج Gemini (${msg}). يمكنك إعادة المحاولة أو تمديد مهلة الطلب.`,
      'UPSTREAM_ERROR'
    );
  }

  return new GeminiAnalystError(
    `تعذر إتمام التحليل عبر نموذج Gemini (${msg})`,
    'UPSTREAM_ERROR'
  );
}

function isRetryableError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return false;
  }
  // Never retry 429 rate-limit/quota errors on Gemini (hand off to Groq fallback immediately)
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(msg)) {
    return false;
  }
  if (status !== null && status >= 500) {
    return true;
  }
  // A timed-out/aborted Gemini request should hand off to Groq immediately.
  // Retrying the same long request can consume several minutes before fallback,
  // defeating the purpose of the secondary provider.
  if (isAbortOrTimeoutError(err)) {
    return false;
  }
  return /500|502|503|504|UNAVAILABLE|high demand|overloaded|network|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|استجابة فارغة/i.test(
    msg
  );
}

async function callGeminiJsonWithRetry<T>(
  ai: GoogleGenAI,
  params: {
    callKind: GeminiCallKind;
    matchCount?: number;
    systemInstruction: string;
    contents: string;
    responseSchema: Record<string, unknown>;
    contextLabel?: string;
    timeoutMs?: number;
    maxAttempts?: number;
    cacheHitsSaved?: number;
    callTracker?: { count: number };
  }
): Promise<{ data: T; modelUsed: string }> {
  const activeBlock = getActiveDailyQuotaBlock();
  const contextLabel = params.contextLabel ?? 'match-analysis';
  const matchCount = params.matchCount ?? 1;

  if (activeBlock) {
    recordGeminiCall({
      kind: params.callKind,
      context: contextLabel,
      matchCount,
      outcome: 'skipped_daily_quota',
      httpStatus: 429,
      errorCode: 'RATE_LIMITED',
      errorMessage: activeBlock.errorMessage,
      latencyMs: 0,
      cacheHitsSaved: params.cacheHitsSaved,
    });
    throw new GeminiAnalystError(activeBlock.errorMessage, 'RATE_LIMITED');
  }

  const baseTimeoutMs = getGeminiRequestTimeoutMs(params.timeoutMs);
  const attemptsLimit = Math.max(1, params.maxAttempts ?? MAX_GEMINI_RETRY_ATTEMPTS);
  let lastErr: unknown = null;

  for (let attemptIdx = 0; attemptIdx < attemptsLimit; attemptIdx++) {
    const delayMs = RETRY_BACKOFF_DELAYS_MS[attemptIdx] ?? 3500;
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const attemptTimeoutMs = Math.min(
      MAX_EXTENDABLE_GEMINI_TIMEOUT_MS,
      baseTimeoutMs + attemptIdx * 30_000
    );
    const attemptStartMs = Date.now();
    if (params.callTracker) {
      params.callTracker.count += 1;
    }

    try {
      const response = await runWithAbortTimeout(attemptTimeoutMs, (signal) =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: params.contents,
          config: {
            systemInstruction: params.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: params.responseSchema,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal: signal,
          },
        })
      );
      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('استجابة فارغة من نموذج Gemini');
      }
      const parsed = JSON.parse(rawText) as T;
      clearDailyQuotaBlock();
      recordGeminiCall({
        kind: params.callKind,
        context: contextLabel,
        matchCount,
        outcome: 'success',
        httpStatus: 200,
        errorMessage: null,
        latencyMs: Date.now() - attemptStartMs,
        cacheHitsSaved: params.cacheHitsSaved,
      });
      return { data: parsed, modelUsed: GEMINI_MODEL };
    } catch (err) {
      lastErr = err;
      const status = extractHttpStatus(err);
      const isDaily = isDailyQuota429Error(err);
      const retryable = !isDaily && isRetryableError(err);
      console.error('[GeminiAPI] Request attempt failed:', {
        context: contextLabel,
        callKind: params.callKind,
        matchCount,
        attempt: attemptIdx + 1,
        maxAttempts: attemptsLimit,
        model: GEMINI_MODEL,
        status,
        isDailyQuota429: isDaily,
        retryable,
        attemptTimeoutMs,
        errorName: err instanceof Error ? err.name : typeof err,
        rawMessage: err instanceof Error ? err.message : String(err),
      });

      if (!retryable || attemptIdx === attemptsLimit - 1) {
        const wrapped = classifyAndWrapGeminiError(err);
        if (isDaily) {
          markDailyQuotaBlocked(wrapped.message);
        }
        recordGeminiCall({
          kind: params.callKind,
          context: contextLabel,
          matchCount,
          outcome: 'failed',
          httpStatus: status,
          errorCode: wrapped.code,
          errorMessage: wrapped.message,
          latencyMs: Date.now() - attemptStartMs,
          cacheHitsSaved: params.cacheHitsSaved,
        });
        console.error('[GeminiAPI] Request failed permanently:', {
          context: contextLabel,
          model: GEMINI_MODEL,
          finalCode: wrapped.code,
          finalMessage: wrapped.message,
        });
        throw wrapped;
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
    default:
      return marketKey;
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
    seasonOverall: team.seasonOverall,
    seasonGoalScoringAndConcedingNote: team.seasonOverall
      ? `خلال الموسم: لعب ${team.seasonOverall.played} مباراة، سجل ${team.seasonOverall.goalsFor} هدفاً (معدل ${team.seasonOverall.avgGoalsFor} لكل مباراة)، واستقبل ${team.seasonOverall.goalsAgainst} هدفاً (معدل ${team.seasonOverall.avgGoalsAgainst} لكل مباراة).`
      : 'إجمالي أهداف الموسم غير متوفر من المصدر، لا تخمّن الأرقام.',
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

function makeMatchAiCacheKey(input: AnalyzeMatchWithGeminiInput): string {
  return `${input.league.slug}::${input.home.team.id}::${input.away.team.id}::${input.eventId ?? ''}::${input.matchDate?.slice(0, 10) ?? ''}`;
}

function buildMatchRawFactualPayload(input: AnalyzeMatchWithGeminiInput) {
  return {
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
    // The independent analyst receives facts only, never Poisson outputs.

  };
}

function computeStatsSignature(payload: unknown): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function finalizeAiMatchReport(
  input: AnalyzeMatchWithGeminiInput,
  stage1: Stage1GeminiOutput,
  stage2: Stage2GeminiOutput,
  modelUsed: string,
  provider: AiProvider = 'gemini',
  fallbackReason: string | null = null
): AiBettingAnalysisReport {
  const lambdaHome = Number(
    Math.max(
      0.25,
      Math.min(4.2, Number(stage1.estimatedLambdaHome) || input.leagueAvgHomeGoals)
    ).toFixed(2)
  );
  const lambdaAway = Number(
    Math.max(
      0.25,
      Math.min(4.2, Number(stage1.estimatedLambdaAway) || input.leagueAvgAwayGoals)
    ).toFixed(2)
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

  // Independent mathematical Poisson matrix computed from lambdas (Poisson engine untouched)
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

  if (!sufficientData || dataConfidenceScore < 45) {
    normalizedSelected = 'none';
  } else if (normalizedSelected === 'home_win' && markets.awayWinProb > markets.homeWinProb) {
    normalizedSelected = 'none';
  } else if (normalizedSelected === 'away_win' && markets.homeWinProb > markets.awayWinProb) {
    normalizedSelected = 'none';
  }

  const probMap: Partial<Record<BettingSlipMarketKey, number>> = {
    home_win: markets.homeWinProb,
    away_win: markets.awayWinProb,
    over_25: markets.over25Prob,
    btts_yes: markets.bttsYesProb,
  };

  const selectedCandidateKey: BettingSlipMarketKey | null =
    normalizedSelected !== 'none' ? (normalizedSelected as BettingSlipMarketKey) : null;
  const candidateProbPct = selectedCandidateKey ? (probMap[selectedCandidateKey] ?? null) : null;

  if (selectedCandidateKey && candidateProbPct !== null && candidateProbPct < 45) {
    normalizedSelected = 'none';
  }

  const finalHasRec = normalizedSelected !== 'none';
  const finalMarketKey: BettingSlipMarketKey | null = finalHasRec
    ? (normalizedSelected as BettingSlipMarketKey)
    : null;
  const finalProbPct = finalMarketKey ? (probMap[finalMarketKey] ?? null) : null;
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

  return {
    provider,
    modelName: modelUsed || (provider === 'groq' ? DEFAULT_GROQ_MODEL : GEMINI_MODEL),
    fallbackReason: provider !== 'gemini' ? fallbackReason : null,
    generatedAt: new Date().toISOString(),
    stage1RawAnalysis: {
      homeAttackEvaluation: stage1.homeAttackEvaluation || '',
      homeDefenseEvaluation: stage1.homeDefenseEvaluation || '',
      awayAttackEvaluation: stage1.awayAttackEvaluation || '',
      awayDefenseEvaluation: stage1.awayDefenseEvaluation || '',
      formAndOpponentQualityAnalysis: stage1.formAndOpponentQualityAnalysis || '',
      scoringAndConcedingPatterns: stage1.scoringAndConcedingPatterns || '',
      absenceImpactAssessment: stage1.absenceImpactAssessment || '',
      misleadingResultsAndGaps: stage1.misleadingResultsAndGaps || '',
      teamComparison: {
        strongerAttackAr: stage1.strongerAttackComparisonAr || '',
        strongerDefenseAr: stage1.strongerDefenseComparisonAr || '',
        venuePerformanceEdgeAr: stage1.venuePerformanceComparisonAr || '',
        opponentStrengthComparisonAr: stage1.opponentStrengthComparisonAr || '',
        moreLikelyWinnerAr: stage1.moreLikelyWinnerComparisonAr || '',
        expectedGoalsOutlookAr: stage1.expectedGoalsOutlookAr || '',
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
      detailedReasoningAr: stage2.detailedReasoningAr || stage2.shortExplanationAr || '',
      noBetReasonAr: finalHasRec
        ? null
        : stage2.noBetReasonAr ||
          'لم تتوفر أفضلية إحصائية أو بيانات كافية لإصدار ترشيح موثوق.',
      evaluatedThreeMarkets,
    },
  };
}

class OrchestratedAiFailure extends Error {
  public readonly geminiError: GeminiAnalystError;
  public readonly groqError: GroqAnalystError;
  public readonly geminiCalls: number;
  public readonly groqCalls: number;
  public readonly cloudflareCalls: number;
  public readonly openrouterCalls: number;
  public readonly fallbackReason: string;
  public readonly skippedGeminiQuota: boolean;
  public readonly skippedGroqQuota: boolean;

  constructor(params: {
    message: string;
    geminiError: GeminiAnalystError;
    groqError: GroqAnalystError;
    geminiCalls: number;
    groqCalls: number;
    cloudflareCalls: number;
    openrouterCalls: number;
    fallbackReason: string;
    skippedGeminiQuota: boolean;
    skippedGroqQuota: boolean;
  }) {
    super(params.message);
    this.name = 'OrchestratedAiFailure';
    this.geminiError = params.geminiError;
    this.groqError = params.groqError;
    this.geminiCalls = params.geminiCalls;
    this.groqCalls = params.groqCalls;
    this.cloudflareCalls = params.cloudflareCalls;
    this.openrouterCalls = params.openrouterCalls;
    this.fallbackReason = params.fallbackReason;
    this.skippedGeminiQuota = params.skippedGeminiQuota;
    this.skippedGroqQuota = params.skippedGroqQuota;
  }
}

function buildFallbackReasonMessage(err: GeminiAnalystError): string {
  switch (err.code) {
    case 'MISSING_API_KEY':
      return 'مفتاح Gemini API غير مضبوط في Secrets — تم التحويل تلقائياً إلى محرك Groq الاحتياطي';
    case 'INVALID_API_KEY':
      return 'مفتاح Gemini API غير صالح — تم التحويل تلقائياً إلى محرك Groq الاحتياطي';
    case 'RATE_LIMITED':
      return 'تجاوز حد استخدام Gemini (429) — تم التحويل تلقائياً إلى محرك Groq الاحتياطي';
    default:
      return `تعذر إتمام الطلب عبر Gemini (${err.message}) — تم التحويل تلقائياً إلى محرك Groq الاحتياطي`;
  }
}

async function callPrimaryGeminiOrFallbackGroq<T>(params: {
  callKind: GeminiCallKind;
  matchCount: number;
  contextLabel: string;
  systemInstruction: string;
  schemaContractInstruction: string;
  contents: string;
  responseSchema: Record<string, unknown>;
  timeoutMs?: number;
  maxAttempts?: number;
  cacheHitsSaved?: number;
  clientOverride?: GoogleGenAI;
  groqFetchOverride?: typeof fetch;
  cloudflareFetchOverride?: typeof fetch;
  openrouterFetchOverride?: typeof fetch;
  validateResult?: (data: T) => void;
}): Promise<{
  data: T;
  provider: AiProvider;
  modelUsed: string;
  geminiCalls: number;
  groqCalls: number;
  cloudflareCalls: number;
  openrouterCalls: number;
  fallbackOccurred: boolean;
  fallbackReason: string | null;
}> {
  if (Date.now() < allAiProvidersBlockedUntilMs && !params.clientOverride) {
    const message = 'جميع محركات الذكاء الاصطناعي وصلت إلى حد الاستخدام. تم إيقاف سلسلة التحويل مؤقتاً والاعتماد على Poisson فقط لتجنب طلبات API إضافية.';
    const geminiError = new GeminiAnalystError(message, 'RATE_LIMITED');
    const groqError = new GroqAnalystError(message, 'RATE_LIMITED', 429, true);
    throw new OrchestratedAiFailure({
      message,
      geminiError,
      groqError,
      geminiCalls: 0,
      groqCalls: 0,
      cloudflareCalls: 0,
      openrouterCalls: 0,
      fallbackReason: message,
      skippedGeminiQuota: true,
      skippedGroqQuota: true,
    });
  }

  const geminiTracker = { count: 0 };
  let geminiErr: GeminiAnalystError | null = null;
  let skippedGeminiQuota = false;

  const { apiKey: geminiKey } = resolveGeminiApiKey();
  const geminiBlocked = !params.clientOverride ? getActiveDailyQuotaBlock() : null;

  if (!params.clientOverride && !geminiKey) {
    geminiErr = new GeminiAnalystError(
      'مفتاح Gemini API غير مضبوط في إعدادات الخادم (Secrets: GEMINI_KEY).',
      'MISSING_API_KEY'
    );
  } else if (geminiBlocked) {
    skippedGeminiQuota = true;
    recordGeminiCall({
      provider: 'gemini',
      kind: params.callKind,
      context: params.contextLabel,
      matchCount: params.matchCount,
      outcome: 'skipped_daily_quota',
      httpStatus: 429,
      errorCode: 'RATE_LIMITED',
      errorMessage: geminiBlocked.errorMessage,
      latencyMs: 0,
      cacheHitsSaved: params.cacheHitsSaved,
    });
    geminiErr = new GeminiAnalystError(geminiBlocked.errorMessage, 'RATE_LIMITED');
  } else {
    try {
      const ai = params.clientOverride ?? getGeminiClient();
      const { data, modelUsed } = await callGeminiJsonWithRetry<T>(ai, {
        callKind: params.callKind,
        matchCount: params.matchCount,
        systemInstruction: params.systemInstruction,
        contents: params.contents,
        responseSchema: params.responseSchema,
        contextLabel: params.contextLabel,
        timeoutMs: params.timeoutMs,
        maxAttempts: params.maxAttempts,
        cacheHitsSaved: params.cacheHitsSaved,
        callTracker: geminiTracker,
      });
      params.validateResult?.(data);
      return {
        data,
        provider: 'gemini',
        modelUsed,
        geminiCalls: geminiTracker.count,
        groqCalls: 0,
        cloudflareCalls: 0,
        openrouterCalls: 0,
        fallbackOccurred: false,
        fallbackReason: null,
      };
    } catch (err) {
      geminiErr = classifyAndWrapGeminiError(err);
    }
  }

  const fallbackReason = buildFallbackReasonMessage(geminiErr);
  console.warn('[AI Fallback] Switching from Gemini to Groq:', {
    context: params.contextLabel,
    callKind: params.callKind,
    geminiErrorCode: geminiErr.code,
    fallbackReason,
  });

  let groqCalls = 0;
  let cloudflareCalls = 0;
  let openrouterCalls = 0;
  let skippedGroqQuota = false;

  try {
    const { data, modelUsed } = await callGroqJson<T>({
      callKind: params.callKind,
      matchCount: params.matchCount,
      contextLabel: params.contextLabel,
      systemInstruction: params.systemInstruction,
      schemaContractInstruction: params.schemaContractInstruction,
      contents: params.contents,
      timeoutMs: params.timeoutMs,
      fetchOverride: params.groqFetchOverride,
      onTelemetry: (telemetry) => {
        if (telemetry.outcome === 'skipped_daily_quota') {
          skippedGroqQuota = true;
        } else if (telemetry.errorCode !== 'MISSING_API_KEY') {
          groqCalls += 1;
        }
        recordGeminiCall({
          provider: 'groq',
          model: telemetry.model,
          kind: params.callKind,
          context: params.contextLabel,
          matchCount: params.matchCount,
          outcome: telemetry.outcome,
          httpStatus: telemetry.httpStatus,
          errorCode: telemetry.errorCode,
          errorMessage: telemetry.errorMessage,
          fallbackReason,
          latencyMs: telemetry.latencyMs,
          cacheHitsSaved: params.cacheHitsSaved,
        });
      },
    });
    params.validateResult?.(data);
    return {
      data,
      provider: 'groq',
      modelUsed,
      geminiCalls: geminiTracker.count,
      groqCalls,
      cloudflareCalls: 0,
      openrouterCalls: 0,
      fallbackOccurred: true,
      fallbackReason,
    };
  } catch (groqRawErr) {
    const groqErr =
      groqRawErr instanceof GroqAnalystError
        ? groqRawErr
        : new GroqAnalystError(
            groqRawErr instanceof Error ? groqRawErr.message : String(groqRawErr),
            'UPSTREAM_ERROR'
          );
    const cloudflareFallbackReason = `${fallbackReason}. تعذر Groq (${groqErr.message}) — يتم التحويل إلى Cloudflare Workers AI`;
    console.warn('[AI Fallback] Switching from Groq to Cloudflare Workers AI:', {
      context: params.contextLabel,
      callKind: params.callKind,
      groqErrorCode: groqErr.code,
    });

    try {
      const activecloudflareBlock = getActiveCloudflareQuotaBlock();
      if (activecloudflareBlock) {
        recordGeminiCall({
          provider: 'cloudflare',
          kind: params.callKind,
          context: params.contextLabel,
          matchCount: params.matchCount,
          outcome: 'skipped_daily_quota',
          httpStatus: 429,
          errorCode: 'RATE_LIMITED',
          errorMessage: activecloudflareBlock.errorMessage,
          fallbackReason: cloudflareFallbackReason,
          latencyMs: 0,
          cacheHitsSaved: params.cacheHitsSaved,
        });
        throw new GroqAnalystError(activecloudflareBlock.errorMessage, 'RATE_LIMITED', 429, true);
      }
      const { data, modelUsed } = await callCloudflareJson<T>({
        callKind: params.callKind,
        matchCount: params.matchCount,
        contextLabel: params.contextLabel,
        systemInstruction: params.systemInstruction,
        schemaContractInstruction: params.schemaContractInstruction,
        contents: params.contents,
        timeoutMs: params.timeoutMs,
        fetchOverride: params.cloudflareFetchOverride,
        onTelemetry: (telemetry) => {
          if (telemetry.errorCode !== 'MISSING_API_KEY' && telemetry.outcome !== 'skipped_daily_quota') cloudflareCalls += 1;
          if (telemetry.httpStatus === 429) markCloudflareQuotaBlocked(telemetry.errorMessage || 'تم بلوغ حد cloudflare؛ تم إيقاف المحاولات لباقي اليوم لتجنب استهلاك الطلبات.');
          recordGeminiCall({
            provider: 'cloudflare',
            model: telemetry.model,
            kind: params.callKind,
            context: params.contextLabel,
            matchCount: params.matchCount,
            outcome: telemetry.outcome,
            httpStatus: telemetry.httpStatus,
            errorCode: telemetry.errorCode,
            errorMessage: telemetry.errorMessage,
            fallbackReason: cloudflareFallbackReason,
            latencyMs: telemetry.latencyMs,
            cacheHitsSaved: params.cacheHitsSaved,
          });
        },
      });
      params.validateResult?.(data);
      return {
        data,
        provider: 'cloudflare',
        modelUsed,
        geminiCalls: geminiTracker.count,
        groqCalls,
        cloudflareCalls,
        openrouterCalls: 0,
        fallbackOccurred: true,
        fallbackReason: cloudflareFallbackReason,
      };
    } catch (cloudflareRawErr) {
      const cloudflareErr =
        cloudflareRawErr instanceof GroqAnalystError
          ? cloudflareRawErr
          : new GroqAnalystError(
              cloudflareRawErr instanceof Error ? cloudflareRawErr.message : String(cloudflareRawErr),
              'UPSTREAM_ERROR'
            );
      const openrouterFallbackReason = `${cloudflareFallbackReason}. تعذر Cloudflare (${cloudflareErr.message})، يتم التحويل إلى OpenRouter Free.`;
      console.warn('[AI Fallback] Switching from Cloudflare to OpenRouter Free:', { context: params.contextLabel, callKind: params.callKind });
      try {
        const { data, modelUsed } = await callOpenRouterJson<T>({
          callKind: params.callKind,
          matchCount: params.matchCount,
          contextLabel: params.contextLabel,
          systemInstruction: params.systemInstruction,
          schemaContractInstruction: params.schemaContractInstruction,
          contents: params.contents,
          timeoutMs: params.timeoutMs,
          fetchOverride: params.openrouterFetchOverride,
          onTelemetry: (telemetry) => {
            if (telemetry.outcome !== 'skipped_daily_quota' && telemetry.errorCode !== 'MISSING_API_KEY') openrouterCalls += 1;
            recordGeminiCall({
              provider: 'openrouter', model: telemetry.model, kind: params.callKind,
              context: params.contextLabel, matchCount: params.matchCount,
              outcome: telemetry.outcome, httpStatus: telemetry.httpStatus,
              errorCode: telemetry.errorCode === 'MISSING_API_KEY' ? 'MISSING_API_KEY' : telemetry.errorCode === 'INVALID_API_KEY' ? 'INVALID_API_KEY' : telemetry.errorCode === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
              errorMessage: telemetry.errorMessage, fallbackReason: openrouterFallbackReason,
              latencyMs: telemetry.latencyMs, cacheHitsSaved: params.cacheHitsSaved,
            });
          },
        });
        params.validateResult?.(data);
        return {
          data,
          provider: 'openrouter',
          modelUsed,
          geminiCalls: geminiTracker.count,
          groqCalls,
          cloudflareCalls,
          openrouterCalls,
          fallbackOccurred: true,
          fallbackReason: openrouterFallbackReason,
        };
      } catch (openrouterRawErr) {
        const openrouterErr = openrouterRawErr instanceof OpenRouterAnalystError
          ? openrouterRawErr
          : new OpenRouterAnalystError(openrouterRawErr instanceof Error ? openrouterRawErr.message : String(openrouterRawErr), 'UPSTREAM_ERROR');
        if (
          openrouterErr.code === 'RATE_LIMITED' &&
          groqErr.code === 'RATE_LIMITED' &&
          cloudflareErr.code === 'RATE_LIMITED'
        ) {
          allAiProvidersBlockedUntilMs = Date.now() + ALL_AI_PROVIDERS_COOLDOWN_MS;
        }
        const combinedMsg = `${openrouterFallbackReason}. كما تعذر OpenRouter Free: ${openrouterErr.message} يعرض النظام نتائج محرك Poisson الرياضي فقط.`;
        throw new OrchestratedAiFailure({
          message: combinedMsg, geminiError: geminiErr, groqError: cloudflareErr,
          geminiCalls: geminiTracker.count, groqCalls, cloudflareCalls, openrouterCalls,
          fallbackReason: openrouterFallbackReason, skippedGeminiQuota, skippedGroqQuota,
        });
      }
    }
  }
}

const STAGE1_SCHEMA_CONTRACT_AR = `أعد كائن JSON يحتوي على جميع المفاتيح التالية بدقة:
{
  "homeAttackEvaluation": string,
  "homeDefenseEvaluation": string,
  "awayAttackEvaluation": string,
  "awayDefenseEvaluation": string,
  "formAndOpponentQualityAnalysis": string,
  "scoringAndConcedingPatterns": string,
  "absenceImpactAssessment": string,
  "misleadingResultsAndGaps": string,
  "strongerAttackComparisonAr": string,
  "strongerDefenseComparisonAr": string,
  "venuePerformanceComparisonAr": string,
  "opponentStrengthComparisonAr": string,
  "moreLikelyWinnerComparisonAr": string,
  "expectedGoalsOutlookAr": string,
  "estimatedLambdaHome": number (0.25..4.20),
  "estimatedLambdaAway": number (0.25..4.20),
  "dataConfidenceScore": integer (0..100),
  "dataConfidenceLabel": "عالية" | "متوسطة" | "محدودة",
  "sufficientData": boolean
}`;

const STAGE2_SCHEMA_CONTRACT_AR = `أعد كائن JSON يحتوي على جميع المفاتيح التالية بدقة:
{
  "selectedMarket": "home_win" | "away_win" | "over_25" | "btts_yes" | "none",
  "shortExplanationAr": string,
  "detailedReasoningAr": string,
  "noBetReasonAr": string,
  "homeOrAwayWinNoteAr": string,
  "over25NoteAr": string,
  "bttsYesNoteAr": string
}`;

const BATCH_SLIP_SCHEMA_CONTRACT_AR = `أعد كائن JSON بالصيغة التالية بالضبط:
{
  "matches": [
    {
      "eventId": string (نفس المعرف الدقيق الوارد في المدخلات),
      "last5FormAndOpponentAnalysisAr": string,
      "attackAndDefenseStrengthAr": string,
      "homeAwayPerformanceAr": string,
      "absencesImpactAr": string,
      "estimatedLambdaHome": number (0.25..4.20),
      "estimatedLambdaAway": number (0.25..4.20),
      "dataConfidenceScore": integer (0..100),
      "dataConfidenceLabel": "عالية" | "متوسطة" | "محدودة",
      "sufficientData": boolean,
      "selectedMarket": "home_win" | "away_win" | "over_25" | "btts_yes" | "none",
      "shortExplanationAr": string,
      "detailedReasoningAr": string,
      "noBetReasonAr": string,
      "homeOrAwayWinNoteAr": string,
      "over25NoteAr": string,
      "bttsYesNoteAr": string
    }
  ]
}`;

const HT_FT_SCHEMA_CONTRACT_AR = `أعد كائن JSON يحتوي على جميع المفاتيح التالية بدقة:
{
  "teamStrengthEvaluationAr": string,
  "firstHalfTempoAnalysisAr": string,
  "secondHalfDynamicsAnalysisAr": string,
  "homeHalfProfileAr": string,
  "awayHalfProfileAr": string,
  "combinationsAnalysisAr": string,
  "absenceAndCongestionNoteAr": string,
  "dataGapsAr": string,
  "dataConfidenceScore": integer (0..100),
  "dataConfidenceLabel": "عالية" | "متوسطة" | "محدودة",
  "sufficientData": boolean,
  "strongestCode": "1/1" | "1/X" | "1/2" | "X/1" | "X/X" | "X/2" | "2/1" | "2/X" | "2/2" | "none",
  "shortSummaryAr": string,
  "reasoningAr": string,
  "noPickReasonAr": string
}`;

export async function analyzeMatchWithGeminiAI(
  input: AnalyzeMatchWithGeminiInput,
  options?: { clientOverride?: GoogleGenAI; groqFetchOverride?: typeof fetch; cloudflareFetchOverride?: typeof fetch; openrouterFetchOverride?: typeof fetch }
): Promise<AiBettingAnalysisReport> {
  const cacheKey = makeMatchAiCacheKey(input);
  const rawFactualPayload = buildMatchRawFactualPayload(input);
  const statsSignature = computeStatsSignature(rawFactualPayload);

  const cached = aiAnalysisCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.statsSignature === statsSignature) {
    cacheHitsSavedCounter += 1;
    return cached.report;
  }

  const inFlightKey = `${cacheKey}::${statsSignature}`;
  const existing = aiInFlight.get(inFlightKey);
  if (existing) {
    return existing;
  }

  const job = (async (): Promise<AiBettingAnalysisReport> => {
    const stage1SystemInstruction = `أنت محلل كرة قدم إحصائي محترف ومستقل.
القواعد الصارمة:
1. ستتلقى بيانات إحصائية خام وحقيقية فقط (نتائج آخر 5 إلى 10 مباريات، أهداف مسجلة ومستقبلة، أداء الأرض والخارج، قوة الخصوم عبر النقاط والترتيب، xG/xGA إن توفرت أو null إن لم تتوفر، الغيابات المؤكدة، أيام الراحة والضغط، والمواجهات المباشرة)، دون أي مرجع إلى نتائج أو احتمالات محرك Poisson.
2. لا تفترض أو تخترع أي إحصائيات أو إصابات أو أخبار غير موجودة في JSON. إذا كانت قيمة null أو ناقصة، اعتبرها معلومة غير متاحة (لا تساوي صفراً) واذكرها بوضوح ضمن الفجوات.
3. قم بتقييم: القوة الهجومية والدفاعية لكل فريق، الفورمة مع وزن جودة الخصوم، فصل الأداء داخل وخارج الديار، أنماط التسجيل والاستقبال، أثر الغيابات المؤكدة فقط، وأي نتائج خادعة (مثل فوز كبير على خصم ضعيف أو نتائج شاذة).
4. قدّر الأهداف المتوقعة للمضيف (estimatedLambdaHome) وللضيف (estimatedLambdaAway) بدقة وموضوعية استناداً للمعطيات الواقعية ومتوسط أهداف المسابقة فقط، دون الاستعانة بمخرجات أي محرك آخر.
5. قيّم جودة البيانات المتاحة عبر dataConfidenceScore (0..100) وdataConfidenceLabel ('عالية' أو 'متوسطة' أو 'محدودة') بشكل منفصل تماماً عن احتمال الفوز، واجعل sufficientData = false إذا كانت البيانات ناقصة بشكل يمنع التقدير الموثوق (مثل أقل من 4 مباريات مكتملة لأحد الفريقين).
6. أعد JSON مطابقاً تماماً للمخطط المطلوب وباللغة العربية الواضحة.`;

    let stage1Res: {
      data: Stage1GeminiOutput;
      provider: AiProvider;
      modelUsed: string;
      fallbackOccurred: boolean;
      fallbackReason: string | null;
    };
    try {
      stage1Res = await callPrimaryGeminiOrFallbackGroq<Stage1GeminiOutput>({
        callKind: 'single_stage1',
        matchCount: 1,
        systemInstruction: stage1SystemInstruction,
        schemaContractInstruction: STAGE1_SCHEMA_CONTRACT_AR,
        contents: `حلل البيانات التاريخية الخام التالية للمباراة وأنتج التقييم الكروي وتقديرات الأهداف المتوقعة:\n${JSON.stringify(rawFactualPayload)}`,
        responseSchema: STAGE1_SCHEMA,
        contextLabel: `stage1:${input.home.team.nameEn}-vs-${input.away.team.nameEn}`,
        clientOverride: options?.clientOverride,
        groqFetchOverride: options?.groqFetchOverride,
        cloudflareFetchOverride: options?.cloudflareFetchOverride,
        openrouterFetchOverride: options?.openrouterFetchOverride,
      });
    } catch (err) {
      if (err instanceof OrchestratedAiFailure) {
        throw new GeminiAnalystError(err.message, err.geminiError.code);
      }
      throw classifyAndWrapGeminiError(err);
    }

    const stage1 = stage1Res.data;
    const previewLambdaHome = Number(
      Math.max(0.25, Math.min(4.2, Number(stage1.estimatedLambdaHome) || input.leagueAvgHomeGoals)).toFixed(2)
    );
    const previewLambdaAway = Number(
      Math.max(0.25, Math.min(4.2, Number(stage1.estimatedLambdaAway) || input.leagueAvgAwayGoals)).toFixed(2)
    );
    const previewConfidence = Math.max(
      0,
      Math.min(100, Math.round(Number(stage1.dataConfidenceScore) || 50))
    );
    const previewLabel = normalizeConfidenceLabel(stage1.dataConfidenceLabel || '', previewConfidence);
    const minCompletedMatches = Math.min(
      input.home.last5Matches.length,
      input.away.last5Matches.length
    );
    const previewSufficient = Boolean(stage1.sufficientData) && minCompletedMatches >= 3;
    const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(
      previewLambdaHome,
      previewLambdaAway,
      14
    );
    const bestWinnerKey: 'home_win' | 'away_win' =
      markets.homeWinProb >= markets.awayWinProb ? 'home_win' : 'away_win';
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
        sufficientData: previewSufficient,
        dataConfidenceScore: previewConfidence,
        dataConfidenceLabel: previewLabel,
      },
      poissonCalculationsFromAiLambdas: {
        lambdaHome: previewLambdaHome,
        lambdaAway: previewLambdaAway,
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
مهمتك في المرحلة الثانية: مقارنة الأسواق الثلاثة المسموحة فقط استناداً إلى تقييمك في المرحلة الأولى وإلى المصفوفة الرياضية المحسوبة حصراً من تقديرات الأهداف الخاصة بك، وليست مخرجات محرك Poisson الخارجي:
1. فوز المضيف (home_win) أو فوز الضيف (away_win) — مع استبعاد التعادل دائماً.
2. أكثر من 2.5 هدف (over_25).
3. كلا الفريقين يسجل (btts_yes).

القواعد الحاسمة:
- قارن الأسواق الثلاثة بعدالة تامة دون تفضيل افتراضي لسوق أكثر من 2.5 هدف. تذكّر أن الأرقام الرياضية المرفقة مشتقة من تقديراتك أنت وليست من محرك Poisson المستقل.
- لا تختر home_win إذا كان فوز الضيف أعلى احتمالاً، ولا تختر away_win إذا كان فوز المضيف أعلى احتمالاً.
- لا تفرض أي رهان: إذا كانت sufficientData = false أو dataConfidenceScore < 45 أو لم يبلغ أي سوق من الثلاثة مستوى دعم معقول ومستقر (مثلاً كل الاحتمالات دون 52% مع تعارض واضح أو بيانات هزيلة)، أعد selectedMarket = "none" واشرح السبب بوضوح في noBetReasonAr وshortExplanationAr.
- اكتب shortExplanationAr بشكل موجز جداً وواضح بالعربية (جملة إلى جملتين) يذكر السبب الكروي الفعلي لاختيار السوق (أو سبب عدم وجود رهان).
- في homeOrAwayWinNoteAr وover25NoteAr وbttsYesNoteAr قيّم كل سوق من الأسواق الثلاثة بموضوعية اعتماداً على الأرقام.
- لا تذكر كوط مراهنات إطلاقاً.`;

    let stage2Res: {
      data: Stage2GeminiOutput;
      provider: AiProvider;
      modelUsed: string;
      fallbackOccurred: boolean;
      fallbackReason: string | null;
    };
    try {
      stage2Res = await callPrimaryGeminiOrFallbackGroq<Stage2GeminiOutput>({
        callKind: 'single_stage2',
        matchCount: 1,
        systemInstruction: stage2SystemInstruction,
        schemaContractInstruction: STAGE2_SCHEMA_CONTRACT_AR,
        contents: `قارن الأسواق الثلاثة المسموحة واتخذ القرار النهائي للمباراة التالية:\n${JSON.stringify(stage2InputPayload)}`,
        responseSchema: STAGE2_SCHEMA,
        contextLabel: `stage2:${input.home.team.nameEn}-vs-${input.away.team.nameEn}`,
        clientOverride: options?.clientOverride,
        groqFetchOverride: options?.groqFetchOverride,
        cloudflareFetchOverride: options?.cloudflareFetchOverride,
        openrouterFetchOverride: options?.openrouterFetchOverride,
      });
    } catch (err) {
      if (err instanceof OrchestratedAiFailure) {
        throw new GeminiAnalystError(err.message, err.geminiError.code);
      }
      throw classifyAndWrapGeminiError(err);
    }

    const finalProvider: AiProvider =
      stage2Res.provider !== 'gemini' ? stage2Res.provider : stage1Res.provider;
    const finalModelUsed =
      stage2Res.provider !== 'gemini' ? stage2Res.modelUsed : stage1Res.modelUsed || stage2Res.modelUsed || GEMINI_MODEL;
    const finalFallbackReason = stage2Res.fallbackReason || stage1Res.fallbackReason || null;

    const report = finalizeAiMatchReport(
      input,
      stage1,
      stage2Res.data,
      finalModelUsed,
      finalProvider,
      finalFallbackReason
    );

    aiAnalysisCache.set(cacheKey, {
      expiresAt: Date.now() + AI_CACHE_TTL_MS,
      statsSignature,
      report,
    });
    return report;
  })();

  aiInFlight.set(inFlightKey, job);
  try {
    return await job;
  } finally {
    aiInFlight.delete(inFlightKey);
  }
}


export interface AiFinalSynthesisReport {
  provider: AiProvider;
  modelName: string;
  fallbackReason: string | null;
  generatedAt: string;
  analysisAr: string;
  comparisonAr: string;
  decisionReasonAr: string;
  dataConfidenceScore: number;
  dataConfidenceLabel: 'عالية' | 'متوسطة' | 'محدودة';
  sufficientData: boolean;
  poisson: PoissonPrediction;
}

/** Third AI layer: compares the two completed independent analyses without overwriting either. */
export async function analyzeFinalAiSynthesis(
  input: AnalyzeMatchWithGeminiInput,
  poisson: PoissonPrediction,
  independentAi: AiBettingAnalysisReport,
  options?: { clientOverride?: GoogleGenAI; groqFetchOverride?: typeof fetch; cloudflareFetchOverride?: typeof fetch; openrouterFetchOverride?: typeof fetch }
): Promise<AiFinalSynthesisReport> {
  const rawFacts = buildMatchRawFactualPayload({ ...input, baselinePoisson: undefined });
  const payload = {
    matchFacts: rawFacts,
    independentPoissonAnalysis: {
      lambdaHome: poisson.lambdaHome, lambdaAway: poisson.lambdaAway,
      homeWinProb: poisson.homeWinProb, drawProb: poisson.drawProb, awayWinProb: poisson.awayWinProb,
      over15Prob: poisson.over15Prob, over25Prob: poisson.over25Prob, under35Prob: poisson.under35Prob,
      bttsYesProb: poisson.bttsYesProb, correctScores: poisson.topCorrectScores,
    },
    independentAiAnalysis: {
      footballEvaluation: independentAi.stage1RawAnalysis,
      aiEstimatedGoals: { lambdaHome: independentAi.aiPoisson.lambdaHome, lambdaAway: independentAi.aiPoisson.lambdaAway },
      aiMarkets: {
        homeWin: independentAi.aiPoisson.homeWinProb, draw: independentAi.aiPoisson.drawProb,
        awayWin: independentAi.aiPoisson.awayWinProb, over25: independentAi.aiPoisson.over25Prob,
        bttsYes: independentAi.aiPoisson.bttsYesProb,
      },
      correctScores: independentAi.aiPoisson.topCorrectScores,
      independentReasoning: independentAi.stage2Decision,
    },
  };
  interface SynthesisOutput {
    analysisAr: string; comparisonAr: string; decisionReasonAr: string;
    estimatedLambdaHome: number; estimatedLambdaAway: number;
    dataConfidenceScore: number; dataConfidenceLabel: string; sufficientData: boolean;
  }
  const schema = {
    type: Type.OBJECT,
    properties: {
      analysisAr: { type: Type.STRING, description: 'التحليل النهائي بعد مراجعة البيانات والتحليلين.' },
      comparisonAr: { type: Type.STRING, description: 'نقاط الاتفاق والاختلاف بين التحليلين.' },
      decisionReasonAr: { type: Type.STRING, description: 'سبب الاستنتاج وحدود البيانات ومواطن الشك.' },
      estimatedLambdaHome: { type: Type.NUMBER, description: 'الأهداف المتوقعة للمضيف بين 0.25 و4.2.' },
      estimatedLambdaAway: { type: Type.NUMBER, description: 'الأهداف المتوقعة للضيف بين 0.25 و4.2.' },
      dataConfidenceScore: { type: Type.INTEGER, description: 'جودة البيانات من 0 إلى 100 وليست احتمال الفوز.' },
      dataConfidenceLabel: { type: Type.STRING, description: 'عالية أو متوسطة أو محدودة.' },
      sufficientData: { type: Type.BOOLEAN, description: 'هل البيانات كافية؟' },
    },
    required: ['analysisAr','comparisonAr','decisionReasonAr','estimatedLambdaHome','estimatedLambdaAway','dataConfidenceScore','dataConfidenceLabel','sufficientData'],
  };
  const systemInstruction = 'أنت الطبقة الثالثة: مراجع ومركّب ذكي. أمامك بيانات المباراة الخام وتحليلان مكتملان ومستقلان: Poisson الرياضي وAI المستقل. قارن بينهما ولا تنسخ أياً منهما تلقائياً. يمكنك ترجيح أحدهما أو استنتاج تقدير مختلف إذا دعمت البيانات ذلك. لا ترفع الثقة لمجرد الاتفاق، ولا تخترع معلومات أو نسباً. اشرح الاختلاف والاتفاق ونواقص البيانات. قدّر أهداف الفريقين النهائية بموضوعية. درجة جودة البيانات منفصلة عن احتمال النتيجة. لا تستخدم الكوط.';
  const result = await callPrimaryGeminiOrFallbackGroq<SynthesisOutput>({
    callKind: 'single_stage2', matchCount: 1,
    contextLabel: `final-synthesis:${input.home.team.nameEn}-vs-${input.away.team.nameEn}`,
    systemInstruction,
    schemaContractInstruction: 'أعد JSON صالحاً مطابقاً للمخطط. جميع التقديرات تستند إلى المدخلات فقط.',
    contents: `أنتج التحليل الثالث النهائي بعد المقارنة، ولا تلغِ التحليلين السابقين:\n${JSON.stringify(payload)}`,
    responseSchema: schema,
    clientOverride: options?.clientOverride,
    groqFetchOverride: options?.groqFetchOverride,
    cloudflareFetchOverride: options?.cloudflareFetchOverride,
    openrouterFetchOverride: options?.openrouterFetchOverride,
  });
  const lambdaHome = Number(Math.max(0.25, Math.min(4.2, Number(result.data.estimatedLambdaHome) || input.leagueAvgHomeGoals)).toFixed(2));
  const lambdaAway = Number(Math.max(0.25, Math.min(4.2, Number(result.data.estimatedLambdaAway) || input.leagueAvgAwayGoals)).toFixed(2));
  const { markets, topCorrectScores } = buildUnifiedPoissonMatrix(lambdaHome, lambdaAway, 14);
  const confidence = Math.max(0, Math.min(100, Math.round(Number(result.data.dataConfidenceScore) || 0)));
  return {
    provider: result.provider, modelName: result.modelUsed, fallbackReason: result.fallbackReason,
    generatedAt: new Date().toISOString(),
    analysisAr: result.data.analysisAr, comparisonAr: result.data.comparisonAr,
    decisionReasonAr: result.data.decisionReasonAr, dataConfidenceScore: confidence,
    dataConfidenceLabel: normalizeConfidenceLabel(result.data.dataConfidenceLabel || '', confidence),
    sufficientData: Boolean(result.data.sufficientData) && Math.min(input.home.last5Matches.length, input.away.last5Matches.length) >= 3,
    poisson: {
      lambdaHome, lambdaAway, homeWinProb: markets.homeWinProb, drawProb: markets.drawProb,
      awayWinProb: markets.awayWinProb, over15Prob: markets.over15Prob, over25Prob: markets.over25Prob,
      under35Prob: markets.under35Prob, bttsYesProb: markets.bttsYesProb, bttsNoProb: markets.bttsNoProb,
      topCorrectScores, leagueAvgHomeGoals: Number(input.leagueAvgHomeGoals.toFixed(2)),
      leagueAvgAwayGoals: Number(input.leagueAvgAwayGoals.toFixed(2)),
      usedLeagueBaselineFallback: input.usedLeagueBaselineFallback, unifiedMarkets: markets,
    },
  };
}

interface BatchSlipCompactMatchOutput extends Stage2GeminiOutput {
  eventId: string;
  last5FormAndOpponentAnalysisAr: string;
  attackAndDefenseStrengthAr: string;
  homeAwayPerformanceAr: string;
  absencesImpactAr: string;
  estimatedLambdaHome: number;
  estimatedLambdaAway: number;
  dataConfidenceScore: number;
  dataConfidenceLabel: string;
  sufficientData: boolean;
}

const BATCH_SLIP_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    matches: {
      type: Type.ARRAY,
      description: 'قائمة التحليلات المستقلة لكل مباراة مطابقة للمعرف eventId.',
      items: {
        type: Type.OBJECT,
        properties: {
          eventId: {
            type: Type.STRING,
            description: 'المعرف الدقيق للمباراة كما ورد في المدخلات دون تعديل.',
          },
          last5FormAndOpponentAnalysisAr: {
            type: Type.STRING,
            description: 'تحليل مختصر بالعربية لنتائج آخر 5 مباريات وقوة الخصوم للفريقين.',
          },
          attackAndDefenseStrengthAr: {
            type: Type.STRING,
            description: 'تحليل مختصر بالعربية لقوة الهجوم والدفاع لكلا الفريقين.',
          },
          homeAwayPerformanceAr: {
            type: Type.STRING,
            description: 'مقارنة أداء المضيف على أرضه وأداء الضيف خارج أرضه بالعربية.',
          },
          absencesImpactAr: {
            type: Type.STRING,
            description: 'أثر الغيابات المؤكدة فقط أو التصريح بعدم وجود غيابات مؤثرة بالعربية.',
          },
          estimatedLambdaHome: {
            type: Type.NUMBER,
            description: 'تقدير الأهداف المتوقعة للمضيف (λ Home) بين 0.25 و 4.20.',
          },
          estimatedLambdaAway: {
            type: Type.NUMBER,
            description: 'تقدير الأهداف المتوقعة للضيف (λ Away) بين 0.25 و 4.20.',
          },
          dataConfidenceScore: {
            type: Type.INTEGER,
            description: 'درجة جودة واكتمال البيانات من 0 إلى 100.',
          },
          dataConfidenceLabel: {
            type: Type.STRING,
            description: 'أحد القيم فقط: عالية أو متوسطة أو محدودة.',
          },
          sufficientData: {
            type: Type.BOOLEAN,
            description: 'true إذا كانت البيانات كافية وfalse إن كانت ناقصة.',
          },
          ...STAGE2_SCHEMA.properties,
        },
        required: [
          'eventId',
          'last5FormAndOpponentAnalysisAr',
          'attackAndDefenseStrengthAr',
          'homeAwayPerformanceAr',
          'absencesImpactAr',
          'estimatedLambdaHome',
          'estimatedLambdaAway',
          'dataConfidenceScore',
          'dataConfidenceLabel',
          'sufficientData',
          ...STAGE2_SCHEMA.required,
        ],
      },
    },
  },
  required: ['matches'],
};

function summarizeTeamForBatch(team: TeamDetailedAnalysis, venue: 'home' | 'away') {
  const confirmedAbsences = team.verifiedPlayers
    .filter((p) => p.finalStatus === 'confirmed_injury' || p.finalStatus === 'suspended')
    .map((p) => ({
      n: p.playerName,
      p: p.position,
      s: p.finalStatus === 'suspended' ? 'suspended' : 'confirmed_injury',
      k: p.isKeyPlayer,
    }));

  // Compact transport format avoids repeating long JSON keys across every match.
  // The five most recent match records retain venue, opponent quality, score and xG data.
  return {
    n: team.team.nameAr,
    en: team.team.nameEn,
    v: venue,
    rk: team.leagueRank,
    pts: team.leaguePoints,
    form: team.recentFormSequence,
    formPts: team.recentFormPoints,
    season: { h: team.seasonHome, a: team.seasonAway },
    xg: team.avgXG,
    xga: team.avgXGA,
    atk: team.attackStrength,
    def: team.defenseStrength,
    oppQ: team.opponentQualityScore,
    oppQL: team.opponentQualityLabel,
    abs: confirmedAbsences,
    m: team.last5Matches.slice(0, 5).map((m) => ({
      v: m.isHome ? 'H' : 'A',
      o: m.opponentNameEn,
      rk: m.opponentRank,
      ppg: m.opponentPPG,
      gf: m.goalsFor,
      ga: m.goalsAgainst,
      r: m.result,
      xg: m.xG,
      xga: m.xGA,
    })),
  };
}

export interface AnalyzeBettingSlipBatchResult {
  reportsByEventId: Map<string, AiBettingAnalysisReport>;
  usage: BettingSlipGeminiUsage;
  errorCode?: 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';
  errorMessage: string | null;
}

export async function analyzeBettingSlipBatchWithGeminiAI(
  inputs: AnalyzeMatchWithGeminiInput[],
  options?: { clientOverride?: GoogleGenAI; groqFetchOverride?: typeof fetch; cloudflareFetchOverride?: typeof fetch; openrouterFetchOverride?: typeof fetch }
): Promise<AnalyzeBettingSlipBatchResult> {
  const reportsByEventId = new Map<string, AiBettingAnalysisReport>();
  const pending: Array<{
    input: AnalyzeMatchWithGeminiInput;
    eventId: string;
    cacheKey: string;
    statsSignature: string;
  }> = [];
  let cacheHitsCount = 0;
  const cachedProviders = new Set<AiProvider>();
  const cachedModels = new Set<string>();
  const nowMs = Date.now();

  for (const input of inputs) {
    const eventId = String(input.eventId ?? `${input.home.team.id}-${input.away.team.id}`);
    const cacheKey = makeMatchAiCacheKey(input);
    const statsSignature = computeStatsSignature(buildMatchRawFactualPayload(input));
    const cached = aiAnalysisCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs && cached.statsSignature === statsSignature) {
      reportsByEventId.set(eventId, cached.report);
      cachedProviders.add(cached.report.provider ?? 'gemini');
      cachedModels.add(cached.report.modelName);
      cacheHitsCount += 1;
      cacheHitsSavedCounter += 1;
    } else {
      pending.push({ input, eventId, cacheKey, statsSignature });
    }
  }

  const emptyUsage = (provider: BettingSlipGeminiUsage['aiProviderUsed'], outcome: BettingSlipGeminiUsage['callOutcome'], message: string): BettingSlipGeminiUsage => ({
    totalCandidateMatches: inputs.length,
    cacheHitsCount,
    sentInBatchCount: 0,
    geminiApiCallsMade: 0,
    groqApiCallsMade: 0,
    cloudflareApiCallsMade: 0,
    openrouterApiCallsMade: 0,
    aiProviderUsed: provider,
    modelUsed: cachedModels.size === 1 ? Array.from(cachedModels)[0] : null,
    fallbackOccurred: false,
    fallbackReason: null,
    callOutcome: outcome,
    callMessage: message,
    sessionStats: getGeminiUsageSnapshot(),
  });

  if (inputs.length === 0) {
    return {
      reportsByEventId,
      usage: emptyUsage('poisson', 'not_needed', 'لا توجد مباريات مرشحة تستدعي التحليل الذكي.'),
      errorMessage: null,
    };
  }

  if (pending.length === 0) {
    return {
      reportsByEventId,
      usage: emptyUsage('cache', 'cached_only', `تم استخدام التحليلات المحفوظة لـ ${cacheHitsCount} مباراة دون استهلاك أي طلب API.`),
      errorMessage: null,
    };
  }

  const batchSystemInstruction = `أنت محلل كرة قدم إحصائي محترف ومستقل.
ستتلقى مباراة واحدة فقط في كل طلب. حلل هذه المباراة وحدها دون افتراض أو خلط أي بيانات من مباريات أخرى.
لكل مباراة، حلل وفق البيانات المتاحة فقط:
- نتائج آخر 5 مباريات للفريقين وقوة الخصوم.
- قوة الهجوم والدفاع.
- أداء الأرض مقابل خارج الأرض.
- الغيابات المؤكدة فقط.
قدّر الأهداف المتوقعة home وaway استناداً للمعطيات ومرجع بواسون المساعد.
اختر سوقاً واحداً من الأسواق المسموحة: home_win أو away_win أو over_25 أو btts_yes أو none إذا كانت البيانات ضعيفة.
أعد مصفوفة matches تحتوي عنصراً واحداً فقط مع eventId نفسه تماماً. أعد JSON صالحاً فقط.`;

  let geminiCalls = 0;
  let groqCalls = 0;
  let cloudflareCalls = 0;
  let openrouterCalls = 0;
  let successCount = 0;
  let fallbackOccurred = false;
  let fallbackReason: string | null = null;
  let lastErrorCode: AnalyzeBettingSlipBatchResult['errorCode'];
  let lastErrorMessage: string | null = null;
  const usedProviders = new Set<AiProvider>();
  const usedModels = new Set<string>();

  // Deliberately sequential: one isolated AI request per match. A quota-limited
  // provider is blocked by the shared orchestrator before the next match starts.
  for (const item of pending) {
    const input = item.input;
    const singleMatchPayload = [{
      eventId: item.eventId,
      league: input.league.nameAr,
      leagueAvgHomeGoals: input.leagueAvgHomeGoals,
      leagueAvgAwayGoals: input.leagueAvgAwayGoals,
      matchDate: input.matchDate ?? null,
      homeTeam: summarizeTeamForBatch(input.home, 'home'),
      awayTeam: summarizeTeamForBatch(input.away, 'away'),
      headToHeadCount: input.headToHead?.matchesCount ?? 0,
      poissonHelperReference: input.baselinePoisson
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
    }];

    try {
      const orchestrated = await callPrimaryGeminiOrFallbackGroq<{
        matches: BatchSlipCompactMatchOutput[];
      }>({
        callKind: 'batch_slip',
        matchCount: 1,
        contextLabel: `slip-match:${item.eventId}`,
        systemInstruction: batchSystemInstruction,
        schemaContractInstruction: BATCH_SLIP_SCHEMA_CONTRACT_AR,
        contents: `حلل المباراة الوحيدة التالية بشكل مستقل وأعد eventId نفسه: ${JSON.stringify(singleMatchPayload)}`,
        responseSchema: BATCH_SLIP_SCHEMA,
        timeoutMs: MAX_EXTENDABLE_GEMINI_TIMEOUT_MS,
        maxAttempts: 1,
        cacheHitsSaved: cacheHitsCount,
        clientOverride: options?.clientOverride,
        groqFetchOverride: options?.groqFetchOverride,
        cloudflareFetchOverride: options?.cloudflareFetchOverride,
        validateResult: (result) => {
          const list = Array.isArray(result?.matches) ? result.matches : [];
          if (!list.some((entry) => entry && String(entry.eventId).trim() === item.eventId.trim())) {
            throw new Error('لم يُرجع المحرك eventId المطابق للمباراة المطلوبة.');
          }
        },
      });

      geminiCalls += orchestrated.geminiCalls;
      groqCalls += orchestrated.groqCalls;
      cloudflareCalls += orchestrated.cloudflareCalls;
      openrouterCalls += orchestrated.openrouterCalls;
      fallbackOccurred ||= orchestrated.fallbackOccurred;
      if (orchestrated.fallbackReason) fallbackReason = orchestrated.fallbackReason;
      usedProviders.add(orchestrated.provider);
      usedModels.add(orchestrated.modelUsed);

      const output = orchestrated.data.matches.find(
        (entry) => entry && String(entry.eventId).trim() === item.eventId.trim()
      );
      if (!output) continue;

      const stage1Expanded: Stage1GeminiOutput = {
        homeAttackEvaluation: output.attackAndDefenseStrengthAr || '',
        homeDefenseEvaluation: output.attackAndDefenseStrengthAr || '',
        awayAttackEvaluation: output.attackAndDefenseStrengthAr || '',
        awayDefenseEvaluation: output.attackAndDefenseStrengthAr || '',
        formAndOpponentQualityAnalysis: output.last5FormAndOpponentAnalysisAr || '',
        scoringAndConcedingPatterns: output.homeAwayPerformanceAr || '',
        absenceImpactAssessment: output.absencesImpactAr || '',
        misleadingResultsAndGaps: input.warnings.map((w) => w.message).join(' · ') || 'البيانات الإحصائية متوفرة.',
        strongerAttackComparisonAr: output.attackAndDefenseStrengthAr || '',
        strongerDefenseComparisonAr: output.attackAndDefenseStrengthAr || '',
        venuePerformanceComparisonAr: output.homeAwayPerformanceAr || '',
        opponentStrengthComparisonAr: output.last5FormAndOpponentAnalysisAr || '',
        moreLikelyWinnerComparisonAr: output.shortExplanationAr || '',
        expectedGoalsOutlookAr: `λ المتوقعة: ${output.estimatedLambdaHome} - ${output.estimatedLambdaAway}`,
        estimatedLambdaHome: output.estimatedLambdaHome,
        estimatedLambdaAway: output.estimatedLambdaAway,
        dataConfidenceScore: output.dataConfidenceScore,
        dataConfidenceLabel: output.dataConfidenceLabel,
        sufficientData: output.sufficientData,
      };
      const report = finalizeAiMatchReport(
        input,
        stage1Expanded,
        output,
        orchestrated.modelUsed,
        orchestrated.provider,
        orchestrated.fallbackReason
      );
      aiAnalysisCache.set(item.cacheKey, {
        expiresAt: Date.now() + AI_CACHE_TTL_MS,
        statsSignature: item.statsSignature,
        report,
      });
      reportsByEventId.set(item.eventId, report);
      successCount += 1;
    } catch (err) {
      if (err instanceof OrchestratedAiFailure) {
        geminiCalls += err.geminiCalls;
        groqCalls += err.groqCalls;
        cloudflareCalls += err.cloudflareCalls;
        openrouterCalls += err.openrouterCalls;
        fallbackOccurred = true;
        fallbackReason = err.fallbackReason;
        lastErrorCode = err.groqError.code;
        lastErrorMessage = err.message;
      } else {
        const wrapped = classifyAndWrapGeminiError(err);
        lastErrorCode = wrapped.code;
        lastErrorMessage = wrapped.message;
      }
      console.warn('[BettingSlip AI] Independent match analysis failed; continuing with next match:', {
        eventId: item.eventId,
        errorCode: lastErrorCode,
        errorMessage: lastErrorMessage,
      });
    }
  }

  const aiProviderUsed: BettingSlipGeminiUsage['aiProviderUsed'] =
    usedProviders.size > 1 ? 'mixed'
      : usedProviders.has('openrouter') ? 'openrouter'
        : usedProviders.has('cloudflare') ? 'cloudflare'
          : usedProviders.has('groq') ? 'groq'
            : usedProviders.has('gemini') ? 'gemini'
            : successCount === 0 ? 'poisson' : 'cache';
  const modelUsed = usedModels.size === 1 ? Array.from(usedModels)[0] : usedModels.size > 1 ? 'متعدد حسب توفر المحركات' : null;
  const summary = `تم تحليل ${successCount} من أصل ${pending.length} مباراة بطلب مستقل لكل مباراة، دون إرسال مباريات الورقة في طلب جماعي واحد.${cacheHitsCount ? ` وتم استرجاع ${cacheHitsCount} مباراة من الذاكرة دون استهلاك API.` : ''}${fallbackReason ? ` سبب التحويل: ${fallbackReason}` : ''}`;
  const usage: BettingSlipGeminiUsage = {
    totalCandidateMatches: inputs.length,
    cacheHitsCount,
    sentInBatchCount: pending.length,
    geminiApiCallsMade: geminiCalls,
    groqApiCallsMade: groqCalls,
    cloudflareApiCallsMade: cloudflareCalls,
    openrouterApiCallsMade: openrouterCalls,
    aiProviderUsed,
    modelUsed,
    fallbackOccurred,
    fallbackReason,
    callOutcome: successCount > 0 ? 'success' : lastErrorCode === 'RATE_LIMITED' ? 'skipped_daily_quota' : 'failed',
    callMessage: summary,
    sessionStats: getGeminiUsageSnapshot(),
  };
  return {
    reportsByEventId,
    usage,
    errorCode: successCount === 0 ? lastErrorCode : undefined,
    errorMessage: successCount === 0 ? lastErrorMessage : null,
  };
}

export interface HtFtAiCacheEntry {
  expiresAt: number;
  statsSignature: string;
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
  input: AnalyzeMatchWithGeminiInput,
  options?: { clientOverride?: GoogleGenAI; groqFetchOverride?: typeof fetch; cloudflareFetchOverride?: typeof fetch; openrouterFetchOverride?: typeof fetch }
): Promise<{ htFtMatrix: HtFtMatrixSummary; aiAnalysis: HtFtAiAnalysis }> {
  const cacheKey = `HTFT::${input.league.slug}::${input.home.team.id}::${input.away.team.id}::${input.eventId ?? ''}::${input.matchDate?.slice(0, 10) ?? ''}`;

  // Poisson HT/FT matrix is ALWAYS the immutable numerical reference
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

  const statsSignature = computeStatsSignature(groundedMatchPayload);
  const cached = htFtAiCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() && cached.statsSignature === statsSignature) {
    cacheHitsSavedCounter += 1;
    return cached.result;
  }

  const inFlightKey = `${cacheKey}::${statsSignature}`;
  const existing = htFtAiInFlight.get(inFlightKey);
  if (existing) {
    return existing;
  }

  const job = (async (): Promise<{
    htFtMatrix: HtFtMatrixSummary;
    aiAnalysis: HtFtAiAnalysis;
  }> => {
    try {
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

      const orchestrated = await callPrimaryGeminiOrFallbackGroq<HtFtCombinedGeminiOutput>({
        callKind: 'htft',
        matchCount: 1,
        systemInstruction,
        schemaContractInstruction: HT_FT_SCHEMA_CONTRACT_AR,
        contents: `فسّر بيانات الفريقين، سلوك الشوطين الأول والثاني، ومصفوفة احتمالات بواسون الـ9 التالية وقيّم الاختيار الأفضل في JSON:\n${JSON.stringify(groundedMatchPayload)}`,
        responseSchema: HT_FT_COMBINED_SCHEMA,
        contextLabel: `htft:${input.home.team.nameEn}-vs-${input.away.team.nameEn}`,
        clientOverride: options?.clientOverride,
        groqFetchOverride: options?.groqFetchOverride,
        cloudflareFetchOverride: options?.cloudflareFetchOverride,
        openrouterFetchOverride: options?.openrouterFetchOverride,
      });

      const aiOut = orchestrated.data;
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
        provider: orchestrated.provider,
        modelName: orchestrated.modelUsed,
        fallbackReason: orchestrated.fallbackReason,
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
        statsSignature,
        result,
      });
      return result;
    } catch (err) {
      if (err instanceof OrchestratedAiFailure) {
        console.error('[AI HTFT] Both Gemini and Groq failed:', {
          league: input.league.slug,
          homeId: input.home.team.id,
          awayId: input.away.team.id,
          error: err.message,
        });
        throw new GeminiAnalystError(err.message, err.geminiError.code);
      }
      console.error('[GeminiHTFT] Error analyzing HT/FT match:', {
        league: input.league.slug,
        homeId: input.home.team.id,
        awayId: input.away.team.id,
        error: err instanceof Error ? err.message : String(err),
      });
      throw classifyAndWrapGeminiError(err);
    }
  })();

  htFtAiInFlight.set(inFlightKey, job);
  try {
    return await job;
  } finally {
    htFtAiInFlight.delete(inFlightKey);
  }
}


