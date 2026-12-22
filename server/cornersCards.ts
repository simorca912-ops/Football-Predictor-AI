import { isValidLeagueSlug, isValidNumericId } from './footballData.ts';

type Metric = 'corners' | 'yellowCards';
type MatchRow = {
  eventId: string;
  date: string;
  homeTeamId: string;
  awayTeamId: string;
  homeCorners: number | null;
  awayCorners: number | null;
  homeYellowCards: number | null;
  awayYellowCards: number | null;
};
type EspnEvent = {
  id: string;
  date: string;
  competitions?: Array<{
    status?: { type?: { completed?: boolean; state?: string } };
    competitors?: Array<{ id?: string; homeAway?: 'home' | 'away' }>;
  }>;
};
type EspnSummary = {
  header?: { id?: string; competitions?: Array<{ status?: { type?: { completed?: boolean; state?: string } }; competitors?: Array<{ id?: string; homeAway?: string }> }> };
  boxscore?: { teams?: Array<{ team?: { id?: string }; statistics?: Array<{ name?: string; displayValue?: string; value?: number }> }> };
};

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const cache = new Map<string, { expiresAt: number; value: unknown }>();
const CACHE_MS = 30 * 60 * 1000;

async function getJson<T>(url: string): Promise<T> {
  const cached = cache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.value as T;
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error(`ESPN returned HTTP ${response.status}`);
  const value = await response.json() as T;
  cache.set(url, { expiresAt: Date.now() + CACHE_MS, value });
  return value;
}

function readStat(stats: Array<{ name?: string; displayValue?: string; value?: number }> | undefined, accepted: string[]): number | null {
  for (const stat of stats ?? []) {
    const name = String(stat.name ?? '').toLowerCase();
    if (!accepted.includes(name)) continue;
    const raw = stat.value ?? stat.displayValue;
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const value = Number(String(raw).replace('%', '').trim());
    if (Number.isFinite(value) && value >= 0) return value;
  }
  return null;
}

async function collectLeagueRows(slug: string, limit = 60): Promise<MatchRow[]> {
  const events = new Map<string, EspnEvent>();
  const currentYear = new Date().getUTCFullYear();
  for (let year = currentYear; year >= currentYear - 3 && events.size < limit; year--) {
    try {
      const data = await getJson<{ events?: EspnEvent[] }>(`${SITE}/${slug}/scoreboard?limit=1000&dates=${year}`);
      for (const event of data.events ?? []) {
        const completed = event.competitions?.[0]?.status?.type?.completed;
        if (completed && event.id && event.date) events.set(String(event.id), event);
      }
    } catch {
      // Keep other seasons usable; missing seasons reduce the available sample rather than becoming zeroes.
    }
  }
  const ordered = [...events.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).slice(-limit);
  const rows: MatchRow[] = [];
  for (let start = 0; start < ordered.length; start += 6) {
    const batch = ordered.slice(start, start + 6);
    const results = await Promise.all(batch.map(async (event) => {
      const competitors = event.competitions?.[0]?.competitors ?? [];
      const home = competitors.find((team) => team.homeAway === 'home');
      const away = competitors.find((team) => team.homeAway === 'away');
      if (!home?.id || !away?.id) {
        return {
          eventId: String(event.id), date: event.date,
          homeTeamId: String(home?.id ?? ''), awayTeamId: String(away?.id ?? ''),
          homeCorners: null, awayCorners: null,
          homeYellowCards: null, awayYellowCards: null,
        } satisfies MatchRow;
      }
      try {
        const summary = await getJson<EspnSummary>(`${SITE}/${slug}/summary?event=${event.id}`);
        const boxes = summary.boxscore?.teams ?? [];
        const homeBox = boxes.find((box) => String(box.team?.id) === String(home.id));
        const awayBox = boxes.find((box) => String(box.team?.id) === String(away.id));
        const cornersHome = readStat(homeBox?.statistics, ['totalcorners', 'woncorners']);
        const cornersAway = readStat(awayBox?.statistics, ['totalcorners', 'woncorners']);
        const cardsHome = readStat(homeBox?.statistics, ['yellowcards']);
        const cardsAway = readStat(awayBox?.statistics, ['yellowcards']);
        return {
          eventId: String(event.id), date: event.date,
          homeTeamId: String(home.id), awayTeamId: String(away.id),
          homeCorners: cornersHome, awayCorners: cornersAway,
          homeYellowCards: cardsHome, awayYellowCards: cardsAway,
        } satisfies MatchRow;
      } catch {
        // Preserve the scheduled match with missing values so coverage cannot silently improve.
        return {
          eventId: String(event.id), date: event.date,
          homeTeamId: String(home.id), awayTeamId: String(away.id),
          homeCorners: null, awayCorners: null,
          homeYellowCards: null, awayYellowCards: null,
        } satisfies MatchRow;
      }
    }));
    rows.push(...results.filter((row): row is MatchRow => row !== null));
  }
  return rows.sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
}

