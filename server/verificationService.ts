import { statusToArabicLabel } from '../src/shared/poisson.ts';
import type {
  InjuryOrSuspension,
  LineupChangesReport,
  LineupVerification,
  NewlyDiscoveredAbsence,
  PlayerAvailabilityStatus,
  PlayerConfidenceLevel,
  PlayerReadinessCategory,
  PlayerReadinessRow,
  PlayerSourceReport,
  RecheckOutcome,
  TeamLineupInfo,
  TeamNewsSnippet,
  VerificationSourceCheck,
  VerifiedPlayerStatus,
} from '../src/shared/types.ts';

interface FplElement {
  id: number;
  team: number;
  first_name: string;
  second_name: string;
  web_name: string;
  element_type: number; // 1 GK, 2 DEF, 3 MID, 4 FWD
  status: string; // 'a', 'i', 's', 'd', 'u', 'n'
  chance_of_playing_next_round: number | null;
  news: string;
  news_added: string | null;
  minutes: number;
  starts: number;
  goals_scored: number;
  assists: number;
  expected_goals?: string;
  expected_assists?: string;
}

interface FplTeam {
  id: number;
  name: string;
  short_name: string;
}

interface FplBootstrap {
  teams: FplTeam[];
  elements: FplElement[];
}

export interface CurrentRosterAthlete {
  name: string;
  shortName: string;
  fullName: string;
  position: string | null;
}

export interface RecentPlayerMatchEntry {
  matchId: string;
  matchDate: string;
  role: 'starter' | 'substitute' | 'unused_bench' | 'absent';
  minutes: number | null;
}

export interface RecentPlayerAppearance {
  playerName: string;
  position: string | null;
  appearances: number;
  starts: number;
  subAppearances: number;
  unusedBenchCount: number;
  totalMinutesLast5: number | null;
  minutesMatchesCount: number;
  lastAppearanceDate: string | null;
  lastAppearanceRole: 'أساسي' | 'بديل' | null;
  lastLineupDate: string | null;
  lastLineupRole: 'أساسي' | 'بديل مشارك' | 'على الدكة' | null;
  matchHistory: RecentPlayerMatchEntry[];
}

interface ParsedNewsArticle {
  headline: string;
  description: string;
  publishedAt: string;
  source: string;
  sourceGroup: string;
  sourcePriority: 1 | 2 | 3;
  sourceTierLabel: string;
  link: string | null;
}

const ESPN_TO_FPL_TEAM_NAME: Record<string, string> = {
  'AFC Bournemouth': 'Bournemouth',
  'Arsenal': 'Arsenal',
  'Aston Villa': 'Aston Villa',
  'Brentford': 'Brentford',
  'Brighton & Hove Albion': 'Brighton',
  'Burnley': 'Burnley',
  'Chelsea': 'Chelsea',
  'Coventry City': 'Coventry City',
  'Crystal Palace': 'Crystal Palace',
  'Everton': 'Everton',
  'Fulham': 'Fulham',
  'Hull City': 'Hull City',
  'Ipswich Town': 'Ipswich Town',
  'Leeds United': 'Leeds',
  'Leicester City': 'Leicester',
  'Liverpool': 'Liverpool',
  'Manchester City': 'Man City',
  'Manchester United': 'Man Utd',
  'Newcastle United': 'Newcastle',
  'Nottingham Forest': "Nott'm Forest",
  'Sheffield United': 'Sheffield Utd',
  'Southampton': 'Southampton',
  'Sunderland': 'Sunderland',
  'Tottenham Hotspur': 'Spurs',
  'West Ham United': 'West Ham',
  'Wolverhampton Wanderers': 'Wolves',
};

const TEAM_EXTRA_ALIASES: Record<string, string[]> = {
  'Manchester United': ['man utd', 'man united', 'united'],
  'Manchester City': ['man city', 'city'],
  'Tottenham Hotspur': ['tottenham', 'spurs'],
  'Wolverhampton Wanderers': ['wolves', 'wolverhampton'],
  'Brighton & Hove Albion': ['brighton'],
  'West Ham United': ['west ham'],
  'Newcastle United': ['newcastle'],
  'Nottingham Forest': ['nottingham forest', 'forest'],
  'AFC Bournemouth': ['bournemouth'],
  'Paris Saint-Germain': ['paris saint-germain', 'psg', 'paris sg'],
  'Bayern Munich': ['bayern', 'bayern munich'],
  'Borussia Dortmund': ['dortmund', 'bvb'],
  'Atletico Madrid': ['atletico', 'atleti'],
  'FC Barcelona': ['barcelona', 'barca'],
  'Barcelona': ['barcelona', 'barca'],
  'Real Madrid': ['real madrid'],
  'Internazionale': ['inter milan', 'inter'],
  'AC Milan': ['ac milan', 'milan'],
  'Juventus': ['juventus', 'juve'],
};

const DEPARTURE_OR_NON_INJURY_REGEX =
  /\b(loan|joined|permanently|departed|free agent|transferred|left the club|sold|not included in squad|ineligible to play)\b/i;

const OFFICIAL_STATEMENT_REGEX =
  /\b(club statement|official statement|press conference|confirmed by (?:the )?(?:club|manager|head coach|boss)|(?:manager|head coach|boss|arteta|slot|guardiola|amorim|maresca|howe|emery|iraola|glasner|silva|postecoglou|ancelotti|flick|simeone|inzaghi|kompany|alonso|enrique|conte|motta)\s+(?:says|said|confirmed|confirms|revealed|reveals|rules out|ruled out)|official(?:ly)?\s+(?:confirmed|ruled out|announced))\b/i;

const ABSENCE_NEWS_REGEX =
  /\b(injur\w*|ruled out|sidelined|miss(?:es|ing)?|absent|suspend\w*|ban(?:ned)?|knock|hamstring|knee|ankle|thigh|groin|calf|shoulder|muscle|concussion|illness|setback|surgery|out for|doubt(?:ful)?|fitness doubt|limped off)\b/i;

const RETURN_TRAINING_REGEX =
  /\b(back in training|return(?:ed|s|ing)? to training|resumed training|fit again|available again|passed fitness|back in squad|back in contention|in contention|ready to play|could feature|recovery boost|returns? from injury)\b/i;

const NEWS_WINDOW_7_DAYS = 7;
const REPORT_MAX_AGE_DAYS = 14;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeHttpLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.trim());
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function parseRssFeed(
  xml: string,
  sourceName: string,
  sourceGroup: string,
  nowMs: number
): ParsedNewsArticle[] {
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  const results: ParsedNewsArticle[] = [];

  for (const item of items) {
    const titleRaw = item.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const descRaw = item.match(/<description>([\s\S]*?)<\/description>/i)?.[1] ?? '';
    const pubRaw = item.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '';
    const linkRaw = item.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '';

    const headline = decodeXmlEntities(titleRaw);
    const description = decodeXmlEntities(descRaw);
    if (!headline || !pubRaw) continue;

    const pubMs = new Date(decodeXmlEntities(pubRaw)).getTime();
    if (!Number.isFinite(pubMs)) continue;
    const ageDays = (nowMs - pubMs) / (1000 * 60 * 60 * 24);
    if (ageDays < -0.5 || ageDays > NEWS_WINDOW_7_DAYS) continue;

    const isOfficialStmt = OFFICIAL_STATEMENT_REGEX.test(`${headline} ${description}`);
    results.push({
      headline,
      description,
      publishedAt: new Date(pubMs).toISOString(),
      source: isOfficialStmt ? `تصريح رسمي/مدرب عبر ${sourceName}` : sourceName,
      sourceGroup,
      sourcePriority: isOfficialStmt ? 1 : 2,
      sourceTierLabel: isOfficialStmt
        ? 'أولوية 1: تصريح رسمي للنادي / المدرب'
        : 'أولوية 2: مصدر رياضي موثوق',
      link: isSafeHttpLink(decodeXmlEntities(linkRaw)),
    });
  }

  return results;
}

function getTeamSearchAliases(teamNameEn: string): string[] {
  const base = teamNameEn.toLowerCase().trim();
  const aliases = new Set<string>([base]);
  const stripped = base
    .replace(/\b(fc|afc|cf|sc|ac|as|ssc|rc|rcd|club)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length >= 4) aliases.add(stripped);

  const fplMapped = ESPN_TO_FPL_TEAM_NAME[teamNameEn];
  if (fplMapped) aliases.add(fplMapped.toLowerCase());

  for (const extra of TEAM_EXTRA_ALIASES[teamNameEn] ?? []) {
    aliases.add(extra.toLowerCase());
  }
  return Array.from(aliases).filter((a) => a.length >= 4);
}

function articleMentionsTeam(articleTextLower: string, aliases: string[]): boolean {
  return aliases.some((alias) => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(articleTextLower);
  });
}

function mapFplPositionAr(elementType: number): { pos: string; role: VerifiedPlayerStatus['impactRole'] } {
  switch (elementType) {
    case 1:
      return { pos: 'حارس مرمى', role: 'defense' };
    case 2:
      return { pos: 'مدافع', role: 'defense' };
    case 3:
      return { pos: 'وسط', role: 'both' };
    case 4:
      return { pos: 'مهاجم', role: 'attack' };
    default:
      return { pos: 'غير محدد', role: 'none' };
  }
}

export function mapPositionRole(posRaw: string | null): VerifiedPlayerStatus['impactRole'] {
  if (!posRaw) return 'none';
  const p = posRaw.toUpperCase();
  if (p.includes('GK') || (p.includes('G') && p.length <= 2) || p.includes('حارس')) return 'defense';
  if (p.includes('D') || p.includes('CB') || p.includes('LB') || p.includes('RB') || p.includes('مدافع')) {
    return 'defense';
  }
  if (p.includes('F') || p.includes('ST') || p.includes('FW') || p.includes('LW') || p.includes('RW') || p.includes('مهاجم')) {
    return 'attack';
  }
  if (p.includes('M') || p.includes('CM') || p.includes('AM') || p.includes('DM') || p.includes('وسط')) {
    return 'both';
  }
  return 'none';
}

function normalizePlayerKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function playersMatch(nameA: string, nameB: string): boolean {
  const a = normalizePlayerKey(nameA);
  const b = normalizePlayerKey(nameB);
  if (!a || !b) return false;
  if (a === b) return true;
  const partsA = a.split(' ');
  const partsB = b.split(' ');
  const lastA = partsA[partsA.length - 1];
  const lastB = partsB[partsB.length - 1];
  if (lastA.length >= 4 && lastA === lastB) {
    if (partsA.length === 1 || partsB.length === 1) return true;
    if (partsA[0][0] === partsB[0][0]) return true;
  }
  return false;
}

function findPlayerMatchIndex(textNormalized: string, playerName: string): number {
  const norm = normalizePlayerKey(playerName);
  if (!norm) return -1;
  if (norm.length >= 5) {
    const fullMatch = new RegExp(`\\b${norm.replace(/\s+/g, '\\s+')}\\b`, 'i').exec(textNormalized);
    if (fullMatch && typeof fullMatch.index === 'number') return fullMatch.index;
  }
  const parts = norm.split(' ');
  const last = parts[parts.length - 1];
  if (last.length >= 5) {
    const lastMatch = new RegExp(`\\b${last}\\b`, 'i').exec(textNormalized);
    if (lastMatch && typeof lastMatch.index === 'number') return lastMatch.index;
  }
  return -1;
}

function getPlayerLocalContext(rawText: string, playerName: string): string | null {
  const sentences = rawText.split(/(?<=[.!?])\s+|\n+/);
  const matchingSentences: string[] = [];
  for (const s of sentences) {
    const sNorm = normalizePlayerKey(s);
    if (findPlayerMatchIndex(sNorm, playerName) >= 0) {
      matchingSentences.push(s);
    }
  }
  if (matchingSentences.length > 0) {
    return matchingSentences.join(' ');
  }
  const fullNorm = normalizePlayerKey(rawText);
  const idx = findPlayerMatchIndex(fullNorm, playerName);
  if (idx < 0) return null;
  const start = Math.max(0, idx - 120);
  const end = Math.min(fullNorm.length, idx + 140);
  return fullNorm.slice(start, end);
}

