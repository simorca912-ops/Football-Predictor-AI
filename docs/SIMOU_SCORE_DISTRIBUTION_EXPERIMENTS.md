# Additional Score-Distribution Experiments (Research Only)

All experiments below use the frozen 1,499-row tuning partition only, with three expanding chronological folds and 587 validation predictions. Selection and reserved-evaluation labels were not read. The original Poisson lambdas are kept unchanged. These are exploratory tuning results, not independent holdout evidence.

## 1. Training-fitted Dixon-Coles dependence

The fold-specific MLE estimates of rho were -0.02682, -0.04047, and -0.04844.

| Metric | Poisson | Dixon-Coles MLE |
|---|---:|---:|
| Exact Top 1 | 11.41% | 12.27% |
| Exact Top 5 | 42.25% | 42.59% |
| MRR | 0.21709 | 0.22286 |
| Exact Log Loss | 3.15255 | 3.15088 |

The paired bootstrap intervals crossed zero for Top 1, Top 5, MRR, and Exact Log Loss. Promising point estimates, but no reliable gain established.

## 2. Nested rho shrinkage

To reduce selection optimism, each outer fold selected a rho shrinkage factor using only an inner chronological tail of its training prefix, then refit rho on the complete outer training prefix. The selected factors were 1.00, 0.25, and 1.25.

| Metric | Poisson | Nested shrinkage DC |
|---|---:|---:|
| Exact Top 1 | 11.41% | 11.41% |
| Exact Top 5 | 42.25% | 42.08% |
| MRR | 0.21709 | 0.21800 |
| Exact Log Loss | 3.15255 | 3.15122 |
| Exact Brier | 0.94514 | 0.94495 |

The Top 1 lift disappeared under nested shrinkage. Paired intervals crossed zero. Do not promote.

## 3. Zero-inflated Poisson

Separate home/away zero-inflation parameters were estimated by MLE on each training prefix. Home inflation fitted to zero in every fold; away inflation estimates were approximately 0.0372, 0.0268, and 0.0351.

| Metric | Poisson | Zero-inflated Poisson |
|---|---:|---:|
| Exact Top 1 | 11.41% | 10.73% |
| Exact Top 5 | 42.25% | 42.93% |
| Exact Log Loss | 3.15255 | 3.15157 |
| 1X2 Brier | 0.60273 | 0.59986 |
| 1X2 Log Loss | 1.00736 | 1.00313 |
| Over 2.5 Brier | 0.24217 | 0.24320 |
| BTTS Brier | 0.24232 | 0.24359 |

The 1X2 proper scores improved in this tuning sample, but Exact Top 1 fell and Over/BTTS Brier worsened. Paired intervals for Exact Top 1 crossed zero. This is not a suitable all-market replacement.

## 4. Shared-component bivariate Poisson

A shared latent goal component was fitted by MLE while preserving each match's home and away marginal expected goals. The fitted shared-component fraction was exactly zero in all three outer training folds. The model therefore collapsed to independent Poisson and offered no evidence of useful positive goal correlation.

## Overall decision

No new distributional challenger has established a robust improvement across the exact-score ranking and the probability markets. The strongest current research candidate remains the feature-based Hybrid V3, whose tuning-only result is promising but not independent. Production Poisson remains unchanged. The next meaningful gate is a prospectively captured, immutable cohort with both engines recorded before kickoff.
