import type { GeminiCallKind, GroqConnectionCheck } from '../src/shared/types.ts';

export const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
export const DEPRECATED_GROQ_MODELS = new Set(['llama-3.3-70b-versatile']);

export function normalizeGroqModelName(configuredModel?: string | null): string {
  const normalized = (configuredModel ?? '').trim().replace(/^models\//i, '');
  if (!normalized || DEPRECATED_GROQ_MODELS.has(normalized.toLowerCase())) {
    return DEFAULT_GROQ_MODEL;
  }
  return normalized;
}
const DEFAULT_GROQ_PING_TIMEOUT_MS = 20_000;
const GROQ_CONN_CACHE_TTL_MS = 60_000;
const DEFAULT_GROQ_TIMEOUT_MS = 90_000;
const MIN_GROQ_TIMEOUT_MS = 20_000;
const MAX_GROQ_TIMEOUT_MS = 180_000;
const MAX_GROQ_RETRY_ATTEMPTS = 2; // Transient 500/502/503/network only; NEVER retry 429/401/403
const GROQ_RETRY_DELAY_MS = 1500;
const GROQ_DAILY_QUOTA_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export type GroqErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR';

export class GroqAnalystError extends Error {
  public readonly code: GroqErrorCode;
  public readonly httpStatus: number | null;
  public readonly isDailyQuota: boolean;

  constructor(
    message: string,
    code: GroqErrorCode,
    httpStatus: number | null = null,
    isDailyQuota = false
  ) {
    super(message);
    this.name = 'GroqAnalystError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.isDailyQuota = isDailyQuota;
  }
}

export function resolveGroqConfig(): {
  apiKey: string;
  model: string;
  configured: boolean;
} {
  const apiKey = process.env.GROQ_API_KEY?.trim() ?? '';
  const configuredModel = process.env.GROQ_MODEL;
  const model = normalizeGroqModelName(configuredModel);
  return {
    apiKey,
    model,
    configured: apiKey.length > 0,
  };
}

export function getGroqRequestTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs)) {
    return Math.max(MIN_GROQ_TIMEOUT_MS, Math.min(MAX_GROQ_TIMEOUT_MS, Math.round(overrideMs)));
  }
  const rawEnv = process.env.GROQ_REQUEST_TIMEOUT_MS ?? process.env.GEMINI_REQUEST_TIMEOUT_MS ?? '';
  const parsed = Number(rawEnv);
  if (rawEnv.trim() && Number.isFinite(parsed) && parsed > 0) {
    return Math.max(MIN_GROQ_TIMEOUT_MS, Math.min(MAX_GROQ_TIMEOUT_MS, Math.round(parsed)));
  }
  return DEFAULT_GROQ_TIMEOUT_MS;
}

interface GroqQuotaBlockedState {
  keyTail: string;
  keyLength: number;
  blockedAtMs: number;
  blockedUntilIso: string;
  errorMessage: string;
}

let groqQuotaState: GroqQuotaBlockedState | null = null;

export function getActiveGroqQuotaBlock(): GroqQuotaBlockedState | null {
  if (!groqQuotaState) return null;
  const { apiKey } = resolveGroqConfig();
  const keyTail = apiKey.slice(-4);
  if (
    !apiKey ||
    groqQuotaState.keyLength !== apiKey.length ||
    groqQuotaState.keyTail !== keyTail ||
    Date.now() > Date.parse(groqQuotaState.blockedUntilIso)
  ) {
    groqQuotaState = null;
    return null;
  }
  return groqQuotaState;
}

export function markGroqQuotaBlocked(errorMessage: string, cooldownMs = GROQ_DAILY_QUOTA_COOLDOWN_MS): void {
  const { apiKey } = resolveGroqConfig();
  const nowMs = Date.now();
  groqQuotaState = {
    keyTail: apiKey.slice(-4),
    keyLength: apiKey.length,
    blockedAtMs: nowMs,
    blockedUntilIso: new Date(nowMs + cooldownMs).toISOString(),
    errorMessage,
  };
}

interface CachedGroqConnEntry {
  keyTail: string;
  keyLength: number;
  model: string;
  expiresAt: number;
  result: GroqConnectionCheck;
}

let cachedGroqConn: CachedGroqConnEntry | null = null;
let inFlightGroqConn: Promise<GroqConnectionCheck> | null = null;

export function clearGroqQuotaBlock(): void {
  groqQuotaState = null;
  cachedGroqConn = null;
  inFlightGroqConn = null;
}

function isDailyGroq429(status: number | null, message: string): boolean {
  if (status !== 429 && !/rate_limit|quota|limit/i.test(message)) {
    return false;
  }
  return /tokens per day|requests per day|\bTPD\b|\bRPD\b|daily limit/i.test(message);
}

