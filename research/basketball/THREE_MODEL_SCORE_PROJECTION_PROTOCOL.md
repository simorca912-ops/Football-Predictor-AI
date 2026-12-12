# NBA Three-Model Score Projection Benchmark v1

Status: Research design; no production integration
Date: 2026-12-12
Branch: research/nba-basketball-ai-foundation-20261212

## Objective

Compare three independent NBA full-game score projection models. Each model must forecast the home team's points, away team's points, and their combined total. No sportsbook odds, betting lines, implied probabilities, or market-derived fields are permitted anywhere in feature generation, fitting, tuning, selection, or scoring.

The prior odds-linked Over experiment is superseded and excluded from all future benchmark workflows. Its artifacts remain historical research records only; they are not inputs or evidence for this project.

## Required outputs per model

For every eligible game, save immutable pre-tipoff:
- projected home points;
- projected away points;
- projected game total (sum of the two team projections);
- projected margin;
- model version and feature snapshot/as-of timestamp;
- actual home points, away points and total in separate postgame fields.

A, B and C each produce all three point outputs. No model may borrow another model's prediction. The primary objective is accurate team points and combined total points, not home/away winner classification. Win/loss accuracy is secondary and must not determine the model winner.

Each model must also provide a predictive distribution or calibrated uncertainty interval for home points, away points and combined total, plus probabilities for predeclared total-points ranges. These ranges are fixed before evaluation and are not bookmaker lines. This supports over/under-style analysis without odds, market totals or implied probabilities.

## Shared information boundary

Only information genuinely available before the scheduled tip-off may be used. Same-day game results are added to histories only after all games on that date have been forecast. Any injury/lineup status must be an archived pregame snapshot with publication timestamp; final box-score starters, actual minutes, postgame injury statuses, and later news are prohibited as pregame features.

If a historical pregame lineup or injury snapshot cannot be verified, mark the feature unavailable and run the core benchmark without it. Do not reconstruct historical availability from the final box score and pretend it was known before tip-off.

## Candidate designs

### A — Recent form / points model
- Team points scored and allowed, rolling windows (last 5 and last 10), with recency weighting.
- Season-to-date scoring and defensive baselines.
- Home/away splits and opponent-adjusted recent form.
- Explicit projected pace/total decomposition only where supported by available prior-game statistics.

### B — Pace and efficiency model
- Expected possessions from both teams' recent and season-to-date pace.
- Expected offensive efficiency from own offense and opponent defense.
- Separate home and away score projections.
- Rest/schedule load can adjust pace and efficiency only when learned from training history, not via arbitrary hand-set penalties.

### C — Independent blended / rating model
- Separate model family using opponent-adjusted team strength, rolling net rating, scoring efficiency and a shrinkage blend of recent form with season baseline.
- Must generate separate team points and total; it is not the old Elo moneyline-only C and not the former C-Total rolling-total shortcut.
- Fit coefficients only on earlier chronological training data.

All three are research candidates. No winner is presumed.

## Schedule and fatigue features

Compute from the schedule as of tip-off:
- rest days since each team's previous game;
- back-to-back indicator;
- games in previous 4, 6 and 7 calendar days;
- consecutive road games and home/road transition;
- travel distance and time-zone changes only if reliable venue coordinates and schedule data exist.

Treat schedule effects as empirical features. Estimate their effects within chronological training folds and shrink noisy subgroup estimates toward the league average. Do not hard-code a fixed points deduction for every back-to-back.

## Player availability and rotation features

Preferred source: timestamped official NBA injury-report snapshots and timestamped confirmed starting-lineup/availability reports.

For each player only use information published before the prediction cutoff:
- status (available, probable, questionable, doubtful, out) as a time-stamped categorical snapshot;
- prior-season and recent role: starts, minutes, usage, points, assists, rebounds, offensive rating/on-off impact where available;
- rolling workload: minutes in last game and cumulative minutes over last 3/5/7 days;
- expected replacement/rotation minutes only where a pregame rotation estimate can be derived without postgame leakage.

A confirmed absence can affect the team projection in proportion to the player's historical offensive contribution and expected minutes, while accounting for replacement players and overlap. Do not simply subtract the absent player's average points from the team total. Questionable status must be represented as uncertainty/scenarios, not treated as confirmed out or confirmed in.

