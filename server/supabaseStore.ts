const TABLE = 'app_data';

function config() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/$/, '');
  const secret = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, secret, configured: Boolean(url && secret) };
}

export function getSupabaseStorageStatus() {
  const { url, configured } = config();
  let projectHost: string | null = null;
  let validUrl = false;
  try {
    const parsed = new URL(url);
    validUrl = parsed.protocol === 'https:' && parsed.hostname.endsWith('.supabase.co');
    projectHost = validUrl ? parsed.host : null;
  } catch {
    validUrl = false;
  }
  return {
    configured: configured && validUrl,
    connected: false,
    mode: configured && validUrl ? 'supabase-pending-check' : 'local-fallback',
    projectHost,
  };
}

function headers(secret: string, extra: Record<string, string> = {}) {
  return {
    apikey: secret,
    Authorization: `Bearer ${secret}`,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function request(path: string, init: RequestInit = {}) {
  const { url, secret, configured } = config();
  if (!configured) throw new Error('Supabase storage is not configured: set SUPABASE_URL and SUPABASE_SECRET_KEY on the server.');
  const response = await fetch(`${url}/rest/v1/${TABLE}${path}`, {
    ...init,
    headers: headers(secret, (init.headers || {}) as Record<string, string>),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Supabase REST request failed (${response.status}): ${detail}`);
  }
  return response;
}

export async function readSupabaseValue<T>(bucket: string, key: string): Promise<T | null> {
  const query = new URLSearchParams({
    bucket: `eq.${bucket}`,
    key: `eq.${key}`,
    select: 'value',
    limit: '1',
  });
  const response = await request(`?${query.toString()}`, { method: 'GET' });
  const rows = (await response.json()) as Array<{ value: T }>;
  return rows[0]?.value ?? null;
}

export async function writeSupabaseValue(bucket: string, key: string, value: unknown): Promise<void> {
  await request('?on_conflict=bucket,key', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ bucket, key, value, updated_at: new Date().toISOString() }),
  });
}

/** Deletes prior-day rows from the daily app buckets, retaining only the current Morocco day. */
export async function deleteExpiredSupabaseDailyData(currentDate: string): Promise<void> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(currentDate)) {
    throw new Error('Invalid current date for Supabase daily cleanup');
  }

  const matchAnalysisQuery = new URLSearchParams({
    bucket: 'eq.match_analysis',
    key: `not.like.*:${currentDate}:*`,
  });
  await request(`?${matchAnalysisQuery.toString()}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });

  for (const bucket of ['daily_home', 'betting_slips', 'quota20_slips'] as const) {
    const query = new URLSearchParams({
      bucket: `eq.${bucket}`,
      key: `not.like.*:${currentDate}`,
    });
    await request(`?${query.toString()}`, {
      method: 'DELETE',
      headers: { Prefer: 'return=minimal' },
    });
  }
}


export async function listSupabaseValuesByKeyPattern<T>(
  bucket: string,
  keyPattern: string
): Promise<Array<{ key: string; value: T }>> {
  const query = new URLSearchParams({
    bucket: `eq.${bucket}`,
    key: `like.${keyPattern}`,
    select: 'key,value',
    limit: '1000',
  });
  const response = await request(`?${query.toString()}`, { method: 'GET' });
  return (await response.json()) as Array<{ key: string; value: T }>;
}

/**
 * Reads every matching app_data row in bounded PostgREST pages.
 * The explicit truncation flag prevents callers from silently treating a partial ledger as complete.
 */
export async function listSupabaseValuesByKeyPatternPaged<T>(
  bucket: string,
  keyPattern: string,
  pageSize = 1000,
  maxPages = 1000
): Promise<{ records: Array<{ key: string; value: T }>; truncated: boolean }> {
  const safePageSize = Math.max(1, Math.min(1000, Math.floor(pageSize)));
  const safeMaxPages = Math.max(1, Math.min(1000, Math.floor(maxPages)));
  const records: Array<{ key: string; value: T }> = [];
  for (let page = 0; page < safeMaxPages; page++) {
    const query = new URLSearchParams({
      bucket: `eq.${bucket}`,
      key: `like.${keyPattern}`,
      select: 'key,value',
      order: 'key.asc',
      limit: String(safePageSize),
      offset: String(page * safePageSize),
    });
    const response = await request(`?${query.toString()}`, { method: 'GET' });
    const rows = (await response.json()) as Array<{ key: string; value: T }>;
    records.push(...rows);
    if (rows.length < safePageSize) return { records, truncated: false };
  }
  return { records, truncated: true };
}

export async function checkSupabaseStorageConnection() {
  const status = getSupabaseStorageStatus();
  if (!status.configured) {
    return { ...status, note: 'Add SUPABASE_URL and SUPABASE_SECRET_KEY in server-side Secrets.' };
  }
  try {
    const query = new URLSearchParams({ select: 'bucket', limit: '1' });
    await request(`?${query.toString()}`, { method: 'GET' });
    return { ...status, connected: true, mode: 'supabase', note: 'Cloud storage is reachable.' };
  } catch (error) {
    return {
      ...status,
      connected: false,
      mode: 'supabase-error',
      note: error instanceof Error ? error.message : 'Supabase connection failed.',
    };
  }
}


/** Acquire a cross-instance lease using an atomic Postgres RPC. */
export async function acquireLearningShadowLease(key: string, owner: string, leaseSeconds: number): Promise<boolean> {
  if (!key.trim() || !owner.trim() || !Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3600) {
    throw new Error('Invalid learning shadow worker lease request.');
  }
  const { url, secret, configured } = config();
  if (!configured) throw new Error('Supabase storage is not configured for the learning shadow worker lease.');
  const response = await fetch(`${url}/rest/v1/rpc/acquire_learning_shadow_lease`, {
    method: 'POST', headers: headers(secret),
    body: JSON.stringify({ p_key: key, p_owner: owner, p_lease_seconds: leaseSeconds }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Learning shadow lease acquisition failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  const result = await response.json() as boolean | boolean[];
  return Array.isArray(result) ? result[0] === true : result === true;
}

/** Release only the lease still owned by this worker invocation. */
export async function releaseLearningShadowLease(key: string, owner: string): Promise<boolean> {
  const { url, secret, configured } = config();
  if (!configured) throw new Error('Supabase storage is not configured for the learning shadow worker lease.');
  const response = await fetch(`${url}/rest/v1/rpc/release_learning_shadow_lease`, {
    method: 'POST', headers: headers(secret),
    body: JSON.stringify({ p_key: key, p_owner: owner }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Learning shadow lease release failed (${response.status}): ${(await response.text()).slice(0, 500)}`);
  const result = await response.json() as boolean | boolean[];
  return Array.isArray(result) ? result[0] === true : result === true;
}
