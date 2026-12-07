export type HoldoutCohortManifest = {
  status: string;
  exploration: { inclusiveMaxMatchDate: string };
  holdout: {
    startDateInclusive: string;
    settledFixtureIds: string[];
    pendingCapturedFixtures: Array<{ fixtureId: string }>;
  };
};
export type ExploratoryFixture = {
  fixtureId: string;
  matchDate: string;
  sourceCohort: string;
  walkForwardAsOf?: boolean;
  kickoffUtc?: string;
  historyCutoffUtc?: string;
};

/** Fail closed: exploratory rows must be the historical 933 cohort only. */
export function assertExploratory933Isolation(rows: ExploratoryFixture[], manifest: HoldoutCohortManifest) {
  if (manifest.status !== "COLLECTING_NOT_FROZEN") throw new Error("Unexpected holdout manifest state");
  const start = manifest.holdout?.startDateInclusive;
  const maxDate = manifest.exploration?.inclusiveMaxMatchDate;
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(start ?? "") || !/^\\d{4}-\\d{2}-\\d{2}$/.test(maxDate ?? "") || maxDate >= start) {
    throw new Error("Invalid exploration/holdout date boundary");
  }
  const blocked = new Set([
    ...(manifest.holdout.settledFixtureIds ?? []),
    ...(manifest.holdout.pendingCapturedFixtures ?? []).map(x => x.fixtureId)
  ]);
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.fixtureId || seen.has(row.fixtureId)) throw new Error("Missing or duplicate exploratory fixture ID");
    seen.add(row.fixtureId);
    if (blocked.has(row.fixtureId)) throw new Error("Hold-out fixture ID is blocked from exploratory scoring: " + row.fixtureId);
    if (row.matchDate > maxDate || row.matchDate >= start) throw new Error("Exploratory row crosses sealed hold-out date boundary: " + row.fixtureId);
    if (row.sourceCohort !== "exploratory-933" || row.walkForwardAsOf !== true) throw new Error("Exploratory rows must be tagged as walk-forward historical replay");
    if (!row.kickoffUtc || !row.historyCutoffUtc || !Number.isFinite(Date.parse(row.kickoffUtc)) || !Number.isFinite(Date.parse(row.historyCutoffUtc)) || Date.parse(row.kickoffUtc) - Date.parse(row.historyCutoffUtc) < 6 * 60 * 60 * 1000) throw new Error("Walk-forward history cutoff must be strictly before target kickoff: " + row.fixtureId);
  }
  if (rows.length !== 933) throw new Error("Exploratory frozen cohort must contain exactly 933 fixtures; received " + rows.length);
  return { ok: true as const, rows: rows.length, maxExplorationDate: maxDate, holdoutStartDate: start, blockedFixtureIds: blocked.size };
}
