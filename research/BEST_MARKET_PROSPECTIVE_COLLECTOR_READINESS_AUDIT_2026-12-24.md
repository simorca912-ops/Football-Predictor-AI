# Prospective Collector Readiness Audit

Audit date: 2026-12-24  
Branch: `research/best-market-intelligence-shadow-20261223`  
PR: #156 (Draft, unmerged)  
Research checks: Run #43, commit `c55d9552557b1ab0fb337c0149d3a029b65c9c3e`, completed successfully.

## Executive decision

The prospective confirmation protocol is documented, but prospective collection is NOT READY and has NOT STARTED. Do not count any fixture as confirmation until the blockers below are implemented and independently tested.

## Verified current state

1. The Best Market Intelligence research workflow is triggered by push, pull_request, or manual workflow_dispatch. It runs Python syntax/tests and verifies that the production Poisson source file is unchanged.
2. The current historical ESPN collectors retrieve completed fixtures and final scores. They are development archive collectors, not pre-kickoff forecast recorders.
3. The production-Poisson historical evaluator imports existing production functions, but consumes completed-match records and then advances historical team/league histories. It is not, by itself, a future fixture scheduler or immutable pre-kickoff forecast store.
4. Existing confirmation workflows are manual or push-triggered historical cohort jobs. No workflow inspected in this audit provides a durable daily prospective forecast/result append pipeline for the new selected-market shrinkage challenger.
5. GitHub Actions artifacts have finite retention (existing jobs use 30 days). Artifact-only storage does not satisfy the preregistration's monthly durable snapshot requirement.
6. Run #43 succeeded, including the production Poisson unchanged check. This verifies the research branch integrity at that commit; it does not start prospective data collection.

## Blocking requirements before collection can start

### A. Future fixture ingestion
- Poll ESPN upcoming scoreboards on a scheduled cadence.
- Normalize event ID, competition ID, home/away team IDs, kickoff UTC and source update timestamp.
- Reject completed, postponed, cancelled, duplicate, identity-incomplete or timezone-invalid fixtures.
- Recheck schedule changes before the six-hour cutoff. If kickoff moves and the forecast is no longer safely before the barrier, mark the event ineligible.

### B. Genuine pre-kickoff forecast generation
- Build team and competition history only from completed fixtures whose finalization timestamp is strictly before the forecast snapshot.
- Use the exact frozen research Poisson/selector implementation and 34-side catalogue. Do not substitute a simplified evaluator or the unrelated market-discovery Poisson script.
- Generate Arm A first. Arm B must consume only Arm A's selected side or abstention, never search for another market.
- Apply the alpha=100 shrinkage state and p>=0.80 filter using strictly prior UTC-date outcomes only.
- Do not update reliability/calibration state with any result from the current UTC date batch.
- Store raw candidate probabilities, eligibility decisions, prior counts, baselines, shrunk probability, selected side and abstention reason so the decision can be replayed.

### C. Six-hour barrier and immutable storage
- Persist a timestamped forecast record at least six hours before kickoff.
- Store source payload hash, model/code SHA, protocol SHA, generated_at_utc, kickoff_utc, exact candidate table and both arm decisions.
- Use append-only event records. Never update or overwrite a forecast after kickoff.
- Append the result only after ESPN marks the fixture final; validate event/team identity and result status.
- Duplicate event IDs must be rejected idempotently. Conflicting source revisions must be recorded as revisions, never silently overwrite the forecast.
- Use a durable append-only store with explicit retention and monthly checksummed snapshots. Git commits on the research branch are acceptable for small immutable JSONL snapshots, but the implementation must handle concurrent workflow commits safely. Do not write to the production database or Supabase.

### D. Scheduled automation and observability
- Add a scheduled workflow (for example every 3 hours) plus manual dispatch for controlled recovery.
- Use least-privilege permissions. Only the research branch may receive snapshot commits.
- Avoid overlapping jobs with a concurrency group; never cancel a job after it has started committing a forecast batch.
- Alert/fail visibly if ESPN is unavailable, source timestamps are stale, a fixture is inside the barrier, a forecast record is malformed, or persistence fails.
- Keep forecast generation and result settlement as separate workflow steps so settlement cannot modify forecast bytes.

## Required automated tests

1. Six-hour barrier: exactly six hours is accepted only if the preregistered boundary says inclusive; less than six hours is rejected.
2. UTC date batch: no same-date result updates any forecast in that batch.
3. Prior-only: future and same-day fixtures/results cannot enter team form, league averages or calibration.
4. Append-only: attempting to change an existing forecast payload fails; result append leaves forecast hash unchanged.
5. Idempotency: duplicate event ID is rejected or safely ignored without creating a second forecast.
6. Identity: mismatched competition/team/event identities are excluded.
7. Kickoff reschedule: a changed kickoff that violates the barrier is excluded and logged.
8. Missing outcomes: missing corners/cards/period stats remain null, never zero-filled or inferred.
9. Arm B: if Arm A abstains, Arm B abstains; if Arm A selects a side, Arm B can only retain that same side or abstain.
10. No odds: schema and source allowlists reject odds, implied probability, bookmaker and quota fields.
11. Replay: stored source snapshot + code SHA reproduces the same forecast and selection.
12. Production isolation: no production source files, prediction paths, UI, slips, or database writes are touched.

## Implementation order

