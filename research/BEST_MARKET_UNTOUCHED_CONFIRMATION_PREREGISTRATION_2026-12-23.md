# Best-Market Selector: Untouched Confirmation Preregistration

Protocol date: 2026-12-23  
Planned confirmation start: 2026-12-24 00:00 UTC  
Status: FROZEN PLAN ONLY / CONFIRMATION NOT YET STARTED / NO MARKET APPROVED

## Why a prospective holdout is required

The 2021-01-01 through 2026-12-22 ESPN archive has now been used for development, diagnostics and report reconciliation. It must not be relabelled as an untouched confirmation set. A time split created now inside that already-inspected archive would not restore an untouched holdout.

The next confirmation cohort must therefore be collected prospectively. Predictions must be written before kickoff and never reconstructed from post-match data for confirmation scoring.

## Frozen model and selector

- Research-only Poisson implementation and 34 exact market-side catalogue as used by P0 source snapshot.
- Ledger-builder SHA-256: `7af5e99c91646a786dea1006ac279a6ea342fd8c2571f22aafaef92a67c3c304`.
- Development source commit containing the retained P0 workflow: `73f4f53465eba62d2eda6fb30d3e2797e4db44cc`.
- No odds, implied odds, bookmaker prices, quotas or odds-derived fields.
- No feature changes, no model refit, no new calibration method, no market catalogue changes during confirmation.
- Prior-only reliability bins: width 0.05; minimum 100 prior observations per exact market-side/bin.
- Per-candidate gates: calibrated probability >= 0.70; Wilson lower 95% >= 0.65; lower bound at least 0.02 above the exact market-side prior competition baseline.
- Select the highest Wilson lower bound; tie-break by conservative edge, then lexical market key; otherwise abstain.
- Competition baseline: last 1,000 prior competition fixtures.
- Same-UTC-date batch isolation; no outcome from a date batch may update any forecast in that same batch.
- Forecast snapshot must be generated at least six hours before kickoff. If the source snapshot is unavailable before that barrier, exclude the fixture from confirmation rather than backfill it.

## Confirmation cohort and immutable records

Start with the first eligible ESPN fixture whose kickoff is at or after 2026-12-24 00:00 UTC.

For every eligible fixture, store all 34 candidates and the selector decision in an append-only, timestamped record containing:
- ESPN event ID, competition, home/away team IDs and names, kickoff UTC.
- Forecast creation timestamp UTC and source-data snapshot/hash.
- Research code commit and ledger-builder SHA-256.
- Both Poisson goal parameters and all 34 raw market probabilities.
- Prior reliability-bin counts, calibrated probabilities, Wilson lower bounds, exact-side baselines and gate decisions.
- Selected market-side or explicit abstention.
- After the match is final, append the ESPN final score and binary market outcomes as a separate result record. Never overwrite the pre-kickoff forecast.

Reject duplicate event IDs, missing identities, timezone-naive timestamps, post-barrier forecasts, missing outcome fields and source revisions that cannot be tied to the saved pre-kickoff snapshot. Missing outcome data remains missing, never zero.

## Frozen success evaluation

The minimum sample gate is **1,000 selected untouched out-of-sample picks for each exact market side**. Candidate appearances do not count; only the selector's actual selected picks count.

For every exact market side, report:
- Selected n, hit rate, Wilson 95% interval and exact-side prior baseline.
- Accuracy lift in percentage points.
- Brier, LogLoss and ECE, each compared with the exact-side baseline.
- Date-cluster paired bootstrap intervals.
- Competition and calendar-period stability.
- Paired market-family tests with Holm correction across the preregistered family of 34 market sides.

No market may pass on hit rate alone. A market with negative Brier or LogLoss skill, unstable periods/competitions, or no multiplicity-adjusted evidence remains unapproved even if raw accuracy is high.

## Change control

Any change to the Poisson calculation, calibration, reliability bins, thresholds, tie-break, market catalogue, baseline, source eligibility or feature set invalidates the active confirmation cohort. A changed candidate must be tested in a new, separately labelled cohort; do not tune against the active confirmation records.

The confirmation archive is separate from development artifacts. Keep immutable monthly snapshots and checksums on the research branch so records remain available beyond short-lived workflow artifact retention. No Supabase/production database writes.

## Current decision

- Confirmation status: NOT STARTED.
- Development archive: 45,938 unique fixtures; already inspected, not eligible for untouched confirmation.
- Development-selected markets: 15 exact sides; 10 reached 1,000 development picks, which does not satisfy the untouched gate.
- Approved markets: 0.
- Production Poisson, application output, slips, UI and database remain unchanged.
- PR #155 and PR #156 remain Draft and unmerged.
