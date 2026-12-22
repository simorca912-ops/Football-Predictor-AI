const TABLE = 'app_data';
const SUPABASE_PAGE_SIZE = 1000;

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

/**
 * Reads every matching row using PostgREST Range pagination.
 * Supabase's default response cap is commonly 1,000 rows, so a single GET
 * silently omitted older rows from migrations once a bucket exceeded that cap.
 */
export async function listSupabaseValuesByKeyPattern<T>(
  bucket: string,
  keyPattern: string
): Promise<Array<{ key: string; value: T }>> {
  const query = new URLSearchParams({
    bucket: `eq.${bucket}`,
    key: `like.${keyPattern}`,
    select: 'key,value',
    limit: String(SUPABASE_PAGE_SIZE),
  });
  const rows: Array<{ key: string; value: T }> = [];
  const seenKeys = new Set<string>();

  for (let offset = 0; ; offset += SUPABASE_PAGE_SIZE) {
    const response = await request(`?${query.toString()}`, {
      method: 'GET',
      headers: {
        'Range-Unit': 'items',
        Range: `${offset}-${offset + SUPABASE_PAGE_SIZE - 1}`,
      },
    });
    const page = (await response.json()) as Array<{ key: string; value: T }>;
    if (!Array.isArray(page)) {
      throw new Error('Supabase returned an invalid paginated row collection.');
    }

    for (const row of page) {
      if (!row || typeof row.key !== 'string') {
        throw new Error('Supabase returned a row without a valid key during pagination.');
      }
      if (seenKeys.has(row.key)) {
        throw new Error('Supabase pagination did not advance; duplicate keys were returned across pages.');
      }
      seenKeys.add(row.key);
      rows.push(row);
    }

    if (page.length < SUPABASE_PAGE_SIZE) return rows;
  }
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
