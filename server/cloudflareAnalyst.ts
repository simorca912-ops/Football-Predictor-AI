import type { GeminiCallKind, GroqConnectionCheck } from '../src/shared/types.ts';
import { GroqAnalystError, type GroqCallTelemetry } from './groqAnalyst.ts';

export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4/accounts';
export const DEFAULT_CLOUDFLARE_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const DEFAULT_TIMEOUT_MS = 90_000;
const MIN_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 180_000;
const CLOUDFLARE_QUOTA_COOLDOWN_MS = 24 * 60 * 60 * 1000;

interface CloudflareQuotaBlock {
  keyTail: string;
  keyLength: number;
  blockedUntilMs: number;
  message: string;
}

let cloudflareQuotaBlock: CloudflareQuotaBlock | null = null;

function getActiveCloudflareQuotaBlock(apiKey: string): CloudflareQuotaBlock | null {
  if (!cloudflareQuotaBlock) return null;
  if (
    !apiKey ||
    cloudflareQuotaBlock.keyLength !== apiKey.length ||
    cloudflareQuotaBlock.keyTail !== apiKey.slice(-4) ||
    Date.now() >= cloudflareQuotaBlock.blockedUntilMs
  ) {
    cloudflareQuotaBlock = null;
    return null;
  }
  return cloudflareQuotaBlock;
}

function markCloudflareQuotaBlocked(apiKey: string, message: string): void {
  if (!apiKey) return;
  cloudflareQuotaBlock = {
    keyTail: apiKey.slice(-4),
    keyLength: apiKey.length,
    blockedUntilMs: Date.now() + CLOUDFLARE_QUOTA_COOLDOWN_MS,
    message,
  };
}


export function resolveCloudflareConfig(): { apiKey: string; accountId: string; model: string; configured: boolean } {
  const apiKey = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? '';
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  const model = process.env.CLOUDFLARE_MODEL?.trim() || DEFAULT_CLOUDFLARE_MODEL;
  return { apiKey, accountId, model, configured: apiKey.length > 0 && accountId.length > 0 };
}

function getTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs)) {
    return Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(overrideMs)));
  }
  const raw = process.env.CLOUDFLARE_REQUEST_TIMEOUT_MS ?? '';
  const parsed = Number(raw);
  return raw.trim() && Number.isFinite(parsed) && parsed > 0
    ? Math.max(MIN_TIMEOUT_MS, Math.min(MAX_TIMEOUT_MS, Math.round(parsed)))
    : DEFAULT_TIMEOUT_MS;
}

export function extractJsonObject(raw: string): string {
  // Models may wrap JSON in Markdown fences, prepend prose, or omit the closing fence.
  const unfenced = raw
    .replace(/^\uFEFF/, '')
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  const start = unfenced.indexOf('{');
  if (start < 0) throw new Error('لم يُرجع Cloudflare كائن JSON صالحاً.');

  // Extract one balanced object while respecting braces inside quoted strings.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < unfenced.length; i += 1) {
    const char = unfenced[i];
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
      if (depth === 0) return unfenced.slice(start, i + 1);
    }
  }
  throw new Error('استجابة Cloudflare تحتوي على JSON غير مكتمل أو بدون قوس إغلاق.');
}

function classifyError(err: unknown, status: number | null): GroqAnalystError {
  const message = err instanceof Error ? err.message : String(err);
  if (status === 401 || status === 403) {
    return new GroqAnalystError(`Cloudflare رفض بيانات الدخول أو صلاحية Workers AI (${status}). تحقق من CLOUDFLARE_API_TOKEN وCLOUDFLARE_ACCOUNT_ID.`, 'INVALID_API_KEY', status);
  }
  if (status === 429 || /rate.?limit|quota|too many requests|neurons/i.test(message)) {
    return new GroqAnalystError('تم بلوغ حد الاستخدام أو الطلبات في Cloudflare Workers AI (429).', 'RATE_LIMITED', 429, true);
  }
  return new GroqAnalystError(`تعذر إتمام التحليل عبر Cloudflare Workers AI (${status ?? 'NETWORK'}): ${message}`, 'UPSTREAM_ERROR', status);
}

function endpoint(accountId: string): string {
  return `${CLOUDFLARE_API_BASE}/${encodeURIComponent(accountId)}/ai/v1/chat/completions`;
}

