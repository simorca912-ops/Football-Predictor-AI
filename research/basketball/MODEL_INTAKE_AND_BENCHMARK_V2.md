# NBA Model Intake and Fair Benchmark v2

Status: active research plan; implementation is gated by verified feature availability.
Branch: research/nba-basketball-ai-foundation-20261212
Date: 2026-12-12

## Leadership decision

Expand the candidate pool beyond A/B/C. Search public projects broadly, but do not equate a GitHub repository with a validated independent engine. Some repositories are only feature references, player-level components, incomplete notebooks, or have no reuse license. Reimplement suitable methods clean-room when code reuse rights are unclear.

No production edits, no paid data/API, no odds, no sportsbook totals/spreads, no implied probabilities, no ROI. No model is activated or merged automatically.

## Candidate pool

### Existing internal baselines
- A: recent team scoring/defense form.
- B: pace × opponent-adjusted offensive efficiency.
- C: independent rating/shrinkage score projection.
All three must output home points, away points, total points and uncertainty. Existing winner-only or total-only experiments are not eligible as-is.

### External full-game score projects
- G01: akhaliq0/NBA-Prediction-Model
- G02: aryanr22/nba-predictor
- G03: allendrjs/NBA
- G04: ian-ryu5/NBA-Points-Prediction-Model-
- G05: latifatcii/NBA-Match-Result-and-Score-Prediction
- G06: KevinHeist/NBAPredictionModel
- G07: Matija-Sreckovic/NBA-Prediction-Models-with-Random-Forest-XGBoost-and-Neural-Network

G04 receives first source audit because its documented task directly predicts home/away points and uncertainty. G05-G07 follow. G01-G03 remain in the intake pool. README claims are not benchmark results.

### Player scoring / rotation projects
- P01: mattdspecht/NBA-Contextual-Modeling
- P02: frequentone/nba-player-points-predictor
- P03: EricXYang/nba-predictor
- P04: JoshXPart/nba-points-predictor
- P05: stanleychenusa/nba_pts_pred_model
- P06: cbratkovics/nba-stat-predictor
- P07: liamkinnally/nba-scoring-model
- P08: damionrashford/nba-predict

Player models are a separate track. To contribute to team totals they must have pregame expected minutes, player availability, roster membership and a defensible player-to-team aggregation method. Actual minutes or final box-score availability must never be used as pregame inputs.

### In-house model zoo
Implement each as an independent candidate over the same canonical feature table:
1. Mean/season baseline with home/away splits.
2. Recent-form weighted linear regression.
3. Ridge.
4. ElasticNet.
5. Poisson GLM (only if distributional assumptions are checked for team points).
6. Tweedie/compound regression (only if validated).
7. Random Forest.
8. Extra Trees.
9. Gradient Boosting Regressor.
10. HistGradientBoosting.
11. XGBoost.
12. LightGBM.
13. CatBoost.
14. GAM / spline regression.
15. Quantile regression for lower/median/upper score quantiles.
16. Heteroscedastic/distributional regression for score variance.
17. Multi-output regression for home and away scores.
18. Separate home/away regressors.
19. Hierarchical/shrinkage team-offense and team-defense model.
20. Pace × efficiency structural model.
21. MLP neural network.
22. Sequence model (TCN/LSTM) only if data volume and leakage-safe sequence construction justify it.
23. Player-to-team aggregation model using role, minutes and replacement scenarios.
24. Stacking/blending only after base models have independent out-of-sample predictions; meta-training must be chronological.

Not every library must be installed. Use free, maintained libraries available in the CI environment. Avoid heavy neural models until simple models and data quality are established.

## Shared feature contract

Build one canonical pregame feature table and a schema version. Candidate-specific feature transformations are permitted only if they are deterministic, trained on past data, and logged. The source information available to all candidates must be the same.

Feature groups:
- Team form: points for/against rolling 5/10/20, season-to-date, home/away splits, opponent-adjusted form.
- Efficiency and pace: possessions, pace, ORtg/DRtg, shooting efficiency, turnover, offensive rebound and free-throw context.
- Schedule load: rest days, back-to-back, games in prior 4/6/7 days, road trip, home/away transitions.
- Travel: distance and timezone change only with verified arena coordinates and schedules.
- Player role: top two offensive contributors ranked with points, per-36, usage, minutes, starts, TS/eFG, free-throw generation, assists/creation and reliable on/off measures.
- Availability: official archived injury report timestamp, status and publication cutoff; expected minutes and replacement depth only when reconstructable before cutoff.
- Context: regular/playoffs, series state, standings and schedule context only if observable before cutoff and useful in ablation.
- Missingness: explicit missing flags and coverage reporting. Never fabricate missing pregame information.

No odds or market fields are permitted, including indirectly imported features, target-derived line values, odds-based candidate selection, or betting-market labels.

## Information cutoff and leakage controls

- Define one pregame cutoff for every candidate and persist it.
- For each game date, predict every game before adding any result from that date to training histories.
- Historical features are calculated with a strict lag/shift; same-game statistics cannot leak into their own predictors.
- Player availability and lineup snapshots must have source timestamps earlier than the prediction cutoff.
- Do not infer pregame availability from actual starters, minutes, DNP or final box score.
- Hyperparameter tuning uses earlier rolling validation windows only.
- Keep a final untouched temporal holdout; do not inspect it during development.
- Save immutable pregame predictions and separate postgame actuals.