function weightedTeamFactors(rows: MatchRow[], metric: Metric) {
  const homeKey = metric === 'corners' ? 'homeCorners' : 'homeYellowCards';
  const awayKey = metric === 'corners' ? 'awayCorners' : 'awayYellowCards';
  const complete = rows.filter((row) => row[homeKey] !== null && row[awayKey] !== null);
  if (complete.length < 12) return null;
  const leagueHome = Math.max(0.05, complete.reduce((sum, row) => sum + (row[homeKey] as number), 0) / complete.length);
  const leagueAway = Math.max(0.05, complete.reduce((sum, row) => sum + (row[awayKey] as number), 0) / complete.length);
  const teams = new Map<string, { hf: number; ha: number; hn: number; af: number; aa: number; an: number }>();
  const get = (id: string) => {
    if (!teams.has(id)) teams.set(id, { hf: 0, ha: 0, hn: 0, af: 0, aa: 0, an: 0 });
    return teams.get(id)!;
  };
  complete.forEach((row, index) => {
    const weight = Math.pow(0.90, complete.length - 1 - index);
    const h = get(row.homeTeamId);
    h.hf += (row[homeKey] as number) * weight;
    h.ha += (row[awayKey] as number) * weight;
    h.hn += weight;
    const a = get(row.awayTeamId);
    a.af += (row[awayKey] as number) * weight;
    a.aa += (row[homeKey] as number) * weight;
    a.an += weight;
  });
  const factors = new Map<string, { homeAttack: number; homeDefense: number; awayAttack: number; awayDefense: number }>();
  for (const [id, team] of teams) {
    factors.set(id, {
      homeAttack: ((team.hf + 5 * leagueHome) / (team.hn + 5)) / leagueHome,
      homeDefense: ((team.ha + 5 * leagueAway) / (team.hn + 5)) / leagueAway,
      awayAttack: ((team.af + 5 * leagueAway) / (team.an + 5)) / leagueAway,
      awayDefense: ((team.aa + 5 * leagueHome) / (team.an + 5)) / leagueHome,
    });
  }
  return { complete, leagueHome, leagueAway, factors };
}

function poissonOver(mu: number, line: number): number {
  if (!Number.isFinite(mu) || mu < 0) return 0;
  const cutoff = Math.floor(line);
  let p = Math.exp(-mu);
  let cdf = p;
  for (let k = 1; k <= cutoff; k++) { p *= mu / k; cdf += p; }
  return Math.max(0, Math.min(1, 1 - cdf));
}

