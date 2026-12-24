# Prospective Best-Market Pipeline Stage 1
Date: 2026-12-24
Branch: research/best-market-intelligence-shadow-20261223
PR: #156 (Draft, unmerged)

## Implemented in research-only code

1. `.github/scripts/forecast-one-fixture-prospective.py`
   - Pure one-fixture forecast function. No network calls, production imports, odds, or persistent writes.
   - Reproduces the frozen P0 Poisson goal-rate calculation and 34-market candidate catalogue.
   - Uses only prior UTC dates, with same-UTC-date isolation and a strict six-hour pre-kickoff barrier.
   - Arm A applies the original frozen selector: prior bin n >= 100, empirical hit rate >= 0.70, Wilson lower 95% >= 0.65, and lower bound minus exact-side competition baseline >= 0.02.
   - Arm B cannot switch markets. It takes only Arm A's selected market, uses alpha=100 shrinkage from prior rows whose frozen qualification_status is exactly qualified, and retains the pick only at shrunk probability >= 0.80. Otherwise Arm B abstains.
   - The competition baseline is the last 1,000 prior outcomes per exact market side, matching the P0 ledger window.

2. `.github/scripts/collect-espn-upcoming-fixtures.py`
   - Read-only ESPN scoreboard collector for upcoming fixtures and the preceding seven days of completed scores.
   - Filters completed/live/cancelled/postponed/unknown states from upcoming fixtures.
   - Keeps score fields null/absent when unavailable; it does not treat missing stats as zero.
   - Deduplicates ESPN event IDs and records request failures. No odds fields are read.

3. `.github/scripts/build-prospective-forecast-batch.py`
   - Combines the expanded and frozen ESPN score archives with recent completed scores from the collector.
   - Checks duplicate event IDs against core identity and score fields.
   - Produces a forecast batch with source SHA-256 hashes.
   - Optional JSONL append writer keeps the first forecast per ESPN event ID and never overwrites it. Fixtures inside the six-hour barrier are skipped, not forecast.

4. `.github/scripts/settle-prospective-forecasts.py`
   - Settles Arm A and Arm B independently against completed ESPN scores.
   - Verifies kickoff and home/away team identity before settlement.
   - Writes append-only settlement records; repeated runs skip already settled event/arm pairs.
   - Abstentions are recorded separately from selected picks. No odds.

## Verification

Dedicated GitHub Actions run:
- Run #24: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51593812227
- Result: success.
- 10 forecaster tests passed.
- 6 ESPN collector tests passed.
- 2 forecast-batch tests passed.
- 3 settlement tests passed.
- Total: 21 tests passed.

The preceding regression run #22 exposed an idempotency bug: settlement arm keys were compared in lowercase while stored as uppercase. This was corrected, and Run #23 passed. This failure and correction are retained in the history; it is not represented as a clean first-pass result.

## Not yet ready for live prospective confirmation

- ESPN's live scoreboard endpoint has not yet been exercised by this pipeline. Current CI uses mocked responses. A live dry-run must confirm that ESPN returns the expected per-day scoreboard schema and upcoming statuses for the target leagues.
- No real upcoming fixture has been forecast or settled by this pipeline yet.
- The append-only JSONL writer is implemented and unit-tested, but durable cross-run persistence is not yet wired. GitHub Actions artifacts alone expire and are not a durable prospective ledger.
- No scheduled workflow is enabled. The manual dry-run workflow is research-only and is not activated.
- Arm A / Arm B prospective comparison has not started. No untouched confirmation sample exists and no market is approved.

## Safety boundaries

- No production Poisson, UI, prediction, ranking, slip, or database path changed.
- No odds or bookmaker-derived data.
- No scheduled/background collection.
- PR #156 remains Draft and unmerged.

## Live smoke-test update (2026-12-24)

Dedicated regression run:
- Run #53: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51595500332
- Result: success.
- 25 tests passed across the one-fixture forecaster, ESPN collector, batch builder, and settlement path.
- Coverage includes the inclusive six-hour boundary, UTC-normalized duplicate scores, source-snapshot timestamp ordering, matched Arm A/Arm B no-switch behavior, and competition/team/kickoff settlement identity.

