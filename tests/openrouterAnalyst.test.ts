import assert from 'node:assert/strict';
import test from 'node:test';
import { callOpenRouterJson } from '../server/openrouterAnalyst.ts';

const baseParams = {
  callKind: 'single_stage1' as const,
  matchCount: 1,
  contextLabel: 'openrouter-json-test',
  systemInstruction: 'Return JSON.',
  schemaContractInstruction: '{"value": number}',
  contents: 'Return {"value": 7}.',
};

function responseWithContent(content: string, finishReason = 'stop') {
  return new Response(JSON.stringify({
    model: 'test-model',
    choices: [{ finish_reason: finishReason, message: { content } }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

test('retries once when OpenRouter returns truncated JSON, then parses the complete response', async () => {
  let calls = 0;
  const tokenBudgets: number[] = [];
  const telemetry: Array<{ outcome: string; errorMessage: string | null }> = [];
  const fetchOverride: typeof fetch = async (_input, init) => {
    calls += 1;
    const request = JSON.parse(String(init?.body));
    tokenBudgets.push(request.max_tokens);
    return calls === 1
      ? responseWithContent('{"value": 1.25')
      : responseWithContent('{"value": 7}');
  };

  const result = await callOpenRouterJson<{ value: number }>({
    ...baseParams,
    fetchOverride,
    onTelemetry: (entry) => telemetry.push({ outcome: entry.outcome, errorMessage: entry.errorMessage }),
  });

  assert.deepEqual(result.data, { value: 7 });
  assert.equal(calls, 2);
  assert.ok(tokenBudgets[1] > tokenBudgets[0]);
  assert.deepEqual(telemetry, [{ outcome: 'success', errorMessage: null }]);
});

test('extracts a valid JSON object wrapped in a Markdown code fence', async () => {
  const result = await callOpenRouterJson<{ value: number }>({
    ...baseParams,
    fetchOverride: async () => responseWithContent('```json\n{"value": 9}\n```'),
  });

  assert.deepEqual(result.data, { value: 9 });
});


test('retries when OpenRouter returns empty content with finish_reason=length', async () => {
  let calls = 0;
  const tokenBudgets: number[] = [];
  const fetchOverride: typeof fetch = async (_input, init) => {
    calls += 1;
    const request = JSON.parse(String(init?.body));
    tokenBudgets.push(request.max_tokens);
    return calls === 1
      ? responseWithContent('', 'length')
      : responseWithContent('{"value": 11}');
  };

  const result = await callOpenRouterJson<{ value: number }>({
    ...baseParams,
    fetchOverride,
  });

  assert.deepEqual(result.data, { value: 11 });
  assert.equal(calls, 2);
  assert.ok(tokenBudgets[1] > tokenBudgets[0]);
});

test('does not retry an empty OpenRouter response unless finish_reason is length', async () => {
  let calls = 0;
  await assert.rejects(
    callOpenRouterJson({
      ...baseParams,
      fetchOverride: async () => {
        calls += 1;
        return responseWithContent('', 'stop');
      },
    }),
    /استجابة فارغة من OpenRouter/
  );
  assert.equal(calls, 1);
});
