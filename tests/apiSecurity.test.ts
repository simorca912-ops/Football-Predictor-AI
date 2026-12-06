import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response, NextFunction } from 'express';
import { createApiRateLimiter, isAdminApiTokenValid } from '../server/apiSecurity.ts';

function invokeLimiter(middleware: ReturnType<typeof createApiRateLimiter>, ip = '203.0.113.10') {
  const state = { statusCode: null as number | null, headers: {} as Record<string, string>, body: undefined as unknown, nextCalls: 0 };
  const req = { ip, socket: { remoteAddress: ip } } as unknown as Request;
  const res = {
    setHeader(name: string, value: string) { state.headers[name] = value; return this; },
    status(code: number) { state.statusCode = code; return this; },
    json(body: unknown) { state.body = body; return this; },
  } as unknown as Response;
  const next = (() => { state.nextCalls += 1; }) as NextFunction;
  middleware(req, res, next);
  return state;
}

test('admin token accepts only the exact Bearer secret', () => {
  assert.equal(isAdminApiTokenValid('Bearer secret-value', 'secret-value'), true);
  assert.equal(isAdminApiTokenValid('bearer secret-value', 'secret-value'), true);
  assert.equal(isAdminApiTokenValid('secret-value', 'secret-value'), false);
  assert.equal(isAdminApiTokenValid('Bearer wrong', 'secret-value'), false);
  assert.equal(isAdminApiTokenValid('Bearer secret-value-long', 'secret-value'), false);
  assert.equal(isAdminApiTokenValid('Bearer secret-value', ''), false);
});

test('rate limiter allows the configured number of requests and rejects the next', () => {
  const limiter = createApiRateLimiter({ windowMs: 60_000, maxRequests: 2, now: () => 10_000 });
  assert.equal(invokeLimiter(limiter).nextCalls, 1);
  assert.equal(invokeLimiter(limiter).nextCalls, 1);
  const blocked = invokeLimiter(limiter);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.nextCalls, 0);
  assert.equal(blocked.headers['Retry-After'], '60');
});

test('rate limiter isolates client IPs and resets after its window', () => {
  let now = 10_000;
  const limiter = createApiRateLimiter({ windowMs: 1_000, maxRequests: 1, now: () => now });
  assert.equal(invokeLimiter(limiter, '203.0.113.1').nextCalls, 1);
  assert.equal(invokeLimiter(limiter, '203.0.113.2').nextCalls, 1);
  assert.equal(invokeLimiter(limiter, '203.0.113.1').statusCode, 429);
  now += 1_001;
  assert.equal(invokeLimiter(limiter, '203.0.113.1').nextCalls, 1);
});
