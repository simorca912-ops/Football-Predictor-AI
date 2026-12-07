import test from "node:test";
import assert from "node:assert/strict";
import { assertExploratory933Isolation } from "../src/shared/holdoutCohortGuard.ts";

const manifest = {
  status: "COLLECTING_NOT_FROZEN",
  exploration: { inclusiveMaxMatchDate: "2026-12-04" },
  holdout: {
    startDateInclusive: "2026-12-05",
    settledFixtureIds: ["settled-1"],
    pendingCapturedFixtures: [{ fixtureId: "pending-1" }]
  }
};
const rows = () => Array.from({ length: 933 }, (_, i) => ({
  fixtureId: "historic-" + i,
  matchDate: "2026-08-01",
  sourceCohort: "exploratory-933",
  walkForwardAsOf: true,
  historyCutoffDate: "2026-07-31"
}));

test("accepts exactly the historical exploratory cohort", () => {
  assert.equal(assertExploratory933Isolation(rows(), manifest).rows, 933);
});
test("blocks dates on or after the sealed holdout boundary", () => {
  const x = rows(); x[0].matchDate = "2026-12-05";
  assert.throws(() => assertExploratory933Isolation(x, manifest), /date boundary/);
});
test("blocks pending and settled holdout fixture IDs", () => {
  const x = rows(); x[0].fixtureId = "pending-1";
  assert.throws(() => assertExploratory933Isolation(x, manifest), /Hold-out fixture ID/);
});
test("blocks same-day/future history leakage", () => {
  const x = rows(); x[0].historyCutoffDate = x[0].matchDate;
  assert.throws(() => assertExploratory933Isolation(x, manifest), /strictly before/);
});
test("rejects partial or enlarged cohorts", () => {
  assert.throws(() => assertExploratory933Isolation(rows().slice(0, 932), manifest), /exactly 933/);
});