async function runCloudflarePrompt(params: {
  apiKey: string;
  accountId: string;
  model: string;
  messages: Array<{ role: 'system' | 'user'; content: string }>;
  maxTokens: number;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<{ response: string; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const response = await params.fetchImpl(endpoint(params.accountId), {
      method: 'POST',
      headers: { Authorization: `Bearer ${params.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: params.model,
        messages: params.messages,
        max_tokens: params.maxTokens,
        temperature: 0.2,
        // Gemma 4 otherwise spends the completion budget in reasoning_content and may
        // return an empty message.content. Disable thinking because this API needs final JSON.
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: controller.signal,
    });
    const bodyText = await response.text();
    let body: any = null;
    try { body = bodyText ? JSON.parse(bodyText) : null; } catch { body = null; }
    if (!response.ok || body?.success === false) {
      const message = body?.errors?.[0]?.message || body?.error?.message || bodyText.slice(0, 300) || `HTTP ${response.status}`;
      throw classifyError(new Error(message), response.status);
    }
    const content = body?.choices?.[0]?.message?.content ?? body?.result?.response;
    if (typeof content !== 'string' || !content.trim()) {
      const contentType = response.headers.get('content-type') || 'unknown';
      const bodyPreview = bodyText ? bodyText.slice(0, 400) : '[empty response body]';
      throw classifyError(
        new Error(`استجابة فارغة من Cloudflare Workers AI؛ content-type=${contentType}؛ body=${bodyPreview}`),
        response.status
      );
    }
    return { response: content, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

export async function callCloudflareJson<T>(params: {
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
  const { apiKey, accountId, model } = resolveCloudflareConfig();
  const key = apiKey || (params.fetchOverride ? 'test-cloudflare-override-key' : '');
  const effectiveAccountId = accountId || (params.fetchOverride ? 'test-account-id' : '');
  if (!key || !effectiveAccountId) {
    const err = new GroqAnalystError('يلزم ضبط CLOUDFLARE_API_TOKEN وCLOUDFLARE_ACCOUNT_ID في Secrets.', 'MISSING_API_KEY');
    params.onTelemetry?.({ outcome: 'failed', httpStatus: null, errorCode: 'MISSING_API_KEY', errorMessage: err.message, latencyMs: 0, model });
    throw err;
  }

  const activeQuotaBlock = params.fetchOverride ? null : getActiveCloudflareQuotaBlock(key);
  if (activeQuotaBlock) {
    const err = new GroqAnalystError(activeQuotaBlock.message, 'RATE_LIMITED', 429, true);
    params.onTelemetry?.({
      outcome: 'skipped_daily_quota', httpStatus: 429, errorCode: 'RATE_LIMITED',
      errorMessage: activeQuotaBlock.message, latencyMs: 0, model,
    });
    throw err;
  }

  const startedAt = Date.now();
  try {
    const result = await runCloudflarePrompt({
      apiKey: key,
      accountId: effectiveAccountId,
      model,
      messages: [
        { role: 'system', content: `${params.systemInstruction}\n\n${params.schemaContractInstruction}\nأعد كائن JSON صالحاً فقط دون أي نص إضافي خارج JSON.` },
        { role: 'user', content: params.contents },
      ],
      maxTokens: params.callKind === 'batch_slip' ? 3000 : 2400,
      timeoutMs: getTimeoutMs(params.timeoutMs),
      fetchImpl: params.fetchOverride ?? fetch,
    });
    const data = JSON.parse(extractJsonObject(result.response)) as T;
    const latencyMs = Date.now() - startedAt;
    params.onTelemetry?.({ outcome: 'success', httpStatus: result.status, errorMessage: null, latencyMs, model });
    return { data, modelUsed: model, latencyMs };
  } catch (err) {
    const wrapped = err instanceof GroqAnalystError ? err : classifyError(err, null);
    if (!params.fetchOverride && wrapped.code === 'RATE_LIMITED') {
      markCloudflareQuotaBlocked(key, wrapped.message);
    }
    params.onTelemetry?.({
      outcome: 'failed', httpStatus: wrapped.httpStatus, errorCode: wrapped.code,
      errorMessage: wrapped.message, latencyMs: Date.now() - startedAt, model,
    });
    throw wrapped;
  }
}

export async function verifyCloudflareConnection(options?: {
  bypassCache?: boolean;
  fetchOverride?: typeof fetch;
}): Promise<GroqConnectionCheck> {
  const { apiKey, accountId, model, configured } = resolveCloudflareConfig();
  const checkedAt = new Date().toISOString();
  const key = apiKey || (options?.fetchOverride ? 'test-cloudflare-override-key' : '');
  const effectiveAccountId = accountId || (options?.fetchOverride ? 'test-account-id' : '');
  if (!key || !effectiveAccountId) {
    return {
      configured: false, connected: false, model, quotaBlocked: false, latencyMs: null,
      errorCode: 'MISSING_API_KEY',
      errorMessage: 'CLOUDFLARE_API_TOKEN أو CLOUDFLARE_ACCOUNT_ID غير مضبوط في Secrets.',
      checkedAt,
    };
  }
  const activeQuotaBlock = options?.fetchOverride ? null : getActiveCloudflareQuotaBlock(key);
  if (activeQuotaBlock) {
    return {
      configured: configured || Boolean(options?.fetchOverride), connected: false, model,
      quotaBlocked: true, latencyMs: 0, errorCode: 'RATE_LIMITED',
      errorMessage: activeQuotaBlock.message, checkedAt,
    };
  }

  const startedAt = Date.now();
  try {
    await runCloudflarePrompt({
      apiKey: key,
      accountId: effectiveAccountId,
      model,
      messages: [{ role: 'user', content: 'Reply with OK only.' }],
      maxTokens: 8,
      timeoutMs: 20_000,
      fetchImpl: options?.fetchOverride ?? fetch,
    });
    if (!options?.fetchOverride) cloudflareQuotaBlock = null;
    return {
      configured: configured || Boolean(options?.fetchOverride), connected: true, model,
      quotaBlocked: false, latencyMs: Date.now() - startedAt,
      errorMessage: null, checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const wrapped = err instanceof GroqAnalystError ? err : classifyError(err, null);
    if (!options?.fetchOverride && wrapped.code === 'RATE_LIMITED') {
      markCloudflareQuotaBlocked(key, wrapped.message);
    }
    return {
      configured: configured || Boolean(options?.fetchOverride), connected: false, model,
      quotaBlocked: wrapped.code === 'RATE_LIMITED', latencyMs: Date.now() - startedAt,
      errorCode: wrapped.code, errorMessage: wrapped.message,
      checkedAt: new Date().toISOString(),
    };
  }
}
