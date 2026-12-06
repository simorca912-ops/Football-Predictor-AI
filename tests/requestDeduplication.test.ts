import assert from 'node:assert/strict';
import test from 'node:test';
import { runSingleFlight } from '../server/requestDeduplication.ts';

test('concurrent requests with the same key share one operation', async () => {
  const inFlight = new Map<string, Promise<number>>();
  let calls = 0;
  let release!: (value: number) => void;
  const task = () => {
    calls += 1;
    return new Promise<number>((resolve) => {
      release = resolve;
    });
  };

  const first = runSingleFlight(inFlight, 'match:123', task);
  const second = runSingleFlight(inFlight, 'match:123', task);
  await Promise.resolve();
  assert.equal(calls, 1);
  release(42);

  assert.deepEqual(await Promise.all([first, second]), [42, 42]);
  assert.equal(inFlight.size, 0);
});

test('failed operations are removed so a later retry can run', async () => {
  const inFlight = new Map<string, Promise<string>>();
  let calls = 0;

  await assert.rejects(
    runSingleFlight(inFlight, 'match:456', async () => {
      calls += 1;
      throw new Error('temporary failure');
    }),
    /temporary failure/
  );

  const retry = await runSingleFlight(inFlight, 'match:456', async () => {
    calls += 1;
    return 'recovered';
  });

  assert.equal(retry, 'recovered');
  assert.equal(calls, 2);
  assert.equal(inFlight.size, 0);
});

test('different match keys do not block each other', async () => {
  const inFlight = new Map<string, Promise<string>>();
  const [home, away] = await Promise.all([
    runSingleFlight(inFlight, 'match:home', async () => 'home'),
    runSingleFlight(inFlight, 'match:away', async () => 'away'),
  ]);

  assert.deepEqual([home, away], ['home', 'away']);
});
