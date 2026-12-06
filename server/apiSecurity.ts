import { timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler } from 'express';

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  now?: () => number;
}

interface RateLimitBucket {
  startedAt: number;
  count: number;
}

export function isAdminApiTokenValid(
  authorization: string | undefined,
  configuredToken = process.env.API_ADMIN_TOKEN
): boolean {
  if (!configuredToken || !authorization) return false;
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const supplied = Buffer.from(match[1], 'utf8');
  const expected = Buffer.from(configuredToken, 'utf8');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export const requireAdminApiToken: RequestHandler = (req, res, next) => {
  if (!process.env.API_ADMIN_TOKEN) {
    res.status(503).json({ error: 'الإجراءات الإدارية غير مفعلة: إعداد API_ADMIN_TOKEN مفقود على الخادم.' });
    return;
  }
  if (!isAdminApiTokenValid(req.get('authorization'))) {
    res.status(401).json({ error: 'غير مصرح: يلزم رمز الإدارة.' });
    return;
  }
  next();
};

/**
 * Per-process IP rate limiter. Multi-instance deployments should also enforce
 * a shared edge/distributed limit because each instance owns independent buckets.
 */
export function createApiRateLimiter(options: RateLimitOptions): RequestHandler {
  const { windowMs, maxRequests } = options;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, RateLimitBucket>();
  let requestsSinceCleanup = 0;

  return (req: Request, res, next) => {
    const currentTime = now();
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    let bucket = buckets.get(clientKey);

    if (!bucket || currentTime - bucket.startedAt >= windowMs || currentTime < bucket.startedAt) {
      bucket = { startedAt: currentTime, count: 0 };
      buckets.set(clientKey, bucket);
    }

    if (bucket.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (currentTime - bucket.startedAt)) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({ error: 'طلبات كثيرة بزاف. حاول من جديد من بعد.', retryAfterSeconds });
      return;
    }

    bucket.count += 1;
    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 256) {
      requestsSinceCleanup = 0;
      for (const [key, value] of buckets) {
        if (currentTime - value.startedAt >= windowMs * 2) buckets.delete(key);
      }
    }
    next();
  };
}
