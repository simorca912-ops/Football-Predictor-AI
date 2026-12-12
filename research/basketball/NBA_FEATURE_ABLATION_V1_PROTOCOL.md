# NBA feature ablation V1: pre-registered research protocol

Status: protocol only; do not start until the V2 common-cohort predictions and the full-history audit are reviewed.

## Objective

Measure the incremental out-of-sample value of player-form and archived pregame injury information for predicting home points, away points, and total points. This is not a model leaderboard and cannot promote a model to production.

## Frozen variants

- A — Team baseline: recent team scoring/allowed, pace, offensive/defensive/net rating, season-to-date team averages, home/away splits, rest and schedule congestion, team IDs, neutral-site flag.
- B — Team + player form: A plus top-two scorer prior points, expected prior minutes, usage, scoring/usage shares, and player-history coverage fields.
- C — Team + player + injury status: B plus top-two injury statuses available no later than scheduled start minus 60 minutes. Missing status stays UNKNOWN; it must never be converted to Available.
- D — Team + player + injury-report context: C plus an explicit pre-cutoff team-report-presence indicator, evaluated separately. This tests whether report availability itself carries signal and whether that signal is stable across archive-coverage changes.

No odds, spreads, totals lines, implied probabilities, or market-derived fields in any variant.

## Fair comparison rules

1. Same target games, season cutoffs, labels, and pregame cutoff for all variants in each paired comparison.
2. Expanding-window walk-forward by season. Never random-split games across time.
3. Feature selection is frozen before the final holdout. No target-season results may affect features, tuning, or cohort selection.
4. Use two predeclared model families for robustness: Ridge and HistGradientBoosting. Keep hyperparameter budgets equal across variants; no per-variant tuning advantage.
5. Report both the full common cohort for A vs B (player value) and the injury-evaluable cohort for B vs C vs D, requiring identical archived team-report availability criteria.
6. Split injury analysis into pre-archive, sparse-archive, and better-covered eras. Never compare C on a broad historical cohort against B on a different cohort and call the difference an injury effect.
7. Preserve every pregame prediction immutably. Actual labels are joined only for evaluation.

## Primary metrics

For home, away, and total points: MAE (primary), RMSE, signed bias, per-season results, worst-season degradation, empirical 90% interval coverage and width, and paired differences on identical games.

Inference: resample whole game dates with at least 2,000 repetitions; apply Holm correction across the predeclared comparison family; add week-block sensitivity analysis because date clusters alone do not capture longer serial dependence. Report effect sizes and confidence intervals, not only p-values.

## Decision rules

- A feature group is useful only if paired out-of-sample improvement is stable across multiple seasons and both model families, not just a pooled average.
- An injury feature is not useful if the gain disappears on the injury-evaluable cohort or is driven by archive-coverage changes.
- Reject any variant with suspicious coverage shifts, future-data leakage, or materially worse uncertainty calibration.
- No automatic activation. Research findings require separate human review and approval.

## Current data-quality cautions

- Injury reports are sparse in older seasons. Existing top-scorer injury-status coverage is only about 6.8% of all feature rows; this is not evidence that the player was Available.
- The source audit identified 11 regular-season game records whose games metadata lacks home/away team IDs even though schedule contains them. The team-log join must be checked against canonical schedule and raw logs before describing these as missing games.
- One 1999 regular-season team score is 49 points. Keep it unless independently proven corrupt; a low score is not itself an error.
- Confirm source timezone semantics for start_time and report_time before relying on the T-60m cutoff.

## Non-goals

This protocol does not change the active V2 trainer, the football application, production outputs, or any production model. It does not choose a winner before the holdout evidence exists.