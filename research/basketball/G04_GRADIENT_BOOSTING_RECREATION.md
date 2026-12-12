# G04: Gradient Boosting Home/Away Score Model - Clean-Room Recreation

Status: selected as first external architecture to reproduce; not yet trained in our benchmark.
Reference: https://github.com/ian-ryu5/NBA-Points-Prediction-Model-
Inspected: README and `nba_project_from_pdf.ipynb` on 2026-12-12.

## What the public project documents

- Directly predicts home-team and away-team points.
- Uses separate GradientBoostingRegressor models for home and away scoring.
- Team-level rolling 5-game and 10-game features include points, ORTG, DRTG, FG%, 3P%, FT%, possessions, turnovers and rebounds.
- Applies `shift(1)` before rolling means and rolling score standard deviation, which is a useful leakage-control pattern.
- Builds a Gaussian predictive distribution for each team's points.
- Uses a chronological 80/20 split and reports MAE, RMSE, log likelihood and 90% interval coverage.
- Uses fixed Gradient Boosting settings in the notebook (300 estimators, depth 4, learning rate 0.05, subsample 0.8, minimum leaf size 10).

## Strengths worth preserving

1. It optimizes the actual objective: home points and away points, not winner classification.
2. It estimates uncertainty rather than emitting only one score.
3. It uses lagged rolling team statistics and pace/efficiency information.
4. Separate home/away targets allow asymmetric scoring relationships.

## Weaknesses to address before any fair test

1. One chronological holdout is not enough; we require multiple walk-forward seasons and a locked final holdout.
2. It does not document timestamped pregame injury snapshots or player availability features.
3. It does not model top-two scorer roles, expected minutes, replacement depth or joint absences.
4. It does not include schedule-derived rest/congestion features.
5. Independent home/away Gaussian distributions do not automatically model covariance between the two teams' scores; total-score uncertainty must account for residual correlation.
6. Its public README/notebook and bundled CSV do not show a reuse license in the repository root. We will not copy its code or dataset. This is a clean-room reproduction of the documented model family using our own public catalog.
7. The reported project metrics are not comparable to our data or test periods and are not evidence of superiority.

## Our G04-R implementation

- Use the canonical shared pregame feature table.
- Train separate home and away Gradient Boosting regressors with identical feature availability and temporal folds.
- Tune only on rolling validation windows, with a fixed budget shared by all candidates.
- Estimate conditional uncertainty using training-only residual models or quantile estimators; test Gaussian assumptions rather than assume them.
- Estimate home/away residual covariance on training data for total-score uncertainty.
- Output home points, away points, total points, predictive intervals and predeclared score-range probabilities.
- Add the shared player, injury, rest and opponent-adjusted features only after their timestamp-safe availability is verified.
- Run ablations: team-only, team+schedule, top scorer, top two scorers, full availability/replacement.
- Keep this candidate independent: no predictions from A/B/C or other models may be used as input.

## Admission state

G04-R is admitted to the implementation queue as a clean-room model-family recreation. It is not yet benchmark-eligible until the canonical feature table, leakage tests and deterministic model runner pass.
