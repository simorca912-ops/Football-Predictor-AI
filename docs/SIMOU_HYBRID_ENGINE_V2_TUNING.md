# Simou Hybrid V2: nested temperature calibration research

## Status

- Branch: `audit/simou-hybrid-engine-v1-20261208`
- Research-only; production Poisson is unchanged.
- This experiment reads only the 1,499-match tuning partition and feature snapshots.
- It does not read the selection or reserved-evaluation files.
- It is not an independent holdout result and cannot justify production promotion.

## Method

Hybrid V2 keeps the V1 directional Poisson residual model and adds temperature scaling to the joint score distribution. The temperature is fitted separately inside each outer walk-forward fold using a chronological 20% tail of that fold's training window. The calibration model is fitted only on the preceding 80%. Identical kickoff timestamps remain together.

The calibration objective is:

- 1X2 Log Loss
- Over 2.5 Log Loss
- BTTS Log Loss
- 0.5 × Exact Score Log Loss

The temperature grid is 0.80 to 1.50 in 0.05 increments. Temperature changes probability sharpness but does not reorder exact-score ranks.

## Fold calibration

| Fold | Outer training | Inner fit | Calibration | Validation | Temperature |
|---|---:|---:|---:|---:|---:|
| 1 | 912 | 729 | 183 | 190 | 1.05 |
| 2 | 1,102 | 882 | 220 | 201 | 1.20 |
| 3 | 1,303 | 1,058 | 245 | 196 | 1.05 |
| **Total validation** | | | | **587** | |

## Tuning-only results

| Metric | Production Poisson | Hybrid V1 raw | Hybrid V2 calibrated |
|---|---:|---:|---:|
| 1X2 accuracy | 50.26% | 50.94% | 50.94% |
| 1X2 Brier | 0.60273 | **0.60129** | 0.60153 |
| 1X2 Log Loss | 1.00735 | **1.00532** | 1.00600 |
| 1X2 RPS | 0.21374 | **0.21314** | 0.21317 |
| Over 2.5 accuracy | 57.07% | 57.41% | **57.92%** |
| Over 2.5 Brier | 0.24217 | 0.24093 | **0.24019** |
| Over 2.5 Log Loss | 0.67716 | 0.67454 | **0.67322** |
| BTTS accuracy | 57.75% | 57.41% | 57.75% |
| BTTS Brier | 0.24232 | 0.24156 | **0.24127** |
| BTTS Log Loss | 0.67810 | 0.67644 | **0.67581** |
| Exact Top 1 | 11.41% | 11.93% | 11.93% |
| Exact Top 5 | 42.25% | 42.42% | 42.42% |
| Exact-score MRR | 0.21709 | 0.22016 | 0.22016 |
| Exact-score Log Loss | 3.15253 | 3.14582 | **3.14304** |

## Interpretation

Nested temperature calibration improved Over 2.5, BTTS, and exact-score probability quality relative to the raw hybrid model. It preserved Exact Top 1 and Top 5 rankings because temperature scaling does not reorder scorelines. It made 1X2 probability scores slightly worse than raw V1, while still remaining better than the original Poisson baseline on these tuning folds.

**Decision:** keep V2 as a frozen research candidate, not a production replacement. Do not inspect the old reserved slice again. Final evaluation must use a newly frozen prospective fixture cohort after V2 and its calibration procedure are locked.
