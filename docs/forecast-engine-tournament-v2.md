# Forecast engine tournament v2: 13 engines, 10-cycle cap

Branch: audit/exact-score-dixon-coles-20261207
Production engine: unchanged. The app's adjusted Poisson remains the reference E0.
This is a preregistration plan, not a claim that the tournament has run.

## Locked comparison set

E0 reference: app adjusted Poisson, using the frozen pre-kickoff lambdas.

Twelve challenger families:
1. Poisson + verified pre-kickoff 1X2 fair odds (TipsAudit); skip per fixture when no valid record.
2. Temperature calibration.
3. Isotonic calibration.
4. Fixed 50/50 score-grid ensemble with the best eligible expert.
5. Tuning-only weighted score-grid ensemble.
6. Time-decay + shrinkage team attack/defence residuals.
7. Time-decay Dixon-Coles low-score correction.
8. Bivariate Poisson shared-goal component.
9. Elo-strength adjustment, updated only from strictly earlier settled fixtures.
10. xG-adjusted lambdas; skip until timestamped pre-kickoff xG is joined and its publication lag is respected.
11. Negative-binomial score model for over-dispersion.
12. Poisson-lognormal score model with mean-preserving quadrature.

No market percentages from tipster sites are used as model labels. Odds are only a feature/benchmark and must be timestamped before kickoff. No xG or odds are imputed.

## Data protocol

- The historical Tournament runs and datasets previously used in model selection are excluded from this v2 tournament. The two old runs 47935696004 and 47935695886 are excluded explicitly.
- Only prospective snapshots captured after the preregistration timestamp are eligible. Every prediction and source snapshot is hashed and timestamped before kickoff.
- Walk-forward: for each target UTC match day, only settled fixtures from earlier UTC days can update Elo, attack/defence, dispersion, or calibration state. No same-day results are allowed.
- Same fixtures and identical input snapshots are used for every eligible engine. Missing Odds/xG means that engine is marked unavailable for that fixture, not backfilled.
- Require at least 1,500 settled prospective fixtures where feasible; do not lower the minimum silently.
- Chronological development split: 60% Tuning, 20% Validation, final 20% sealed Hold-out. Hold-out rows and labels are not read by any cycle.
- Run up to 10 development cycles on Tuning/Validation only. Each cycle may change model features/hyperparameters based only on these partitions. Register the candidate definitions and parameters before scoring Validation for that cycle.
- After cycle 10 (or earlier if no feasible improvements remain), select at most two finalists from Validation, freeze their code and parameters, commit the holdout claim, and open Hold-out once. No model changes after the Hold-out result.
- If the holdout claim has been consumed, it can never be run again on that cohort.

## Metrics and acceptance

For 1X2, Over 2.5 and BTTS report LogLoss, Brier and Accuracy error rate; additionally report RPS for 1X2.
For Exact Score report categorical score-grid LogLoss; top-score accuracy may be descriptive only.
Compare paired per-fixture losses to E0 with 10,000 paired bootstrap replicates, 95% CI, and Holm correction across registered challengers for each metric/market.
A candidate qualifies only if it improves by at least 4% relative LogLoss and Brier where applicable, on at least 3 of 4 markets, has a 95% CI excluding zero after Holm adjustment, and is stable in most leagues. 1%-2% is a watchlist candidate only, not a winner.
Stop after a qualified finalist passes the one-time Hold-out, or after 10 cycles without a meaningful Validation improvement, or when feasible feature families are exhausted.

## Cycle log

Each completed cycle must append: cycle number, branch, commit, eligible fixture count, best model, relative LogLoss/Brier deltas for all four markets, paired CI and Holm status, league stability, and the next preregistered change. If data is insufficient, record NOT RUN and the exact missing requirement; do not fabricate a score.

## Current execution status (2026-12-07)

- Prospective capture pipeline has successfully captured 40 upcoming fixtures in the first completed batch.
- Those 40 have not settled yet; current settled count is zero. Therefore no market score, cycle comparison, or holdout result exists.
- Only 15/40 captured fixtures currently have a candidate TipsAudit record; none has been joined to a settled result yet.
- xG is not yet joined to the app's prospective fixture cohort.
- The runner now registers 13 engines (Poisson + 12 challengers), with tuning-only calibration/weight fitting and a separate validation report. The latest code commit 94488745fc2f0a2e4a016d97ef48c1ea4f2fd87c is awaiting CI at the time of this note; the last completed CI before this commit passed on 9e2d4d4a9b456789112286424884fc4aa0364666.
- The 10-cycle controller/log and xG historical-feature join are still not complete. Do not claim any development cycle has been scored until at least 100 settled rows are present and the runner has completed a validation-only report.
- CI (type-check, regression tests, build) passed on commit d3d0d81f3180effac88b208847698a66a6fffcf3.
- No production code or production engine has been changed.
