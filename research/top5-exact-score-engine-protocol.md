# Top 5 Exact Score Engine Research

Goal: improve the ranking of the five most likely exact scorelines per fixture. Research-only; not connected to live forecasts.

## Frozen cohort
- 933 ESPN walk-forward fixtures captured before the 2026-12-08 holdout boundary.
- Uses frozen pre-kickoff expected-goal snapshots and actual scores only for evaluation.
- Input SHA-256 is checked against its manifest.
- Strict chronological train/validation split by whole match dates. Same-day fixtures cannot cross the split.
- Three expanding-window, date-disjoint folds tune the direct Top-5 ranker. Validation is evaluated once after tuning.

## Candidate families
1. Original independent Poisson score grid.
2. Dixon-Coles low-score dependence correction, rho fitted on training only.
3. Bivariate Poisson shared-goal component, fitted on training only.
4. Negative-binomial goal marginals, shape fitted on training only.
5. Zero-inflated Poisson marginals, inflation fitted on training only.
6. Residual scoreline ranker trained by exact-score log loss.
7. Direct Top-5 pairwise ranker trained to move the observed score above the five highest-ranked scorelines.

## Metrics
Primary: exact-score Top-5 hit rate.
Guards: Top-1, Top-3, exact-score LogLoss, full-grid multiclass Brier, and paired date-cluster bootstrap for Top-5 lift.

## Promotion rule
No candidate is promoted by this study. A future candidate must show positive Top-5 lift with a paired date-cluster 95% interval above zero and no material LogLoss/Brier deterioration on a separate untouched cohort. Results remain exploratory until repeated on a larger frozen walk-forward dataset.

## Protected boundaries
No changes to the original production Poisson engine, protected source files, UI, API, database, slips, or live prediction behavior. No odds. No merge, deployment, or activation.
