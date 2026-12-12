# NBA V2 Follow-up Evaluation Protocol

Status: research-only protocol; no production changes or activation.

## Baseline evidence and scope

- First V2 model-zoo artifact: 35,890-row source dataset, 70 model features, 16 successful candidates, 11,093 common paired games across test seasons 2018-2027.
- The 2027 season is partial and must be reported separately.
- The corrected schedule-ID feature rebuild contains 35,901 rows, recovers 11 valid games previously omitted because both team-log home flags were NULL, and passes the independent dataset audit.
- Never combine predictions from the old 35,890-row dataset with predictions from the corrected 35,901-row dataset.

## Statistical inference correction

The original V2 trainer's paired comparison helper uses 250 IID game-row resamples, while its per-model MAE intervals use 1,200 IID game-row resamples. These are preliminary and do not account for same-date dependence.

For the follow-up report:
1. Use the exact common paired cohort and compare per-game absolute-error differences.
2. Resample whole game dates (all games on a sampled date travel together), not individual game rows.
3. Use at least 5,000 date-cluster bootstrap replicates and report paired mean differences with percentile 95% intervals.
4. Apply Holm correction across all predeclared model-vs-reference comparisons for the primary total-points MAE endpoint.
5. Report home-points and away-points comparisons as secondary endpoints; control their family separately or mark them exploratory.
6. Report season-level effects and a leave-one-season-out sensitivity analysis. Keep 2027 partial season separate.
7. Do not interpret bootstrap sign frequency as a guarantee or as a posterior probability that a model is superior.

## Candidate screening

Keep XGBoost, CatBoost, Elastic Net, HistGradientBoosting, LightGBM, and Ridge as the principal comparison set. Retain Poisson GLM and the remaining models as reference baselines. No model is selected solely from the aggregate leaderboard.

The first-run 2018-2026 screening showed XGBoost and CatBoost nearly tied on total-points MAE (about 14.990 vs 14.993), while Elastic Net had lower individual-team MAE but a larger positive total-points bias. This is a screening observation, not a confirmed winner.

## Corrected-data baseline

Run the unchanged V2 model zoo and fixed hyperparameters first on the corrected 35,901-row dataset. Preserve:
- expanding walk-forward by season;
- identical train/test game dates and feature columns for every candidate;
- strictly pregame features and immutable labels;
- no odds, spreads, totals lines, implied probabilities, or market-derived fields;
- no postgame target-game player minutes, rotations, status, or outcomes;
- no production changes.

Record the corrected dataset SHA-256 and code commit in every output. Validate checkpoint identity against both values.

## Next research candidates (separate experiments)

### A. Date-cluster inference
Re-evaluate the first-run predictions with the inference method above. This is an analysis-only rerun and must not retrain or alter model predictions.

### B. Feature ablation
Use the existing A/B/C/D protocol:
- A: team-only form, pace, efficiency, season and home/away splits, rest/schedule;
- B: add pregame player-form proxies;
- C: add archived injury status only when known at T-60m; missing remains UNKNOWN;
- D: add explicit report-presence indicator.
Compare A vs B on the full common cohort, and B/C/D on a matched injury-evaluable cohort. Report coverage and historical-era strata.

### C. Pace × efficiency decomposition
Explore a separate architecture that predicts game pace/possessions and each team's points-per-possession, then derives team points from the components. Use only pregame rolling estimates and identical walk-forward folds. Compare against direct score regression on the same cohort. Keep this as a candidate, not an assumed improvement.

### D. Leakage-safe ensemble
Explore a small blend of XGBoost, CatBoost, and Elastic Net. Any blend weights must be learned only from earlier walk-forward seasons and frozen before the next test season. Require a minimum historical prediction count before enabling weights. Never optimize blend weights on the final holdout.

## Acceptance gate

A candidate advances only if it improves the predeclared primary metric on corrected data, has date-cluster uncertainty intervals and Holm-adjusted evidence, remains stable across seasons, does not worsen team-level error or systematic bias materially, and has a fair matched-cohort comparison. No automatic merge or activation; user approval is required.
