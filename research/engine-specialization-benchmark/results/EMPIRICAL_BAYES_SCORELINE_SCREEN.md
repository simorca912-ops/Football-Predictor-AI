# Empirical-Bayes scoreline ranker screen

- Frozen cohort: 1,499 tuning fixtures and 501 selection fixtures.
- Three expanding chronological folds with same-date grouping and a six-hour prior-result buffer.
- Shrinkage grid: `[0.5, 1, 2, 5, 10, 20, 50, 100, 500, 1,000,000]`.
- Selected shrinkage k=50 by pooled Top-1 count, with exact-score log loss as tie-breaker.
- Cell factors for exact scorelines 0-0 through 5-5:
  `clamp((observed + k) / (expected Poisson + k), 0.5, 2.0)`.
- Corrected full 11x11 score grid is renormalized after cell adjustments.
- Selection: 501 fixtures, 30 leagues, 174 date-league clusters.

| Metric | Poisson | Empirical Bayes |
|---|---:|---:|
| Home-win Brier | 0.231154 | **0.229878** |
| Away-win Brier | 0.200157 | **0.198640** |
| Over/Under Brier | **0.246819** | 0.248284 |
| BTTS Brier | **0.252565** | 0.253538 |
| 1X2 Brier | 0.600578 | Not separately scored as a coherent 1X2 model |
| Exact-score Top-1 | **10.98%** | 10.78% |
| Exact-score Top-5 | 47.70% | **48.30%** |
| Exact-score MRR | **0.23839** | 0.23210 |
| Exact-score log loss | **3.00563** | 3.01005 |

Paired 5,000-resample cluster-bootstrap deltas (Empirical Bayes minus Poisson):
- Home Brier: -0.001272, CI95% [-0.003014, +0.000430].
- Away Brier: -0.001528, CI95% [-0.003958, +0.000904].
- Over/Under Brier: +0.001467, CI95% [+0.000351, +0.002557].
- BTTS Brier: +0.000968, CI95% [+0.000063, +0.001875].
- Top-5 rate: +0.59 percentage points, CI95% [-1.86, +3.05] pp.
- MRR: -0.006307, CI95% [-0.018603, +0.006654].

**Interpretation:** Top-5 point estimate improves by three hits, but Top-1, MRR and exact-score log loss worsen, and the Top-5 interval crosses zero. The proper scores for Over/Under and BTTS are significantly worse. Keep it as a scoreline-ranker watchlist candidate only; no promotion.
