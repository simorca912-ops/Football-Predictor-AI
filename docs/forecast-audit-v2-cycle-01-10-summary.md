# Exploratory forecast audit v2: cycles 01–10

**Branch:** `audit/exact-score-dixon-coles-20261207`  
**Status:** all ten exploratory cycles completed and committed; no confirmatory result claimed.  
**Latest completed evaluation:** cycle 10  
**Frozen input SHA-256:** `139f85b8a33c776864b32880f03b07a369d53d95c3a8053918a1e977cf763c44`

## Cohort and isolation

- The exact same 933-fixture historical snapshot was used in every cycle.
- 594 fixtures/dates in chronological Tuning and 339 in chronological Validation.
- Tuning ends 2026-11-04; Validation covers 2026-11-06 through 2026-12-07.
- All model fitting, hyperparameter selection, calibrator fitting and blend weights used Tuning only.
- All reported comparisons use the same 339 Validation fixtures.
- Hold-out was never opened: `holdoutOpened=false`, `holdoutRows=0` in every cycle report.
- No odds or xG were admitted; neither had a verified complete pre-kickoff feature set in this frozen cohort.
- These are exploratory 933-snapshot results, not formal hold-out results.

## Best Validation LogLoss reduction versus unchanged Poisson

Positive values mean lower LogLoss than Poisson. Percentages are relative reductions, not accuracy gains.

| Cycle | 1X2 | Over 2.5 | BTTS | Exact Score |
|---:|---|---|---|---|
| 01 | Ensemble50 +0.001% | NegativeBinomial +0.883% | Isotonic +1.346% | Ensemble50 +0.066% |
| 02 | Poisson 0.000% | NegativeBinomial +0.883% | Isotonic +1.346% | Poisson 0.000% |
| 03 | Poisson 0.000% | NegativeBinomial +0.883% | Isotonic +1.346% | Poisson 0.000% |
| 04 | Poisson 0.000% | NegativeBinomial +0.883% | Isotonic +1.346% | Poisson 0.000% |
| 05 | Poisson 0.000% | NegativeBinomial +0.883% | Isotonic +1.346% | Poisson 0.000% |
| 06 | Poisson 0.000% | NegativeBinomial +0.883% | Isotonic +1.346% | Poisson 0.000% |
| 07 | Poisson 0.000% | NBMarketTemperature +1.339% | Isotonic +1.346% | NBOver25Tuned +0.004% |
| 08 | NBMarketPlatt +0.252% | NBMarketTemperature +1.339% | Isotonic +1.346% | NBOver25Tuned +0.004% |
| 09 | NBBetaMarkets +0.269% | NBMarketTemperature +1.339% | Isotonic +1.346% | NBOver25Tuned +0.004% |
| 10 | NBBetaMarkets +0.269% | NBMarketTemperature +1.339% | MarketBlendTuned +1.346% | NBOver25Tuned +0.004% |

## Final best candidates and statistical checks

| Market | Best observed candidate | Relative LogLoss reduction | 95% paired-bootstrap CI for absolute mean loss improvement | Holm-adjusted p |
|---|---|---:|---:|---:|
| 1X2 | NBBetaMarkets | +0.269% | [-0.00626, 0.01151] | 1.000 |
| Over 2.5 | NBMarketTemperature | +1.339% | [-0.00060, 0.01911] | 0.702 |
| BTTS | Isotonic / MarketBlendTuned | +1.346% | [-0.00493, 0.02344] | 1.000 |
| Exact Score | NBOver25Tuned | +0.004% | [-0.01293, 0.01484] | 1.000 |

No candidate passed the registered significance check after Holm correction. The confidence intervals for these best candidates include zero. No model achieved the required approximately 4–5% improvement, and no reliable advantage over Poisson was established.

## What changed by cycle

- **02:** tuning-only market-balanced ensemble selection.
- **03:** tuning of count-distribution parameters, including Negative Binomial shape.
- **04:** tuning of time-decay/shrinkage, Dixon-Coles, bivariate and Elo parameters.
- **05:** league-shrinkage temperature calibration.
- **06:** league-specific Elo home-advantage tuning.
- **07:** market-specific binary/1X2 temperature calibration, separate Negative Binomial shapes for Over 2.5 and BTTS, and NB-based isotonic/temperature market heads.
- **08:** regularized Platt calibration for Poisson and Negative Binomial market heads.
- **09:** regularized monotone beta calibration for Poisson and Negative Binomial market heads.
- **10:** per-market model/weight selection using Tuning only, then independent Validation evaluation.

## Reproducible reports

The full JSON report for each cycle is committed beside this document:

- `artifacts/forecast-audit-v2-cycle-01-report.json` through
- `artifacts/forecast-audit-v2-cycle-10-report.json`

Each report contains overall LogLoss, Brier, Accuracy and RPS where applicable, paired bootstrap intervals, Holm-adjusted p-values, and per-league breakdowns.

## Production boundary

No production Poisson model, production prediction route, or app runtime file was changed by cycles 01–10. Changes are limited to audit scripts, audit-only calibration helpers, tests, workflows, manifests, documentation and result artifacts. No merge was performed.