function isRetryableGroqError(status: number | null, err: unknown): boolean {
  // Never retry 4xx (especially 429 rate limits and 401/403 auth errors)
  if (status !== null && status >= 400 && status < 500) {
    return false;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/\b429\b|rate_limit|too many requests|quota/i.test(msg)) {
    return false;
  }
  if (status !== null && status >= 500) {
    return true;
  }
  if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
    return true;
  }
  return /ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|fetch failed|timed?\s*out/i.test(msg);
}

function classifyGroqError(err: unknown, status: number | null): GroqAnalystError {
  if (err instanceof GroqAnalystError) return err;
  const msg = err instanceof Error ? err.message : String(err);

  if (status === 401 || status === 403 || /invalid_api_key|invalid api key|unauthorized/i.test(msg)) {
    return new GroqAnalystError(
      `مفتاح Groq API غير صالح أو مرفوض (${status ?? 'AUTH_ERROR'}). يرجى التحقق من GROQ_API_KEY في إعدادات الخادم (Secrets).`,
      'INVALID_API_KEY',
      status
    );
  }

  if (status === 429 || /rate_limit|too many requests|quota/i.test(msg)) {
    const daily = isDailyGroq429(status, msg);
    return new GroqAnalystError(
      daily
        ? 'تم بلوغ الحد اليومي لطلبات أو رموز Groq API (رمز 429). يعرض النظام نتائج محرك Poisson الرياضي حتى تتجدد الحصة.'
        : 'تم تجاوز حد الطلبات المؤقت لـ Groq API (رمز 429). تم إيقاف التكرار التلقائي احتراماً للحد المجاني والاعتماد على Poisson.',
      'RATE_LIMITED',
      429,
      daily
    );
  }

  if (status === 503 || status === 502 || status === 504 || status === 500) {
    return new GroqAnalystError(
      `تعذر الاتصال بخادم Groq API مؤقتاً (رمز ${status}).`,
      'UPSTREAM_ERROR',
      status
    );
  }

  return new GroqAnalystError(
    `تعذر إتمام التحليل عبر محرك Groq الاحتياطي (${msg}).`,
    'UPSTREAM_ERROR',
    status
  );
}

function extractJsonObjectFromText(rawText: string): string {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    return fencedMatch[1].trim();
  }
  return trimmed;
}

export interface GroqCallTelemetry {
  outcome: 'success' | 'failed' | 'skipped_daily_quota';
  httpStatus: number | null;
  errorCode?: GroqErrorCode;
  errorMessage: string | null;
  latencyMs: number;
  model: string;
}

