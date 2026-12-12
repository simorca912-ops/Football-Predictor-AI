# NBA Open-Source Model Discovery Registry

Status: discovery inventory; no candidate is approved or integrated into production.
Branch: research/nba-basketball-ai-foundation-20261212
Date: 2026-12-12

## Purpose

Expand the score-projection study beyond the original three research candidates. Discover public implementations and model families, then adapt eligible methods to the same timestamp-safe NBA dataset and feature contract. This is a research-only catalog. Public README claims are not benchmark evidence.

No odds, sportsbook totals, spreads, implied probabilities, market-derived features, or ROI are permitted in this project. Repositories whose workflow depends on market inputs must be stripped of those paths or excluded. No paid APIs or data purchases.

## Discovery snapshot

The initial public-source search identified 12 potentially useful repositories/projects. This is a reproducible discovery snapshot, not a claim that every NBA model on the internet has been found. Public repositories can be incomplete, unmaintained, or license-restricted. Before copying code, inspect each repository's license, dependencies, data provenance, and implementation.

### Direct full-game score candidates

| ID | Public project | Model family / useful contribution | Initial disposition |
|---|---|---|---|
| G01 | https://github.com/akhaliq0/NBA-Prediction-Model | Linear/Ridge/Lasso, Random Forest, XGBoost/LightGBM; team-score and player-stat regressions; rolling form, opponent context, rest, injury/lineup claims | High-priority architecture candidate; verify actual implementation, historical timestamps, coverage and license |
| G02 | https://github.com/aryanr22/nba-predictor | Four XGBoost game regressors for home points, away points, total and spread; rolling team features; lineup resolver and walk-forward harness | High-priority candidate; remove spread/market-adjacent outputs from study, audit fixed injury probabilities and leakage |
| G03 | https://github.com/allendrjs/NBA | Random Forest team-score regressors plus winner classifier; chronological evaluation and rest/form features | Candidate baseline; dataset acknowledged incomplete and injury/trade/lineup features absent |

### Player-level scoring models that may contribute to team projections

These do not qualify as full-game models by themselves. They may enter a separate player-to-team aggregation track only after expected minutes, roster coverage, availability, and pregame information are reconstructed fairly for every team.

| ID | Public project | Model family / useful contribution | Initial disposition |
|---|---|---|---|
| P01 | https://github.com/mattdspecht/NBA-Contextual-Modeling | LightGBM, XGBoost and ensemble; travel distance, rest, fatigue, matchup context; quantile intervals | High-priority feature/model-family reference; player points only, audit data timestamps |
| P02 | https://github.com/frequentone/nba-player-points-predictor | XGBoost, regularized player encoding, walk-forward, learned quantile intervals | High-priority player scoring candidate; single-season data limits generalization |
| P03 | https://github.com/EricXYang/nba-predictor | Linear regression and XGBoost player scoring with chronological holdout | Secondary player candidate; inspect reproducibility and data pipeline |
| P04 | https://github.com/JoshXPart/nba-points-predictor | Gradient-boosted player scoring with temporal features | Secondary candidate; narrow player/sample coverage |
| P05 | https://github.com/stanleychenusa/nba_pts_pred_model | Pooled linear regression, rolling player form, usage, opponent defense, home/away, approximate intervals | Useful interpretable baseline; player-level only |
| P06 | https://github.com/cbratkovics/nba-stat-predictor | LightGBM player-stat regression with chronological holdout | Useful independent LightGBM implementation; player-level only |
| P07 | https://github.com/aryanr22/nba-predictor | Player XGBoost models plus lineup/minute resolver | Player component of G02; do not count it as a separate independent repository |
| P08 | https://github.com/liamkinnally/nba-scoring-model | Gradient Boosting player scoring with rolling/team/rest/opponent features | Exclude until all odds-derived feature paths are removed and license/data provenance are verified |
| P09 | https://github.com/damionrashford/nba-predict | XGBoost + Ridge blend for margin, player-stat models and broad engineered features | Adapt only clean score-regression ideas; inspect every feature for odds leakage before use |


## Preliminary license and source-file screen for G01-G07

This is a first-pass repository screen, not a legal opinion or complete code audit:

