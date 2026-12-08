# Forecast audit v2: exploratory 933-fixture walk-forward and prospective hold-out

Status: all 10 exploratory cycles completed and committed. See `docs/forecast-audit-v2-cycle-01-10-summary.md` for the consolidated results.
Branch: `audit/exact-score-dixon-coles-20261207`

## Historical exploratory cohort

- Exactly 933 unique fixtures from the frozen ESPN snapshot.
- Ten leagues; the last completed fixture date in this snapshot is 2026-12-07.
- Frozen snapshot SHA-256: `adc4d6cdfb1d18dcc4c4b01829238a9056baaf7c3a00e15a620da0e0e641fec0`.
- This cohort is exploratory only. It is not a fresh hold-out and cannot support a confirmatory claim.
- Rebuild historical lambdas through `runHistoricalWalkForwardBacktest` against the frozen ESPN responses only. Live ESPN fallback is forbidden.
- For each target fixture, the app's historical walk-forward engine calculates the adjusted Poisson lambdas from earlier fixtures, using the existing six-hour completion buffer. The target score is read only after the forecast is calculated.
- The exploratory runner additionally uses only earlier UTC match days as model history. All fixtures sharing a UTC date are evaluated without using same-day results.

## Exploratory partitions

- Sort unique UTC match dates chronologically.
- First 70% of dates: Tuning. All calibration mappings and ensemble weights are fitted here.
- Remaining 30% of dates: Validation.
- There is no exploratory hold-out partition. The v2 prospective hold-out is a separate cohort and cannot be loaded by exploratory mode.
- Every run checks the committed cohort manifest, rejects dates on/after 2026-12-08, rejects any registered hold-out fixture ID, requires exactly 933 fixtures, and requires a walk-forward cutoff at least six hours before kickoff.

## Fixed 13-engine core

1. Unchanged app adjusted Poisson (reference).
2. Poisson + temperature calibration.
3. Poisson + isotonic calibration.
4. 50/50 ensemble with the best eligible expert selected on Tuning.
5. Tuning-weighted ensemble.
6. Time-decay + shrinkage.
7. Time-weighted Dixon-Coles.
8. Bivariate Poisson.
9. Elo adjustment.
10. Negative Binomial.
11. Poisson-Lognormal.
12. Zero-Inflated Poisson.
13. Generalized Poisson.

Odds and xG are optional extensions, not silent inputs to the 13-engine core. They remain excluded unless source identity, license, complete required fields, and a genuine timestamp strictly before kickoff are verified. The historical 933 snapshot does not supply an approved odds or target-safe rolling xG feature set for this run.

## Metrics and inference

- 1X2: LogLoss, multiclass Brier, RPS, Accuracy.
- Over 2.5: LogLoss, Brier, Accuracy.
- BTTS: LogLoss, Brier, Accuracy.
- Exact Score: categorical score-grid LogLoss (primary), 361-cell multiclass Brier and Top-1 Accuracy (secondary). Top-3/Top-5 remain descriptive only.
- Compare every challenger to the unchanged Poisson reference on identical validation fixtures.
- Paired bootstrap: 10,000 replicates, 95% confidence intervals.
- Holm correction is applied separately by market and metric.
- Report pooled validation results and league-level results. Exact Score LogLoss is primary; 361-cell multiclass Brier and Top-1 Accuracy are secondary.

## New prospective hold-out cohort

- Boundary: fixtures on or after 2026-12-08, strictly after the last fixture in the 933 cohort.
- Minimum final size: 200 unique completed fixtures with a hashed pre-kickoff prediction snapshot and verified official result.
- Current manifest state after cycle 10: 40 pending audit-only captures, 0 settled fixtures, 0 final hold-out rows. These captures remain outside the exploratory 933 cohort.
- Those 40 rows were captured with `skipBacktestSave=true`; they are not represented as production `pre_kickoff_saved` records. They remain separate from the app's production prediction store.
- Results are joined only after ESPN marks the exact fixture complete; exact fixture ID, UTC match date, team orientation and score must agree.
- The manifest is `artifacts/forecast-audit-v2-holdout-manifest.json`. It is currently `COLLECTING_NOT_FROZEN`, not the final frozen list.
- When at least 200 eligible fixtures have settled, freeze the final ID list and hashes in a new committed manifest before any hold-out scoring.
- The exploratory guard blocks every fixture on/after the boundary and every pending/settled ID in the manifest. Hold-out is opened once, after candidate selection, and never during any exploratory cycle.

## Production isolation

No production Poisson calculation, prediction route, UI or runtime configuration is modified by this audit. All changes are confined to the experiment branch, scripts, tests, manifests and reports.
