import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEspnMatchStatus } from '../src/shared/matchStatus.ts';

function summary(state: string, completed = false, homeScore = '0', awayScore = '0') {
  return {
    header: {
      id: '12345',
      competitions: [{
        status: { type: { state, completed, shortDetail: state.toUpperCase(), detail: undefined as string | undefined } },
        competitors: [
          { id: '10', homeAway: 'home', score: homeScore },
          { id: '20', homeAway: 'away', score: awayScore },
        ],
      }],
    },
  };
}

test('recognizes a finished match and preserves its real score', () => {
  const result = parseEspnMatchStatus(summary('post', true, '4', '3'), '12345', '10', '20', '2026-12-06T18:30:00.000Z');
  assert.equal(result.state, 'post');
  assert.equal(result.homeScore, 4);
  assert.equal(result.awayScore, 3);
});

test('recognizes a live match with its current score', () => {
  const result = parseEspnMatchStatus(summary('in', false, '2', '1'), '12345', '10', '20');
  assert.equal(result.state, 'in');
  assert.equal(result.homeScore, 2);
  assert.equal(result.awayScore, 1);
});

test('allows only an explicitly scheduled pre-match fixture', () => {
  const result = parseEspnMatchStatus(summary('pre'), '12345', '10', '20');
  assert.equal(result.state, 'pre');
});

test('fails closed when event or team identity does not match', () => {
  const wrongEvent = parseEspnMatchStatus(summary('pre'), '99999', '10', '20');
  const wrongTeams = parseEspnMatchStatus(summary('pre'), '12345', '11', '20');
  assert.equal(wrongEvent.state, 'unknown');
  assert.equal(wrongTeams.state, 'unknown');
});

test('does not assume pre-match when ESPN omits lifecycle state', () => {
  const data = JSON.parse(JSON.stringify(summary('pre')));
  delete data.header.competitions[0].status.type.state;
  const result = parseEspnMatchStatus(data, '12345', '10', '20');
  assert.equal(result.state, 'unknown');
});


test('extracts minute five only from an explicit ESPN minute label', () => {
  const atFive = summary('in');
  atFive.header.competitions[0].status.type.shortDetail = "5'";
  assert.equal(parseEspnMatchStatus(atFive, '12345', '10', '20').minute, 5);
  const atSix = summary('in');
  atSix.header.competitions[0].status.type.shortDetail = "6'";
  assert.equal(parseEspnMatchStatus(atSix, '12345', '10', '20').minute, 6);
  const detailOnly = summary('in');
  detailOnly.header.competitions[0].status.type.shortDetail = '1st Half';
  detailOnly.header.competitions[0].status.type.detail = '5th minute';
  assert.equal(parseEspnMatchStatus(detailOnly, '12345', '10', '20').minute, 5);
  assert.equal(parseEspnMatchStatus(summary('in'), '12345', '10', '20').minute, null);
});
