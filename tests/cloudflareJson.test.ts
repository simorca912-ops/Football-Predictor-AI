import assert from 'node:assert/strict';
import test from 'node:test';
import { extractJsonObject } from '../server/cloudflareAnalyst.ts';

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