| Candidate | License file check | Current reuse rule |
|---|---|---|
| G01 akhaliq0/NBA-Prediction-Model | MIT LICENSE located and read | Code may be adapted subject to retaining copyright/license notice; still inspect source and data terms |
| G02 aryanr22/nba-predictor | No LICENSE file found at repository root | Do not copy code; clean-room reimplementation only unless owner supplies permission/license |
| G03 allendrjs/NBA | No LICENSE file found at repository root | Do not copy code; clean-room reimplementation only unless owner supplies permission/license |
| G04 ian-ryu5/NBA-Points-Prediction-Model- | Root listing shows README, dataset and PDF; no LICENSE visible | Do not copy code or dataset; use README methodology only as a lead and reproduce independently |
| G05 latifatcii/NBA-Match-Result-and-Score-Prediction | MIT LICENSE located and read | Code may be adapted subject to retaining copyright/license notice; still inspect source and data terms |
| G06 KevinHeist/NBAPredictionModel | No LICENSE file found at repository root | Do not copy code; clean-room reimplementation only unless owner supplies permission/license |
| G07 Matija-Sreckovic/NBA-Prediction-Models-with-Random-Forest-XGBoost-and-Neural-Network | No LICENSE file found at repository root | Do not copy code; clean-room reimplementation only unless owner supplies permission/license |

No external source code or external dataset has been copied into this project. Candidate methods will be reimplemented against our own free NBA catalog unless a suitable license is confirmed.

### Additional model-family discovery

The following algorithm families should be implemented as clean, comparable candidates in our own feature pipeline, even if no single external repository is adopted:

1. Regularized linear regression: Ridge, ElasticNet.
2. Count/mean regression: Poisson GLM and Tweedie/compound models where their distributional assumptions fit points.
3. Random Forest and Extra Trees regressors.
4. Gradient Boosting and HistGradientBoosting.
5. XGBoost.
6. LightGBM.
7. CatBoost.
8. Generalized Additive Models / spline regression for smooth nonlinear effects.
9. Quantile regression (linear and tree-based) for predictive intervals.
10. Distributional/heteroscedastic regression for score uncertainty.
11. Multi-output regressors for home and away points, compared with independent team regressors.
12. Neural MLP and sequence models only as later candidates if data volume and temporal coverage justify them.
13. Simple pace × offensive-efficiency decomposition and hierarchical/shrinkage models as strong structural baselines.
14. Stacking/blending only after independent candidates are evaluated on identical out-of-sample predictions; meta-model training must itself be time-safe.

## Shared feature contract for every eligible model

Every candidate receives the same eligible pre-tipoff feature snapshot, with explicit missingness indicators:

- Team points for/against, rolling 5/10/20, season-to-date and opponent-adjusted form.
- Pace, possessions, offensive/defensive efficiency, shooting efficiency and turnover/rebound/free-throw context.
- Rest days, back-to-back, games in prior 4/6/7 days, road-trip state, travel distance and time-zone shift only when verifiable.
- Timestamped pregame injury status, expected availability, prior role, expected minutes and replacement depth.
- Top two offensive contributors per team using scoring, usage, minutes, TS/eFG, free-throw generation, assists/creation, and adequate-sample on/off or offensive impact.
- Joint absence scenarios and usage/minute redistribution without double-counting.
- Playoff/series/standings context only where objectively available before cutoff and only if ablation supports it.

No model may see postgame starters, actual minutes, final injury status, or same-game outcomes. Same-date games are frozen before any results from that date are added to history.

## Fair comparison design

- One immutable canonical feature table and one pregame cutoff policy.
- Identical eligible game IDs for every model in each paired comparison.
- Each model trains and tunes only on earlier dates. No random split.
- Candidate-specific hyperparameter tuning budget and search policy are documented and equalized.
- Train/validation/untouched temporal holdout; rolling-origin evaluation across seasons.
- Main outcomes: home points MAE/RMSE, away points MAE/RMSE, total points MAE/RMSE, signed bias, predictive-interval coverage and width, and probability calibration for predeclared score ranges.
- Secondary diagnostics: margin and winner accuracy. They do not choose the winner.
- Paired game-level bootstrap confidence intervals and per-season stability.
- Ablations: no player data, top scorer, top two scorers, full rotation; rest/fatigue; travel; contextual features.
- Compare every candidate to season-average, last-10, pace-efficiency, and current A/B/C baselines.
- If a candidate cannot use a feature because of source limitations, report both the common-feature cohort and its available-feature cohort. Do not silently grant it extra test games or information.
- No activation, merge, or production integration based only on one aggregate metric.

