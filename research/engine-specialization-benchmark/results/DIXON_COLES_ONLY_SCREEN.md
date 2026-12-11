# Standalone Dixon-Coles rho screen

- Frozen cohort: 1,499 tuning fixtures and 501 selection fixtures.
- Three chronological folds with a six-hour prior-result buffer.
- Penalty grid: `[0, 0.01, 0.1, 1]`.
- Selected penalty: 0.
- Fitted rho: -0.054.
- Selection: 501 fixtures, 30 leagues, 174 date-league clusters.

| Market | Poisson Brier | Dixon-Coles-only Brier | Poisson log loss | Dixon-Coles-only log loss |
|---|---:|---:|---:|---:|
| Home win | **0.231154** | 0.231683 | **0.657593** | 0.659047 |
| Away win | 0.200157 | **0.199720** | 0.584529 | **0.583494** |
| Over/Under 2.5 | 0.246819 | 0.246819 | 0.686537 | 0.686537 |
| BTTS | **0.252565** | 0.253062 | **0.699148** | 0.700207 |

| Exact-score metric | Poisson | Dixon-Coles only |
|---|---:|---:|
| Top-1 | **10.98%** | 10.38% |
| Top-5 | **47.70%** | 46.71% |
| MRR | **0.23839** | 0.23094 |
| Exact-score log loss | **3.00563** | 3.01076 |

Paired bootstrap shows the home-win Brier and BTTS Brier are significantly worse for this candidate; away-win Brier has a small numerical gain but its interval includes zero. The model leaves Over/Under unchanged because the low-score Dixon-Coles corrections cancel in that total-goals market.

**Decision:** reject standalone Dixon-Coles rho as a market specialist on this cohort. Hybrid V3 already contains a Dixon-Coles component, but that combined model is evaluated separately.