1. Freeze and test a pure forecasting function that accepts one upcoming fixture plus a strictly prior snapshot and returns a deterministic Arm A/Arm B decision object.
2. Build a separate ESPN upcoming-fixture collector and prior-results history builder.
3. Build append-only forecast and result JSONL schemas with hashes and duplicate guards.
4. Add unit and integration tests listed above.
5. Add scheduled research-branch workflow with durable snapshot commits and concurrency protection.
6. Run a dry-run against upcoming fixtures without persisting any confirmation records; manually audit sample payloads and six-hour timing.
7. Only after all gates pass, enable prospective recording and record the activation commit/hash in the preregistration.

## Current status

- Prospective confirmation: NOT STARTED.
- Alpha=100 / p>=0.80: development-derived candidate only.
- Markets approved: 0.
- PR #155 and #156: Draft, unmerged.
- Original Poisson production source: unchanged.

## Status update after Stage 1 implementation (2026-12-24)

The earlier "not started" status above is superseded for pipeline engineering only:

- Pure one-fixture Arm A/Arm B forecast function implemented and regression-tested.
- ESPN upcoming fixture plus recent completed-score collector implemented.
- Offline batch builder now checks source snapshot ordering, six-hour barrier, duplicate ESPN identities, and source SHA-256 provenance.
- Append-only forecast JSONL and ESPN settlement JSONL paths are implemented and tested. These are currently workflow-local/artifact outputs, not durable cross-run storage.
- Live ESPN dry-run Run #3 succeeded: 4 upcoming fixtures, 152 completed recent results, 0 collection failures. All 4 generated matched Arm A/Arm B decisions, with no market switching.
- Regression Run #53 passed 25 tests. Research integrity check Run #86 passed, including unchanged production Poisson verification.
- The manual dry-run workflow is manual-dispatch only. No scheduled workflow, durable ledger commit, production write, or market activation is enabled.

Therefore:
- Pipeline smoke test: PASSED.
- Prospective confirmation: NOT STARTED.
- Untouched confirmation picks: 0.
- Markets approved: 0.
- PR #156: Draft, unmerged.
- Original production Poisson: unchanged.

Remaining gates: frozen-P0 replay parity, kickoff-reschedule/source-revision handling, durable append-only snapshots with concurrency protection, and an independently reviewed activation decision. Do not count dry-run forecasts as prospective confirmation.

### Additional parity verification

- Regression Run #61 passed 29 tests, including exact numerical parity against the frozen P0 builder for all 34 market probabilities over a 7×7 lambda grid, all 34 outcome labels over scorelines 0–7, and the P0 goal-rate formula.
- Research integrity Run #102 passed on the current PR head, including the unchanged-production-Poisson check.
- Full P0 reproduction Run #69 completed successfully.
- This closes the standalone-math parity gate, but not the remaining durability, reschedule/revision, or prospective outcome-confirmation gates.

### Durable ledger implementation update

- Added an immutable JSONL forecast writer with event-ID conflict rejection, identical-duplicate idempotency, Arm A/Arm B no-switch validation, required source provenance, and timestamped SHA-256 snapshot manifests.
- Added a research-branch-only manual workflow with `workflow_dispatch`, `contents: write`, a non-cancelling concurrency group, and no scheduled trigger.
- Regression Run #73 passed 36 tests, including 7 immutable-ledger tests. Research integrity Run #111 passed on the corresponding code commit.
- The recording workflow has not been dispatched and no forecast has been committed to the durable ledger. The PR is Draft/unmerged; no scheduled collection or background action is active.

Updated remaining gates:
- Exercise the manual commit workflow after it is available on the selected branch/default workflow controls, without treating the first dry-run artifact as confirmation.
- Add schedule-reschedule revision records and source-staleness handling.
- Keep result settlement separate and commit it append-only.
- Do not enable scheduled collection until the complete durability and revision gates are independently verified.

### Separate durable settlement ledger

- Added an append-only settlement writer keyed by ESPN event ID and arm. It requires a matching saved forecast, checks kickoff, competition and team identity, checks the saved market/probability/status, recomputes the binary label from the final score, and records the ESPN result archive hash.
- Added a separate manual-only settlement workflow. It fetches 14 days of recent completed results, uses a non-cancelling concurrency group, and commits only to the research ledger directory.
- Regression Run #90 passed 43 tests; research integrity Run #124 passed, including the production Poisson unchanged check.
- Neither manual recording workflow has been executed. There are still zero durable prospective forecasts and zero settlements.

Remaining gate: schedule-reschedule/source-revision records and stale-source handling. No scheduled workflow is enabled; no confirmation has started; zero markets are approved.

### Source freshness and schedule revision safeguards

- Forecast and settlement workflows now reject partial ESPN collections, missing source completion timestamps, unconfirmed odds exclusion, and snapshots older than 15 minutes.
- Kickoff changes are recorded in an immutable separate revision ledger, including old/new kickoff, original forecast hash, ESPN source hash, observation time, and six-hour-barrier status.
- Repeated identical schedule transitions are idempotent. Original forecast bytes are never changed.
- Any event with a schedule revision is excluded from normal settlement pending manual review.
- Regression Run #132 passed 49 tests; Research integrity Run #147 passed, including the unchanged production Poisson check.

Readiness status remains: pipeline engineering and dry-run verified; durable recording workflows coded but not executed; no scheduled collection; zero durable forecasts; zero settlements; zero approved markets.
