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
- Run #23: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51593812227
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
