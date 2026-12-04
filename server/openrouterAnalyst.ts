import type { GeminiCallKind, GroqConnectionCheck } from '../src/shared/types.ts';
import { GroqAnalystError, type GroqCallTelemetry } from './groqAnalyst.ts';

export const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_MODELS_ENDPOINT = 'https://openrouter.ai/api/v1/models';
export const DEFAULT_OPENROUTER_MODEL = 'openrouter/free';
const DEFAULT_TIMEOUT_MS = 90_000;
const MIN_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 180_000;

export function resolveOpenRouterConfig(): { apiKey: string; model: string; configured: boolean } {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? '';
  const model = process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
  return { apiKey, model, configured: apiKey.length > 0 };
}

function getTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs)) {
    return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(overrideMs)));
  }
  const raw = process.env.OPENROUTER_REQUEST_TIMEOUT_MS ?? '';
  const parsed = Number(raw);
  return raw.trim() && Number.isFinite(parsed) && parsed > 0
    ? Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(parsed)))
    : DEFAULT_TIMEOUT_MS;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced?.[1]?.trim() || trimmed;
}

function classifyError(err: unknown, status: number | null): GroqAnalystError {
  if (status === 401 || status === 403) {
    return new GroqAnalystError(
      `مفتاح OpenRouter API غير صالح أو مرفوض (${status}). تحقق من OPENROUTER_API_KEY في Secrets.`,
      'INVALID_API_KEY',
      status
    );
  }
  const message = err instanceof Error ? err.message : String(err);
  if (status === 429 || /rate.?limit|quota|too many requests/i.test(message)) {
    return new GroqAnalystError(
      'تم بلوغ حد الاستخدام أو الطلبات في OpenRouter (429).',
      'RATE_LIMITED',
      429
    );
  }
  return new GroqAnalystError(
    `تعذر إتمام التحليل عبر OpenRouter (${status ?? 'NETWORK'}): ${message}`,
    'UPSTREAM_ERROR',
    status
  );
}

export async function callOpenRouterJson<T>(params: {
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
  const { apiKey, model } = resolveOpenRouterConfig();
  const key = apiKey || (params.fetchOverride ? 'test-openrouter-override-key' : '');
  if (!key) {
    const err = new GroqAnalystError(
      'مفتاح OpenRouter API غير مضبوط في إعدادات الخادم (Secrets: OPENROUTER_API_KEY).',
      'MISSING_API_KEY'
    );
    params.onTelemetry?.({
      outcome: 'failed', httpStatus: null, errorCode: 'MISSING_API_KEY',
      errorMessage: err.message, latencyMs: 0, model,
    });
    throw err;
  }

  const controller = new AbortController();
  const timeoutMs = getTimeoutMs(params.timeoutMs);
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  let status: number | null = null;
  try {
    const response = await (params.fetchOverride ?? fetch)(OPENROUTER_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'X-OpenRouter-Title': 'Football Predictor AI',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: params.callKind === 'batch_slip' ? 2200 : 1800,
        messages: [
          {
            role: 'system',
            content: `${params.systemInstruction}\n\n${params.schemaContractInstruction}\nأعد كائن JSON صالحاً فقط دون أي نص إضافي خارج JSON.`,
          },
          { role: 'user', content: params.contents },
        ],
      }),
      signal: controller.signal,
    });
    status = response.status;
    const bodyText = await response.text();
    let body: any = null;
    try { body = bodyText ? JSON.parse(bodyText) : null; } catch { body = null; }
    if (!response.ok) {
      const message = body?.error?.message || bodyText.slice(0, 300) || `HTTP ${response.status}`;
      throw classifyError(new Error(message), response.status);
    }
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('استجابة فارغة من نموذج OpenRouter');
    }
    const data = JSON.parse(extractJsonObject(content)) as T;
    const latencyMs = Date.now() - startedAt;
    params.onTelemetry?.({
      outcome: 'success', httpStatus: 200, errorMessage: null, latencyMs, model: body?.model || model,
    });
    return { data, modelUsed: body?.model || model, latencyMs };
  } catch (err) {
    const wrapped = err instanceof GroqAnalystError ? err : classifyError(err, status);
    params.onTelemetry?.({
      outcome: 'failed', httpStatus: wrapped.httpStatus, errorCode: wrapped.code,
      errorMessage: wrapped.message, latencyMs: Date.now() - startedAt, model,
    });
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifyOpenRouterConnection(options?: {
  bypassCache?: boolean;
  fetchOverride?: typeof fetch;
}): Promise<GroqConnectionCheck> {
  const { apiKey, model, configured } = resolveOpenRouterConfig();
  const checkedAt = new Date().toISOString();
  const key = apiKey || (options?.fetchOverride ? 'test-openrouter-override-key' : '');
  if (!key) {
    return {
      configured: false, connected: false, model, quotaBlocked: false, latencyMs: null,
      errorCode: 'MISSING_API_KEY',
      errorMessage: 'OPENROUTER_API_KEY غير مضبوط في Secrets ديال الخادم.',
      checkedAt,
    };
  }
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await (options?.fetchOverride ?? fetch)(OPENROUTER_MODELS_ENDPOINT, {
      headers: { Authorization: `Bearer ${key}` },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      const body = await response.text();
      const err = classifyError(new Error(body.slice(0, 300) || `HTTP ${response.status}`), response.status);
      return {
        configured: configured || Boolean(options?.fetchOverride), connected: false, model,
        quotaBlocked: err.code === 'RATE_LIMITED', latencyMs, errorCode: err.code,
        errorMessage: err.message, checkedAt: new Date().toISOString(),
      };
    }
    return {
      configured: configured || Boolean(options?.fetchOverride), connected: true, model,
      quotaBlocked: false, latencyMs, errorMessage: null, checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const wrapped = classifyError(err, null);
    return {
      configured: configured || Boolean(options?.fetchOverride), connected: false, model,
      quotaBlocked: false, latencyMs: Date.now() - startedAt, errorCode: wrapped.code,
      errorMessage: wrapped.message, checkedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}
