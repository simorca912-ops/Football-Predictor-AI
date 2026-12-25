export class SafeFetchError extends Error {
  public readonly status: number;
  public readonly isHtmlResponse: boolean;
  public readonly requestUrl: string;

  constructor(message: string, status: number, requestUrl: string, isHtmlResponse = false) {
    super(message);
    this.name = 'SafeFetchError';
    this.status = status;
    this.requestUrl = requestUrl;
    this.isHtmlResponse = isHtmlResponse;
  }
}

export async function safeFetchJson<T>(
  input: RequestInfo | URL,
  init?: RequestInit,
  fallbackErrorMsg = 'تعذر الاتصال بالخادم وقراءة البيانات',
  onResponse?: (response: Response) => void
): Promise<T> {
  const res = await fetch(input, init);
  onResponse?.(res);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();
  const looksLikeHtml =
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<');

  if (looksLikeHtml || (contentType.includes('text/html') && !contentType.includes('application/json'))) {
    console.warn('[safeFetchJson] Received HTML instead of JSON:', {
      url: typeof input === 'string' ? input : String(input),
      status: res.status,
      contentType,
      preview: trimmed.slice(0, 180),
    });
    throw new SafeFetchError(
      `الخادم أعاد صفحة HTML بدلاً من بيانات JSON (رمز الاستجابة ${res.status}). يرجى إعادة المحاولة بعد لحظات.`,
      res.status,
      typeof input === 'string' ? input : String(input),
      true
    );
  }

  let parsed: unknown = null;
  if (trimmed.length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch (parseErr) {
      console.warn('[safeFetchJson] Invalid JSON body from server:', {
        url: typeof input === 'string' ? input : String(input),
        status: res.status,
        contentType,
        preview: trimmed.slice(0, 180),
        parseErr,
      });
      throw new SafeFetchError(
        `استجابة الخادم غير صالحة بصيغة JSON (رمز الاستجابة ${res.status}).`,
        res.status,
        typeof input === 'string' ? input : String(input),
        false
      );
    }
  }

  const errorField =
    parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
      ? (parsed as { error: string }).error
      : null;

  if (!res.ok) {
    throw new SafeFetchError(
      errorField || `${fallbackErrorMsg} (رمز الاستجابة ${res.status})`,
      res.status,
      typeof input === 'string' ? input : String(input),
      false
    );
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new SafeFetchError(
      `${fallbackErrorMsg} (استجابة فارغة من الخادم)`,
      res.status,
      typeof input === 'string' ? input : String(input),
      false
    );
  }

  return parsed as T;
}
