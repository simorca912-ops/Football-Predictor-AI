/**
 * ESPN schedule feeds do not expose a reliable final-whistle timestamp.
 * Require a conservative six-hour gap between a prior fixture's kickoff and
 * the target kickoff, and reject explicitly postponed/suspended/abandoned events.
 */
export const BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS = 6 * 60 * 60 * 1000;

export function isEligibleCompletedPriorFixture(
  fixtureKickoffMs: number,
  targetKickoffMs: number,
  completed: boolean,
  statusLabel = '',
  bufferMs = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS
): boolean {
  if (!completed || !Number.isFinite(fixtureKickoffMs) || !Number.isFinite(targetKickoffMs)) return false;
  if (fixtureKickoffMs >= targetKickoffMs - bufferMs) return false;
  if (/postpon|suspend|abandon|cancel/i.test(statusLabel)) return false;
  return true;
}

/**
 * A targeted historical forecast must never let the target fixture contribute
 * to league averages, rankings, or opponent-strength context, even if the feed
 * already marks it completed and includes its final score.
 */
export function excludeTargetFixtureFromHistoricalContext<T extends { id: string | number }>(
  events: readonly T[],
  targetEventId: string
): T[] {
  const targetId = String(targetEventId);
  return events.filter((event) => String(event.id) !== targetId);
}


/**
 * Build the exact league-event input allowed for a targeted historical forecast.
 * Only completed fixtures with a conservative completion buffer are admitted,
 * and the target itself is always excluded even when the feed includes its score.
 */
export function selectHistoricalContextFixtures<
  T extends {
    id: string | number;
    date: string;
    competitions?: Array<{
      status?: {
        type?: {
          completed?: boolean;
          detail?: string;
          shortDetail?: string;
        };
      };
    }>;
  }
>(
  events: readonly T[],
  targetEventId: string,
  targetKickoffMs: number,
  bufferMs = BACKTEST_PRIOR_MATCH_COMPLETION_BUFFER_MS
): T[] {
  return excludeTargetFixtureFromHistoricalContext(events, targetEventId).filter((event) => {
    const competition = event.competitions?.[0];
    const status = competition?.status?.type;
    const label = [status?.detail, status?.shortDetail].filter(Boolean).join(' ');
    return isEligibleCompletedPriorFixture(
      new Date(event.date).getTime(),
      targetKickoffMs,
      status?.completed === true,
      label,
      bufferMs
    );
  });
}
