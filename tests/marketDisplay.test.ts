import assert from 'node:assert/strict';
import test from 'node:test';
import { formatMarketPercent, getAiProviderLabel } from '../src/shared/marketDisplay.ts';

test('market percentages are rounded for display without exposing floating-point tails', () => {
  assert.equal(formatMarketPercent(34.400000000000006), '34.4%');
  assert.equal(formatMarketPercent(76), '76.0%');
  assert.equal(formatMarketPercent(34.46), '34.5%');
  assert.equal(formatMarketPercent(null), '—');
  assert.equal(formatMarketPercent(Number.NaN), '—');
});

test('AI provider labels identify all supported providers and Poisson-only mode', () => {
  assert.equal(getAiProviderLabel('gemini'), 'Gemini');
  assert.equal(getAiProviderLabel('groq'), 'Groq');
  assert.equal(getAiProviderLabel('cloudflare'), 'Cloudflare Workers AI');
  assert.equal(getAiProviderLabel('openrouter'), 'OpenRouter');
  assert.equal(getAiProviderLabel('poisson'), 'Poisson فقط');
  assert.equal(getAiProviderLabel(undefined), 'غير محدد');
});