function predict(rows: MatchRow[], homeId: string, awayId: string, metric: Metric) {
  const model = weightedTeamFactors(rows, metric);
  if (!model) return null;
  const home = model.factors.get(homeId) ?? { homeAttack: 1, homeDefense: 1, awayAttack: 1, awayDefense: 1 };
  const away = model.factors.get(awayId) ?? { homeAttack: 1, homeDefense: 1, awayAttack: 1, awayDefense: 1 };
  const lambdaHome = model.leagueHome * home.homeAttack * away.awayDefense;
  const lambdaAway = model.leagueAway * away.awayAttack * home.homeDefense;
  const expectedTotal = lambdaHome + lambdaAway;
  const lines = metric === 'corners' ? [7.5, 8.5, 9.5, 10.5, 11.5, 12.5] : [1.5, 2.5, 3.5, 4.5, 5.5, 6.5];
  return {
    expectedHome: Number(lambdaHome.toFixed(2)),
    expectedAway: Number(lambdaAway.toFixed(2)),
    expectedTotal: Number(expectedTotal.toFixed(2)),
    lines: lines.map((line) => ({
      line,
      overPct: Number((poissonOver(expectedTotal, line) * 100).toFixed(1)),
      underPct: Number(((1 - poissonOver(expectedTotal, line)) * 100).toFixed(1)),
    })),
    sampleSize: model.complete.length,
  };
}

export async function getCornersCardsPrediction(params: {
  league: string; eventId: string; homeId: string; awayId: string;
}) {
  const { league, eventId, homeId, awayId } = params;
  if (!isValidLeagueSlug(league) || !isValidNumericId(eventId) || !isValidNumericId(homeId) || !isValidNumericId(awayId) || homeId === awayId) {
    throw new Error('معطيات المباراة غير صالحة');
  }
  const fixture = await getJson<EspnSummary>(`${SITE}/${league}/summary?event=${eventId}`);
  const fixtureCompetition = fixture.header?.competitions?.[0];
  const fixtureState = fixtureCompetition?.status?.type?.state;
  if (fixtureState !== 'pre' || fixtureCompetition?.status?.type?.completed !== false) {
    throw new Error('التوقع متاح غير للمباريات اللي مازال ما بداتش');
  }
  const fixtureCompetitors = fixtureCompetition?.competitors ?? [];
  const fixtureHome = fixtureCompetitors.find((team) => team.homeAway === 'home');
  const fixtureAway = fixtureCompetitors.find((team) => team.homeAway === 'away');
  if (String(fixture.header?.id ?? eventId) !== eventId || String(fixtureHome?.id ?? '') !== homeId || String(fixtureAway?.id ?? '') !== awayId) {
    throw new Error('معلومات المباراة لا تتطابق مع بيانات ESPN الرسمية');
  }
  const rows = await collectLeagueRows(league, 60);
  const latest20 = rows.slice(-20);
  const cornersCoverage = latest20.filter((row) => row.homeCorners !== null && row.awayCorners !== null).length;
  const cardsCoverage = latest20.filter((row) => row.homeYellowCards !== null && row.awayYellowCards !== null).length;
  if (latest20.length < 20 || cornersCoverage / 20 < 0.9 || cardsCoverage / 20 < 0.9) {
    return {
      status: 'unavailable' as const,
      reason: 'هاد الدوري ما وصلش لشرط التغطية: خاص 90% على الأقل من آخر 20 مباراة تكون فيها بيانات الركنيات والبطاقات مكتملة.',
      coverage: { inspected: latest20.length, corners: cornersCoverage, yellowCards: cardsCoverage, requiredPct: 90 },
      source: 'ESPN',
    };
  }
  const corners = predict(rows, homeId, awayId, 'corners');
  const yellowCards = predict(rows, homeId, awayId, 'yellowCards');
  if (!corners || !yellowCards) {
    return {
      status: 'unavailable' as const,
      reason: 'العينة التاريخية ما كافياش لبناء توقع موثوق لهاذ الفريقين.',
      coverage: { inspected: 20, corners: cornersCoverage, yellowCards: cardsCoverage, requiredPct: 90 },
      source: 'ESPN',
    };
  }
  return {
    status: 'ready' as const,
    source: 'ESPN',
    model: 'Recent Form',
    trainingMatches: rows.length,
    coverage: { inspected: 20, corners: cornersCoverage, yellowCards: cardsCoverage, requiredPct: 90 },
    corners,
    yellowCards,
    generatedAt: new Date().toISOString(),
    note: 'توقع تجريبي مستقل مبني على إحصائيات ESPN السابقة فقط. لا تدخل المباراة الحالية أو نتيجتها في الحساب. الاحتمالات تقديرية وليست ضماناً.',
  };
}