Starting lineup status is a meaningful feature only when the lineup snapshot timestamp precedes the forecast timestamp. Do not use actual starters from the completed box score as historical pregame truth.

## Primary scorers and offensive dependency

For each team, identify its leading and second-leading offensive contributors using only information available before tip-off. Do not rank players only by raw season points. Build a role/impact profile from a shrinkage blend of:
- points per game and points per 36 minutes;
- usage percentage and estimated offensive possessions;
- minutes, starts and recent rotation role;
- true shooting / effective field-goal efficiency and free-throw generation;
- assists and creation responsibility;
- player offensive rating and on/off team offensive impact where sample size is adequate;
- recent form over 5/10 games, regressed toward season and prior-season baseline;
- expected minutes/availability status known at the prediction cutoff.

For each of the top two contributors, retain rank, role, expected minutes, scoring contribution, usage/creation share, availability confidence and replacement depth. Also measure the combined top-two share of team scoring and usage. This describes how dependent the team is on its main scorers.

If a leading scorer or second scorer is confirmed OUT before the forecast cutoff, estimate the impact on team points from expected missing minutes and lost offensive role, then estimate how much can be redistributed to available teammates and replacement players. Account for overlapping usage: do not subtract the player's average points directly, do not count the same vacated possessions twice, and do not assume every replacement scores at the same efficiency. If both leading scorers are absent, model the joint scenario rather than adding two isolated penalties.

For QUESTIONABLE / DOUBTFUL / PROBABLE players, retain uncertainty. Use availability scenarios or probability-weighted projections only if the status probability can be estimated from historical timestamped reports. Otherwise mark the uncertainty and widen the predictive interval rather than inventing certainty.

Add explicit ablations: (a) no player features; (b) top scorer availability/role; (c) top two scorer availability/role; (d) full rotation depth and replacement features. Report the change in home, away and total points errors, plus calibration of predictive intervals/ranges. Evaluate separately when a top scorer is absent, when two top scorers are absent, and when all main scorers are available. Do not select a feature just because it improves a small subgroup.

## Goal-focused output and evaluation

The benchmark is designed around scoring totals. For each game, preserve separate projections for both teams and their sum. The primary model ranking uses combined-total MAE/RMSE and both team-points MAE/RMSE, with uncertainty intervals. Also report signed bias and the frequency/size of under- and over-projection.

For predeclared total-points ranges, evaluate probabilistic calibration using Brier score, log loss where defined, reliability tables and coverage of prediction intervals. Do not create thresholds after seeing test results. No betting odds, market lines, or bookmaker-derived thresholds may be used. Home/away winner accuracy remains a secondary diagnostic only.

## Game importance

Do not use subjective labels such as "must win" unless represented by pregame-observable context. Candidate contextual variables may include playoff vs regular season, elimination/series game, standings position and days remaining, all as-of data. Test their incremental value in ablation; omit them if they do not improve out-of-sample score prediction.

## Evaluation

Chronological walk-forward only, with a strict same-date freeze. Use identical eligible games for all candidates.

Per model report:
- home-team points MAE and RMSE;
- away-team points MAE and RMSE;
- combined total-points MAE and RMSE;
- game-margin MAE;
- bias (mean signed error) for home, away and total;
- results by season, rest bucket, back-to-back, and lineup-data availability;
- paired game-level bootstrap confidence intervals for differences.

Use a final untouched temporal holdout. Report sample size and missing-feature coverage. Compare against simple baselines (season average and rolling last-10) so added complexity must earn its place.

## Ablation plan

Run in stages:
1. Core team form / pace / efficiency.
2. Add rest and schedule congestion.
3. Add travel and time-zone features if reliable.
4. Add timestamped injury and availability snapshots.
5. Add confirmed starting-lineup and rotation features.
6. Add primary scorer / top-two availability and role features, with separate one-player and two-player absence ablations.
7. Add game-context variables only if they pass ablation.

For every stage, retain the same evaluation games wherever possible and report the incremental change. If adding a feature reduces coverage, report both common-sample and full-coverage results.

## Governance

- Research branch only. No production or football code changes.
- No odds or betting-market data.
- No paid data acquisition without explicit user approval.
- No auto-activation or merge based only on aggregate accuracy.
- A candidate must show stable improvement in total and team-score errors across multiple chronological periods, with uncertainty intervals, before it can be proposed for approval.
