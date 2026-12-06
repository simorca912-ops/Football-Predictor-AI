import type { GeminiCallKind } from '../src/shared/types.ts';

export const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
export const DEFAULT_OPENROUTER_MODEL = 'openrouter/free';
const DEFAULT_TIMEOUT_MS = 90_000;
const MAX_TIMEOUT_MS = 180_000;
const QUOTA_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const MAX_JSON_REPAIR_ATTEMPTS = 1;

export type OpenRouterErrorCode = 'MISSING_API_KEY' | 'INVALID_API_KEY' | 'RATE_LIMITED' | 'UPSTREAM_ERROR';

export class OpenRouterAnalystError extends Error {
  constructor(
    message: string,
    public readonly code: OpenRouterErrorCode,
    public readonly httpStatus: number | null = null
  ) {
    super(message);
    this.name = 'OpenRouterAnalystError';
  }
}

export function resolveOpenRouterConfig() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? '';
  const model = process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
  return { apiKey, model, configured: apiKey.length > 0 };
}

let quotaBlock: { keyTail: string; keyLength: number; until: number; message: string } | null = null;

function activeQuotaBlock() {
  if (!quotaBlock) return null;
  const { apiKey } = resolveOpenRouterConfig();
  if (!apiKey || quotaBlock.keyLength !== apiKey.length || quotaBlock.keyTail !== apiKey.slice(-4) || Date.now() >= quotaBlock.until) {
    quotaBlock = null;
    return null;
  }
  return quotaBlock;
}

export interface OpenRouterTelemetry {
  outcome: 'success' | 'failed' | 'skipped_daily_quota';
  httpStatus: number | null;
  errorCode?: OpenRouterErrorCode;
  errorMessage: string | null;
  latencyMs: number;
  model: string;
}

function extractJson(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  const start = candidate.indexOf('{');
  if (start < 0) throw new Error('لم يعثر على كائن JSON في رد OpenRouter.');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < candidate.length; i += 1) {
    const char = candidate[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return candidate.slice(start, i + 1);
    }
  }
  throw new Error('رد OpenRouter يحتوي على JSON غير مكتمل أو مقطوع.');
}

