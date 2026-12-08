# Simou Hybrid V3: Dixon-Coles scoreline research

## Status

- Research-only candidate; production Poisson is unchanged.
- Uses only the 1,499-match tuning partition and pre-kickoff feature snapshots.
- Selection and reserved-evaluation labels are not opened.
- Fixed Dixon-Coles parameter: rho = -0.035, selected on tuning-only experiments to prioritize Exact Top 1 and MRR.
- This is not an independent holdout result; prospective validation is required.

## Method

V3 combines:

1. Directional Poisson residual GLM from Hybrid V1, with original production lambdas retained as immutable offsets.
2. Dixon-Coles low-score dependence correction with fixed rho = -0.035.
3. Nested temperature calibration. For each expanding outer fold, the model is fitted on the first 80% of the training window; temperature is fitted on its later 20% tail, then applied to a later validation window.
4. The same 0..10 score grid is used for 1X2, Over 2.5, BTTS, and exact-score ranking.

All same-kickoff fixtures remain in the same fold.

## Tuning-only walk-forward results

| Metric | Production Poisson | Hybrid V1 raw | Hybrid V2 temp | Hybrid V3 DC + temp |
|---|---:|---:|---:|---:|
| 1X2 accuracy | 50.26% | 50.94% | 50.94% | 50.94% |
| 1X2 Brier | 0.60273 | **0.60129** | 0.60153 | 0.60161 |
| 1X2 Log Loss | 1.00735 | **1.00532** | 1.00600 | 1.00597 |
| 1X2 RPS | 0.21374 | **0.21314** | 0.21317 | 0.21319 |
| Over 2.5 accuracy | 57.07% | 57.41% | 57.92% | **58.77%** |
| Over 2.5 Brier | 0.24217 | 0.24093 | 0.24019 | **0.23985** |
| Over 2.5 Log Loss | 0.67716 | 0.67454 | 0.67322 | **0.67252** |
| BTTS accuracy | 57.75% | 57.41% | 57.75% | **58.09%** |
| BTTS Brier | 0.24232 | 0.24156 | 0.24127 | **0.24096** |
| BTTS Log Loss | 0.67810 | 0.67644 | 0.67581 | **0.67519** |
| Exact Top 1 | 11.41% | 11.93% | 11.93% | **12.95%** |
| Exact Top 5 | 42.25% | 42.42% | 42.42% | **43.27%** |
| Exact-score MRR | 0.21709 | 0.22016 | 0.22016 | **0.22655** |
| Exact-score Log Loss | 3.15253 | 3.14582 | 3.14304 | **3.14089** |

V3 rank counts across the 587 tuning validation fixtures were: rank 1 = 76, rank 2 = 43, rank 3 = 46, rank 4 = 47, rank 5 = 42, outside Top 5 = 333. Rank 1 was the strongest of ranks 1–5 in this tuning-only sample.

## Interpretation

V3 produced the strongest Exact Top 1, Exact Top 5, and MRR among the tested versions, while also improving Over 2.5 and BTTS probability scores relative to baseline. Its 1X2 proper scores remained better than the production baseline, but slightly behind raw V1/V2.

The rho value was selected during exploration on the same tuning partition, so these figures are optimistic for model selection and are not independent evidence.

**Decision:** freeze V3 as the next prospective challenger, do not score the old reserved slice again, and do not change production. Require a newly collected future-fixture cohort with predictions frozen at least six hours before kickoff before judging promotion.
