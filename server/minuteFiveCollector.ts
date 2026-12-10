import type { DailyMatchItem, DailyMatchesResponse, PredictionResponse } from '../src/shared/types.ts';
import type { MatchStatusSnapshot } from '../src/shared/matchStatus.ts';
import { getMoroccoDateKey } from './dailyHomeStore.ts';
import {
  createMinuteFivePrediction,
  settleMinuteFivePrediction,
  type MinuteFivePrediction,
} from './minuteFiveExperiment.ts';
import {
  listAllMinuteFiveRecords,
  loadMinuteFiveRecord,
  saveMinuteFiveRecord,
  type MinuteFiveExperimentRecord,
} from './minuteFiveExperimentStore.ts';

const TARGET_CAPTURE_COUNT = 100;
const PRECOMPUTE_HORIZON_MS = 12 * 60 * 60 * 1000;
const PRECOMPUTE_INTERVAL_MS = 90 * 1000;
const SETTLEMENT_RECHECK_MS = 5 * 60 * 1000;
const SETTLEMENT_START_DELAY_MS = 2 * 60 * 60 * 1000;
const POLL_INTERVAL_MS = 30 * 1000;

type AnalysisOptions = {
  skipAiAnalysis: true;
  skipBacktestSave: true;
  knownUpcomingMatchId: string;
  knownUpcomingMatchDate: string;
  allowFixtureDiscovery: false;
};

export interface MinuteFiveCollectorDependencies {
  getDailyMatchesByDate(date: string, bypassCache?: boolean): Promise<DailyMatchesResponse>;
  getMatchStatusByEventId(
    slug: string,
    eventId: string,
    homeTeamId: string,
    awayTeamId: string,
  ): Promise<MatchStatusSnapshot>;
  analyzeMatchPrediction(
    slug: string,
    homeTeamId: string,
    awayTeamId: string,
    options: AnalysisOptions,
  ): Promise<PredictionResponse>;
  loadAnalysis(date: string, matchKey: string): Promise<unknown | null>;
  saveAnalysis(date: string, matchKey: string, analysis: unknown): Promise<void>;
  getDateKey?: () => string;
  now?: () => number;
  pollIntervalMs?: number;
  precomputeIntervalMs?: number;
}

function asPrediction(value: unknown): PredictionResponse | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<PredictionResponse>;
  const baseline = candidate.recalculation?.baselinePoisson;
  const generatedAt = Date.parse(candidate.generatedAt ?? '');
  if (!baseline || !Number.isFinite(generatedAt) ||
      !Number.isFinite(baseline.lambdaHome) || !Number.isFinite(baseline.lambdaAway) ||
      baseline.lambdaHome < 0 || baseline.lambdaAway < 0 ||
      baseline.lambdaHome > 6 || baseline.lambdaAway > 6) return null;
  return candidate as PredictionResponse;
}

function predictionKey(eventId: string): string {
  return `prediction:event:${eventId}`;
}

function makeBaseRecord(match: DailyMatchItem, date: string, checkedAt: string): Omit<MinuteFiveExperimentRecord, 'status' | 'persistence'> {
  return {
    schemaVersion: 1,
    date,
    eventId: match.eventId,
    leagueSlug: match.competitionSlug,
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
    homeTeamName: match.homeTeamNameEn,
    awayTeamName: match.awayTeamNameEn,
    kickoffAt: match.date,
    checkedAt,
  };
}

function explicitMinuteLabel(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2})\s*['′]$|^(\d{1,2})(?:st|nd|rd|th)\s+minute$/i);
  if (!match) return null;
  const minute = Number(match[1] ?? match[2]);
  return Number.isInteger(minute) && minute >= 0 && minute <= 130 ? minute : null;
}

function validScore(status: MatchStatusSnapshot): status is MatchStatusSnapshot & { homeScore: number; awayScore: number } {
  return Number.isSafeInteger(status.homeScore) && Number.isSafeInteger(status.awayScore) &&
    (status.homeScore ?? -1) >= 0 && (status.awayScore ?? -1) >= 0;
}

/**
 * Collects one immutable minute-five pick per real fixture, then settles it from
 * ESPN's final score. It uses only the pre-match baseline Poisson lambdas.
 */