Live ESPN dry-run:
- Run #3: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51595082818
- Result: success.
- 25-league ESPN collector returned 4 upcoming fixtures, 152 recent completed results, and 0 request failures.
- All 4 fixtures received Arm A and Arm B selections; Arm B retained the exact Arm A market on all 4. This is only a plumbing smoke test, not an accuracy result.
- The forecast snapshot timestamp was after collection completed. The output was retained as a 30-day workflow artifact, not a durable confirmation ledger.
- The first dry-run attempt failed because the push-triggered invocation supplied an empty horizon input. The workflow now defaults to 48 hours, and the one-time push trigger has been removed. The dry-run workflow is manual-dispatch only.

## Remaining blockers before prospective confirmation

- No durable cross-run append-only storage or monthly checksummed snapshots.
- No scheduled collection or result-settlement workflow is enabled.
- No first prospective result has been settled; the four dry-run fixtures are not counted as confirmation.
- A replay-parity audit against the frozen P0 builder is still required before trusting the standalone one-fixture implementation as an exact operational clone.
- Kickoff reschedule/revision handling and stale-source alerting still need to be implemented.
- PR #156 remains Draft and unmerged; no market is approved.

## Frozen P0 replay-parity update (2026-12-24)

- Regression Run #61: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51595832501, success.
- Mathematical parity tests compare the standalone forecaster with the frozen P0 builder across a 7×7 lambda grid, all 34 candidate probabilities, all market outcome labels over scorelines 0–7, and the home/away goal-rate formula.
- The 29-test suite passed, including the parity audit.
- Research integrity Run #102 passed on the current PR head and confirmed production Poisson remains unchanged.
- Full P0 reproducibility Run #69 also completed successfully, rebuilding the same 45,938-fixture source universe and the 34-side candidate ledger.

This is mathematical implementation parity, not a prospective accuracy claim. The four-fixture live smoke test has no settled outcomes and remains excluded from confirmation counts.

## Durable-ledger engineering update (2026-12-24)

- Added `.github/scripts/append-prospective-ledger.py` to validate both arms, require provenance hashes, reject changed forecasts for an existing event ID, skip byte-identical duplicates, and write immutable timestamped SHA-256 snapshot manifests.
- Added `research/prospective-ledger/README.md` to define the forecast ledger and snapshot layout.
- Added `.github/workflows/prospective-best-market-ledger-recording.yml`. It is manual-dispatch only, restricted to the research branch, uses a non-cancelling concurrency group, and has no schedule trigger. It is not run or activated.
- Regression Run #73: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51596488187, success. 36 tests passed, including 7 immutable-ledger tests.
- Research integrity Run #111: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51596495354, completed successfully, including the unchanged production-Poisson check.

This completes the ledger writer's unit-tested implementation, not live durable recording. The workflow remains unexecuted and the PR is still Draft/unmerged.

## Immutable settlement ledger update (2026-12-24)

- Added `.github/scripts/append-prospective-settlements.py`: settles each arm separately, requires an existing forecast, verifies kickoff/competition/team identity, checks the saved market/probability/status, validates the score-derived outcome, requires ESPN source hash, and rejects changed duplicate settlements.
- Added `.github/workflows/prospective-best-market-settlement-recording.yml`: manual-dispatch only, research-branch restricted, concurrency protected, and unscheduled. It collects a 14-day recent ESPN result window.
- Forecast and settlement ledgers are separate. Settlement snapshots cannot rewrite forecast bytes.
- Regression Run #90: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51597132818, success. 43 tests passed across all seven prospective test groups.
- Research integrity Run #124: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51597132912, success, including unchanged production Poisson verification.

Both manual recording workflows remain unexecuted. No prospective forecast or settlement has been committed to the persistent ledger, and no confirmation count has started.

## Source freshness and schedule-revision safeguards (2026-12-24)

- Forecast batches now fail closed if any ESPN league/date request fails, the source snapshot lacks a completion timestamp, odds exclusion is not explicit, or the snapshot is older than 15 minutes at forecast time.
- Settlement batches apply the same 15-minute freshness and complete-source requirements.
- Kickoff changes are written to a separate immutable `schedule-revisions.jsonl`. The original forecast bytes remain unchanged. Revisions record old/new kickoff, source hash, observed time, original forecast hash, and whether the new kickoff still satisfies the six-hour barrier.
- Repeated polls of the same event/old-kickoff/new-kickoff transition are idempotent.
- Events with a recorded schedule revision are excluded from ordinary settlement pending manual review.
- Regression Run #132: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51598340517, success. 49 tests passed across seven test groups.
- Research integrity Run #147: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51598350828, success, including production Poisson unchanged verification.

