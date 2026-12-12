# NBA V2 First-Run Retrospective: Date-Cluster Inference

Status: exploratory, research-only. This report analyzes the completed second V2 artifact's stored walk-forward predictions on the original 35,890-row dataset. It does not validate the corrected 35,901-row dataset.

## Cohort and method

- Complete seasons only: 2018-2026; 2027 partial season excluded.
- 10,739 identical games per model.
- 1,440 unique game dates.
- 5,000 paired date-cluster bootstrap replicates. All games on a sampled date are resampled together.
- Primary endpoint: total-points MAE difference.
- Holm correction across the 15 XGBoost-versus-other-model comparisons.
- Difference is XGBoost MAE minus comparator MAE; negative favors XGBoost.
- P-values are centered-bootstrap two-sided approximations with plus-one correction; interpret alongside the date-cluster confidence intervals.

## Aggregate screen, complete seasons

| Model | Total-points MAE | Home-points MAE | Away-points MAE | Total bias |
|---|---:|---:|---:|---:|
| XGBoost | 14.990 | 9.357 | 9.262 | +0.316 |
| CatBoost | 14.993 | 9.353 | 9.252 | +0.417 |
| Elastic Net | 15.010 | 9.339 | 9.228 | +1.195 |
| HistGradientBoosting | 15.015 | 9.375 | 9.277 | +0.514 |
| Ridge | 15.024 | 9.353 | 9.251 | +0.713 |
| LightGBM | 15.031 | 9.384 | 9.269 | +0.503 |
| Poisson GLM | 15.113 | 9.388 | 9.260 | +1.747 |

## Paired date-cluster comparisons against XGBoost

| Comparator | XGBoost minus comparator MAE | 95% date-cluster CI | Holm-adjusted p |
|---|---:|---:|---:|
| CatBoost | -0.003 | [-0.034, +0.029] | 1.000 |
| Elastic Net | -0.020 | [-0.082, +0.044] | 1.000 |
| HistGradientBoosting | -0.025 | [-0.055, +0.003] | 0.506 |
| Ridge | -0.034 | [-0.103, +0.035] | 1.000 |
| LightGBM | -0.041 | [-0.064, -0.018] | 0.006 |
| Extra Trees | -0.070 | [-0.114, -0.029] | 0.013 |
| Poisson GLM | -0.123 | [-0.202, -0.043] | 0.022 |

The corrected comparisons do not establish XGBoost superiority over CatBoost, Elastic Net, Ridge, or HistGradientBoosting. The aggregate advantage over LightGBM, Extra Trees, and Poisson GLM is more consistent in this exploratory analysis, but this is still the old dataset and fixed-hyperparameter screening.

## Season stability

The lowest total-points MAE changed across seasons. XGBoost led only in 2018 and 2025; other seasons were led by CatBoost, Extra Trees, Ridge, Tweedie, Elastic Net, OLS, and Lasso. This argues against choosing a single global winner from aggregate MAE alone.

## Important correction to earlier informal reporting

The original trainer's paired comparison helper used 250 IID game-row resamples, not 2,000 date-cluster resamples. The analysis above is a new independent retrospective calculation using 5,000 date clusters. The original per-model MAE intervals also used IID game-row resampling and should not be treated as cluster-aware.

## Reproducibility caution

The first and second V2 runs had identical game IDs, dates, and actual labels for all 160 model-season checkpoint files, but the Parquet file SHA-256 values differed. Several LightGBM and HistGradientBoosting predictions also differed between runs. Before interpreting the second run as a reproducibility confirmation, compare canonical feature-value hashes and record exact dependency versions and deterministic training settings. The model definitions and fixed hyperparameters were unchanged.

## Decision

No production winner. Retain XGBoost, CatBoost, Elastic Net, HistGradientBoosting, LightGBM, and Ridge as research candidates. The corrected 35,901-row benchmark must be completed before feature ablation, pace-efficiency decomposition, or leakage-safe blending is evaluated.