export function startMinuteFiveExperimentScheduler(
  deps: MinuteFiveCollectorDependencies,
): () => void {
  const now = deps.now ?? Date.now;
  const dateKey = deps.getDateKey ?? getMoroccoDateKey;
  const pollInterval = deps.pollIntervalMs ?? POLL_INTERVAL_MS;
  const precomputeInterval = deps.precomputeIntervalMs ?? PRECOMPUTE_INTERVAL_MS;
  const activePrecomputes = new Set<string>();
  const lastSettlementCheck = new Map<string, number>();
  let activeTick = false;
  let lastPrecomputeStartedAt = 0;
  let capturedCount = 0;

  const tick = async () => {
    if (activeTick) return;
    activeTick = true;
    try {
      const timestamp = now();
      // Refresh the full experiment ledger once per tick so progress and settlements survive restarts.
      const ledger = await listAllMinuteFiveRecords();
      capturedCount = ledger.filter((record) =>
        record.status === 'captured' || record.status === 'settled'
      ).length;

      // Always settle previously captured games, including records from earlier days.
      for (const record of ledger) {
        if (record.status !== 'captured' || !record.prediction) continue;
        const kickoffMs = Date.parse(record.kickoffAt);
        if (!Number.isFinite(kickoffMs) || timestamp < kickoffMs + SETTLEMENT_START_DELAY_MS) continue;
        const lastChecked = lastSettlementCheck.get(record.eventId) ?? 0;
        if (timestamp - lastChecked < SETTLEMENT_RECHECK_MS) continue;
        lastSettlementCheck.set(record.eventId, timestamp);
        try {
          const status = await deps.getMatchStatusByEventId(
            record.leagueSlug, record.eventId, record.homeTeamId, record.awayTeamId,
          );
          if (status.state !== 'post' || !validScore(status)) continue;
          const settledPrediction = settleMinuteFivePrediction(record.prediction, {
            home: status.homeScore,
            away: status.awayScore,
          }, status.checkedAt);
          const saved = await saveMinuteFiveRecord({
            ...record,
            status: 'settled',
            checkedAt: status.checkedAt,
            prediction: settledPrediction,
          });
          if (saved.record.status === 'settled') {
            console.info('[Minute Five Experiment] Match settled', {
              eventId: record.eventId,
              outcome: settledPrediction.outcome,
              finalScore: settledPrediction.finalScore,
            });
          }
        } catch (error) {
          console.error('[Minute Five Experiment] Settlement check failed:', record.eventId, error);
        }
      }

      if (capturedCount >= TARGET_CAPTURE_COUNT) {
        console.info('[Minute Five Experiment] Target reached; new captures paused', { capturedCount });
        return;
      }

      const date = dateKey();
      const daily = await deps.getDailyMatchesByDate(date, true);
      const fixtures = daily.matches.filter((match) =>
        match.verifiedTeamsData && /^\d{1,12}$/.test(match.eventId) &&
        /^\d{1,12}$/.test(match.homeTeamId) && /^\d{1,12}$/.test(match.awayTeamId)
      );

      // Prepare Poisson only before kickoff, across all fixtures rather than a selected homepage subset.
      if (timestamp - lastPrecomputeStartedAt >= precomputeInterval) {
        const upcoming = fixtures
          .filter((match) => match.statusState === 'pre')
          .map((match) => ({ match, kickoff: Date.parse(match.date) }))
          .filter(({ kickoff }) => Number.isFinite(kickoff) && kickoff > timestamp &&
            kickoff - timestamp <= PRECOMPUTE_HORIZON_MS)
          .sort((a, b) => a.kickoff - b.kickoff);

        for (const { match, kickoff } of upcoming) {
          const key = predictionKey(match.eventId);
          if (activePrecomputes.has(match.eventId)) continue;
          const cached = asPrediction(await deps.loadAnalysis(date, key));
          if (cached && Date.parse(cached.generatedAt) < kickoff) continue;

          lastPrecomputeStartedAt = timestamp;
          activePrecomputes.add(match.eventId);
          try {
            const prediction = await deps.analyzeMatchPrediction(
              match.competitionSlug,
              match.homeTeamId,
              match.awayTeamId,
              {
                skipAiAnalysis: true,
                skipBacktestSave: true,
                knownUpcomingMatchId: match.eventId,
                knownUpcomingMatchDate: match.date,
                allowFixtureDiscovery: false,
              },
            );
            const baseline = prediction.recalculation?.baselinePoisson;
            const generatedAt = Date.parse(prediction.generatedAt);
            if (Number.isFinite(generatedAt) && generatedAt < kickoff && baseline &&
                Number.isFinite(baseline.lambdaHome) && Number.isFinite(baseline.lambdaAway) &&
                baseline.lambdaHome >= 0 && baseline.lambdaAway >= 0 &&
                baseline.lambdaHome <= 6 && baseline.lambdaAway <= 6) {
              await deps.saveAnalysis(date, key, prediction);
              console.info('[Minute Five Experiment] Pre-match Poisson cached', {
                eventId: match.eventId,
                kickoffAt: match.date,
                lambdaHome: baseline.lambdaHome,
                lambdaAway: baseline.lambdaAway,
              });
            } else {
              console.warn('[Minute Five Experiment] Pre-match analysis arrived too late or had invalid lambdas', {
                eventId: match.eventId,
                kickoffAt: match.date,
              });
            }
          } catch (error) {
            console.error('[Minute Five Experiment] Pre-match analysis failed:', match.eventId, error);
          } finally {
            activePrecomputes.delete(match.eventId);
          }
          break;
        }
      }

      for (const match of fixtures) {
        if (match.statusState !== 'in' && match.statusState !== 'post') continue;
        const matchDateKey = date;
        if (await loadMinuteFiveRecord(matchDateKey, match.eventId)) continue;
        try {
          if (match.statusState === 'post') {
            const missed = await saveMinuteFiveRecord({
              ...makeBaseRecord(match, matchDateKey, new Date(timestamp).toISOString()),
              status: 'missed_minute_five',
              reason: 'انتهت المباراة دون تسجيل توقع مؤكد عند الدقيقة الخامسة.',
            });
            if (!missed.skippedExisting) {
              console.info('[Minute Five Experiment] Finished without a minute-five capture', { eventId: match.eventId });
            }
            continue;
          }
          const scoreboardMinute = explicitMinuteLabel(match.statusText);
          if (scoreboardMinute === null) continue;
          if (scoreboardMinute > 5) {
            const missed = await saveMinuteFiveRecord({
              ...makeBaseRecord(match, matchDateKey, new Date(timestamp).toISOString()),
              status: 'missed_minute_five',
              reason: `لم يتم رصد الدقيقة الخامسة؛ أول دقيقة صريحة من لوحة النتائج كانت ${scoreboardMinute}.`,
            });
            if (!missed.skippedExisting) {
              console.info('[Minute Five Experiment] Minute five missed', { eventId: match.eventId, minute: scoreboardMinute });
            }
            continue;
          }
          if (scoreboardMinute !== 5) continue;
          const status = await deps.getMatchStatusByEventId(
            match.competitionSlug, match.eventId, match.homeTeamId, match.awayTeamId,
          );
          if (status.state !== 'in' || status.minute !== 5 || !validScore(status)) continue;

          const cached = asPrediction(await deps.loadAnalysis(matchDateKey, predictionKey(match.eventId)));
          const kickoff = Date.parse(match.date);
          if (!cached || Date.parse(cached.generatedAt) >= kickoff) {
            const unavailable = await saveMinuteFiveRecord({
              ...makeBaseRecord(match, date, status.checkedAt),
              status: 'unavailable',
              reason: 'لا يتوفر تحليل Poisson محفوظ قبل انطلاق المباراة؛ لم يتم توليد لامبدا بعد البداية.',
              minuteFiveSnapshot: {
                minute: 5,
                homeScore: status.homeScore,
                awayScore: status.awayScore,
                statusText: status.statusText,
                checkedAt: status.checkedAt,
              },
            });
            console.warn('[Minute Five Experiment] No valid pre-match lambdas at minute five', {
              eventId: match.eventId,
              persistence: unavailable.record.persistence,
            });
            continue;
          }

          const baseline = cached.recalculation.baselinePoisson;
          const prediction: MinuteFivePrediction = createMinuteFivePrediction({
            eventId: match.eventId,
            state: status.state,
            minute: status.minute,
            homeScore: status.homeScore,
            awayScore: status.awayScore,
            lambdaHome: baseline.lambdaHome,
            lambdaAway: baseline.lambdaAway,
            capturedAt: status.checkedAt,
          });
          const saved = await saveMinuteFiveRecord({
            ...makeBaseRecord(match, date, status.checkedAt),
            status: 'captured',
            prediction,
            minuteFiveSnapshot: {
              minute: 5,
              homeScore: status.homeScore,
              awayScore: status.awayScore,
              statusText: status.statusText,
              checkedAt: status.checkedAt,
            },
          });
          if (!saved.skippedExisting && saved.record.status === 'captured') {
            capturedCount += 1;
            console.info('[Minute Five Experiment] Pick captured', {
              eventId: match.eventId,
              pick: prediction.pick.market,
              probability: prediction.pick.probability,
              progress: `${capturedCount}/${TARGET_CAPTURE_COUNT}`,
            });
          }
        } catch (error) {
          console.error('[Minute Five Experiment] Live capture failed:', match.eventId, error);
        }
        if (capturedCount >= TARGET_CAPTURE_COUNT) break;
      }
    } catch (error) {
      console.error('[Minute Five Experiment] Collector tick failed:', error);
    } finally {
      activeTick = false;
    }
  };

  void tick();
  const timer = setInterval(() => { void tick(); }, pollInterval);
  timer.unref?.();
  console.info('[Minute Five Experiment] Background collector started', {
    target: TARGET_CAPTURE_COUNT,
    pollIntervalMs: pollInterval,
    precomputeIntervalMs: precomputeInterval,
    preMatchWindowHours: PRECOMPUTE_HORIZON_MS / 3_600_000,
  });
  return () => clearInterval(timer);
}
