# Training-Only Dixon-Coles Rho Challenger

## Status
Research only. Production Poisson and its lambdas remain unchanged. This experiment reads only the frozen 1,499-row tuning partition, never selection or reserved-evaluation labels.

## Method
- Fit the Dixon-Coles low-score dependence parameter rho by maximum likelihood on each fold's earlier training prefix only.
- Apply the correction to scoreline probabilities while preserving each fixture's original Poisson lambdas.
- Use three expanding chronological folds (190, 201, 196 validation fixtures; 587 total), keeping identical kickoff timestamps together.
- Score Exact Top 1/Top 5/MRR, exact-score Log Loss/Brier, and 1X2/Over 2.5/BTTS metrics.
- Use paired fixture bootstrap intervals. A rho-shrinkage sweep is exploratory only and is not selected from these same validation fixtures.

## Local exploratory result
The fold-specific fitted rho values were approximately -0.02682, -0.04047, and -0.04844.

| Metric | Original Poisson | Training-fitted Dixon-Coles |
|---|---:|---:|
| Exact Top 1 | 11.41% | 12.27% |
| Exact Top 5 | 42.25% | 42.59% |
| Exact-score MRR | 0.21709 | 0.22286 |
| Exact-score Log Loss | 3.15255 | 3.15088 |
| Exact-score Brier | 0.94514 | 0.94484 |

The Top 1 and MRR point estimates improved, but paired 95% intervals cross zero. Top 1 challenger-minus-Poisson was approximately -0.17 to +2.04 percentage points; Top 5 was approximately -0.85 to +1.53 points. Exact-score Log Loss was also inconclusive. The shrinkage sweep is exploratory because it uses these same validation fixtures.

## Decision
**INCONCLUSIVE, NO PROMOTION.** The result is a useful candidate for future independent prospective testing, not proof of a reliable improvement. Keep production Poisson unchanged.

Runner: `scripts/simouDixonColesRhoResearch.py`. Report: `artifacts/simou-dixon-coles-rho-tuning-report.json`.


## Automated verification
The CI workflow now compiles and runs the research runner against the frozen tuning-only cohort and uploads its JSON report. A successful run verifies execution, not independent generalization.
