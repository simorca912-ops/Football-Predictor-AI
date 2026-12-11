import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import {
  acquireLearningShadowLease,
  getSupabaseStorageStatus,
  releaseLearningShadowLease,
} from './supabaseStore.ts';

const key = 'integration-check:' + randomUUID();
const ownerA = randomUUID();
const ownerB = randomUUID();

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error('[Learning shadow lease check] ' + message);
}

try {
  if (!getSupabaseStorageStatus().configured) {
    throw new Error('Configure server-side SUPABASE_URL and SUPABASE_SECRET_KEY before running this check.');
  }
  assert(await acquireLearningShadowLease(key, ownerA, 30), 'first owner could not acquire a free lease');
  assert(!(await acquireLearningShadowLease(key, ownerB, 30)), 'second owner acquired a lease held by owner A');
  assert(!(await releaseLearningShadowLease(key, ownerB)), 'non-owner released owner A lease');
  assert(await releaseLearningShadowLease(key, ownerA), 'owner A could not release its lease');
  assert(await acquireLearningShadowLease(key, ownerB, 1), 'owner B could not acquire the released lease');
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  assert(await acquireLearningShadowLease(key, ownerA, 30), 'expired lease was not reclaimed');
  assert(!(await releaseLearningShadowLease(key, ownerB)), 'expired owner released the reclaimed lease');
  assert(await releaseLearningShadowLease(key, ownerA), 'new owner could not release reclaimed lease');
  console.info('[Learning shadow lease check] PASS: acquire, contention, owner-only release, expiry, and reclaim.');
} catch (error) {
  console.error('[Learning shadow lease check] FAIL:', error);
  process.exitCode = 1;
}
