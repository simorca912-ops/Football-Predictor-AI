import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getMatchAnalysisExpiry,
  loadMatchAnalysis,
  migrateMatchAnalysesForDate,
  saveMatchAnalysis,
} from '../server/matchAnalysisStore.ts';

function makeStorePath() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'match-analysis-store-')), 'analyses.json');
}

test('persists the complete match analysis and returns it on repeat visits', () => {
  const storePath = makeStorePath();
  const date = '2026-12-04';
  const now = Date.parse('2026-12-04T12:00:00Z');
  const analysis = {
    eventId: '123456',
    poisson: { homeWinProb: 48, drawProb: 27, awayWinProb: 25 },
    aiAnalysis: { provider: 'groq', modelName: 'test-model' },
  };

  saveMatchAnalysis(date, 'prediction:event:123456', analysis, now, storePath);
  assert.deepEqual(
    loadMatchAnalysis(date, 'prediction:event:123456', now + 60_000, storePath),
    analysis
  );
});

test('expires the saved analysis at the next Morocco-local midnight', () => {
  const storePath = makeStorePath();
  const date = '2026-12-04';
  const now = Date.parse('2026-12-04T12:00:00Z');

  saveMatchAnalysis(date, 'prediction:event:123456', { saved: true }, now, storePath);
  assert.equal(
    loadMatchAnalysis(date, 'prediction:event:123456', getMatchAnalysisExpiry(date), storePath),
    null
  );
});

test('removes previous-day analyses when saving a new Morocco day', () => {
  const storePath = makeStorePath();
  const dayOne = '2026-12-04';
  const dayTwo = '2026-12-05';

  saveMatchAnalysis(dayOne, 'prediction:event:1', { day: 1 }, Date.parse('2026-12-04T12:00:00Z'), storePath);
  saveMatchAnalysis(dayTwo, 'prediction:event:2', { day: 2 }, Date.parse('2026-12-05T12:00:00Z'), storePath);

  assert.equal(loadMatchAnalysis(dayOne, 'prediction:event:1', Date.parse('2026-12-05T12:01:00Z'), storePath), null);
  assert.deepEqual(loadMatchAnalysis(dayTwo, 'prediction:event:2', Date.parse('2026-12-05T12:01:00Z'), storePath), { day: 2 });
});

test('migrates legacy same-day analyses once and validates the requested date', () => {
  const storePath = makeStorePath();
  const date = '2026-12-06';
  const now = Date.parse('2026-12-06T12:00:00Z');
  const first = { poisson: { homeWinProb: 51 }, aiAnalysis: { provider: 'groq' } };
  const second = { poisson: { homeWinProb: 62 }, aiAnalysis: null };

  fs.writeFileSync(storePath, JSON.stringify({
    version: 4,
    days: {
      [date]: {
        'match:one': { expiresAt: getMatchAnalysisExpiry(date), savedAt: new Date(now).toISOString(), analysis: first },
        'match:two': { expiresAt: getMatchAnalysisExpiry(date), savedAt: new Date(now).toISOString(), analysis: second },
      },
    },
  }));

  assert.equal(migrateMatchAnalysesForDate(date, storePath), 2);
  assert.deepEqual(loadMatchAnalysis(date, 'match:one', now, storePath), first);
  assert.deepEqual(loadMatchAnalysis(date, 'match:two', now, storePath), second);
  assert.equal(migrateMatchAnalysesForDate(date, storePath), 0);
  assert.throws(() => migrateMatchAnalysesForDate('not-a-date', storePath), /Invalid date/);
});