function findRecentAppearance(
  playerName: string,
  recentAppearanceMap: Map<string, RecentPlayerAppearance>
): RecentPlayerAppearance | null {
  for (const app of recentAppearanceMap.values()) {
    if (playersMatch(app.playerName, playerName)) {
      return app;
    }
  }
  return null;
}

function isInCurrentRoster(
  playerName: string,
  currentRosterPlayers: CurrentRosterAthlete[]
): CurrentRosterAthlete | null {
  for (const ath of currentRosterPlayers) {
    if (
      playersMatch(ath.name, playerName) ||
      playersMatch(ath.fullName, playerName) ||
      playersMatch(ath.shortName, playerName)
    ) {
      return ath;
    }
  }
  return null;
}

function evaluateReportRecency(
  publishedAt: string | null,
  lastAppearanceDate: string | null,
  lastLineupDate: string | null,
  referenceNowMs: number
): {
  ageInDays: number | null;
  playedAfterReport: boolean;
  isRecentForMatch: boolean;
  isOldReport: boolean;
  evidenceNote: string;
} {
  if (!publishedAt) {
    return {
      ageInDays: null,
      playedAfterReport: false,
      isRecentForMatch: false,
      isOldReport: false,
      evidenceNote: 'المصدر لم يرفق تاريخ نشر للخبر — بيانات غير كافية دون مصدر مؤرخ',
    };
  }

  const pubMs = new Date(publishedAt).getTime();
  if (!Number.isFinite(pubMs)) {
    return {
      ageInDays: null,
      playedAfterReport: false,
      isRecentForMatch: false,
      isOldReport: false,
      evidenceNote: 'تاريخ النشر غير صالح — بيانات غير كافية',
    };
  }

  const ageInDays = Math.max(0, Number(((referenceNowMs - pubMs) / (1000 * 60 * 60 * 24)).toFixed(1)));

  let playedAfterReport = false;
  let returnRefDate: string | null = null;
  if (lastAppearanceDate) {
    const appMs = new Date(lastAppearanceDate).getTime();
    if (Number.isFinite(appMs) && appMs > pubMs + 6 * 3600 * 1000) {
      playedAfterReport = true;
      returnRefDate = lastAppearanceDate;
    }
  }
  if (!playedAfterReport && lastLineupDate) {
    const lineupMs = new Date(lastLineupDate).getTime();
    if (Number.isFinite(lineupMs) && lineupMs > pubMs + 6 * 3600 * 1000) {
      playedAfterReport = true;
      returnRefDate = lastLineupDate;
    }
  }

  if (playedAfterReport) {
    return {
      ageInDays,
      playedAfterReport: true,
      isRecentForMatch: false,
      isOldReport: false,
      evidenceNote: `اللاعب عاد للمشاركة/التشكيلة (${returnRefDate?.slice(0, 10)}) بعد تاريخ هذا التقرير`,
    };
  }

  if (ageInDays > REPORT_MAX_AGE_DAYS) {
    return {
      ageInDays,
      playedAfterReport: false,
      isRecentForMatch: false,
      isOldReport: true,
      evidenceNote: `إصابة قديمة (منذ ${ageInDays} يوماً) دون أي خبر حديث خلال آخر 7 أيام`,
    };
  }

  return {
    ageInDays,
    playedAfterReport: false,
    isRecentForMatch: true,
    isOldReport: false,
    evidenceNote:
      ageInDays <= NEWS_WINDOW_7_DAYS
        ? `خبر حديث جداً (منذ ${ageInDays} يوماً · ضمن آخر 7 أيام)`
        : `خبر حديث (منذ ${ageInDays} يوماً) مرتبط بالفترة الحالية`,
  };
}

export interface MultiSourceInput {
  slug: string;
  teamId: string;
  teamNameEn: string;
  fetchJson: <T>(url: string, headers?: Record<string, string>) => Promise<{ data: T; fetchedAt: string }>;
  fetchText: (url: string) => Promise<{ text: string; fetchedAt: string }>;
  currentRosterPlayers: CurrentRosterAthlete[];
  currentRosterFetchedAt: string | null;
  recentAppearanceMap: Map<string, RecentPlayerAppearance>;
  recentMatchesAnalyzed: number;
  espnInjuriesForTeam: InjuryOrSuspension[];
  espnInjuriesFetchedAt: string;
  espnInjuriesFeedHasLeagueData: boolean;
  suspendedFromRecentRed: InjuryOrSuspension[];
  recentRedFetchedAt: string | null;
  recentRedMatchDate: string | null;
  upcomingOfficialLineup: TeamLineupInfo | null;
  upcomingLineupFetchedAt: string | null;
  upcomingMatchNews?: Array<{
    headline?: string;
    description?: string;
    published?: string;
    links?: { web?: { href?: string } };
  }>;
  previousMatchLineup: TeamLineupInfo | null;
  actualRecentLineups: TeamLineupInfo[];
  matchesWithRostersCount: number;
  lastMatchSummaryFetchedAt: string | null;
}

export interface MultiSourceOutput {
  verifiedPlayers: VerifiedPlayerStatus[];
  historicalAndReturnedPlayers: VerifiedPlayerStatus[];
  newlyDiscoveredAbsences: NewlyDiscoveredAbsence[];
  officialLineupVerification: LineupVerification;
  relevantNews: TeamNewsSnippet[];
  fetchedTeamNews: TeamNewsSnippet[];
  fetchedNewsCount: number;
  freshNews7dCount: number;
  verificationSourcesChecked: VerificationSourceCheck[];
  hasReliableVerificationSource: boolean;
  sourcesWithActualDataCount: number;
  connectedHttpSourcesCount: number;
  news7dChecked: boolean;
  news7dCount: number;
  recheckedUnconfirmedCount: number;
  returnedToTrainingOrMatchCount: number;
  verificationStatusText: string;
  combinedLegacyInjuries: InjuryOrSuspension[];
  playerReadinessTable: PlayerReadinessRow[];
  lineupChangesReport: LineupChangesReport;
}

