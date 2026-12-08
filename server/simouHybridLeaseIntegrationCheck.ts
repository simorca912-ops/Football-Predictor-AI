import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import {
  acquireSimouHybridLease,
  getSupabaseStorageStatus,
  releaseSimouHybridLease,
} from './supabaseStore.ts';

const key = 'integration-check:' + randomUUID();
const ownerA = randomUUID();
const ownerB = randomUUID();

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error('[Hybrid lease integration check] ' + message);
}

try {
  if (!getSupabaseStorageStatus().configured) {
    throw new Error('Configure server-side Supabase URL and service-role secret before running this check.');
  }

  assert(await acquireSimouHybridLease(key, ownerA, 30), 'first owner could not acquire a free lease');
  assert(!(await acquireSimouHybridLease(key, ownerB, 30)), 'second owner acquired a lease already held by owner A');
  assert(!(await releaseSimouHybridLease(key, ownerB)), 'non-owner released owner A lease');
  assert(await releaseSimouHybridLease(key, ownerA), 'owner A could not release its lease');
  assert(await acquireSimouHybridLease(key, ownerB, 1), 'owner B could not acquire the released lease');

  await new Promise(resolve => setTimeout(resolve, 1_200));
  assert(await acquireSimouHybridLease(key, ownerA, 30), 'expired lease was not reclaimed');
  assert(!(await releaseSimouHybridLease(key, ownerB)), 'expired previous owner released the reclaimed lease');
  assert(await releaseSimouHybridLease(key, ownerA), 'new owner could not release reclaimed lease');

  console.info('[Hybrid lease integration check] PASS: acquire, contention, owner-only release, expiry, and reclaim.');
} catch (error) {
  console.error('[Hybrid lease integration check] FAIL:', error);
  process.exitCode = 1;
}