function parseAssistantJson<T>(raw: string): T {
  return JSON.parse(extractJson(raw)) as T;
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
  onTelemetry?: (telemetry: OpenRouterTelemetry) => void;
}): Promise<{ data: T; modelUsed: string; latencyMs: number }> {
  const { apiKey, model } = resolveOpenRouterConfig();
  if (!apiKey && !params.fetchOverride) {
    const error = new OpenRouterAnalystError('مفتاح OpenRouter غير مضبوط. أضف OPENROUTER_API_KEY إلى Secrets.', 'MISSING_API_KEY');
    params.onTelemetry?.({ outcome: 'failed', httpStatus: null, errorCode: error.code, errorMessage: error.message, latencyMs: 0, model });
    throw error;
  }
  const blocked = !params.fetchOverride ? activeQuotaBlock() : null;
  if (blocked) {
    params.onTelemetry?.({ outcome: 'skipped_daily_quota', httpStatus: 429, errorCode: 'RATE_LIMITED', errorMessage: blocked.message, latencyMs: 0, model });
    throw new OpenRouterAnalystError(blocked.message, 'RATE_LIMITED', 429);
  }

  const timeoutMs = Math.max(20_000, Math.min(MAX_TIMEOUT_MS, params.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const started = Date.now();
  let lastFailure = 'استجابة غير صالحة من OpenRouter.';
  let lastStatus: number | null = null;

  try {
    for (let attempt = 0; attempt <= MAX_JSON_REPAIR_ATTEMPTS; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const firstTokenBudget = params.callKind === 'batch_slip' ? 2400 : 3600;
        const maxTokens = attempt === 0 ? firstTokenBudget : Math.min(6000, firstTokenBudget + 2400);
        const repairInstruction = attempt === 0
          ? ''
          : '\n\nإعادة المحاولة: أعد JSON كاملاً ومختصراً، لا تتوقف قبل إغلاق جميع الأقواس، واحذف الشرح المكرر مع الحفاظ على كل المفاتيح المطلوبة.';
        const response = await (params.fetchOverride ?? fetch)(OPENROUTER_ENDPOINT, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey || 'test-openrouter-override-key'}`,
            'HTTP-Referer': 'https://simou-kora.app',
            'X-Title': 'Simou Kora Football Predictor',
          },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_tokens: maxTokens,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: `${params.systemInstruction}\n\n${params.schemaContractInstruction}\nأعد كائن JSON صالحاً فقط دون أي نص إضافي.${repairInstruction}` },
              { role: 'user', content: params.contents },
            ],
          }),
          signal: controller.signal,
        });
        lastStatus = response.status;
        const raw = await response.text();
        let body: any = null;
        try { body = raw ? JSON.parse(raw) : null; } catch {
          throw new OpenRouterAnalystError('تعذر قراءة غلاف استجابة OpenRouter بصيغة JSON.', 'UPSTREAM_ERROR', response.status);
        }
        if (!response.ok) {
          const message = body?.error?.message || raw.slice(0, 400) || `HTTP ${response.status}`;
          const code: OpenRouterErrorCode = response.status === 401 || response.status === 403
            ? 'INVALID_API_KEY'
            : response.status === 429
              ? 'RATE_LIMITED'
              : 'UPSTREAM_ERROR';
          const wrapped = new OpenRouterAnalystError(`OpenRouter HTTP ${response.status}: ${message}`, code, response.status);
          if (response.status === 429 && !params.fetchOverride) {
            quotaBlock = { keyTail: apiKey.slice(-4), keyLength: apiKey.length, until: Date.now() + QUOTA_COOLDOWN_MS, message: wrapped.message };
          }
          throw wrapped;
        }

        const choice = body?.choices?.[0];
        const assistantText = choice?.message?.content;
        if (typeof assistantText !== 'string' || !assistantText.trim()) {
          const finishReason = String(choice?.finish_reason ?? 'unknown');
          if (finishReason === 'length' && attempt < MAX_JSON_REPAIR_ATTEMPTS) {
            lastFailure = 'انتهت ميزانية الرموز قبل أن يعيد OpenRouter محتوى JSON؛ ستتم إعادة المحاولة بميزانية أكبر وتعليمات أقصر.';
            continue;
          }
          throw new OpenRouterAnalystError(
            `استجابة فارغة من OpenRouter (finish_reason=${finishReason}).`,
            'UPSTREAM_ERROR',
            response.status
          );
        }

        try {
          const data = parseAssistantJson<T>(assistantText);
          const latencyMs = Date.now() - started;
          quotaBlock = null;
          params.onTelemetry?.({ outcome: 'success', httpStatus: response.status, errorMessage: null, latencyMs, model: body?.model || model });
          return { data, modelUsed: body?.model || model, latencyMs };
        } catch (parseError) {
          const finishReason = String(choice?.finish_reason ?? 'unknown');
          lastFailure = `تعذر تحليل JSON من OpenRouter (finish_reason=${finishReason}): ${parseError instanceof Error ? parseError.message : String(parseError)}`;
          if (attempt >= MAX_JSON_REPAIR_ATTEMPTS) break;
          // Retry once for truncated or malformed model output. The next prompt requests a shorter complete object.
        }
      } finally {
        clearTimeout(timer);
      }
    }

    throw new OpenRouterAnalystError(lastFailure, 'UPSTREAM_ERROR', lastStatus);
  } catch (error) {
    const wrapped = error instanceof OpenRouterAnalystError
      ? error
      : new OpenRouterAnalystError(error instanceof Error ? error.message : String(error), 'UPSTREAM_ERROR', lastStatus);
    params.onTelemetry?.({
      outcome: 'failed',
      httpStatus: wrapped.httpStatus,
      errorCode: wrapped.code,
      errorMessage: wrapped.message,
      latencyMs: Date.now() - started,
      model,
    });
    throw wrapped;
  }
}

export async function verifyOpenRouterConnection(options?: { fetchOverride?: typeof fetch }) {
  const { apiKey, model, configured } = resolveOpenRouterConfig();
  const checkedAt = new Date().toISOString();
  if (!apiKey && !options?.fetchOverride) {
    return { configured: false, connected: false, model, quotaBlocked: false, latencyMs: null, errorCode: 'MISSING_API_KEY' as const, errorMessage: 'OPENROUTER_API_KEY غير مضبوط في Secrets.', checkedAt };
  }
  const started = Date.now();
  try {
    const result = await callOpenRouterJson<{ status?: string }>({
      callKind: 'connection_ping',
      matchCount: 0,
      contextLabel: 'manual-connection-test',
      systemInstruction: 'Return a JSON object.',
      schemaContractInstruction: '{"status":"ok"}',
      contents: 'Reply with {"status":"ok"}',
      timeoutMs: 20_000,
      fetchOverride: options?.fetchOverride,
    });
    return { configured: configured || Boolean(options?.fetchOverride), connected: true, model: result.modelUsed, quotaBlocked: false, latencyMs: Date.now() - started, errorMessage: null, checkedAt: new Date().toISOString() };
  } catch (error) {
    const wrapped = error instanceof OpenRouterAnalystError ? error : new OpenRouterAnalystError(String(error), 'UPSTREAM_ERROR');
    return { configured: configured || Boolean(options?.fetchOverride), connected: false, model, quotaBlocked: wrapped.code === 'RATE_LIMITED', latencyMs: Date.now() - started, errorCode: wrapped.code, errorMessage: wrapped.message, checkedAt: new Date().toISOString() };
  }
}