## Intake gates before any candidate is run

1. Verify repository license and whether code/data may be reused.
2. Inspect source code, not README claims alone.
3. Remove odds and market-related dependencies and prove by code search that none enter features, tuning, ranking, or reports.
4. Confirm data is freely obtainable and historically timestamped where required.
5. Port only the model architecture into our canonical feature interface; do not import an opaque trained artifact as evidence.
6. Run leakage tests and deterministic unit tests.
7. Register candidate/version/config before evaluation.
8. Run the same walk-forward folds and paired game cohort as every other candidate.


## Second discovery pass: additional full-game score projects

A second GitHub search and README inspection surfaced four more potentially relevant full-game score projects. These are newly discovered candidates, not yet admitted engines. Their source files, licenses, target definitions, and historical leakage controls must be audited before reuse.

| ID | Public project | Observed approach from README | Initial disposition |
|---|---|---|---|
| G04 | https://github.com/ian-ryu5/NBA-Points-Prediction-Model- | Gradient Boosting; separate home/away points; rolling 5/10 team features; Gaussian score uncertainty; chronological holdout | Very high-priority candidate because it directly targets team scores and uncertainty; independently verify rolling feature construction and data timestamps |
| G05 | https://github.com/latifatcii/NBA-Match-Result-and-Score-Prediction | 11 models for quarter scores, halftime/final scores and match-result probabilities; scikit-learn and XGBoost | High-priority source inspection; isolate full-game and quarter-score regression heads; ignore winner classification for ranking |
| G06 | https://github.com/KevinHeist/NBAPredictionModel | Deep neural network, linear regression and random forest; schedule construction and prior team statistics | Candidate architecture reference; inspect temporal joins, scrape dates, and actual target outputs |
| G07 | https://github.com/Matija-Sreckovic/NBA-Prediction-Models-with-Random-Forest-XGBoost-and-Neural-Network | Random Forest, XGBoost and neural network; team Elo, ORtg/DRtg, player ratings and season features | Useful multi-family comparison; reported headline accuracy is winner classification and uses non-walk-forward/random CV in parts, so rebuild score targets and strict chronological folds |

Additional repositories deliberately not admitted as reusable code at this stage:
- https://github.com/RohanPankaj/NBA-Prediction: README explicitly claims ownership of project contents and directs readers to its own license. Treat as reference-only unless its license clearly permits the intended reuse.
- https://github.com/1ByteAtATime/NBA_Prediction_Beating_the_Over_Under_Total: excluded because its stated purpose is betting-line/Over-Under prediction, which conflicts with the no-odds rule.
- https://github.com/abudnick8/prop-edge: excluded from this project because it is a prop/market-oriented system, not a clean score-only candidate.

## Updated discovery count

- 15 unique potentially useful public projects across the two discovery passes (subject to duplicate reconciliation and source/license screening).
- 7 direct full-game score projects (G01-G07).
- 8 unique player-scoring/contextual supporting repositories, plus player modules already included in G02.
- 14 model families/structural baselines for clean in-house implementations.

The count is intentionally an intake count, not the number of independent models that will ultimately compete. Several repositories may contain similar algorithms or fail licensing, leakage, data-availability, or reproducibility checks. A repository can contribute a method without its original code being copied.

## Initial count

- 15 unique potentially useful public projects across two discovery passes (subject to duplicate reconciliation).
- 7 direct full-game score projects (G01-G07).
- 8 unique player-scoring / contextual supporting repositories, plus player modules already included in G02.
- 14 model families or structural baselines proposed for our own controlled implementation.

These counts are discovery counts, not the final number of independent engines. After source, license, data, and leakage audits, some will be rejected, some will be references only, and some model families may be combined into separate independently trained candidates.