## Equal development budget

To avoid unfairly favoring a model:
- All candidates receive the same common input fields and eligible game cohort.
- All candidates receive the same training/validation periods and same final holdout.
- Use a documented equal tuning budget (same number of trials or compute-time ceiling).
- Model-specific preprocessing is allowed but must be fit only on training data.
- Report common-feature cohort and optional richer-feature cohort separately.
- No model may borrow another model's forecasts as inputs during the base-model competition.
- Any ensemble is a new candidate and must be tested against all base candidates on a fresh or untouched holdout.

## Primary evaluation

Primary:
- Home points MAE and RMSE.
- Away points MAE and RMSE.
- Combined total points MAE and RMSE.
- Signed bias for home, away and total.
- Predictive interval coverage (50%, 80%, 90%) and interval width.
- Probabilities for predeclared absolute score/total ranges, with Brier, log loss and reliability.

Secondary only:
- Margin MAE.
- Winner accuracy.

Use identical game IDs for paired comparisons, paired game-level bootstrap confidence intervals, season-by-season stability, and predeclared subgroup reporting. Report both overall and top-scorer-absence slices. No single metric or one-season result is sufficient to promote a candidate.

## Intake gates

For every external repository:
1. Record source URL, default branch, inspected files and inspection date.
2. Verify license. If no explicit reuse permission, do not copy code or data; use only high-level ideas and implement independently.
3. Inspect the actual feature-generation and training code, not README claims alone.
4. Audit target definition, data dates, rolling shifts, same-game joins, random splits, and any postgame fields.
5. Search for odds/market dependencies and reject or fully remove them before admission.
6. Confirm the source dataset is free, reproducible, and legally reusable.
7. Rebuild through our canonical interface; do not compare their reported accuracy numbers with ours.
8. Add unit tests and a leakage test before benchmark eligibility.

## Execution stages

1. Data readiness: verify actual presence, schema, coverage and timestamp quality of player logs, schedules, injury snapshots and rotation data.
2. Feature readiness: build and test the shared feature table with missingness and as-of timestamps.
3. Model intake: audit G01-G07 and P01-P08; admit or reject each with reasons.
4. Model zoo: implement independent algorithms with fixed candidate IDs and configurations.
5. Development walk-forward: tune only on rolling historical folds.
6. Locked evaluation: evaluate all admitted models on the same untouched chronological holdout.
7. Statistical review: paired bootstrap, per-season stability, calibration and error slices.
8. Promotion decision: research-only recommendation; no production integration without separate approval.

## Verified data-readiness findings (2026-12-12)

GitHub Actions run 48921791709 completed successfully after extending the read-only audit to inspect schemas and temporal coverage.

- `player_game_logs`: 849,227 rows, 1996-11-01 through 2026-12-10. Includes minutes, points, FGM/FGA, 3P/FT, rebounds, assists, turnovers, plus/minus, offensive/defensive ratings, usage, true-shooting, effective-FG, pace and possessions. Strong foundation for historical top-scorer and role features.
- `player_season_stats`: 21,160 rows. Includes season player usage, TS%, eFG%, points, minutes, assists, ORtg/DRtg and related metrics. Season aggregates must not be used as if known at the start of that season; compute as-of values from prior game logs.
- `injury_report`: 371,580 rows, 2018-12-17 through 2026-12-12; columns include season, report_time, game_id, game_date, team_id, player_id, status, reason and detail. Status counts: Out 277,457; Questionable 46,955; Available 22,406; Probable 17,450; Doubtful 7,312. Preliminary join to schedule found 371,580/371,580 report rows timestamped no later than scheduled start across 10,143 games. Timezone semantics and a stricter forecast cutoff still need validation.
- `schedule`: 41,448 rows, 1996-11-01 through 2027-04-11; includes game date, scheduled start, game type, playoff/series context, teams, neutral-site flag and arena city/state. Supports rest and schedule congestion. Reliable venue coordinates are not yet present in this table, so travel distance/time-zone effects stay disabled until verified.
- `game_rotations`: 2,381,965 rows across historical seasons. Contains player stints and actual in/out times. It is postgame realized rotation data, not a pregame lineup feed; only earlier games may be used to estimate historical role/workload.
- `player_game_status`: 1,027,618 rows. Treat as postgame participation/status, never as the target game's pregame injury status.
- `rosters_daily`: 19,426 rows, but current coverage is only 2026-11-05 through 2026-12-11 (season 2027). Useful for recent/current checks, not a historical roster source for earlier seasons.
- Core team logs cover 16,013 regular-season games in the 2014-2027 audit window and 32,026 team rows. Duplicate team-game keys = 0; malformed home/away pairs = 0; bad opponent links = 0. Six OffRtg and six DefRtg range flags remain for inspection, not automatic deletion.

The structural audit passed. This does not yet certify feature leakage safety, injury timestamp timezone interpretation, roster completeness, or licensing/redistribution rights.

## Current state

- Discovery registry contains 15 potentially useful public projects: 7 full-game score projects and 8 player-scoring/context projects.
- 24 algorithmic/structural candidate families are listed for independent implementation.
- Read-only data audit passed; player, schedule, injury and rotation tables are confirmed present with the coverage above.
- No expanded score-model benchmark has been run. Next is a strict as-of feature audit and canonical feature-table build, then leakage tests, then candidate training.
