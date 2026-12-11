# Additional specialist screens: COM-Poisson, fitted NB, mixture, temperature and bivariate

Date: 2026-12-11

## Same-sample rules

- All scored candidates use the same 478 selection fixtures, 30 leagues, 180 date-league clusters.
- 23 of 501 selection fixtures remain excluded because their feature snapshots were missing; no imputation.
- Training uses only the 1,499-match tuning partition. Selection labels are used only for scoring.
- The reserved 500-match evaluation partition remains unopened.

## Additional candidates and fitted parameters

| Candidate | Tuning result | Selection interpretation |
|---|---|---|
| Fitted Negative Binomial | φ home = 0.010, away = 0.065; separate dispersion fitted on tuning | Distinct NB candidate |
| COM-Poisson | ν home = 1.00, away = 0.90; means held equal to Poisson lambdas | Distinct candidate |
| Poisson-NB mixture | NB mixture weight = 1.00 | Collapses exactly to fitted NB; not counted separately |
| Temperature scaling | T = 1.15, chosen by three chronological folds | Changes probabilities, not exact-score ranking |
| Bivariate Poisson | Shared-goal fraction q = 0.00 | Collapses exactly to independent Poisson; not counted separately |

## Selection metrics

| Candidate | Home Brier | Away Brier | Over/Under Brier | BTTS Brier | 1X2 Brier | Exact Top-5 | MRR | Exact-score LL |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Original Poisson | 0.230146 | 0.199151 | 0.246520 | 0.253685 | 0.593917 | 46.23% | 0.23124 | 3.03517 |
| Fitted Negative Binomial | **0.229588** | 0.198747 | **0.245688** | **0.252396** | 0.592865 | **47.07%** | 0.22995 | **3.02965** |
| COM-Poisson | 0.229734 | **0.198874** | 0.246100 | 0.252820 | 0.593161 | **47.07%** | **0.23424** | 3.03170 |
| Temperature T=1.15 | 0.229651 | 0.199440 | 0.249347 | 0.253700 | 0.593591 | 46.23% | 0.23124 | 3.04438 |

## Paired bootstrap and multiplicity

The following are unadjusted 95% paired cluster-bootstrap intervals for candidate-minus-Poisson Brier. Negative favours the candidate.

| Candidate / market | Mean delta | 95% interval | Holm-adjusted p across 32 market comparisons |
|---|---:|---:|---:|
| COM-Poisson / Home | -0.000409 | [-0.000741, -0.000084] | 0.358 |
| COM-Poisson / Over 2.5 | -0.000419 | [-0.000759, -0.000081] | 0.397 |
| COM-Poisson / BTTS | -0.000868 | [-0.001712, -0.000067] | 0.860 |
| Fitted NB / Home | -0.000554 | [-0.001051, -0.000075] | 0.616 |
| Fitted NB / Over 2.5 | -0.000828 | [-0.001515, -0.000152] | 0.420 |
| Fitted NB / BTTS | -0.001293 | [-0.002579, -0.000089] | 0.874 |
| Temperature / Over 2.5 | +0.002835 | [+0.000501, +0.005239] | 0.441 |

After correcting for 32 market comparisons, no apparent gain remains statistically confirmed. The fitted NB and COM-Poisson are the strongest additional watchlist candidates for probability scores, but neither is approved as a specialist winner.

## Exact-score interpretation

- COM-Poisson has the highest MRR among these additions, 0.23424, and Top-5 of 47.07%, but its paired MRR interval crosses zero.
- Fitted NB also reaches 47.07% Top-5, but its MRR is below Poisson.
- Temperature scaling leaves Top-5 and MRR exactly unchanged, as expected from monotonic probability scaling.
- Bivariate Poisson q=0 and Poisson-NB mixture weight=1.0 are not independent candidates and are deduplicated.

## Decision

No promotion. Keep fitted NB and COM-Poisson as watchlist candidates for a stricter later confirmation. Do not count the degenerate Bivariate Poisson or the weight-1.0 mixture as separate engines. Poisson remains the reference.
