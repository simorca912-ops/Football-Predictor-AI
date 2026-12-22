import assert from 'node:assert/strict';
import test from 'node:test';
import { listSupabaseValuesByKeyPattern } from '../server/supabaseStore.ts';

test('Supabase key-pattern listing reads every page beyond the 1,000-row cap', async () => {
  const previousUrl = process.env.SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const previousFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'test-secret';

  const total = 2505;
  const requestedRanges: string[] = [];
  globalThis.fetch = async (_input, init) => {
    const headers = new Headers(init?.headers);
    const range = headers.get('Range') ?? '';
    requestedRanges.push(range);
    const [start, end] = range.split('-').map(Number);
    const page = Array.from(
      { length: Math.max(0, Math.min(end + 1, total) - start) },
      (_, index) => {
        const id = start + index;
        return { key: `match:${id}`, value: { id } };
      }
    );
    return new Response(JSON.stringify(page), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const rows = await listSupabaseValuesByKeyPattern<{ id: number }>('match_analysis', '*');
    assert.equal(rows.length, total);
    assert.equal(rows[0].key, 'match:0');
    assert.equal(rows[rows.length - 1]?.key, 'match:2504');
    assert.deepEqual(requestedRanges, ['0-999', '1000-1999', '2000-2999']);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previousSecret;
  }
});

test('Supabase key-pattern listing stops after a short final page', async () => {
  const previousUrl = process.env.SUPABASE_URL;
  const previousSecret = process.env.SUPABASE_SECRET_KEY;
  const previousFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_SECRET_KEY = 'test-secret';
  let calls = 0;

  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify([{ key: 'one', value: 1 }, { key: 'two', value: 2 }]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const rows = await listSupabaseValuesByKeyPattern<number>('daily_home', '*');
    assert.equal(rows.length, 2);
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = previousSecret;
  }
});
