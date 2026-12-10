import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createMinuteFivePrediction, settleMinuteFivePrediction } from '../server/minuteFiveExperiment.ts';
import {
  loadMinuteFiveRecord,
  listMinuteFiveRecords,
  saveMinuteFiveRecord,
  type MinuteFiveExperimentRecord,
} from '../server/minuteFiveExperimentStore.ts';

function fixture(storePath: string, eventId = '12345'): MinuteFiveExperimentRecord {
  return {
    schemaVersion: 1,
    date: '2026-12-10',
    eventId,
    leagueSlug: 'eng.1',
    homeTeamId: '10',
    awayTeamId: '20',
    homeTeamName: 'Home',
    awayTeamName: 'Away',
    kickoffAt: '2026-12-10T18:00:00.000Z',
    status: 'captured',
    checkedAt: '2026-12-10T18:05:00.000Z',
    persistence: 'local_only',
    prediction: createMinuteFivePrediction({
      eventId,
      state: 'in',
      minute: 5,
      homeScore: 0,
      awayScore: 0,
      lambdaHome: 1.2,
      lambdaAway: 0.9,
      capturedAt: '2026-12-10T18:05:00.000Z',
    }),
    minuteFiveSnapshot: {
      minute: 5,
      homeScore: 0,
      awayScore: 0,
      statusText: "5'",
      checkedAt: '2026-12-10T18:05:00.000Z',
    },
  };
}

function temporaryStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'minute-five-'));
  return { dir, file: path.join(dir, 'store.json') };
}

test('persists and reloads a minute-five record locally without claiming cloud durability', async () => {
  const temp = temporaryStore();
  try {
    const record = fixture(temp.file);
    const saved = await saveMinuteFiveRecord(record, temp.file, false);
    assert.equal(saved.cloudPersisted, false);
    assert.equal(saved.record.persistence, 'local_only');
    const loaded = await loadMinuteFiveRecord(record.date, record.eventId, temp.file, false);
    assert.equal(loaded?.eventId, record.eventId);
    assert.equal(loaded?.status, 'captured');
  } finally {
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('does not overwrite a captured prediction with a duplicate or unavailable record', async () => {
  const temp = temporaryStore();
  try {
    const record = fixture(temp.file);
    await saveMinuteFiveRecord(record, temp.file, false);
    const duplicate = await saveMinuteFiveRecord({
      ...record,
      status: 'unavailable',
      reason: 'duplicate attempt',
    }, temp.file, false);
    assert.equal(duplicate.skippedExisting, true);
    assert.equal(duplicate.record.status, 'captured');
    assert.equal(duplicate.record.reason, undefined);
  } finally {
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('allows exactly one captured-to-settled transition with a real final score', async () => {
  const temp = temporaryStore();
  try {
    const record = fixture(temp.file);
    await saveMinuteFiveRecord(record, temp.file, false);
    const settledPrediction = settleMinuteFivePrediction(record.prediction!, { home: 1, away: 0 });
    const settled = await saveMinuteFiveRecord({
      ...record,
      status: 'settled',
      prediction: settledPrediction,
      checkedAt: settledPrediction.settledAt!,
    }, temp.file, false);
    assert.equal(settled.record.status, 'settled');
    assert.deepEqual(settled.record.prediction?.finalScore, { home: 1, away: 0 });
    const second = await saveMinuteFiveRecord({
      ...record,
      status: 'settled',
      prediction: settledPrediction,
    }, temp.file, false);
    assert.equal(second.skippedExisting, true);
  } finally {
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});

test('lists only records from the requested Morocco calendar day', async () => {
  const temp = temporaryStore();
  try {
    await saveMinuteFiveRecord(fixture(temp.file, '12345'), temp.file, false);
    await saveMinuteFiveRecord({
      ...fixture(temp.file, '12346'),
      date: '2026-12-11',
    }, temp.file, false);
    const rows = await listMinuteFiveRecords('2026-12-10', temp.file, false);
    assert.deepEqual(rows.map((row) => row.eventId), ['12345']);
  } finally {
    fs.rmSync(temp.dir, { recursive: true, force: true });
  }
});
