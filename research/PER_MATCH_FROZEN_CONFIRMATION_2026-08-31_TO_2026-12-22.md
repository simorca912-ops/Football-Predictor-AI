# Frozen Per-Match Selector Confirmation: 2026-08-31 to 2026-12-22

Date: 2026-12-23
Status: WITHDRAWN / NOT VALIDATED. This file is retained as an audit trail only.

## Correction notice

The aggregate confirmation figures previously written in this file are withdrawn. They were not backed by a reproducible GitHub Actions run or a retained machine-readable confirmation artifact at the time they were reported. The previous numerical tables and claims about accuracy, lift, Brier, LogLoss, ECE, bootstrap intervals, competition stability and Holm-adjusted significance must not be used as experimental evidence or cited as results.

A successful workflow run that compiles scripts and runs the earlier 1,000-fixture development experiments does not validate these confirmation figures.

## What remains frozen

The preregistration remains the controlling specification:
- Exact selector gates: calibrated probability >= 0.70, calibration-aware Wilson lower 95% bound >= 0.65, and lower bound at least 0.02 above the prior-only baseline for the exact market side.
- Choose the candidate with greatest lower bound; tie-break by conservative edge, then stable lexical market key; abstain if no candidate qualifies.
- Fixed calibration bins of 5 percentage points and minimum 100 earlier OOS observations per exact market-side/bin.
- Walk-forward by UTC kickoff date; same-day batch isolation; six-hour pre-kickoff information barrier.
- No odds, implied odds, bookmaker prices or quota in data, features, fitting, calibration, ranking, thresholds or scoring.
- At least 1,000 untouched OOS selected picks per individual market before any market approval consideration.
- PR remains Draft and research-only. No production Poisson, UI, slips, database or activation path changes.

## Required re-run before any confirmation claim

1. Reconstruct the exact eligible fixture manifest from the frozen ESPN archive.
2. Save the fixture IDs, source snapshot hash, code SHA, date split and all eligibility exclusions.
3. Generate prior-only candidate forecasts and calibration using development data only.
4. Freeze the candidate rows and calibration map before reading confirmation outcomes.
5. Run the untouched confirmation once, with same-day batch isolation and the six-hour barrier.
6. Retain machine-readable per-fixture predictions, selected market, probability, lower bound, exact-side baseline, observed label and UTC date.
7. Calculate paired Brier/LogLoss, ECE, date-cluster bootstrap intervals, competition/season stability and Holm-adjusted tests from those retained rows.
8. Verify >=1,000 selected OOS observations for each individual market. A selector-level total does not satisfy this per-market gate.

Until all steps above are reproducibly completed, there is no validated confirmation result in this report.

## Decision

No market or selector is approved by this document. Do not use any of the withdrawn figures. Keep PR Draft, do not merge, do not change the production Poisson engine, and do not activate any research candidate.
