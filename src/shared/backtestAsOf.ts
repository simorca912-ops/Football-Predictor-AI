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
