export interface LiveMatchRadarSnapshot {
  eventId: string;
  source: 'ESPN';
  fetchedAt: string;
  state: 'pre' | 'in' | 'post' | 'unknown';
  clock: string | null;
  minute: number | null;
  home: { teamId: string; name: string; score: number | null; possession: number | null; shots: number | null; shotsOnTarget: number | null; shotsOffTarget: number | null; corners: number | null; dangerousAttacks: number | null; expectedGoals: number | null; yellowCards: number | null; redCards: number | null };
  away: { teamId: string; name: string; score: number | null; possession: number | null; shots: number | null; shotsOnTarget: number | null; shotsOffTarget: number | null; corners: number | null; dangerousAttacks: number | null; expectedGoals: number | null; yellowCards: number | null; redCards: number | null };
  dataQuality: { available: number; possible: number; percent: number; label: string };
  markets: { homeWin: number | null; draw: number | null; awayWin: number | null; over25: number | null; btts: number | null };
  recommendation: { label: string; probability: number; reason: string } | null;
  calculationNote: string;
  analysisMode: 'pre_match' | 'live' | 'too_late' | 'finished' | 'unavailable';
  lineupContext?: { homeOfficial: boolean; awayOfficial: boolean; homeFormation: string | null; awayFormation: string | null; homeStartersCount: number; awayStartersCount: number };
}
type EspnStat = { name?: string; displayValue?: string };
type EspnCompetitor = { id?: string; homeAway?: string; score?: string; team?: { displayName?: string } };
export function selectMatchCompetitors(competitors: EspnCompetitor[], homeTeamId: string, awayTeamId: string) {
  const home = competitors.find((item) => String(item.id) === homeTeamId);
  const away = competitors.find((item) => String(item.id) === awayTeamId);
  return home && away && home !== away ? { home, away } : null;
}
type EspnSummary = {
  header?: { competitions?: Array<{ status?: { displayClock?: string; type?: { state?: string; shortDetail?: string; detail?: string; completed?: boolean } }; competitors?: EspnCompetitor[] }> };
  boxscore?: { teams?: Array<{ team?: { id?: string }; statistics?: EspnStat[] }> };
};
export function parseEspnScore(score: string | null | undefined): number | null {
  if (typeof score !== 'string' || !/^\d+$/.test(score.trim())) return null;
  const parsed = Number(score.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}
export function statValue(stats: EspnStat[] | undefined, names: string[]): number | null {
  // ESPN statistic labels vary in spacing and punctuation between competitions.
  // Compare canonical labels so "Shots on Target" and "shotsontarget" resolve equally.
  const canonical = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const acceptedNames = new Set(names.map(canonical));
  const row = stats?.find((item) => acceptedNames.has(canonical(String(item.name || ''))));
  if (!row?.displayValue) return null;
  const normalized = row.displayValue.trim().replace(',', '.');
  // Accept a complete numeric value, optionally followed by a percent sign.
  // parseFloat alone would silently accept malformed values such as "54abc".
  if (!/^-?\\d+(?:\\.\\d+)?%?$/.test(normalized)) return null;
  const parsed = Number(normalized.replace(/%$/, ''));
  return Number.isFinite(parsed) ? parsed : null;
}
export function parseClockMinute(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const minuteMatch = clock.match(/(\d{1,3})(?:\+(\d{1,3}))?\s*(?:['′]|min(?:ute)?s?\b)/i);
  if (minuteMatch) {
    return Math.min(120, Number(minuteMatch[1]) + Number(minuteMatch[2] || 0));
  }
  // ESPN often appends a half label, e.g. "45:00 - 2nd Half".
  // Match the time token even when descriptive text surrounds it.
  const clockMatch = clock.match(/(?:^|\s)(\d{1,3}):([0-5]\d)(?:$|\s)/);
  return clockMatch ? Math.min(120, Number(clockMatch[1])) : null;
}

export function selectClockLabel(candidates: Array<string | null | undefined>): string | null {
  const available = candidates.filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const halftimeLabel = available.some((value) => /\b(?:half[\s-]?time|end of (?:the )?1st half)\b/i.test(value));
  const numericClock = available.find((value) => parseClockMinute(value) !== null);
  // Some ESPN feeds reset displayClock to 0:00 at halftime. Prefer the
  // explicit interval phase only when the numeric clock has reset to zero.
  if (numericClock && !(halftimeLabel && parseClockMinute(numericClock) === 0)) return numericClock;
  if (halftimeLabel) return '45:00';
  return numericClock || available[0] || null;
}
function poissonPmf(k: number, lambda: number): number {
  let value = Math.exp(-lambda);
  for (let i = 1; i <= k; i++) value *= lambda / i;
  return value;
}
function poissonTailAtLeast(count: number, lambda: number): number {
  if (count <= 0) return 1;
  let cumulative = 0;
  for (let i = 0; i < count; i++) cumulative += poissonPmf(i, lambda);
  return Math.max(0, Math.min(1, 1 - cumulative));
}
export function isTooLateForLiveRecommendation(state: 'pre' | 'in' | 'post' | 'unknown', minute: number | null): boolean {
  // Keep the existing safety cutoff: no new recommendations from minute 85 onward,
  // including extra time where the elapsed clock exceeds 90.
  return state === 'in' && minute !== null && minute >= 85;
}

export function liveMarketProbabilities(homeScore: number, awayScore: number, lambdaHome: number, lambdaAway: number, minute: number) {
  const remaining = Math.max(0, Math.min(1, (95 - minute) / 90));
  const lh = lambdaHome * remaining;
  const la = lambdaAway * remaining;
  // Extend each Poisson grid far enough into its tail so 1X2 probabilities
  // retain effectively all probability mass, including high-scoring inputs.
  const maxHomeGoals = Math.max(12, Math.ceil(lh + 10 * Math.sqrt(lh + 1)));
  const maxAwayGoals = Math.max(12, Math.ceil(la + 10 * Math.sqrt(la + 1)));
  const homePmf = Array.from({ length: maxHomeGoals + 1 }, (_, goals) => poissonPmf(goals, lh));
  const awayPmf = Array.from({ length: maxAwayGoals + 1 }, (_, goals) => poissonPmf(goals, la));
  let home = 0, draw = 0, away = 0;
  for (let h = 0; h <= maxHomeGoals; h++) for (let a = 0; a <= maxAwayGoals; a++) {
    const p = homePmf[h] * awayPmf[a];
    const finalHome = homeScore + h;
    const finalAway = awayScore + a;
    if (finalHome > finalAway) home += p;
    else if (finalHome === finalAway) draw += p;
    else away += p;
  }
  const total = homeScore + awayScore;
  const over25 = total >= 3 ? 1 : poissonTailAtLeast(3 - total, lh + la);
  const btts = homeScore > 0 && awayScore > 0 ? 1
    : homeScore === 0 && awayScore === 0 ? (1 - Math.exp(-lh)) * (1 - Math.exp(-la))
    : homeScore === 0 ? 1 - Math.exp(-lh) : 1 - Math.exp(-la);
  return { homeWin: home * 100, draw: draw * 100, awayWin: away * 100, over25: over25 * 100, btts: btts * 100 };
}
export async function fetchLiveMatchRadar(input: {
  eventId: string; leagueSlug: string; homeTeamId: string; awayTeamId: string;
  lambdaHome: number; lambdaAway: number;
}): Promise<LiveMatchRadarSnapshot> {
  const { eventId, leagueSlug, homeTeamId, awayTeamId } = input;
  if (!/^\d{1,12}$/.test(eventId) || !/^[a-z0-9][a-z0-9._-]{1,64}$/i.test(leagueSlug) ||
      !/^\d{1,12}$/.test(homeTeamId) || !/^\d{1,12}$/.test(awayTeamId) ||
      !Number.isFinite(input.lambdaHome) || !Number.isFinite(input.lambdaAway) ||
      input.lambdaHome < 0 || input.lambdaAway < 0 || input.lambdaHome > 6 || input.lambdaAway > 6) {
    throw new Error('معطيات المباراة غير صالحة للتحديث المباشر');
  }
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${encodeURIComponent(leagueSlug)}/summary?event=${encodeURIComponent(eventId)}`;
  const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'FootballPredictorAI/1.0' }, signal: AbortSignal.timeout(9000) });
  if (!response.ok) throw new Error(`مصدر ESPN غير متاح حالياً (HTTP ${response.status})`);
  const summary = await response.json() as EspnSummary;
  const competition = summary.header?.competitions?.[0];
  const competitors = competition?.competitors ?? [];
  const selectedCompetitors = selectMatchCompetitors(competitors, homeTeamId, awayTeamId);
  if (!selectedCompetitors) throw new Error('معرّفات الفريقين لا تطابق طرفي المباراة في تحديث ESPN');
  const { home: homeComp, away: awayComp } = selectedCompetitors;
  const status = competition?.status?.type;
  const state = status?.completed ? 'post' : status?.state === 'in' ? 'in' : status?.state === 'pre' ? 'pre' : 'unknown';
  // ESPN shortDetail can contain labels such as "Halftime" with no numeric clock.
  // Prefer the first available field that actually yields a minute, then fall back to text.
  const clock = selectClockLabel([status?.shortDetail, competition?.status?.displayClock, status?.detail]);
  const minute = parseClockMinute(clock);
  const homeScore = parseEspnScore(homeComp.score);
  const awayScore = parseEspnScore(awayComp.score);
  const homeBox = summary.boxscore?.teams?.find((team) => String(team.team?.id) === homeTeamId);
  const awayBox = summary.boxscore?.teams?.find((team) => String(team.team?.id) === awayTeamId);
  const mapStats = (teamId: string, name: string, score: number | null, stats: EspnStat[] | undefined) => ({
    teamId, name, score,
    possession: statValue(stats, ['possessionpct', 'possession']),
    shots: statValue(stats, ['totalshots', 'shots']),
    shotsOnTarget: statValue(stats, ['shotson target', 'shotsontarget']),
    shotsOffTarget: statValue(stats, ['shotsofftarget']),
    corners: statValue(stats, ['woncorners', 'corners']),
    dangerousAttacks: statValue(stats, ['dangerousattacks']),
    expectedGoals: statValue(stats, ['expectedgoals', 'xg']),
    yellowCards: statValue(stats, ['yellowcards']),
    redCards: statValue(stats, ['redcards']),
  });
  const home = mapStats(homeTeamId, homeComp.team?.displayName || 'Home', homeScore, homeBox?.statistics);
  const away = mapStats(awayTeamId, awayComp.team?.displayName || 'Away', awayScore, awayBox?.statistics);
  const fields = ['possession', 'shots', 'shotsOnTarget', 'corners', 'dangerousAttacks', 'expectedGoals', 'yellowCards', 'redCards'] as const;
  const available = fields.reduce((sum, key) => sum + Number(home[key] !== null) + Number(away[key] !== null), 0);
  const possible = fields.length * 2;
  const percent = Math.round(available / possible * 100);
  const hasLiveXg = home.expectedGoals !== null && away.expectedGoals !== null;
  const elapsedFraction = minute === null ? 0 : Math.max(0.08, Math.min(1, minute / 90));
  const liveLambdaHome = hasLiveXg
    ? input.lambdaHome * 0.65 + (home.expectedGoals! / elapsedFraction) * 0.35
    : input.lambdaHome;
  const liveLambdaAway = hasLiveXg
    ? input.lambdaAway * 0.65 + (away.expectedGoals! / elapsedFraction) * 0.35
    : input.lambdaAway;
  const tooLate = isTooLateForLiveRecommendation(state, minute);
  const markets = tooLate
    ? { homeWin: null, draw: null, awayWin: null, over25: null, btts: null }
    : state === 'in' && minute !== null && home.score !== null && away.score !== null
      ? liveMarketProbabilities(home.score, away.score, liveLambdaHome, liveLambdaAway, minute)
      : state === 'pre'
        ? liveMarketProbabilities(0, 0, input.lambdaHome, input.lambdaAway, 0)
        : { homeWin: null, draw: null, awayWin: null, over25: null, btts: null };
  const settledOver25 = home.score !== null && away.score !== null && home.score + away.score >= 3;
  const settledBtts = home.score !== null && away.score !== null && home.score > 0 && away.score > 0;
  const candidates = [
    { label: 'فوز المحلي', probability: markets.homeWin },
    { label: 'التعادل', probability: markets.draw },
    { label: 'فوز الضيف', probability: markets.awayWin },
    ...(settledOver25 ? [] : [{ label: 'أكثر من 2.5 هدف', probability: markets.over25 }]),
    ...(settledBtts ? [] : [{ label: 'الفريقان يسجلان', probability: markets.btts }]),
  ].filter((item): item is { label: string; probability: number } => item.probability !== null);
  const strongest = candidates.sort((a, b) => b.probability - a.probability)[0];
  const recommendation = !tooLate && (state === 'in' || state === 'pre') && strongest && strongest.probability >= 65
    ? { label: strongest.label, probability: strongest.probability, reason: state === 'pre' ? 'أقوى اختيار قبل البداية وفق احتمالات Poisson الأصلية.' : 'أعلى سوق غير محسوم وفق النتيجة والوقت المتبقي.' }
    : null;
  return {
    eventId, source: 'ESPN', fetchedAt: new Date().toISOString(), state, clock, minute, home, away,
    dataQuality: { available, possible, percent, label: percent >= 70 ? 'جيدة' : percent >= 40 ? 'متوسطة' : 'محدودة' },
    markets, recommendation,
    calculationNote: tooLate
      ? 'توقف التحليل ابتداءً من الدقيقة 85، ويستمر التوقف خلال الوقت الإضافي لتجنب تقديم اختيار متأخر.'
      : state === 'pre'
        ? 'تحليل قبل المباراة مبني على توقع Poisson الأصلي والمعطيات المحفوظة في التحليل، دون تغيير نسب Poisson الأصلية.'
        : state === 'post'
          ? 'المباراة انتهت، لذلك لا نقدم اختياراً مباشراً جديداً.'
          : state !== 'in'
            ? 'حالة المباراة غير واضحة من المصدر، لذلك لم نقدم توقعاً جديداً.'
            : minute === null
              ? 'لم يوفر المصدر دقيقة لعب موثوقة، لذلك لم نحسب احتمالات مباشرة.'
              : hasLiveXg
                ? 'حُسبت احتمالات اللقطة من النتيجة الحالية والوقت المتبقي، مع مزج توقع Poisson الأصلي (65%) ومعدل xG الحي المرصود (35%).'
                : 'حُسبت احتمالات اللقطة من النتيجة الحالية والوقت المتبقي وتوقع Poisson الأصلي.',
    analysisMode: tooLate ? 'too_late' : state === 'pre' ? 'pre_match' : state === 'in' ? 'live' : state === 'post' ? 'finished' : 'unavailable'
  };
}
