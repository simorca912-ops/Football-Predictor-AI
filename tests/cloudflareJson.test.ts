import assert from 'node:assert/strict';
import test from 'node:test';
import { callCloudflareJson, extractJsonObject } from '../server/cloudflareAnalyst.ts';

test('extracts JSON wrapped in a markdown json fence', () => {
  assert.equal(extractJsonObject('```json\n{"ok":true,"count":3}\n```'), '{"ok":true,"count":3}');
});

test('extracts a JSON object when the model adds a short preface', () => {
  assert.equal(extractJsonObject('Here is the result:\n```json\n{"ok":true}\n```'), '{"ok":true}');
});

test('keeps braces inside quoted JSON strings intact', () => {
  assert.equal(extractJsonObject('```json\n{"message":"value with } and { braces"}\n```'), '{"message":"value with } and { braces"}');
});

test('reports incomplete JSON clearly', () => {
  assert.throws(() => extractJsonObject('```json\n{"ok":true\n```'), /غير مكتمل/);
});


test('Cloudflare Gemma request disables thinking and returns final JSON content', async () => {
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  process.env.CLOUDFLARE_API_TOKEN = 'test-token';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account';
  const sentBodies: Record<string, unknown>[] = [];
  try {
    const result = await callCloudflareJson<{ ok: boolean }>({
      callKind: 'single_stage2',
      matchCount: 1,
      contextLabel: 'cloudflare-thinking-disabled-test',
      systemInstruction: 'Return JSON only.',
      schemaContractInstruction: '{"ok": boolean}',
      contents: '{"input": true}',
      fetchOverride: async (_url, init) => {
        sentBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(JSON.stringify({
          choices: [{ message: { content: '{"ok":true}', reasoning_content: 'internal reasoning is not the answer' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    assert.deepEqual((sentBodies[0]?.chat_template_kwargs as Record<string, unknown>)?.enable_thinking, false);
    assert.equal(result.data.ok, true);
  } finally {
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
  }
});

test('Cloudflare does not mistake reasoning_content for a final answer', async () => {
  const previousToken = process.env.CLOUDFLARE_API_TOKEN;
  const previousAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  process.env.CLOUDFLARE_API_TOKEN = 'test-token';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'test-account';
  try {
    await assert.rejects(
      callCloudflareJson({
        callKind: 'single_stage2',
        matchCount: 1,
        contextLabel: 'cloudflare-no-reasoning-fallback-test',
        systemInstruction: 'Return JSON only.',
        schemaContractInstruction: '{"ok": boolean}',
        contents: '{"input": true}',
        fetchOverride: async () => new Response(JSON.stringify({
          choices: [{ message: { content: '', reasoning_content: '{"ok":true}' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } }),
      }),
      /استجابة فارغة/
    );
  } finally {
    if (previousToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = previousToken;
    if (previousAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = previousAccount;
  }
});
