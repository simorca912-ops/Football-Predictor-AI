# Simou Hybrid Engine V1: frozen research results

## Status

- Branch: `audit/simou-hybrid-engine-v1-20261208`
- Production Poisson: unchanged.
- Candidate: frozen directional competition-context Poisson residual GLM.
- No production integration or merge is authorized by this research branch.
- The selection partition was already used by an earlier prototype and is not reused.
- The reserved historical evaluation was scored once locally after freezing the candidate. The workflow reruns the same frozen implementation only to verify deterministic reproducibility; its results must not be used to tune or select another model.

## Frozen candidate

- Home and away goal-rate residuals are fitted separately with penalized Poisson IRLS.
- The original production lambda is the immutable offset and remains the baseline anchor.
- Features include competition-specific venue attack/concession, competition last-five attack/concession, observed competition rank, points per match, opponent strength, and Elo.
- Home advantage remains in the baseline lambdas; venue splits provide additional context.
- Ridge alpha: `0.0003`.
- Conservative log-rate blend: `0.3`.
- All markets are derived from one normalized Poisson score grid (0 to 10 goals).

## Inner walk-forward

Three expanding-window folds were used inside the 1,499-match tuning partition. Identical kickoff timestamps were kept together.

| Fold | Training | Validation |
|---|---:|---:|
| 1 | 912 | 190 |
| 2 | 1,102 | 201 |
| 3 | 1,303 | 196 |
| **Total validation** | | **587** |

Pooled results:

| Metric | Production Poisson | Hybrid V1 |
|---|---:|---:|
| 1X2 accuracy | 50.26% | 50.94% |
| 1X2 Brier | 0.60273 | **0.60129** |
| 1X2 Log Loss | 1.00735 | **1.00532** |
| 1X2 RPS | 0.21374 | **0.21314** |
| Over 2.5 Brier | 0.24217 | **0.24093** |
| BTTS Brier | 0.24232 | **0.24156** |
| Exact Top 1 | 11.41% | **11.93%** |
| Exact Top 5 | 42.25% | **42.42%** |

## Reserved historical evaluation

This partition contains 500 fixtures from 2026-11-22 through 2026-12-08, including 15 Champions League fixtures.

| Metric | Production Poisson | Hybrid V1 |
|---|---:|---:|
| 1X2 accuracy | 46.4% | 46.2% |
| 1X2 Brier | 0.64173 | **0.63763** |
| 1X2 Log Loss | 1.06373 | **1.05782** |
| 1X2 RPS | 0.22104 | **0.21912** |
| Over 2.5 accuracy | 56.2% | 56.6% |
| Over 2.5 Brier | 0.24641 | **0.24613** |
| BTTS accuracy | 56.4% | 57.2% |
| BTTS Brier | 0.24654 | **0.24644** |
| Exact Top 1 | 11.2% | 11.4% |
| Exact Top 5 | 42.0% | 41.4% |
| Exact-score MRR | 0.2142 | 0.2155 |

Paired fixture bootstrap (2,000 replicates) showed statistically supported improvements in reserved 1X2 Brier, Log Loss, and RPS. Over 2.5 and BTTS proper-score intervals crossed zero. Exact Top 1 and Top 5 intervals also crossed zero; Top 5 was 0.6 percentage points lower for the hybrid.

## Interpretation and decision

Hybrid V1 is a promising research challenger for 1X2 probability quality. It did not establish a clear exact-score improvement, and its Top 5 rate was slightly lower on the reserved slice. The reserved slice is not a pristine untouched holdout because production Poisson had already been evaluated on the full 2,500-match cohort.

**Decision: keep production unchanged.** Do not merge or promote Hybrid V1. Any further model iteration must use tuning-only data or a newly frozen cohort. Final promotion requires prospective future fixtures collected after the model and decision rules are frozen.
