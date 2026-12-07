import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  getMoroccoDayExpiry,
  loadBettingSlipReport,
  saveBettingSlipReport,
} from '../server/bettingSlipStore.ts';
import type { BettingSlipReport } from '../src/shared/types.ts';

const reportDate = '2026-12-04';
const sampleReport = {
  date: reportDate,
  selectedCount: 6,
  selections: [],
} as unknown as BettingSlipReport;

function makeStorePath() {
  return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'betting-slip-store-')), 'reports.json');
}

test('keeps the saved slip available until the next Morocco calendar day', () => {
  const expiry = getMoroccoDayExpiry(reportDate);
  const moroccoDateAtExpiry = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Casablanca',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(expiry));

  assert.equal(moroccoDateAtExpiry, '2026-12-05');
  assert.equal(getMoroccoDayExpiry(reportDate) > Date.parse('2026-12-04T00:00:00Z'), true);
});

test('persists the complete daily slip and reads it back before expiry', () => {
  const storePath = makeStorePath();
  const now = Date.parse('2026-12-04T12:00:00Z');

  saveBettingSlipReport(sampleReport, now, storePath);

  assert.deepEqual(loadBettingSlipReport(reportDate, now + 60_000, storePath), sampleReport);
});

test('returns no saved slip after the Morocco day expires', () => {
  const storePath = makeStorePath();
  const now = Date.parse('2026-12-04T12:00:00Z');

  saveBettingSlipReport(sampleReport, now, storePath);

  assert.equal(loadBettingSlipReport(reportDate, getMoroccoDayExpiry(reportDate), storePath), null);
});

test('discards the previous local betting-slip store schema after the cache version change', () => {
  const storePath = makeStorePath();
  fs.writeFileSync(storePath, JSON.stringify({
    version: 4,
    reports: {
      [reportDate]: {
        expiresAt: Date.parse('2026-12-05T00:00:00Z'),
        report: sampleReport,
      },
    },
  }));

  assert.equal(loadBettingSlipReport(reportDate, Date.parse('2026-12-04T12:00:00Z'), storePath), null);
});
