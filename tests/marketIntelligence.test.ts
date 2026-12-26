import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  indexMarketForecastRecords,
  matchesMarketForecastFixture,
  parseMarketForecastRecord,
} from '../src/shared/marketIntelligence.ts';

function validRecord(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: 'prospective-market-forecast-v1',
    event_id: 'fixture-123',
    kickoff_utc: '2026-12-28T18:00:00.000Z',
    forecasted_at_utc: '2026-12-28T10:00:00.000Z',
    utc_date: '2026-12-28',
    competition: 'eng.1',
    home_team_id: 'home-1',
    away_team_id: 'away-2',
    status: 'selected',
    selected_market: 'TOTAL_U3.5',
    selected_probability: 0.84,
    candidate_count: 34,
    eligible_candidate_count: 2,
    odds_used: false,
    ...overrides,
  };
}

test('accepts a valid odds-free forecast with the six-hour barrier', () => {
  const parsed = parseMarketForecastRecord(validRecord());
  assert.equal(parsed?.event_id, 'fixture-123');
  assert.equal(parsed?.selected_probability, 0.84);
});

test('rejects records that declare odds usage', () => {
  assert.equal(parseMarketForecastRecord(validRecord({ odds_used: true })), null);
});

test('rejects forecasts issued inside the six-hour barrier', () => {
  assert.equal(
    parseMarketForecastRecord(validRecord({ forecasted_at_utc: '2026-12-28T13:00:00.000Z' })),
    null,
  );
});

test('rejects a UTC date that does not match kickoff', () => {
  assert.equal(parseMarketForecastRecord(validRecord({ utc_date: '2026-12-27' })), null);
});

test('requires an explicit market and probability for selected records', () => {
  assert.equal(
    parseMarketForecastRecord(validRecord({ selected_market: null, selected_probability: null })),
    null,
  );
});

test('requires abstentions to carry no selected market or probability', () => {
  assert.equal(
    parseMarketForecastRecord(validRecord({ status: 'abstain', selected_market: 'TOTAL_U3.5', selected_probability: 0.84 })),
    null,
  );
});

test('rejects conflicting duplicate event IDs instead of choosing either forecast', () => {
  const first = validRecord();
  const second = validRecord({ selected_market: 'BTTS_NO', selected_probability: 0.81 });
  assert.equal(indexMarketForecastRecords([first, second]).has('fixture-123'), false);
});

test('keeps one copy of identical duplicate event IDs', () => {
  const first = validRecord();
  const duplicate = { ...first };
  const indexed = indexMarketForecastRecords([first, duplicate]);
  assert.equal(indexed.size, 1);
  assert.equal(indexed.get('fixture-123')?.selected_market, 'TOTAL_U3.5');
});


test('matches a saved forecast only to the exact kickoff and team identities', () => {
  const record = parseMarketForecastRecord(validRecord());
  assert.ok(record);
  assert.equal(matchesMarketForecastFixture(record, {
    date: '2026-12-28T18:00:00.000Z',
    homeTeamId: 'home-1',
    awayTeamId: 'away-2',
  }), true);
  assert.equal(matchesMarketForecastFixture(record, {
    date: '2026-12-29T18:00:00.000Z',
    homeTeamId: 'home-1',
    awayTeamId: 'away-2',
  }), false);
  assert.equal(matchesMarketForecastFixture(record, {
    date: '2026-12-28T18:00:00.000Z',
    homeTeamId: 'different-home',
    awayTeamId: 'away-2',
  }), false);
});


test('accepts Arm B only when it retains Arm A selected market', () => {
  const armA = { status: 'selected', selected_market: 'TOTAL_U3.5', selected_probability: 0.84 };
  const armB = { status: 'selected', selected_market: 'TOTAL_U3.5', selected_probability: 0.81 };
  assert.ok(parseMarketForecastRecord(validRecord({ arm_a: armA, arm_b: armB })));
  assert.equal(
    parseMarketForecastRecord(validRecord({
      arm_a: armA,
      arm_b: { ...armB, selected_market: 'BTTS_NO' },
    })),
    null,
  );
});

test('rejects Arm B selection when Arm A abstained', () => {
  assert.equal(parseMarketForecastRecord(validRecord({
    status: 'abstain',
    selected_market: null,
    selected_probability: null,
    arm_a: { status: 'abstain', selected_market: null, selected_probability: null },
    arm_b: { status: 'selected', selected_market: 'TOTAL_U3.5', selected_probability: 0.81 },
  })), null);
});


test('parses permanent schedule exclusions and ignores duplicate event IDs', async () => {
  const { parseMarketScheduleRevisionLedger } = await import('../src/shared/marketIntelligence.ts');
  const row = (eventId: string, revisionId: string) => JSON.stringify({
    schema_version: 'prospective-schedule-revision-v1',
    revision_id: revisionId,
    event_id: eventId,
    forecast_bytes_changed: false,
    odds_used: false,
  });
  assert.deepEqual(
    parseMarketScheduleRevisionLedger([row('event-b', 'rev-2'), row('event-a', 'rev-1'), row('event-b', 'rev-3')].join('\\n')),
    ['event-a', 'event-b'],
  );
});

test('fails closed on malformed or non-immutable schedule revision rows', async () => {
  const { parseMarketScheduleRevisionLedger } = await import('../src/shared/marketIntelligence.ts');
  assert.throws(() => parseMarketScheduleRevisionLedger('{bad json'), /Invalid schedule revision JSONL row/);
  assert.throws(() => parseMarketScheduleRevisionLedger(JSON.stringify({
    schema_version: 'prospective-schedule-revision-v1',
    revision_id: 'rev-1',
    event_id: 'event-a',
    forecast_bytes_changed: true,
    odds_used: false,
  })), /Invalid schedule revision record/);
});
