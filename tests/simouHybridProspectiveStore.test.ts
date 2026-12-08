import test from 'node:test';
import assert from 'node:assert/strict';
import { insertSupabaseValueIfAbsent } from '../server/supabaseStore.ts';

test('insertSupabaseValueIfAbsent is immutable when a fixture key already exists', async () => {
  const previousUrl = process.env.SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const originalFetch = globalThis.fetch;
  let stored: unknown = null;

  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'test-secret';
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'POST') {
      const row = JSON.parse(String(init?.body)) as { value: unknown };
      if (stored !== null) {
        return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }), { status: 409 });
      }
      stored = row.value;
      return new Response(null, { status: 201 });
    }
    if (method === 'GET') {
      return new Response(JSON.stringify(stored === null ? [] : [{ value: stored }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error('Unexpected mocked Supabase method: ' + method);
  }) as typeof fetch;

  try {
    const first = { eventId: 'event-123', predictedAt: '2026-12-08T10:00:00.000Z', lambdaHome: 1.4 };
    const attemptedReplacement = { ...first, predictedAt: '2026-12-08T11:00:00.000Z', lambdaHome: 2.2 };
    assert.equal(await insertSupabaseValueIfAbsent('simou_hybrid_v3_prospective', 'v1:event-123', first), true);
    assert.equal(await insertSupabaseValueIfAbsent('simou_hybrid_v3_prospective', 'v1:event-123', attemptedReplacement), false);
    assert.deepEqual(stored, first);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previousSecret;
  }
});