export async function callGroqJson<T>(params: {
  callKind: GeminiCallKind;
  matchCount: number;
  contextLabel: string;
  systemInstruction: string;
  schemaContractInstruction: string;
  contents: string;
  timeoutMs?: number;
  fetchOverride?: typeof fetch;
  onTelemetry?: (telemetry: GroqCallTelemetry) => void;
}): Promise<{ data: T; modelUsed: string; latencyMs: number }> {
  const { apiKey, model } = resolveGroqConfig();
  const effectiveKey = apiKey || (params.fetchOverride ? 'test-groq-override-key' : '');

  if (!effectiveKey) {
    const missingErr = new GroqAnalystError(
      'مفتاح Groq API غير مضبوط في إعدادات الخادم (Secrets: GROQ_API_KEY).',
      'MISSING_API_KEY',
      null
    );
    params.onTelemetry?.({
      outcome: 'failed',
      httpStatus: null,
      errorCode: 'MISSING_API_KEY',
      errorMessage: missingErr.message,
      latencyMs: 0,
      model,
    });
    throw missingErr;
  }

  if (!params.fetchOverride) {
    const activeBlock = getActiveGroqQuotaBlock();
    if (activeBlock) {
      params.onTelemetry?.({
        outcome: 'skipped_daily_quota',
        httpStatus: 429,
        errorCode: 'RATE_LIMITED',
        errorMessage: activeBlock.errorMessage,
        latencyMs: 0,
        model,
      });
      throw new GroqAnalystError(activeBlock.errorMessage, 'RATE_LIMITED', 429, true);
    }
  }

  const fetchImpl = params.fetchOverride ?? fetch;
  const timeoutMs = getGroqRequestTimeoutMs(params.timeoutMs);
  let lastErr: unknown = null;
  let lastStatus: number | null = null;

  for (let attemptIdx = 0; attemptIdx < MAX_GROQ_RETRY_ATTEMPTS; attemptIdx++) {
    if (attemptIdx > 0) {
      await new Promise((resolve) => setTimeout(resolve, GROQ_RETRY_DELAY_MS));
    }

    const attemptStartMs = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    let attemptStatus: number | null = null;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Groq request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    try {
      const response = await fetchImpl(GROQ_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${effectiveKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          // Keep the reserved completion budget below the 8k TPM ceiling.
          // The previous implicit default caused otherwise valid batch prompts to reserve ~9k tokens.
          max_completion_tokens: params.callKind === 'batch_slip' ? 1000 : 1800,
          response_format: { type: 'json_object' },
          // GPT-OSS supports include_reasoning, not reasoning_format. Keep reasoning out of
          // the response payload and use a low reasoning budget for reliable JSON generation.
          include_reasoning: false,
          reasoning_effort: 'low',
          messages: [
            {
              role: 'system',
              content: `${params.systemInstruction}\n\n${params.schemaContractInstruction}\nأعد كائن JSON صالحاً فقط دون أي نص إضافي خارج JSON.`,
            },
            {
              role: 'user',
              content: params.contents,
            },
          ],
        }),
        signal: controller.signal,
      });

      attemptStatus = response.status;
      lastStatus = attemptStatus;
      const bodyText = await response.text();
      let parsedBody: unknown = null;
      try {
        parsedBody = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        parsedBody = null;
      }

      if (!response.ok) {
        const errorPayload = (parsedBody as {
          error?: { message?: string; failed_generation?: unknown };
        } | null)?.error;
        const failedGeneration = typeof errorPayload?.failed_generation === 'string'
          ? errorPayload.failed_generation.slice(0, 500)
          : '';
        const apiErrMsg = [
          errorPayload?.message ?? (bodyText ? bodyText.slice(0, 300) : `HTTP ${response.status}`),
          failedGeneration ? `failed_generation=${failedGeneration}` : '',
        ].filter(Boolean).join(' | ');
        const err = new Error(`Groq HTTP ${response.status}: ${apiErrMsg}`);
        throw err;
      }

      const content = (
        parsedBody as {
          choices?: Array<{ message?: { content?: string | null } }>;
        } | null
      )?.choices?.[0]?.message?.content;

      if (!content || !content.trim()) {
        throw new Error('استجابة فارغة من نموذج Groq');
      }

      const cleanJson = extractJsonObjectFromText(content);
      const parsedData = JSON.parse(cleanJson) as T;
      const latencyMs = Date.now() - attemptStartMs;

      clearGroqQuotaBlock();
      params.onTelemetry?.({
        outcome: 'success',
        httpStatus: 200,
        errorMessage: null,
        latencyMs,
        model,
      });

      return { data: parsedData, modelUsed: model, latencyMs };
    } catch (err) {
      lastErr = timedOut
        ? Object.assign(new Error(`انتهت مهلة انتظار استجابة Groq بعد ${Math.round(timeoutMs / 1000)} ثانية`), {
            name: 'TimeoutError',
          })
        : err;

      const statusMatch =
        attemptStatus ??
        (() => {
          const m = (lastErr instanceof Error ? lastErr.message : String(lastErr)).match(
            /\b(400|401|403|404|429|500|502|503|504)\b/
          );
          return m ? Number(m[1]) : null;
        })();
      lastStatus = statusMatch;

      const retryable = isRetryableGroqError(statusMatch, lastErr);
      console.error('[GroqAPI] Request attempt failed:', {
        context: params.contextLabel,
        callKind: params.callKind,
        matchCount: params.matchCount,
        attempt: attemptIdx + 1,
        maxAttempts: MAX_GROQ_RETRY_ATTEMPTS,
        model,
        status: statusMatch,
        retryable,
        rawMessage: lastErr instanceof Error ? lastErr.message : String(lastErr),
      });

      if (!retryable || attemptIdx === MAX_GROQ_RETRY_ATTEMPTS - 1) {
        const wrapped = classifyGroqError(lastErr, statusMatch);
        if (!params.fetchOverride && wrapped.code === 'RATE_LIMITED' && wrapped.isDailyQuota) {
          markGroqQuotaBlocked(wrapped.message);
        }
        params.onTelemetry?.({
          outcome: 'failed',
          httpStatus: statusMatch,
          errorCode: wrapped.code,
          errorMessage: wrapped.message,
          latencyMs: Date.now() - attemptStartMs,
          model,
        });
        throw wrapped;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw classifyGroqError(lastErr, lastStatus);
}

export async function verifyGroqConnection(options?: {
  bypassCache?: boolean;
  fetchOverride?: typeof fetch;
}): Promise<GroqConnectionCheck> {
  const { apiKey, model, configured } = resolveGroqConfig();
  const checkedAt = new Date().toISOString();
  const effectiveKey = apiKey || (options?.fetchOverride ? 'test-groq-override-key' : '');

  if (!effectiveKey) {
    cachedGroqConn = null;
    return {
      configured: false,
      connected: false,
      model,
      quotaBlocked: false,
      latencyMs: null,
      errorCode: 'MISSING_API_KEY',
      errorMessage:
        'المتغير GROQ_API_KEY غير مضبوط في بيئة تشغيل الخادم (process.env.GROQ_API_KEY غير موجود أو فارغ).',
      checkedAt,
    };
  }

  const isEffectiveConfigured = configured || Boolean(options?.fetchOverride);
  const activeBlock = options?.fetchOverride ? null : getActiveGroqQuotaBlock();
  if (!options?.bypassCache && activeBlock) {
    return {
      configured: isEffectiveConfigured,
      connected: false,
      model,
      quotaBlocked: true,
      latencyMs: 0,
      errorCode: 'RATE_LIMITED',
      errorMessage: activeBlock.errorMessage,
      checkedAt,
    };
  }

  const keyTail = effectiveKey.slice(-4);
  if (
    !options?.bypassCache &&
    !options?.fetchOverride &&
    cachedGroqConn &&
    cachedGroqConn.keyLength === effectiveKey.length &&
    cachedGroqConn.keyTail === keyTail &&
    cachedGroqConn.model === model &&
    cachedGroqConn.expiresAt > Date.now()
  ) {
    return cachedGroqConn.result;
  }

  if (!options?.bypassCache && !options?.fetchOverride && inFlightGroqConn) {
    return inFlightGroqConn;
  }

  const fetchImpl = options?.fetchOverride ?? fetch;
  const runCheck = async (): Promise<GroqConnectionCheck> => {
    const startMs = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`Groq connection test timed out after ${DEFAULT_GROQ_PING_TIMEOUT_MS}ms`));
    }, DEFAULT_GROQ_PING_TIMEOUT_MS);

    try {
      const response = await fetchImpl(GROQ_MODELS_ENDPOINT, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${effectiveKey}`,
        },
        signal: controller.signal,
      });

      const latencyMs = Date.now() - startMs;
      const bodyText = await response.text();
      let parsedBody: unknown = null;
      try {
        parsedBody = bodyText ? JSON.parse(bodyText) : null;
      } catch {
        parsedBody = null;
      }

      if (!response.ok) {
        const apiErrMsg =
          (parsedBody as { error?: { message?: string } } | null)?.error?.message ??
          `HTTP ${response.status}`;
        const wrapped = classifyGroqError(
          new Error(`Groq HTTP ${response.status}: ${apiErrMsg}`),
          response.status
        );
        if (!options?.fetchOverride && wrapped.code === 'RATE_LIMITED' && wrapped.isDailyQuota) {
          markGroqQuotaBlocked(wrapped.message);
        }
        return {
          configured: isEffectiveConfigured,
          connected: false,
          model,
          quotaBlocked: wrapped.code === 'RATE_LIMITED' && wrapped.isDailyQuota,
          latencyMs,
          errorCode: wrapped.code,
          errorMessage: wrapped.message,
          checkedAt: new Date().toISOString(),
        };
      }

      clearGroqQuotaBlock();
      const successResult: GroqConnectionCheck = {
        configured: isEffectiveConfigured,
        connected: true,
        model,
        quotaBlocked: false,
        latencyMs,
        errorMessage: null,
        checkedAt: new Date().toISOString(),
      };

      if (!options?.fetchOverride) {
        cachedGroqConn = {
          keyTail,
          keyLength: effectiveKey.length,
          model,
          expiresAt: Date.now() + GROQ_CONN_CACHE_TTL_MS,
          result: successResult,
        };
      }

      return successResult;
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      const normalizedErr = timedOut
        ? Object.assign(
            new Error(`انتهت مهلة اختبار اتصال Groq بعد ${Math.round(DEFAULT_GROQ_PING_TIMEOUT_MS / 1000)} ثانية`),
            { name: 'TimeoutError' }
          )
        : err;
      const wrapped = classifyGroqError(normalizedErr, null);
      console.error('[GroqAPI] Connection check failed:', {
        configured: isEffectiveConfigured,
        model,
        code: wrapped.code,
        message: wrapped.message,
      });
      return {
        configured: isEffectiveConfigured,
        connected: false,
        model,
        quotaBlocked: false,
        latencyMs,
        errorCode: wrapped.code,
        errorMessage: wrapped.message,
        checkedAt: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  if (options?.fetchOverride) {
    return runCheck();
  }

  inFlightGroqConn = runCheck().finally(() => {
    inFlightGroqConn = null;
  });

  return inFlightGroqConn;
}