No scheduled workflows are enabled. The forecast-recording and settlement workflows remain manual-only and unexecuted. The four-fixture dry-run remains a plumbing check, not prospective confirmation.

## Dual-ledger preflight integrity check (2026-12-24)

- Before appending either the immutable forecast ledger or schedule-revision ledger, the writer now preflights both ledgers and validates every incoming record.
- This prevents a known partial-write failure mode: a valid forecast batch could otherwise be appended before a conflicting schedule-revision record causes the second append to fail.
- Added an integration regression that seeds a conflicting prior revision, submits both a reschedule and a new forecast, and verifies the new forecast is not appended.
- Regression run: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51598854775, success.
- Seven test groups passed: 11 + 6 + 7 + 4 + 3 + 11 + 8 = 50 tests.
- Research integrity run: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51598831192, success; production Poisson unchanged check passed.
- Verified PR #156 remains open, Draft, unmerged, and has no production paths in its changed-file list. Latest head at this audit: `3df6c5bf3cf7581f27b6f36d66839a6859a1d8d8`.

No live forecast or settlement collection was started by these tests. No persistent prospective records were created and no market was approved.

## End-to-end recording and settlement regression (2026-12-24)

An isolated temporary-directory integration test now exercises the full research pipeline without creating persistent prospective records:

- Appends one frozen forecast and verifies the forecast snapshot manifest SHA-256 against the actual ledger bytes.
- Settles both arms against a synthetic ESPN completed-match snapshot: Arm A receives the binary market outcome; Arm B abstention remains label-null.
- Verifies the settlement snapshot manifest hashes the forecast and settlement ledgers correctly.
- Replays the same event from a refreshed ESPN archive and confirms idempotency: the original settlement bytes and original provenance are preserved.
- Rejects stale and partial ESPN snapshots before changing the settlement ledger.

The first end-to-end run exposed a real idempotency defect: an otherwise identical result reappearing in a newly refreshed ESPN archive had a different whole-snapshot SHA-256, and was incorrectly treated as a conflicting settlement. The append-only settlement writer now treats only `result_archive_sha256` as non-semantic when comparing an existing event/arm settlement. It preserves the first saved archive hash; any changed market, probability, identity, score, label, or other settlement field still raises an immutable conflict.

Regression evidence:
- Latest push run: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51599787987 (success).
- Latest PR checks: research checks and prospective regression both succeeded on commit `31d6d9b34b15c8c502d3f4854b2a189480d83787`.
- Eight test groups: 11 + 6 + 7 + 4 + 3 + 11 + 9 + 1 = 52 tests, all passing.
- The integration test uses temporary directories only. It did not write to `research/prospective-ledger/`, call ESPN, or create prospective confirmation observations.
- The scheduled collector remains disabled; recording and settlement workflows remain manual-only.
- This validates pipeline mechanics, not predictive accuracy. No market is approved and no production/Poisson files are changed.

## Rescheduled-fixture settlement exclusion regression (2026-12-24)

Added an end-to-end isolated scenario that:
- Records an original forecast.
- Receives a later ESPN kickoff revision and appends a separate revision record.
- Verifies the original forecast JSONL bytes/record remain unchanged.
- Supplies an explicitly final result at the revised kickoff.
- Confirms the ordinary settlement path skips the revised event, creates no settlement rows, and creates no settlement snapshot manifest.

This proves the rescheduled event is not silently settled against the old pre-match forecast or reinterpreted as if the original kickoff still applied. A separate prospective forecast would be needed after a revised kickoff only if it still satisfies the six-hour pre-kickoff barrier; this workflow does not auto-create one.

Latest regression run:
- https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51600836810 (success).
- 56 tests across eight groups: 11 + 6 + 7 + 7 + 3 + 11 + 9 + 2.
- Research checks: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51600844179 (success).
- Latest tested commit: `18da3453c8d3ab57d8add81c427a5ea37e22fadb`.
- P0 reproducibility on prior immediately preceding code commit `bac70769...` completed successfully; the latest change is test-only, and latest research checks passed.
- All scenarios used temporary directories. No prospective real-world observations were created.