export async function verifyTeamAvailabilityAndLineups(
  input: MultiSourceInput
): Promise<MultiSourceOutput> {
  const {
    slug,
    teamId,
    teamNameEn,
    fetchJson,
    fetchText,
    currentRosterPlayers,
    currentRosterFetchedAt,
    recentAppearanceMap,
    recentMatchesAnalyzed,
    espnInjuriesForTeam,
    espnInjuriesFetchedAt,
    espnInjuriesFeedHasLeagueData,
    suspendedFromRecentRed,
    recentRedFetchedAt,
    recentRedMatchDate,
    upcomingOfficialLineup,
    upcomingLineupFetchedAt,
    upcomingMatchNews,
    previousMatchLineup,
    actualRecentLineups,
    matchesWithRostersCount,
    lastMatchSummaryFetchedAt,
  } = input;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const sourceChecks: VerificationSourceCheck[] = [];
  const httpConnectedGroups = new Set<string>();
  const actualDataGroups = new Set<string>();
  const playerEvidenceGroups = new Set<string>();
  const hasCurrentRoster = currentRosterPlayers.length > 0;

  if (hasCurrentRoster) {
    sourceChecks.push({
      name: 'ESPN Current Season Roster',
      status: 'بيانات مسترجعة',
      hasActualResults: true,
      articlesFetchedCount: 0,
      playerMatchesCount: currentRosterPlayers.length,
      updatedAt: currentRosterFetchedAt || nowIso,
      note: `تم استرجاع قائمة الموسم الحالي (${currentRosterPlayers.length} لاعباً مسجلاً)`,
    });
  } else {
    sourceChecks.push({
      name: 'ESPN Current Season Roster',
      status: 'غير متوفر',
      hasActualResults: false,
      articlesFetchedCount: 0,
      playerMatchesCount: 0,
      updatedAt: nowIso,
      note: 'قائمة الموسم الكاملة غير متوفرة من المصدر؛ يُعتمد على سجلات آخر 5 مباريات',
    });
  }

  interface RawCandidate {
    playerName: string;
    position: string | null;
    isKeyPlayer: boolean;
    importanceNote: string | null;
    impactRole: VerifiedPlayerStatus['impactRole'];
    seasonMinutes: number | null;
    seasonAttackShare: number | null;
    seasonDefenseMinuteShare: number | null;
    fplTeamVerified: boolean;
    discoveredViaNews7d?: boolean;
    report: PlayerSourceReport;
  }

  const rawReports: RawCandidate[] = [];
  const teamAliases = getTeamSearchAliases(teamNameEn);

  // Build quick season metadata index from FPL (for importance / minutes / xG+xA) without relying on FPL alone!
  const fplTargetName = ESPN_TO_FPL_TEAM_NAME[teamNameEn] ?? teamNameEn;
  const isEnglishLeagueOrClub = slug === 'eng.1' || Boolean(ESPN_TO_FPL_TEAM_NAME[teamNameEn]);
  const fplAvailableRosterNames = new Set<string>();
  const fplPlayerMetaMap = new Map<
    string,
    {
      position: string;
      impactRole: VerifiedPlayerStatus['impactRole'];
      isKey: boolean;
      importanceNote: string | null;
      minutes: number;
      attackShare: number | null;
      defenseShare: number | null;
    }
  >();

  // 1. Official Premier League FPL API (Tier 1 League Registry — NEVER sole confirmation!)
  if (isEnglishLeagueOrClub) {
    try {
      const fplRes = await fetchJson<FplBootstrap>(
        'https://fantasy.premierleague.com/api/bootstrap-static/'
      );
      const matchedTeam = fplRes.data.teams.find(
        (t) =>
          t.name.toLowerCase() === fplTargetName.toLowerCase() ||
          t.name.toLowerCase() === teamNameEn.toLowerCase()
      );

      if (matchedTeam) {
        httpConnectedGroups.add('fpl_api');
        const teamElements = fplRes.data.elements.filter((e) => e.team === matchedTeam.id);

        let teamTotalXGXA = 0;
        let teamTotalGA = 0;
        let teamDefGkMinutes = 0;
        let teamAllMinutes = 0;
        for (const e of teamElements) {
          const xg = Number.parseFloat(e.expected_goals || '0') || 0;
          const xa = Number.parseFloat(e.expected_assists || '0') || 0;
          teamTotalXGXA += xg + xa;
          teamTotalGA += (e.goals_scored || 0) + (e.assists || 0);
          teamAllMinutes += e.minutes || 0;
          if (e.element_type === 1 || e.element_type === 2) {
            teamDefGkMinutes += e.minutes || 0;
          }
        }

        // Rank this team's attackers by verified season output so leading scorers
        // are treated as key players even when their minutes sample is still small.
        const goalScorerRanks = new Map<number, number>();
        [...teamElements]
          .filter((player) => player.goals_scored > 0)
          .sort((a, b) =>
            b.goals_scored - a.goals_scored ||
            ((Number.parseFloat(b.expected_goals || '0') || 0) -
              (Number.parseFloat(a.expected_goals || '0') || 0))
          )
          .forEach((player, index) => goalScorerRanks.set(player.id, index + 1));

        const attackingContributionRanks = new Map<number, number>();
        [...teamElements]
          .filter((player) => player.goals_scored + player.assists > 0)
          .sort((a, b) =>
            (b.goals_scored + b.assists) - (a.goals_scored + a.assists) ||
            ((Number.parseFloat(b.expected_goals || '0') || 0) +
              (Number.parseFloat(b.expected_assists || '0') || 0)) -
            ((Number.parseFloat(a.expected_goals || '0') || 0) +
              (Number.parseFloat(a.expected_assists || '0') || 0))
          )
          .forEach((player, index) => attackingContributionRanks.set(player.id, index + 1));

        let trackedCount = 0;
        for (const el of teamElements) {
          const fullName = `${el.first_name} ${el.second_name}`.trim();
          if (el.status === 'u' || DEPARTURE_OR_NON_INJURY_REGEX.test(el.news || '')) {
            continue;
          }

          const posInfo = mapFplPositionAr(el.element_type);
          const elXG = Number.parseFloat(el.expected_goals || '0') || 0;
          const elXA = Number.parseFloat(el.expected_assists || '0') || 0;
          const elGA = (el.goals_scored || 0) + (el.assists || 0);

          const seasonAttackShare =
            teamTotalXGXA > 0.5
              ? Number(((elXG + elXA) / teamTotalXGXA).toFixed(4))
              : teamTotalGA > 0
                ? Number((elGA / teamTotalGA).toFixed(4))
                : null;

          const seasonDefenseMinuteShare =
            el.element_type === 1 || el.element_type === 2
              ? teamDefGkMinutes > 0
                ? Number((el.minutes / teamDefGkMinutes).toFixed(4))
                : null
              : el.element_type === 3 && teamAllMinutes > 0
                ? Number((el.minutes / teamAllMinutes).toFixed(4))
                : null;

          const recentApp =
            findRecentAppearance(fullName, recentAppearanceMap) ??
            findRecentAppearance(el.web_name, recentAppearanceMap);
          const goalScorerRank = goalScorerRanks.get(el.id) ?? null;
          const contributionRank = attackingContributionRanks.get(el.id) ?? null;
          const isTopScorer = goalScorerRank !== null && goalScorerRank <= 3;
          const isTopAttackingContributor = contributionRank !== null && contributionRank <= 3;
          const isKey =
            isTopScorer ||
            isTopAttackingContributor ||
            el.minutes >= 360 ||
            el.starts >= 4 ||
            (recentApp !== null && recentApp.starts >= 3);
          const impParts: string[] = [];
          if (goalScorerRank === 1) {
            impParts.push(`هداف الفريق الأول: ${el.goals_scored} أهداف`);
          } else if (isTopScorer) {
            impParts.push(`ضمن أفضل 3 هدافين بالفريق: ${el.goals_scored} أهداف (الترتيب ${goalScorerRank})`);
          }
          if (isTopAttackingContributor) {
            impParts.push(`ضمن أفضل 3 مساهمين هجومياً: ${el.goals_scored} أهداف + ${el.assists} تمريرات حاسمة`);
          }
          if (el.minutes > 0) {
            impParts.push(`${el.starts} مشاركة أساسية · ${el.minutes} دقيقة`);
          }
          if (elXG + elXA > 0.1) {
            impParts.push(`xG+xA ${(elXG + elXA).toFixed(2)}`);
          }

          fplPlayerMetaMap.set(normalizePlayerKey(fullName), {
            position: posInfo.pos,
            impactRole: posInfo.role,
            isKey,
            importanceNote: impParts.length > 0 ? impParts.join(' · ') : null,
            minutes: el.minutes,
            attackShare: seasonAttackShare,
            defenseShare: seasonDefenseMinuteShare,
          });

          if (el.status === 'a') {
            fplAvailableRosterNames.add(fullName);
            fplAvailableRosterNames.add(el.web_name);
            continue;
          }

          const matchedRosterAth = hasCurrentRoster
            ? isInCurrentRoster(fullName, currentRosterPlayers) ||
              isInCurrentRoster(el.web_name, currentRosterPlayers)
            : null;

          if (hasCurrentRoster && !matchedRosterAth && !recentApp) {
            continue;
          }

          const recencyEval = evaluateReportRecency(
            el.news_added,
            recentApp?.lastAppearanceDate ?? null,
            recentApp?.lastLineupDate ?? null,
            nowMs
          );

          let mappedStatus: PlayerAvailabilityStatus = 'insufficient_data';
          if (recencyEval.playedAfterReport) {
            mappedStatus = 'returned_to_play';
          } else if (recencyEval.isOldReport) {
            mappedStatus = 'old_injury_unknown';
          } else if (el.status === 'd') {
            mappedStatus = recencyEval.isRecentForMatch ? 'doubtful' : 'insufficient_data';
          } else if (el.status === 's') {
            mappedStatus = recencyEval.isRecentForMatch ? 'suspended' : 'insufficient_data';
          } else if (el.status === 'i' || el.status === 'n') {
            mappedStatus = recencyEval.isRecentForMatch ? 'confirmed_injury' : 'insufficient_data';
          }

          trackedCount++;
          rawReports.push({
            playerName: matchedRosterAth?.name || fullName,
            position: posInfo.pos,
            isKeyPlayer: isKey,
            importanceNote: impParts.length > 0 ? impParts.join(' · ') : null,
            impactRole: posInfo.role,
            seasonMinutes: el.minutes,
            seasonAttackShare,
            seasonDefenseMinuteShare,
            fplTeamVerified: true,
            report: {
              source: 'Official Premier League (FPL API)',
              sourceGroup: 'fpl_api',
              sourcePriority: 1,
              sourceTierLabel: 'أولوية 1: بيانات الدوري الرسمية (تحتاج مصدر ثانٍ)',
              sourceTeam: matchedTeam.name,
              status: mappedStatus,
              statusLabel: statusToArabicLabel(mappedStatus),
              reason: el.news || null,
              publishedAt: el.news_added,
              updatedAt: fplRes.fetchedAt,
              ageInDays: recencyEval.ageInDays,
              isRecentForMatch: recencyEval.isRecentForMatch,
              playedAfterReport: recencyEval.playedAfterReport,
              evidenceNote: recencyEval.evidenceNote,
            },
          });
        }

        if (trackedCount > 0 || fplAvailableRosterNames.size > 0) {
          actualDataGroups.add('fpl_api');
          if (trackedCount > 0) playerEvidenceGroups.add('fpl_api');
        }

        sourceChecks.push({
          name: 'Official Premier League (FPL API)',
          status: trackedCount > 0 || fplAvailableRosterNames.size > 0 ? 'بيانات مسترجعة' : 'متصل بلا نتائج للفريق',
          hasActualResults: trackedCount > 0 || fplAvailableRosterNames.size > 0,
          articlesFetchedCount: 0,
          playerMatchesCount: trackedCount,
          updatedAt: fplRes.fetchedAt,
          note: `تم استرجاع سجل ${matchedTeam.name} (${trackedCount} حالة مرصودة — لا تُؤكد إلا بمصدر ثانٍ مستقل)`,
        });
      } else {
        sourceChecks.push({
          name: 'Official Premier League (FPL API)',
          status: 'غير متوفر',
          hasActualResults: false,
          articlesFetchedCount: 0,
          playerMatchesCount: 0,
          updatedAt: fplRes.fetchedAt,
          note: 'الفريق غير مدرج في قائمة الدوري الإنجليزي الحالية',
        });
      }
    } catch {
      sourceChecks.push({
        name: 'Official Premier League (FPL API)',
        status: 'غير متوفر',
        hasActualResults: false,
        articlesFetchedCount: 0,
        playerMatchesCount: 0,
        updatedAt: nowIso,
        note: 'تعذر الوصول إلى واجهة الدوري الإنجليزي الرسمية',
      });
    }
  }

  // 2. ESPN Injuries Feed (Tier 3 general feed — secondary corroboration only)
  if (espnInjuriesFeedHasLeagueData) {
    httpConnectedGroups.add('espn_injuries');
    let validEspnInjCount = 0;
    for (const inj of espnInjuriesForTeam) {
      if (DEPARTURE_OR_NON_INJURY_REGEX.test(inj.reason || inj.status || '')) {
        continue;
      }
      const matchedRosterAth = hasCurrentRoster
        ? isInCurrentRoster(inj.playerName, currentRosterPlayers)
        : null;
      const recentApp = findRecentAppearance(inj.playerName, recentAppearanceMap);
      if (hasCurrentRoster && !matchedRosterAth && !recentApp) {
        continue;
      }

      const recencyEval = evaluateReportRecency(
        null,
        recentApp?.lastAppearanceDate ?? null,
        recentApp?.lastLineupDate ?? null,
        nowMs
      );
      validEspnInjCount++;

      rawReports.push({
        playerName: matchedRosterAth?.name || inj.playerName,
        position: inj.position,
        isKeyPlayer: recentApp !== null && recentApp.starts >= 3,
        importanceNote: recentApp ? `شارك في ${recentApp.starts} من آخر ${recentMatchesAnalyzed} مباريات` : null,
        impactRole: mapPositionRole(inj.position),
        seasonMinutes: null,
        seasonAttackShare: null,
        seasonDefenseMinuteShare: null,
        fplTeamVerified: false,
        report: {
          source: 'ESPN Injuries Feed',
          sourceGroup: 'espn_injuries',
          sourcePriority: 3,
          sourceTierLabel: 'أولوية 3: تغذية إصابات عامة (بدون تاريخ نشر)',
          sourceTeam: teamNameEn,
          status: inj.type === 'suspension' ? 'suspended' : 'insufficient_data',
          statusLabel: statusToArabicLabel(inj.type === 'suspension' ? 'suspended' : 'insufficient_data'),
          reason: inj.reason || inj.status,
          publishedAt: null,
          updatedAt: espnInjuriesFetchedAt,
          ageInDays: null,
          isRecentForMatch: false,
          playedAfterReport: false,
          evidenceNote: recencyEval.evidenceNote,
        },
      });
    }
    if (validEspnInjCount > 0) {
      actualDataGroups.add('espn_injuries');
      playerEvidenceGroups.add('espn_injuries');
    }
    sourceChecks.push({
      name: 'ESPN Injuries Feed',
      status: validEspnInjCount > 0 ? 'بيانات مسترجعة' : 'متصل بلا نتائج للفريق',
      hasActualResults: validEspnInjCount > 0,
      articlesFetchedCount: 0,
      playerMatchesCount: validEspnInjCount,
      updatedAt: espnInjuriesFetchedAt,
      note:
        validEspnInjCount > 0
          ? `تم استرجاع ${validEspnInjCount} سجل إصابات على قائمة ${teamNameEn}`
          : `الاتصال ناجح لكن لا توجد حالات مسجلة لـ ${teamNameEn} في تغذية الدوري`,
    });
  } else {
    sourceChecks.push({
      name: 'ESPN Injuries Feed',
      status: 'غير متوفر',
      hasActualResults: false,
      articlesFetchedCount: 0,
      playerMatchesCount: 0,
      updatedAt: espnInjuriesFetchedAt,
      note: 'قائمة إصابات ESPN فارغة لهذه البطولة حالياً',
    });
  }

  // 2b. Recent Match Red Card Suspensions
  if (suspendedFromRecentRed.length > 0) {
    httpConnectedGroups.add('espn_red_card');
    actualDataGroups.add('espn_red_card');
    playerEvidenceGroups.add('espn_red_card');
    for (const susp of suspendedFromRecentRed) {
      const recentApp = findRecentAppearance(susp.playerName, recentAppearanceMap);
      const recencyEval = evaluateReportRecency(recentRedMatchDate, null, null, nowMs);
      const st: PlayerAvailabilityStatus = recencyEval.isRecentForMatch ? 'suspended' : 'insufficient_data';

      rawReports.push({
        playerName: susp.playerName,
        position: susp.position,
        isKeyPlayer: true,
        importanceNote: recentApp
          ? `شارك في ${recentApp.starts} من آخر ${recentMatchesAnalyzed} مباريات`
          : 'شارك في آخر مباراة مكتملة',
        impactRole: mapPositionRole(susp.position),
        seasonMinutes: null,
        seasonAttackShare: null,
        seasonDefenseMinuteShare: null,
        fplTeamVerified: false,
        report: {
          source: 'ESPN Match Roster (بطاقة حمراء)',
          sourceGroup: 'espn_red_card',
          sourcePriority: 1,
          sourceTierLabel: 'أولوية 1: سجل المباراة الرسمي (بطاقة حمراء)',
          sourceTeam: teamNameEn,
          status: st,
          statusLabel: statusToArabicLabel(st),
          reason: susp.reason,
          publishedAt: recentRedMatchDate,
          updatedAt: recentRedFetchedAt || nowIso,
          ageInDays: recencyEval.ageInDays,
          isRecentForMatch: recencyEval.isRecentForMatch,
          playedAfterReport: false,
          evidenceNote: recencyEval.evidenceNote,
        },
      });
    }
  }

  // 3. Optional API-Football v3
  const afKey = process.env.API_FOOTBALL_KEY?.trim();
  if (afKey) {
    try {
      const teamSearchUrl = `https://v3.football.api-sports.io/teams?search=${encodeURIComponent(teamNameEn)}`;
      const teamRes = await fetchJson<{ response?: Array<{ team?: { id?: number; name?: string } }> }>(
        teamSearchUrl,
        { 'x-apisports-key': afKey }
      );
      const afTeam = teamRes.data.response?.[0]?.team;
      if (afTeam?.id) {
        const year = new Date().getUTCFullYear();
        const injUrl = `https://v3.football.api-sports.io/injuries?team=${afTeam.id}&season=${year}`;
        const injRes = await fetchJson<{
          response?: Array<{
            team?: { name?: string };
            fixture?: { date?: string };
            player?: { name?: string; type?: string; reason?: string };
          }>;
        }>(injUrl, { 'x-apisports-key': afKey });

        httpConnectedGroups.add('api_football');
        const seenAf = new Set<string>();
        let afCount = 0;
        for (const item of injRes.data.response ?? []) {
          const name = item.player?.name;
          if (!name || seenAf.has(name)) continue;
          const reason = item.player?.reason || null;
          const typeStr = item.player?.type || '';
          if (DEPARTURE_OR_NON_INJURY_REGEX.test(`${reason ?? ''} ${typeStr}`)) continue;

          const matchedRosterAth = hasCurrentRoster
            ? isInCurrentRoster(name, currentRosterPlayers)
            : null;
          const recentApp = findRecentAppearance(name, recentAppearanceMap);
          if (hasCurrentRoster && !matchedRosterAth && !recentApp) continue;

          seenAf.add(name);
          const pubDate = item.fixture?.date ?? null;
          const recencyEval = evaluateReportRecency(
            pubDate,
            recentApp?.lastAppearanceDate ?? null,
            recentApp?.lastLineupDate ?? null,
            nowMs
          );

          let st: PlayerAvailabilityStatus = 'insufficient_data';
          if (recencyEval.playedAfterReport) {
            st = 'returned_to_play';
          } else if (recencyEval.isOldReport) {
            st = 'old_injury_unknown';
          } else if (recencyEval.isRecentForMatch) {
            st =
              reason && /suspend|red card|ban/i.test(reason)
                ? 'suspended'
                : /doubt|questionable/i.test(typeStr)
                  ? 'doubtful'
                  : 'confirmed_injury';
          }

          afCount++;
          rawReports.push({
            playerName: matchedRosterAth?.name || name,
            position: matchedRosterAth?.position ?? null,
            isKeyPlayer: recentApp !== null && recentApp.starts >= 3,
            importanceNote: recentApp
              ? `شارك في ${recentApp.starts} من آخر ${recentMatchesAnalyzed} مباريات`
              : null,
            impactRole: mapPositionRole(matchedRosterAth?.position ?? null),
            seasonMinutes: null,
            seasonAttackShare: null,
            seasonDefenseMinuteShare: null,
            fplTeamVerified: false,
            report: {
              source: 'API-Football v3',
              sourceGroup: 'api_football',
              sourcePriority: 2,
              sourceTierLabel: 'أولوية 2: مصدر رياضي موثوق',
              sourceTeam: item.team?.name || afTeam.name || teamNameEn,
              status: st,
              statusLabel: statusToArabicLabel(st),
              reason: reason || typeStr || null,
              publishedAt: pubDate,
              updatedAt: injRes.fetchedAt,
              ageInDays: recencyEval.ageInDays,
              isRecentForMatch: recencyEval.isRecentForMatch,
              playedAfterReport: recencyEval.playedAfterReport,
              evidenceNote: recencyEval.evidenceNote,
            },
          });
          if (afCount >= 12) break;
        }
        if (afCount > 0) {
          actualDataGroups.add('api_football');
          playerEvidenceGroups.add('api_football');
        }
        sourceChecks.push({
          name: 'API-Football v3',
          status: afCount > 0 ? 'بيانات مسترجعة' : 'متصل بلا نتائج للفريق',
          hasActualResults: afCount > 0,
          articlesFetchedCount: 0,
          playerMatchesCount: afCount,
          updatedAt: injRes.fetchedAt,
          note:
            afCount > 0
              ? `تم استرجاع ${afCount} سجل حديث ومطابق لقائمة ${afTeam.name || teamNameEn}`
              : `الاتصال ناجح مع ${afTeam.name || teamNameEn} دون سجلات إصابات حديثة`,
        });
      }
    } catch {
      sourceChecks.push({
        name: 'API-Football v3',
        status: 'غير متوفر',
        hasActualResults: false,
        articlesFetchedCount: 0,
        playerMatchesCount: 0,
        updatedAt: nowIso,
        note: 'تعذر الاتصال بـ API-Football',
      });
    }
  } else {
    sourceChecks.push({
      name: 'API-Football v3',
      status: 'غير مهيأ',
      hasActualResults: false,
      articlesFetchedCount: 0,
      playerMatchesCount: 0,
      updatedAt: nowIso,
      note: 'يتطلب مفتاح API_FOOTBALL_KEY في إعدادات الخادم الآمنة لتغطية إضافية',
    });
  }

  // 4. Multi-Source 7-Day Trusted Sports News & Official Club/Manager Statements
  // Fetch ESPN Team News + BBC Sport RSS + The Guardian Football RSS + Sky Sports Football RSS in parallel
  const [espnNewsWrap, bbcRssWrap, guardianRssWrap, skyRssWrap] = await Promise.all([
    fetchJson<{
      articles?: Array<{
        headline?: string;
        description?: string;
        published?: string;
        links?: { web?: { href?: string } };
      }>;
    }>(`https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/news?team=${teamId}`).catch(
      () => null
    ),
    fetchText('https://feeds.bbci.co.uk/sport/football/rss.xml').catch(() => null),
    fetchText('https://www.theguardian.com/football/rss').catch(() => null),
    fetchText('https://www.skysports.com/rss/12040').catch(() => null),
  ]);

  // Build player search pool first so every fetched news item can record which players it actually mentions!
  const rosterSearchPool: Array<{ name: string; position: string | null }> = [];
  for (const r of currentRosterPlayers) {
    rosterSearchPool.push({ name: r.name, position: r.position });
  }
  for (const app of recentAppearanceMap.values()) {
    if (!rosterSearchPool.some((x) => playersMatch(x.name, app.playerName))) {
      rosterSearchPool.push({ name: app.playerName, position: null });
    }
  }

  const teamArticles7d: ParsedNewsArticle[] = [];

  if (espnNewsWrap) {
    httpConnectedGroups.add('espn_news');
    const allEspnArts = [
      ...(Array.isArray(espnNewsWrap.data.articles) ? espnNewsWrap.data.articles : []),
      ...(Array.isArray(upcomingMatchNews) ? upcomingMatchNews : []),
    ];
    let espn7dCount = 0;
    let espnPlayerMatchedArticles = 0;
    for (const art of allEspnArts) {
      const headline = art.headline?.trim();
      const description = art.description?.trim() ?? '';
      if (!headline) continue;
      const pubIso = art.published || espnNewsWrap.fetchedAt;
      const pubMs = new Date(pubIso).getTime();
      const ageDays = Number.isFinite(pubMs) ? (nowMs - pubMs) / (1000 * 60 * 60 * 24) : 99;
      if (ageDays > NEWS_WINDOW_7_DAYS) continue;
      const combinedRaw = `${headline}. ${description}`;
      const mentionsTeam = articleMentionsTeam(combinedRaw.toLowerCase(), teamAliases);
      const mentionsAnyPlayer = rosterSearchPool.some((p) => Boolean(getPlayerLocalContext(combinedRaw, p.name)));
      // ESPN ?team= feeds often pad with league-wide match highlights; require explicit team or player match
      if (!mentionsTeam && !mentionsAnyPlayer) continue;
      espn7dCount++;
      if (mentionsAnyPlayer) espnPlayerMatchedArticles++;
      const isOfficialStmt = OFFICIAL_STATEMENT_REGEX.test(`${headline} ${description}`);
      teamArticles7d.push({
        headline,
        description,
        publishedAt: new Date(pubMs).toISOString(),
        source: isOfficialStmt ? 'تصريح رسمي/مدرب عبر ESPN' : 'ESPN Team News',
        sourceGroup: 'espn_news',
        sourcePriority: isOfficialStmt ? 1 : 2,
        sourceTierLabel: isOfficialStmt
          ? 'أولوية 1: تصريح رسمي للنادي / المدرب'
          : 'أولوية 2: مصدر رياضي موثوق',
        link: isSafeHttpLink(art.links?.web?.href),
      });
    }
    if (espn7dCount > 0) {
      actualDataGroups.add('espn_news');
      if (espnPlayerMatchedArticles > 0) playerEvidenceGroups.add('espn_news');
    }
    sourceChecks.push({
      name: 'ESPN Team News (آخر 7 أيام)',
      status: espn7dCount > 0 ? 'بيانات مسترجعة' : 'متصل بلا نتائج للفريق',
      hasActualResults: espn7dCount > 0,
      articlesFetchedCount: espn7dCount,
      playerMatchesCount: espnPlayerMatchedArticles,
      updatedAt: espnNewsWrap.fetchedAt,
      note:
        espn7dCount > 0
          ? `تم استرجاع ${espn7dCount} خبر منشور لـ ${teamNameEn} خلال آخر 7 أيام (${espnPlayerMatchedArticles} يذكر لاعبين)`
          : `الموقع متصل لكن لم تُسترجع أخبار منشورة لـ ${teamNameEn} خلال آخر 7 أيام`,
    });
  } else {
    sourceChecks.push({
      name: 'ESPN Team News (آخر 7 أيام)',
      status: 'غير متوفر',
      hasActualResults: false,
      articlesFetchedCount: 0,
      playerMatchesCount: 0,
      updatedAt: nowIso,
      note: 'تعذر جلب أخبار الفريق من ESPN حالياً',
    });
  }

  const rssSources: Array<{
    wrap: { text: string; fetchedAt: string } | null;
    name: string;
    group: string;
  }> = [
    { wrap: bbcRssWrap, name: 'BBC Sport', group: 'bbc_sport' },
    { wrap: guardianRssWrap, name: 'The Guardian', group: 'the_guardian' },
    { wrap: skyRssWrap, name: 'Sky Sports', group: 'sky_sports' },
  ];

  for (const rs of rssSources) {
    if (rs.wrap) {
      httpConnectedGroups.add(rs.group);
      const parsed = parseRssFeed(rs.wrap.text, rs.name, rs.group, nowMs);
      const teamMatched = parsed.filter((art) =>
        articleMentionsTeam(`${art.headline} ${art.description}`.toLowerCase(), teamAliases)
      );
      let playerMatchedArticles = 0;
      for (const art of teamMatched) {
        const combinedRaw = `${art.headline}. ${art.description}`;
        if (rosterSearchPool.some((p) => Boolean(getPlayerLocalContext(combinedRaw, p.name)))) {
          playerMatchedArticles++;
        }
      }
      if (teamMatched.length > 0) {
        actualDataGroups.add(rs.group);
        if (playerMatchedArticles > 0) {
          playerEvidenceGroups.add(rs.group);
        }
      }
      teamArticles7d.push(...teamMatched);
      sourceChecks.push({
        name: `${rs.name} (آخر 7 أيام)`,
        status: teamMatched.length > 0 ? 'بيانات مسترجعة' : 'متصل بلا نتائج للفريق',
        hasActualResults: teamMatched.length > 0,
        articlesFetchedCount: teamMatched.length,
        playerMatchesCount: playerMatchedArticles,
        updatedAt: rs.wrap.fetchedAt,
        note:
          teamMatched.length > 0
            ? `استُخرج ${teamMatched.length} خبر يخص ${teamNameEn} خلال آخر 7 أيام (${playerMatchedArticles} يذكر لاعبين)`
            : `الموقع متصل (${parsed.length} خبر عام) لكن لم يُستخرج أي خبر خاص بـ ${teamNameEn}`,
      });
    } else {
      sourceChecks.push({
        name: `${rs.name} (آخر 7 أيام)`,
        status: 'غير متوفر',
        hasActualResults: false,
        articlesFetchedCount: 0,
        playerMatchesCount: 0,
        updatedAt: nowIso,
        note: `تعذر الوصول إلى تغذية ${rs.name}`,
      });
    }
  }

  // Sort 7-day articles by priority (Tier 1 club/manager first), then newest first
  teamArticles7d.sort((a, b) => {
    if (a.sourcePriority !== b.sourcePriority) return a.sourcePriority - b.sourcePriority;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });

  // Deduplicate ALL fetched 7-day team articles (with direct links, dates & matched player names)
  const fetchedTeamNews: TeamNewsSnippet[] = [];
  const relevantNews: TeamNewsSnippet[] = [];
  const seenHeadlines = new Set<string>();
  for (const art of teamArticles7d) {
    const key = art.headline.toLowerCase().slice(0, 70);
    if (seenHeadlines.has(key)) continue;
    seenHeadlines.add(key);

    const combinedRaw = `${art.headline}. ${art.description}`;
    const relatedPlayers: string[] = [];
    for (const p of rosterSearchPool) {
      if (getPlayerLocalContext(combinedRaw, p.name)) {
        relatedPlayers.push(p.name);
      }
    }
    const isInjuryOrAvailabilityRelated =
      ABSENCE_NEWS_REGEX.test(combinedRaw) || RETURN_TRAINING_REGEX.test(combinedRaw);

    const snippet: TeamNewsSnippet = {
      headline: art.headline,
      publishedAt: art.publishedAt,
      source: art.source,
      sourcePriority: art.sourcePriority,
      sourceTierLabel: art.sourceTierLabel,
      isWithin7Days: true,
      relatedPlayers: relatedPlayers.slice(0, 5),
      isInjuryOrAvailabilityRelated,
      link: art.link,
    };

    if (fetchedTeamNews.length < 15) {
      fetchedTeamNews.push(snippet);
    }
    if (isInjuryOrAvailabilityRelated && relevantNews.length < 8) {
      relevantNews.push(snippet);
    }
  }

  // Scan ALL 7-day team articles against current roster + recent appearances to DISCOVER NEW absences & return-to-training news!
  const returnToTrainingSignals: Array<{
    playerName: string;
    article: ParsedNewsArticle;
  }> = [];

  for (const art of teamArticles7d) {
    const combinedRaw = `${art.headline}. ${art.description}`;
    const hasAbsenceCueGlobal = ABSENCE_NEWS_REGEX.test(combinedRaw);
    const hasReturnCueGlobal = RETURN_TRAINING_REGEX.test(combinedRaw);
    if (!hasAbsenceCueGlobal && !hasReturnCueGlobal) continue;

    for (const player of rosterSearchPool) {
      const localContext = getPlayerLocalContext(combinedRaw, player.name);
      if (!localContext) continue;

      const hasReturnCue = RETURN_TRAINING_REGEX.test(localContext);
      const hasAbsenceCue = ABSENCE_NEWS_REGEX.test(localContext);
      if (!hasAbsenceCue && !hasReturnCue) continue;

      const recentApp = findRecentAppearance(player.name, recentAppearanceMap);
      const recencyEval = evaluateReportRecency(
        art.publishedAt,
        recentApp?.lastAppearanceDate ?? null,
        recentApp?.lastLineupDate ?? null,
        nowMs
      );
      const fplMeta = fplPlayerMetaMap.get(normalizePlayerKey(player.name));

      if (hasReturnCue) {
        returnToTrainingSignals.push({ playerName: player.name, article: art });
      }

      if (hasAbsenceCue && !hasReturnCue) {
        const newsStatus: PlayerAvailabilityStatus = /\bsuspend|ban(?:ned)?|red card\b/i.test(localContext)
          ? 'suspended'
          : /\bdoubt(?:ful)?|could miss|race against time|late fitness|50-50\b/i.test(localContext)
            ? 'doubtful'
            : 'confirmed_injury';

        const finalNewsStatus: PlayerAvailabilityStatus = recencyEval.playedAfterReport
          ? 'returned_to_play'
          : recencyEval.isOldReport
            ? 'old_injury_unknown'
            : recencyEval.isRecentForMatch
              ? newsStatus
              : 'insufficient_data';

        rawReports.push({
          playerName: player.name,
          position: player.position || fplMeta?.position || null,
          isKeyPlayer:
            fplMeta?.isKey ?? (recentApp !== null && recentApp.starts >= 3),
          importanceNote:
            fplMeta?.importanceNote ||
            (recentApp
              ? `شارك في ${recentApp.starts} من آخر ${recentMatchesAnalyzed} مباريات`
              : null),
          impactRole: fplMeta?.impactRole ?? mapPositionRole(player.position),
          seasonMinutes: fplMeta?.minutes ?? null,
          seasonAttackShare: fplMeta?.attackShare ?? null,
          seasonDefenseMinuteShare: fplMeta?.defenseShare ?? null,
          fplTeamVerified: Boolean(fplMeta),
          discoveredViaNews7d: true,
          report: {
            source: art.source,
            sourceGroup: art.sourceGroup,
            sourcePriority: art.sourcePriority,
            sourceTierLabel: art.sourceTierLabel,
            sourceTeam: teamNameEn,
            status: finalNewsStatus,
            statusLabel: statusToArabicLabel(finalNewsStatus),
            reason: art.headline,
            publishedAt: art.publishedAt,
            updatedAt: nowIso,
            ageInDays: recencyEval.ageInDays,
            isRecentForMatch: recencyEval.isRecentForMatch,
            playedAfterReport: recencyEval.playedAfterReport,
            evidenceNote: recencyEval.evidenceNote,
            link: art.link,
          },
        });
      }
    }
  }

  // 5. Official Upcoming Lineup Verification (NEVER treat previous match lineup as official!)
  const officialConfirmed = Boolean(
    upcomingOfficialLineup && upcomingOfficialLineup.starters.length >= 11
  );
  const prevStarters = previousMatchLineup?.starters ?? [];
  const missingPreviousStarters: string[] = [];

  if (officialConfirmed && upcomingOfficialLineup) {
    httpConnectedGroups.add('espn_official_lineup');
    actualDataGroups.add('espn_official_lineup');
    playerEvidenceGroups.add('espn_official_lineup');
    const confirmedNames = upcomingOfficialLineup.starters.map((s) => s.name);

    for (const prev of prevStarters) {
      const stillInXI = confirmedNames.some((cn) => playersMatch(cn, prev.name));
      if (!stillInXI) {
        missingPreviousStarters.push(prev.name);
      }
    }

    for (const starter of upcomingOfficialLineup.starters) {
      rawReports.push({
        playerName: starter.name,
        position: starter.position,
        isKeyPlayer: true,
        importanceNote: 'أساسي في التشكيلة الرسمية للمباراة الحالية',
        impactRole: mapPositionRole(starter.position),
        seasonMinutes: null,
        seasonAttackShare: null,
        seasonDefenseMinuteShare: null,
        fplTeamVerified: false,
        report: {
          source: 'التشكيلة الرسمية للمباراة (ESPN)',
          sourceGroup: 'espn_official_lineup',
          sourcePriority: 1,
          sourceTierLabel: 'أولوية 1: التشكيلة الرسمية للمباراة',
          sourceTeam: teamNameEn,
          status: 'available',
          statusLabel: statusToArabicLabel('available'),
          reason: 'مدرج ضمن التشكيلة الأساسية الرسمية للمباراة الحالية',
          publishedAt: upcomingOfficialLineup.matchDate,
          updatedAt: upcomingLineupFetchedAt || nowIso,
          ageInDays: 0,
          isRecentForMatch: true,
          playedAfterReport: false,
          evidenceNote: 'تأكيد رسمي من تشكيلة المباراة الحالية',
        },
      });
    }

    sourceChecks.push({
      name: 'التشكيلة الرسمية للمباراة القادمة',
      status: 'بيانات مسترجعة',
      hasActualResults: true,
      articlesFetchedCount: 0,
      playerMatchesCount: upcomingOfficialLineup.starters.length,
      updatedAt: upcomingLineupFetchedAt || nowIso,
      note: `صدرت التشكيلة الرسمية (${upcomingOfficialLineup.starters.length} لاعباً أساسياً)`,
    });
  } else {
    sourceChecks.push({
      name: 'التشكيلة الرسمية للمباراة القادمة',
      status: 'غير متوفر',
      hasActualResults: false,
      articlesFetchedCount: 0,
      playerMatchesCount: 0,
      updatedAt: nowIso,
      note: 'لم تصدر التشكيلة الرسمية للمباراة الحالية بعد (التشكيلة السابقة تُعرض كمرجع تاريخي فقط)',
    });
  }

  // Cross-check FPL 'available' status ONLY for players already reported by another source (detect conflicts!)
  if (fplAvailableRosterNames.size > 0) {
    const reportedNames = rawReports.map((r) => r.playerName);
    for (const availName of fplAvailableRosterNames) {
      if (reportedNames.some((rn) => playersMatch(rn, availName))) {
        rawReports.push({
          playerName: availName,
          position: null,
          isKeyPlayer: false,
          importanceNote: null,
          impactRole: 'none',
          seasonMinutes: null,
          seasonAttackShare: null,
          seasonDefenseMinuteShare: null,
          fplTeamVerified: true,
          report: {
            source: 'Official Premier League (FPL API)',
            sourceGroup: 'fpl_api',
            sourcePriority: 1,
            sourceTierLabel: 'أولوية 1: بيانات الدوري الرسمية',
            sourceTeam: fplTargetName,
            status: 'available',
            statusLabel: statusToArabicLabel('available'),
            reason: 'الحالة الرسمية في الدوري: متاح للعب',
            publishedAt: null,
            updatedAt: nowIso,
            ageInDays: 0,
            isRecentForMatch: true,
            playedAfterReport: false,
            evidenceNote: 'مسجل كمتاح في قائمة الدوري الرسمية',
          },
        });
      }
    }
  }

  // Merge reports per player
  interface GroupedBucket {
    playerName: string;
    position: string | null;
    isKeyPlayer: boolean;
    importanceNote: string | null;
    impactRole: VerifiedPlayerStatus['impactRole'];
    seasonMinutes: number | null;
    seasonAttackShare: number | null;
    seasonDefenseMinuteShare: number | null;
    fplTeamVerified: boolean;
    discoveredViaNews7d: boolean;
    reports: PlayerSourceReport[];
  }
  const buckets: GroupedBucket[] = [];

  for (const item of rawReports) {
    let bucket = buckets.find((b) => playersMatch(b.playerName, item.playerName));
    if (!bucket) {
      bucket = {
        playerName: item.playerName,
        position: item.position,
        isKeyPlayer: item.isKeyPlayer,
        importanceNote: item.importanceNote,
        impactRole: item.impactRole,
        seasonMinutes: item.seasonMinutes,
        seasonAttackShare: item.seasonAttackShare,
        seasonDefenseMinuteShare: item.seasonDefenseMinuteShare,
        fplTeamVerified: item.fplTeamVerified,
        discoveredViaNews7d: Boolean(item.discoveredViaNews7d),
        reports: [],
      };
      buckets.push(bucket);
    } else {
      if (!bucket.position && item.position) bucket.position = item.position;
      if (item.isKeyPlayer) bucket.isKeyPlayer = true;
      if (!bucket.importanceNote && item.importanceNote) bucket.importanceNote = item.importanceNote;
      if (bucket.impactRole === 'none' && item.impactRole !== 'none') {
        bucket.impactRole = item.impactRole;
      }
      if (bucket.seasonMinutes === null && item.seasonMinutes !== null) {
        bucket.seasonMinutes = item.seasonMinutes;
      }
      if (bucket.seasonAttackShare === null && item.seasonAttackShare !== null) {
        bucket.seasonAttackShare = item.seasonAttackShare;
      }
      if (bucket.seasonDefenseMinuteShare === null && item.seasonDefenseMinuteShare !== null) {
        bucket.seasonDefenseMinuteShare = item.seasonDefenseMinuteShare;
      }
      if (item.fplTeamVerified) bucket.fplTeamVerified = true;
      if (item.discoveredViaNews7d) bucket.discoveredViaNews7d = true;
    }

    const alreadyFromSameGroup = bucket.reports.some(
      (r) => r.sourceGroup === item.report.sourceGroup && r.status === item.report.status
    );
    if (!alreadyFromSameGroup) {
      bucket.reports.push(item.report);
    }
  }

  // Re-check pass & multi-source consensus per player, separating current absences vs old/returned players
  const verifiedPlayers: VerifiedPlayerStatus[] = [];
  const historicalAndReturnedPlayers: VerifiedPlayerStatus[] = [];
  const newlyDiscoveredAbsences: NewlyDiscoveredAbsence[] = [];
  let recheckedUnconfirmedCount = 0;
  let returnedToTrainingOrMatchCount = 0;

  for (const b of buckets) {
    const nonAvailableReports = b.reports.filter((r) => r.status !== 'available');
    if (nonAvailableReports.length === 0) {
      continue;
    }

    // Attach any return-to-training news found in 7-day sources
    const matchingReturnSignals = returnToTrainingSignals.filter((sig) =>
      playersMatch(sig.playerName, b.playerName)
    );
    for (const sig of matchingReturnSignals) {
      const exists = b.reports.some(
        (r) => r.sourceGroup === sig.article.sourceGroup && r.status === 'available'
      );
      if (!exists) {
        b.reports.push({
          source: sig.article.source,
          sourceGroup: sig.article.sourceGroup,
          sourcePriority: sig.article.sourcePriority,
          sourceTierLabel: sig.article.sourceTierLabel,
          sourceTeam: teamNameEn,
          status: 'available',
          statusLabel: 'عودة للتدريبات / جاهزية محتملة',
          reason: sig.article.headline,
          publishedAt: sig.article.publishedAt,
          updatedAt: nowIso,
          ageInDays: Number(
            Math.max(
              0,
              (nowMs - new Date(sig.article.publishedAt).getTime()) / (1000 * 60 * 60 * 24)
            ).toFixed(1)
          ),
          isRecentForMatch: true,
          playedAfterReport: false,
          evidenceNote: 'رُصد خبر عودة للتدريبات أو تعافٍ خلال آخر 7 أيام',
          link: sig.article.link,
        });
      }
    }

    // Sort player's reports by priority tier (Tier 1 club/manager first)
    b.reports.sort((x, y) => x.sourcePriority - y.sourcePriority);

    const rosterMatch = hasCurrentRoster
      ? isInCurrentRoster(b.playerName, currentRosterPlayers)
      : null;
    const recentApp = findRecentAppearance(b.playerName, recentAppearanceMap);

    const rosterVerified = hasCurrentRoster
      ? Boolean(rosterMatch || recentApp)
      : Boolean(b.fplTeamVerified || recentApp);

    const rosterVerificationNote = rosterMatch
      ? `مسجل في قائمة الموسم الحالي (${teamNameEn} · ESPN Roster)`
      : recentApp
        ? `مؤكد الظهور في آخر ${recentMatchesAnalyzed} مباريات (${recentApp.appearances} مشاركة)`
        : b.fplTeamVerified
          ? `مسجل في قائمة الفريق الرسمية (${fplTargetName} · FPL)`
          : 'لم يُثبت تسجيل اللاعب في قائمة الموسم الحالي';

    // Check independent source groups confirming non-available absence
    const recentValidNonAvailable = nonAvailableReports.filter((r) => r.isRecentForMatch);
    const allDistinctAbsenceGroups = new Set(
      nonAvailableReports
        .filter((r) => !r.playedAfterReport && (r.isRecentForMatch || r.sourceGroup === 'espn_injuries'))
        .map((r) => r.sourceGroup)
    );
    const recentDistinctAbsenceGroups = new Set(recentValidNonAvailable.map((r) => r.sourceGroup));

    const independentSourceCount =
      recentValidNonAvailable.length > 0
        ? allDistinctAbsenceGroups.size
        : recentDistinctAbsenceGroups.size;
    const corroboratedByMultipleSources =
      recentValidNonAvailable.length > 0 && independentSourceCount >= 2;

    const hasAvailableOrReturn = b.reports.some((r) => r.status === 'available');
    const nonAvailableMeaningfulStatuses = new Set(
      nonAvailableReports
        .filter((r) => r.status !== 'insufficient_data' && r.status !== 'old_injury_unknown')
        .map((r) => r.status)
    );
    const hasConflict =
      hasAvailableOrReturn || nonAvailableMeaningfulStatuses.size > 1;

    const isRecentForMatch = recentValidNonAvailable.length > 0;
    const playedAfterAnyReport = nonAvailableReports.some((r) => r.playedAfterReport);
    const allDatedReportsOld =
      nonAvailableReports.some((r) => r.publishedAt !== null) &&
      nonAvailableReports
        .filter((r) => r.publishedAt !== null)
        .every((r) => r.ageInDays !== null && r.ageInDays > REPORT_MAX_AGE_DAYS);
    const allUndatedNoRecentApp =
      nonAvailableReports.every((r) => r.publishedAt === null) && !recentApp;

    // Re-check outcome for unconfirmed/doubtful or return-to-training candidates
    let recheckOutcome: RecheckOutcome = 'not_needed';
    let recheckNote: string | null = null;

    const latestReturnDate = recentApp?.lastAppearanceDate || recentApp?.lastLineupDate || null;
    if (playedAfterAnyReport) {
      recheckedUnconfirmedCount++;
      returnedToTrainingOrMatchCount++;
      recheckOutcome = 'returned_to_match';
      recheckNote = `اللاعب عاد للمشاركة أو التشكيلة (${latestReturnDate?.slice(0, 10)} · ${recentApp?.lastAppearanceRole || recentApp?.lastLineupRole || 'مشارك'}) بعد تاريخ الخبر — استُبعد من الغيابات الحالية.`;
    } else if (matchingReturnSignals.length > 0) {
      recheckedUnconfirmedCount++;
      returnedToTrainingOrMatchCount++;
      recheckOutcome = 'returned_to_training';
      const sig = matchingReturnSignals[0];
      recheckNote = `رُصد خبر عودة للتدريبات أو التعافي (${sig.article.source} · ${sig.article.publishedAt.slice(0, 10)}) — لا يُعد غياباً حالياً مؤكداً.`;
    } else if (!corroboratedByMultipleSources) {
      recheckedUnconfirmedCount++;
      recheckOutcome = 'still_unconfirmed';
      recheckNote =
        fetchedTeamNews.length === 0
          ? 'لم يتم العثور على أخبار حديثة خلال آخر 7 أيام لتأكيد هذه الحالة.'
          : `أُعيد الفحص عبر ${fetchedTeamNews.length} خبر منشور خلال آخر 7 أيام وسجل آخر ${recentMatchesAnalyzed} مباريات — لم يظهر تأكيد من مصدر ثانٍ مستقل.`;
    }

    let finalStatus: PlayerAvailabilityStatus;
    let finalStatusLabel: string;
    let conflictNote: string | null = null;

    const confirmedInOfficialUpcomingXI = b.reports.some(
      (r) => r.sourceGroup === 'espn_official_lineup' && r.status === 'available'
    );

    if (playedAfterAnyReport || confirmedInOfficialUpcomingXI) {
      finalStatus = 'returned_to_play';
      finalStatusLabel = statusToArabicLabel('returned_to_play');
    } else if (allDatedReportsOld || allUndatedNoRecentApp) {
      // Never display old injuries (>14d with no update) or completely undated absent records as current absences!
      finalStatus = 'old_injury_unknown';
      finalStatusLabel = statusToArabicLabel('old_injury_unknown');
    } else if (hasConflict || matchingReturnSignals.length > 0) {
      const summaryParts = b.reports.map((r) => `${r.source}: ${r.statusLabel}`);
      conflictNote = `تضارب بين المصادر (${summaryParts.join(' ↔ ')}) — صُنّف ضمن «شكوك» ولم يُعدّ إصابة حالية مؤكدة.`;
      finalStatus = 'doubtful';
      finalStatusLabel = statusToArabicLabel('doubtful');
    } else if (!rosterVerified || !isRecentForMatch) {
      finalStatus = 'insufficient_data';
      finalStatusLabel = statusToArabicLabel('insufficient_data');
    } else if (!corroboratedByMultipleSources) {
      finalStatus = 'doubtful';
      finalStatusLabel = 'شكوك (مصدر واحد فقط — بانتظار تأكيد ثانٍ)';
    } else {
      const hasSusp = recentValidNonAvailable.some((r) => r.status === 'suspended');
      const hasInj = recentValidNonAvailable.some((r) => r.status === 'confirmed_injury');
      const hasDoubt = recentValidNonAvailable.some((r) => r.status === 'doubtful');
      if (hasDoubt && !hasInj && !hasSusp) {
        finalStatus = 'doubtful';
        finalStatusLabel = statusToArabicLabel('doubtful');
      } else if (hasSusp && !hasInj) {
        finalStatus = 'suspended';
        finalStatusLabel = statusToArabicLabel('suspended');
      } else if (hasInj) {
        finalStatus = 'confirmed_injury';
        finalStatusLabel = statusToArabicLabel('confirmed_injury');
      } else {
        finalStatus = 'insufficient_data';
        finalStatusLabel = statusToArabicLabel('insufficient_data');
      }
    }

    const recencyNote =
      recentValidNonAvailable[0]?.evidenceNote ??
      nonAvailableReports[0]?.evidenceNote ??
      'بيانات غير كافية حول توقيت الخبر';

    const wasPrevStarter = prevStarters.some((ps) => playersMatch(ps.name, b.playerName));
    const isKey = b.isKeyPlayer || wasPrevStarter || (recentApp !== null && recentApp.starts >= 3);
    const impNote =
      b.importanceNote ||
      (recentApp
        ? `${recentApp.starts} مشاركة أساسية في آخر ${recentMatchesAnalyzed} مباريات`
        : wasPrevStarter
          ? 'شارك أساسياً في آخر مباراة'
          : null);

    const publishedAt =
      recentValidNonAvailable.find((r) => r.publishedAt)?.publishedAt ??
      nonAvailableReports.find((r) => r.publishedAt)?.publishedAt ??
      null;
    const lastUpdated = b.reports.map((r) => r.updatedAt).sort().reverse()[0] || nowIso;
    const bestReason =
      recentValidNonAvailable.find((r) => r.reason)?.reason ??
      nonAvailableReports.find((r) => r.reason)?.reason ??
      null;

    const playerRecord: VerifiedPlayerStatus = {
      playerName: b.playerName,
      verifiedTeamName: teamNameEn,
      position: b.position || rosterMatch?.position || null,
      finalStatus,
      finalStatusLabel,
      reason: bestReason,
      rosterVerified,
      rosterVerificationNote,
      isRecentForMatch,
      recencyNote,
      independentSourceCount,
      corroboratedByMultipleSources,
      recheckOutcome,
      recheckNote,
      lastAppearanceDate: recentApp?.lastAppearanceDate ?? null,
      lastAppearanceRole: recentApp?.lastAppearanceRole ?? null,
      lastLineupDate: recentApp?.lastLineupDate ?? null,
      lastLineupRole: recentApp?.lastLineupRole ?? null,
      isKeyPlayer: isKey,
      importanceNote: impNote,
      impactRole: b.impactRole !== 'none' ? b.impactRole : mapPositionRole(rosterMatch?.position ?? null),
      seasonMinutes: b.seasonMinutes,
      seasonAttackShare: b.seasonAttackShare,
      seasonDefenseMinuteShare: b.seasonDefenseMinuteShare,
      recentStartsInLast5: recentApp?.starts ?? 0,
      recentMatchesAnalyzed,
      attackDeltaPct: 0,
      defenseDeltaPct: 0,
      impactFormulaNote: null,
      hasConflict,
      conflictNote,
      publishedAt,
      lastUpdated,
      sourceReports: b.reports,
    };

    if (finalStatus === 'old_injury_unknown' || finalStatus === 'returned_to_play') {
      historicalAndReturnedPlayers.push(playerRecord);
    } else {
      verifiedPlayers.push(playerRecord);

      // Record ONLY current/recent newly discovered absences (NEVER old injuries or returned players!)
      const primaryReport = recentValidNonAvailable[0] ?? nonAvailableReports[0];
      if (
        rosterVerified &&
        !playedAfterAnyReport &&
        (b.discoveredViaNews7d ||
          corroboratedByMultipleSources ||
          finalStatus === 'suspended' ||
          (primaryReport?.ageInDays !== null && primaryReport.ageInDays <= NEWS_WINDOW_7_DAYS))
      ) {
        newlyDiscoveredAbsences.push({
          playerName: b.playerName,
          position: b.position || rosterMatch?.position || null,
          statusLabel: finalStatusLabel,
          discoveryOrigin: b.discoveredViaNews7d
            ? 'news_7d'
            : finalStatus === 'suspended' ||
                b.reports.some((r) => r.sourceGroup === 'espn_red_card' || r.status === 'suspended')
              ? 'match_suspension'
              : corroboratedByMultipleSources
                ? 'multi_source_confirmed'
                : 'news_7d',
          reason: bestReason,
          source: primaryReport?.source ?? 'مصادر رياضية',
          sourceTierLabel: primaryReport?.sourceTierLabel ?? 'أولوية 2: مصدر رياضي موثوق',
          publishedAt,
          corroboratedBySecondSource:
            corroboratedByMultipleSources &&
            !hasConflict &&
            (finalStatus === 'confirmed_injury' || finalStatus === 'suspended'),
          link: primaryReport?.link ?? null,
        });
      }
    }
  }

  // Sort current active statuses: confirmed multi-source absences first, then doubtful, then insufficient_data
  const priority = (s: PlayerAvailabilityStatus) =>
    s === 'suspended'
      ? 0
      : s === 'confirmed_injury'
        ? 1
        : s === 'doubtful'
          ? 2
          : s === 'insufficient_data'
            ? 3
            : 4;
  verifiedPlayers.sort((a, b) => {
    if (a.corroboratedByMultipleSources !== b.corroboratedByMultipleSources) {
      return a.corroboratedByMultipleSources ? -1 : 1;
    }
    const pDiff = priority(a.finalStatus) - priority(b.finalStatus);
    if (pDiff !== 0) return pDiff;
    if (a.isKeyPlayer !== b.isKeyPlayer) return a.isKeyPlayer ? -1 : 1;
    return 0;
  });

  const sourcesWithActualDataCount = actualDataGroups.size;
  const connectedHttpSourcesCount = httpConnectedGroups.size;
  const hasReliableSource = sourcesWithActualDataCount >= 1;
  const news7dChecked =
    actualDataGroups.has('espn_news') ||
    actualDataGroups.has('bbc_sport') ||
    actualDataGroups.has('the_guardian') ||
    actualDataGroups.has('sky_sports');

  const actualSourceNames = sourceChecks
    .filter((s) => s.hasActualResults && s.name !== 'ESPN Current Season Roster')
    .map((s) => s.name);

  let verificationStatusText: string;
  if (fetchedTeamNews.length === 0) {
    verificationStatusText =
      sourcesWithActualDataCount > 0
        ? `لم يتم العثور على أخبار حديثة لـ ${teamNameEn} خلال آخر 7 أيام (تتوفر فقط بيانات قوائم أو سجلات من: ${actualSourceNames.join(' · ')})`
        : `لم يتم العثور على أخبار حديثة أو نتائج إصابات مسترجعة لـ ${teamNameEn} خلال آخر 7 أيام.`;
  } else if (playerEvidenceGroups.size >= 2) {
    verificationStatusText = `استُرجعت ${fetchedTeamNews.length} مقالات حديثة وبيانات لاعبين من ${actualSourceNames.length} مصادر استرجعت نتائج (${actualSourceNames.join(' · ')})`;
  } else {
    verificationStatusText = `استُرجعت ${fetchedTeamNews.length} مقالات حديثة لـ ${teamNameEn} (${actualSourceNames.join(' · ') || 'مصدر إخباري واحد'}) — لا تكفي وحدها لتأكيد غياب دون تطابق مصدرين على مستوى اللاعب.`;
  }

  const officialLineupVerification: LineupVerification = {
    officialConfirmed,
    verificationLabel: officialConfirmed
      ? 'تم التحقق: التشكيلة الرسمية للمباراة الحالية صادرة'
      : 'لم تصدر التشكيلة الرسمية للمباراة الحالية بعد',
    formation: officialConfirmed ? upcomingOfficialLineup?.formation ?? null : null,
    starters: officialConfirmed ? upcomingOfficialLineup?.starters ?? [] : [],
    missingPreviousStarters,
    source: officialConfirmed ? upcomingOfficialLineup?.source ?? 'ESPN' : null,
    publishedAt: officialConfirmed ? upcomingOfficialLineup?.matchDate ?? null : null,
    previousMatchLineup,
  };

  const combinedLegacyInjuries: InjuryOrSuspension[] = verifiedPlayers.map((vp) => ({
    playerName: vp.playerName,
    position: vp.position,
    status: vp.finalStatusLabel,
    type: vp.finalStatus === 'suspended' ? 'suspension' : 'injury',
    reason: vp.conflictNote || vp.reason,
    source: vp.sourceReports.map((r) => r.source).join(' / '),
  }));

  // 7. Build Player Readiness Table & Last-3 Lineups Comparison (ZERO invented data!)
  const actualLast3Lineups = actualRecentLineups.slice(-3);
  const actualRecentLineupsCount = actualLast3Lineups.length;
  const rosterTimestamp = lastMatchSummaryFetchedAt || currentRosterFetchedAt || nowIso;

  const isMeaningfulPos = (pos: string | null | undefined): string | null => {
    if (!pos) return null;
    const trimmed = pos.trim();
    if (!trimmed || /^(sub|substitute|unknown)$/i.test(trimmed)) return null;
    return trimmed;
  };

  // Determine expected lineup (NEVER treat previous match as official upcoming XI!)
  let expectedStarters: string[] = [];
  let expectedFormation: string | null = null;
  let expectedLineupBasis: PlayerReadinessRow['expectedLineupBasis'] = 'unavailable';
  let expectedLineupLabel = 'غير متاح — لم تتوفر تشكيلات فعلية كافية للمقارنة';

  if (officialConfirmed && upcomingOfficialLineup) {
    expectedStarters = upcomingOfficialLineup.starters.map((s) => s.name);
    expectedFormation = upcomingOfficialLineup.formation;
    expectedLineupBasis = 'official_upcoming';
    expectedLineupLabel = 'التشكيلة الرسمية المؤكدة للمباراة القادمة';
  } else if (actualRecentLineupsCount > 0) {
    const starterScoreMap = new Map<string, { name: string; score: number; startsInLast3: number }>();
    actualLast3Lineups.forEach((lu, lIdx) => {
      const isMostRecent = lIdx === actualLast3Lineups.length - 1;
      for (const st of lu.starters) {
        const existingKey = Array.from(starterScoreMap.keys()).find((k) => playersMatch(k, st.name));
        const key = existingKey ?? st.name;
        const prevEntry = starterScoreMap.get(key) ?? { name: key, score: 0, startsInLast3: 0 };
        prevEntry.startsInLast3 += 1;
        prevEntry.score += 10 + (isMostRecent ? 3 : 0);
        starterScoreMap.set(key, prevEntry);
      }
    });

    expectedStarters = Array.from(starterScoreMap.values())
      .filter((entry) => {
        const confirmedOut = verifiedPlayers.some(
          (vp) =>
            playersMatch(vp.playerName, entry.name) &&
            (vp.finalStatus === 'confirmed_injury' || vp.finalStatus === 'suspended')
        );
        return !confirmedOut;
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 11)
      .map((e) => e.name);
    expectedFormation = actualLast3Lineups[actualLast3Lineups.length - 1]?.formation ?? null;
    expectedLineupBasis = 'recent_3_lineups';
    expectedLineupLabel = `التشكيلة المتوقعة (مقدّرة من آخر ${actualRecentLineupsCount} تشكيلات فعلية — وليست تشكيلة رسمية)`;
  }

  // Gather all real players seen in last 5 match squads + verified/historical lists + official XI
  const readinessPoolNames: string[] = [];
  const addPoolName = (name: string) => {
    if (!name.trim()) return;
    if (!readinessPoolNames.some((n) => playersMatch(n, name))) {
      readinessPoolNames.push(name);
    }
  };
  for (const vp of verifiedPlayers) addPoolName(vp.playerName);
  for (const hp of historicalAndReturnedPlayers) addPoolName(hp.playerName);
  for (const app of recentAppearanceMap.values()) addPoolName(app.playerName);
  if (officialConfirmed && upcomingOfficialLineup) {
    for (const s of upcomingOfficialLineup.starters) addPoolName(s.name);
  }

  const playerReadinessTable: PlayerReadinessRow[] = [];
  const consistentStarters: LineupChangesReport['consistentStarters'] = [];
  const missedLastMatchPlayers: LineupChangesReport['missedLastMatchPlayers'] = [];
  const minutesDropPlayers: LineupChangesReport['minutesDropPlayers'] = [];
  const returnedAfterAbsencePlayers: LineupChangesReport['returnedAfterAbsencePlayers'] = [];

  let tacticallyOmittedCount = 0;
  let substituteRoleCount = 0;
  let injuredCount = 0;
  let noInfoCount = 0;

  for (const playerName of readinessPoolNames) {
    const vp = verifiedPlayers.find((p) => playersMatch(p.playerName, playerName)) ?? null;
    const hp = historicalAndReturnedPlayers.find((p) => playersMatch(p.playerName, playerName)) ?? null;
    const recentApp = findRecentAppearance(playerName, recentAppearanceMap);
    const rosterAth = hasCurrentRoster ? isInCurrentRoster(playerName, currentRosterPlayers) : null;
    const fplMeta = fplPlayerMetaMap.get(normalizePlayerKey(playerName));

    const position =
      isMeaningfulPos(vp?.position) ??
      isMeaningfulPos(hp?.position) ??
      isMeaningfulPos(rosterAth?.position) ??
      isMeaningfulPos(fplMeta?.position) ??
      isMeaningfulPos(recentApp?.position) ??
      null;

    const startsInLast5 = recentApp?.starts ?? 0;
    const subAppearancesInLast5 = recentApp?.subAppearances ?? 0;
    const unusedBenchInLast5 = recentApp?.unusedBenchCount ?? 0;
    const totalMinutesLast5 = recentApp?.totalMinutesLast5 ?? null;
    const minutesMatchesCount = recentApp?.minutesMatchesCount ?? 0;
    const avgMinutesPerMatch =
      totalMinutesLast5 !== null && minutesMatchesCount > 0
        ? Math.round(totalMinutesLast5 / minutesMatchesCount)
        : null;

    const history = recentApp?.matchHistory ?? [];
    const lastHistEntry = history.length > 0 ? history[history.length - 1] : null;
    const missedLastMatch =
      matchesWithRostersCount > 0 &&
      (!recentApp || lastHistEntry?.role === 'absent');

    // Check returned after missing an earlier match in the 5-match window
    let returnedAfterAbsence = false;
    let missedPriorCount = 0;
    if (
      lastHistEntry &&
      (lastHistEntry.role === 'starter' || lastHistEntry.role === 'substitute') &&
      history.length >= 2
    ) {
      missedPriorCount = history
        .slice(0, history.length - 1)
        .filter((h) => h.role === 'absent').length;
      if (missedPriorCount >= 1) {
        returnedAfterAbsence = true;
      }
    }
    if (hp?.finalStatus === 'returned_to_play' && recentApp?.lastAppearanceDate) {
      returnedAfterAbsence = true;
    }

    // Detect noticeable drop in playing minutes (never invent minutes!)
    let minutesDroppedNoticeably = false;
    let recentMinutesDeltaNote: string | null = null;
    if (history.length >= 3) {
      const priorMins = history
        .slice(0, history.length - 2)
        .map((h) => h.minutes)
        .filter((m): m is number => m !== null);
      const recentMins = history
        .slice(history.length - 2)
        .map((h) => h.minutes)
        .filter((m): m is number => m !== null);
      if (priorMins.length >= 1 && recentMins.length >= 1) {
        const priorAvg = priorMins.reduce((a, b) => a + b, 0) / priorMins.length;
        const recentAvg = recentMins.reduce((a, b) => a + b, 0) / recentMins.length;
        if (priorAvg >= 45 && recentAvg <= priorAvg * 0.6 && priorAvg - recentAvg >= 25) {
          minutesDroppedNoticeably = true;
          recentMinutesDeltaNote = `انخفضت الدقائق من معدل ${Math.round(priorAvg)} د سابقاً إلى ${Math.round(recentAvg)} د في آخر مباراتين`;
        }
      }
    }

    const startsInLast3 = actualLast3Lineups.filter((lu) =>
      lu.starters.some((s) => playersMatch(s.name, playerName))
    ).length;
    const inExpectedLineup = expectedStarters.some((s) => playersMatch(s, playerName));

    const isKey =
      vp?.isKeyPlayer ??
      hp?.isKeyPlayer ??
      fplMeta?.isKey ??
      (startsInLast5 >= 3 || (totalMinutesLast5 !== null && totalMinutesLast5 >= 250));

    const statusSource = vp ?? hp;
    const primaryRep = statusSource?.sourceReports[0] ?? null;

    let readinessCategory: PlayerReadinessCategory;
    let readinessStatusLabel: string;
    let confidenceLevel: PlayerConfidenceLevel;
    let confidenceNote: string;

    if (vp?.finalStatus === 'suspended') {
      readinessCategory = 'suspended';
      readinessStatusLabel = 'إيقاف';
      confidenceLevel = vp.corroboratedByMultipleSources ? 'عالٍ' : 'متوسط';
      confidenceNote = 'إيقاف مرصود من مصادر رسمية/مباراة سابقة';
    } else if (vp?.finalStatus === 'confirmed_injury') {
      readinessCategory = 'injured';
      readinessStatusLabel = 'إصابة مؤكدة';
      confidenceLevel = 'عالٍ';
      confidenceNote = `إصابة مؤكدة من ${vp.independentSourceCount} مصادر مستقلة حديثة`;
      injuredCount++;
    } else if (vp?.finalStatus === 'doubtful') {
      readinessCategory = 'doubtful';
      readinessStatusLabel = 'شكوك';
      confidenceLevel = vp.hasConflict ? 'منخفض' : 'متوسط';
      confidenceNote = vp.hasConflict
        ? 'تضارب أو شكوك بين المصادر — لا يُؤكد الغياب'
        : 'تقرير من مصدر واحد فقط أو شكوك جاهزية';
    } else if (vp?.finalStatus === 'insufficient_data') {
      readinessCategory = 'no_info';
      readinessStatusLabel = 'بيانات غير كافية';
      confidenceLevel = 'غير متاح';
      confidenceNote = 'خبر بلا تاريخ كافٍ أو دون تحقق من القائمة';
      noInfoCount++;
    } else if (returnedAfterAbsence || hp?.finalStatus === 'returned_to_play') {
      readinessCategory = 'returned_after_absence';
      readinessStatusLabel = 'عاد للمشاركة';
      confidenceLevel = recentApp?.lastAppearanceDate ? 'عالٍ' : 'متوسط';
      confidenceNote =
        missedPriorCount > 0
          ? `شارك في آخر مباراة بعد غيابه عن ${missedPriorCount} مباراة سابقة`
          : 'عاد للمشاركة أو التشكيلة بعد تقرير سابق';
    } else if (missedLastMatch) {
      if (recentApp && (recentApp.starts >= 1 || recentApp.appearances >= 1)) {
        readinessCategory = 'tactically_omitted';
        readinessStatusLabel = 'غياب فني';
        confidenceLevel = 'منخفض';
        confidenceNote =
          'غاب عن آخر مباراة واحدة دون أي خبر إصابة أو إيقاف — لا يُعتبر دليلاً على الإصابة';
        tacticallyOmittedCount++;
      } else {
        readinessCategory = 'no_info';
        readinessStatusLabel = 'بيانات غير كافية';
        confidenceLevel = 'غير متاح';
        confidenceNote =
          hp?.finalStatus === 'old_injury_unknown'
            ? 'تقرير إصابة قديم بدون أخبار حديثة أو مشاركة مؤخراً'
            : 'لم تتوفر معلومات مشاركة أو إصابة حديثة';
        noInfoCount++;
      }
    } else if (
      inExpectedLineup ||
      (recentApp && recentApp.starts >= 2 && recentApp.lastAppearanceRole === 'أساسي')
    ) {
      readinessCategory = 'available_starter';
      readinessStatusLabel = 'متاح (أساسي)';
      confidenceLevel =
        officialConfirmed || (recentApp && recentApp.starts >= 3) ? 'عالٍ' : 'متوسط';
      confidenceNote = officialConfirmed
        ? 'مدرج في التشكيلة الرسمية للمباراة'
        : `شارك أساسياً في ${startsInLast5} من آخر ${recentMatchesAnalyzed} مباريات`;
    } else if (recentApp && (recentApp.subAppearances > 0 || recentApp.unusedBenchCount > 0)) {
      readinessCategory = 'substitute';
      readinessStatusLabel = 'متاح (احتياطي)';
      confidenceLevel = 'متوسط';
      confidenceNote = `ظهور كاحتياطي (${subAppearancesInLast5} مشاركة بديلاً · ${unusedBenchInLast5} على الدكة)`;
      substituteRoleCount++;
    } else {
      readinessCategory = 'no_info';
      readinessStatusLabel = 'بيانات غير كافية';
      confidenceLevel = 'غير متاح';
      confidenceNote = 'غير متاح';
      noInfoCount++;
    }

    const rowSource = primaryRep
      ? primaryRep.source
      : officialConfirmed && inExpectedLineup
        ? 'التشكيلة الرسمية (ESPN)'
        : recentApp
          ? 'ESPN Match Rosters (آخر 5 مباريات)'
          : 'غير متاح';
    const rowSourceLink = primaryRep?.link ?? null;
    const officialMatchDate =
      officialConfirmed && inExpectedLineup ? (upcomingOfficialLineup?.matchDate ?? null) : null;
    const rowSourceDate =
      primaryRep?.publishedAt ||
      officialMatchDate ||
      recentApp?.lastAppearanceDate ||
      recentApp?.lastLineupDate ||
      null;
    const rowUpdatedAt = primaryRep?.updatedAt ?? rosterTimestamp;

    // Populate LineupChangesReport buckets
    if (
      startsInLast3 >= 2 &&
      !missedLastMatch &&
      readinessCategory !== 'injured' &&
      readinessCategory !== 'suspended'
    ) {
      consistentStarters.push({
        playerName,
        position,
        startsInLast3,
        totalMinutesLast5,
        note: `أساسي في ${startsInLast3} من آخر ${actualRecentLineupsCount} تشكيلات فعلية`,
        updatedAt: rowUpdatedAt,
      });
    }

    if (missedLastMatch && (isKey || startsInLast5 >= 1 || vp !== null)) {
      const mClass: LineupChangesReport['missedLastMatchPlayers'][number]['classification'] =
        readinessCategory === 'injured'
          ? 'injured'
          : readinessCategory === 'suspended'
            ? 'suspended'
            : readinessCategory === 'tactically_omitted'
              ? 'tactically_omitted'
              : 'no_info';
      const mLabel =
        mClass === 'injured'
          ? 'إصابة مؤكدة'
          : mClass === 'suspended'
            ? 'إيقاف'
            : mClass === 'tactically_omitted'
              ? 'غياب فني (مباراة واحدة لا تعني إصابة)'
              : 'بيانات غير كافية';
      missedLastMatchPlayers.push({
        playerName,
        position,
        classification: mClass,
        classificationLabel: mLabel,
        note: confidenceNote,
        updatedAt: rowUpdatedAt,
      });
    }

    if (minutesDroppedNoticeably && recentMinutesDeltaNote && totalMinutesLast5 !== null) {
      const priorMins = history
        .slice(0, history.length - 2)
        .map((h) => h.minutes)
        .filter((m): m is number => m !== null);
      const recentMins = history
        .slice(history.length - 2)
        .map((h) => h.minutes)
        .filter((m): m is number => m !== null);
      minutesDropPlayers.push({
        playerName,
        position,
        recentAvgMinutes: Math.round(recentMins.reduce((a, b) => a + b, 0) / recentMins.length),
        priorAvgMinutes: Math.round(priorMins.reduce((a, b) => a + b, 0) / priorMins.length),
        totalMinutesLast5,
        note: recentMinutesDeltaNote,
        updatedAt: rowUpdatedAt,
      });
    }

    if (returnedAfterAbsence && recentApp?.lastAppearanceDate && recentApp.lastAppearanceRole) {
      returnedAfterAbsencePlayers.push({
        playerName,
        position,
        lastMatchDate: recentApp.lastAppearanceDate,
        lastMatchRole: recentApp.lastAppearanceRole,
        missedPriorMatchesCount: missedPriorCount,
        note:
          missedPriorCount > 0
            ? `شارك (${recentApp.lastAppearanceRole}) في آخر مباراة بعد غياب ${missedPriorCount} مباراة`
            : 'عاد للمشاركة في التشكيلة بعد غياب سابق',
        updatedAt: rowUpdatedAt,
      });
    }

    playerReadinessTable.push({
      playerName,
      position,
      lastAppearanceDate: recentApp?.lastAppearanceDate ?? null,
      lastAppearanceRole: recentApp?.lastAppearanceRole ?? null,
      totalMinutesLast5,
      minutesMatchesCount,
      avgMinutesPerMatch,
      recentMinutesDeltaNote,
      startsInLast5,
      subAppearancesInLast5,
      unusedBenchInLast5,
      matchesAnalyzed: matchesWithRostersCount || recentMatchesAnalyzed,
      missedLastMatch,
      returnedAfterAbsence,
      minutesDroppedNoticeably,
      inExpectedLineup,
      expectedLineupBasis,
      readinessCategory,
      readinessStatusLabel,
      source: rowSource,
      sourceLink: rowSourceLink,
      sourceDate: rowSourceDate,
      sourceUpdatedAt: rowUpdatedAt,
      confidenceLevel,
      confidenceNote,
      isKeyPlayer: isKey,
      attackShare: vp?.seasonAttackShare ?? hp?.seasonAttackShare ?? fplMeta?.attackShare ?? null,
      defenseMinuteShare:
        vp?.seasonDefenseMinuteShare ?? hp?.seasonDefenseMinuteShare ?? fplMeta?.defenseShare ?? null,
      impactRole:
        vp?.impactRole ??
        hp?.impactRole ??
        fplMeta?.impactRole ??
        mapPositionRole(position),
    });
  }

  const categorySortRank: Record<PlayerReadinessCategory, number> = {
    injured: 0,
    suspended: 1,
    doubtful: 2,
    tactically_omitted: 3,
    returned_after_absence: 4,
    available_starter: 5,
    substitute: 6,
    no_info: 7,
  };

  playerReadinessTable.sort((a, b) => {
    const rankDiff = categorySortRank[a.readinessCategory] - categorySortRank[b.readinessCategory];
    if (rankDiff !== 0) return rankDiff;
    if (a.startsInLast5 !== b.startsInLast5) return b.startsInLast5 - a.startsInLast5;
    return (b.totalMinutesLast5 ?? -1) - (a.totalMinutesLast5 ?? -1);
  });

  consistentStarters.sort((a, b) => b.startsInLast3 - a.startsInLast3);

  const lineupChangesReport: LineupChangesReport = {
    expectedLineupIsOfficial: officialConfirmed,
    expectedLineupLabel,
    expectedLineupUpdatedAt: upcomingLineupFetchedAt || rosterTimestamp,
    actualRecentLineupsCount,
    expectedStarters,
    expectedFormation,
    consistentStarters: consistentStarters.slice(0, 11),
    missedLastMatchPlayers: missedLastMatchPlayers.slice(0, 10),
    minutesDropPlayers: minutesDropPlayers.slice(0, 8),
    returnedAfterAbsencePlayers: returnedAfterAbsencePlayers.slice(0, 8),
    tacticallyOmittedCount,
    substituteRoleCount,
    injuredCount,
    noInfoCount,
  };

  return {
    verifiedPlayers,
    historicalAndReturnedPlayers,
    newlyDiscoveredAbsences,
    officialLineupVerification,
    relevantNews,
    fetchedTeamNews,
    fetchedNewsCount: fetchedTeamNews.length,
    freshNews7dCount: relevantNews.length,
    verificationSourcesChecked: sourceChecks,
    hasReliableVerificationSource: hasReliableSource,
    sourcesWithActualDataCount,
    connectedHttpSourcesCount,
    news7dChecked,
    news7dCount: fetchedTeamNews.length,
    recheckedUnconfirmedCount,
    returnedToTrainingOrMatchCount,
    verificationStatusText,
    combinedLegacyInjuries,
    playerReadinessTable: playerReadinessTable.slice(0, 24),
    lineupChangesReport,
  };
}
