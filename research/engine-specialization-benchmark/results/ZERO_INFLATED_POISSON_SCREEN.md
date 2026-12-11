# Zero-Inflated Poisson screen

- Frozen cohort: 1,499 tuning fixtures and 501 selection fixtures.
- Model preserves the original Poisson expected goals: underlying rate μ=λ/(1-π), with a structural-zero mass π.
- Separate home/away zero-inflation parameters were fitted on tuning only, with penalty 0.05π².
- Fitted parameters: πHome=0.000, πAway=0.015.
- Selection: 501 fixtures, 30 leagues, 174 date-league clusters.

| Metric | Poisson | Zero-Inflated Poisson |
|---|---:|---:|
| Home-win Brier | 0.231154 | 0.230958 |
| Away-win Brier | 0.200157 | 0.200024 |
| Over/Under Brier | 0.246819 | 0.246704 |
| BTTS Brier | 0.252565 | **0.252002** |
| Home-win accuracy | 62.08% | **62.28%** |
| Away-win accuracy | 69.66% | 69.66% |
| Over accuracy | 55.09% | 55.09% |
| BTTS accuracy | **53.09%** | 52.89% |
| Exact-score Top-1 | 10.98% | **11.38%** |
| Exact-score Top-5 | 47.70% | **48.10%** |
| Exact-score MRR | 0.23839 | **0.23975** |
| Exact-score log loss | 3.00563 | **3.00402** |

Paired 5,000-resample cluster-bootstrap deltas (candidate minus Poisson):
- Home Brier: -0.000197, CI95% [-0.000361, -0.000042], p=0.0088.
- Away Brier: -0.000133, CI95% [-0.000264, -0.000014], p=0.0240.
- Over/Under Brier: -0.000114, CI95% [-0.000218, -0.000009], p=0.0336.
- BTTS Brier: -0.000557, CI95% [-0.001061, -0.000072], p=0.0264.
- Top-5 rate: +0.41 percentage points, CI95% [-0.38, +1.26] pp.
- MRR: +0.00136, CI95% [-0.00480, +0.00767].

The Brier changes are very small. After Holm correction across the 36 primary market comparisons in the expanded candidate screen, no advantage survives (best adjusted p is 0.308).

**Decision:** keep Zero-Inflated Poisson as a low-priority watchlist candidate for probability calibration. Do not promote it to a market winner or production use.
