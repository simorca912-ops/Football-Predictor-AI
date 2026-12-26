# Top-5 Exact-Score Engine: Research Upgrade Roadmap

Status: research-only. This document does not authorize production activation, UI changes, paid data subscriptions, or changes to the original Poisson engine.

## Objective

Improve the probability distribution over exact scorelines and the ranking of the five most probable scorelines. Do not optimize only the single most likely score. Do not force high scores or low scores. The model must be able to rank scorelines such as 0-0, 1-0, 2-1, 3-0, 4-4, 5-2 and higher whenever their estimated probability supports them.

## Non-negotiable controls

- Keep the original production Poisson implementation and its outputs unchanged.
- Keep all challenger code, datasets, reports and flags separate from production.
- Do not use bookmaker odds, implied probabilities, closing lines, or market consensus as model inputs, targets, priors, ranking features, tuning objectives or calibration features.
- Every feature must be timestamped and available at least six hours before kickoff for the primary evaluation.
- Never use final match statistics, lineups announced after the cutoff, post-match xG, or results from the target match.
- Preserve fixture identity, source provenance, raw payload hash, retrieval timestamp, event timestamp, and missingness.
- No automatic promotion. A challenger must beat the frozen baseline on held-out data and across multiple chronological folds, with uncertainty reported.
- Abstain from issuing a confident Top 5 when data quality or calibration is inadequate.

## Data acquisition plan

Build a research-only historical archive independent of the 933-match exploratory cohort. Start with free sources and cache immutable raw responses.

1. ESPN: fixtures, final scores, competition IDs, team IDs and available match history. Audit coverage by competition and season before use. Do not edit protected production fetch code.
2. football-data.co.uk: historical results and selected match statistics for covered European leagues. Explicitly exclude all odds columns from feature tables and model code.
3. StatsBomb Open Data: event and lineup detail for its selected competitions, with required source attribution and license checks. Use for feature research and cross-checks, not as a claim of global coverage.
4. Understat: shot-level xG for its supported top European leagues only. Treat xG coverage as league-specific and never silently impute it into uncovered competitions.
5. Club Elo: historical team-strength ratings as an optional feature and benchmark. Verify rating timestamp is strictly pre-match.
6. FBref: basic historical results and squad statistics only where currently available. Do not assume advanced xG tables are available.
7. Optional paid providers are discovery-only until the user separately approves cost, terms, coverage, and data retention. Never sign up or purchase automatically.

Create a coverage matrix by league-season-source with counts for fixtures, scores, team IDs, shots, xG, lineups, player ratings, and pre-match availability. Do not combine sources until team and fixture identity mappings are validated.

## Feature families to investigate

All features are computed as-of the six-hour cutoff and include explicit missingness indicators.

### Team and league strength
- Dynamic attack and defence ratings with home/away effects.
- League-specific scoring environment and home advantage.
- Elo or pi-rating difference, rating uncertainty, and rating trend.
- Opponent-adjusted recent performance rather than raw last-five form alone.
- Recency-weighted windows (5, 10, 20, 40 matches) plus season-to-date estimates.
- Promotion/relegation and cross-league strength uncertainty.

### Goal-generation and chance quality
- Goals for/against and xG/xGA where reliable pre-match history exists.
- Shots, shots on target, big chances, shot quality, and conversion residuals where coverage supports them.
- Separate attacking creation from finishing and defensive prevention from goalkeeper/save effects.
- Shrink noisy team rates toward league priors, with stronger shrinkage for small samples.
- Do not use post-match xG from the target fixture.

### Match-state tendency and tactical openness
- Team-specific pace/openness proxies based on prior match totals, both-teams-scoring rates, shot volume and chance quality.
- Distinguish open games from one-sided blowouts: total-goal environment and score imbalance are separate latent dimensions.
- Estimate closed/balanced/open as a probabilistic latent profile, not a hard label from a single expected-total threshold.
- Model game-state feedback carefully: leading teams may reduce risk, trailing teams may increase it. Only fit this from historical event sequences and validate out of sample.

### Squad and context
- Confirmed starting XI only if it is known before the chosen forecast timestamp; otherwise use expected availability with uncertainty.
- Player-level attacking/defensive ratings and minutes-weighted expected contribution, with transfer and sample-size safeguards.
- Confirmed absences only; uncertain injury rumours must not be converted into hard numerical penalties.
- Rest days, congestion, travel, neutral venue, competition stage and second-leg context when reliably available.
- Weather/referee features only if coverage is reliable and incremental value is demonstrated.

## Candidate score-distribution models

Keep each candidate independently implemented and compare on the same frozen fixtures:

1. Independent Poisson: benchmark only.
2. Dixon-Coles: low-score dependence correction.
3. Bivariate Poisson: shared scoring component.
4. Poisson marginals + copula families: Gaussian, Clayton, Frank and Gumbel; choose dependence using training data only.
5. Bivariate Weibull count process + copula: research candidate motivated by published football score modelling.
6. Negative Binomial marginals: test over-dispersion.
7. Zero-inflated / hurdle variants: only if diagnostics show excess zero scoring beyond ordinary count models.
8. Dynamic state-space team strengths: allow attack/defence to evolve over time.
9. Player-rating based attack/defence strengths: incorporate expected XI quality where data coverage permits.
10. Gradient-boosted residual model (CatBoost/LightGBM/XGBoost) on top of a statistical score distribution. It may adjust parameters or residual structure, but must preserve a normalized joint score distribution.
11. Neural / KNN challengers only after a large, clean historical dataset exists. Complexity is not evidence of superiority.
12. Ensemble / stacking only with out-of-fold predictions from training periods; never stack on the final holdout.

## Score-grid and probability requirements

- Generate the score matrix adaptively until omitted tail probability is below a documented tolerance; do not use a fixed 0-0 to 5-5 grid.
- Check normalization, non-negative probabilities, and marginal consistency on every fixture.
- Rank all scorelines by joint probability and return the five highest.
- Retain the probability of every ranked scoreline and the cumulative mass of the Top 5.
- Report uncertainty and calibration. Do not label a scoreline "safe" or imply certainty.
- Verify that derived 1X2, totals and BTTS probabilities agree with the same joint score matrix.

## Evaluation protocol

- Use chronological walk-forward folds across multiple seasons and leagues.
- Keep a final untouched holdout, separated by kickoff date; open it once after all tuning is frozen.
- Enforce the six-hour feature cutoff and same-kickoff batch isolation.
- Compare on exactly the same fixtures for all models.
- Primary metrics: exact-score negative log likelihood, ranked Top-1/Top-3/Top-5 hit rate, and proper scoring rules for the full joint distribution.
- Secondary diagnostics: calibration by predicted-probability bins, Top-5 cumulative mass calibration, marginal goal calibration, 1X2/total-goal calibration, and performance by league/profile/season/data-coverage tier.
- Use paired bootstrap confidence intervals by match (and sensitivity checks clustered by matchweek/league).
- Report sample size, missing-data rate, tail mass, confidence intervals and all exclusions.
- Do not promote on Top-5 hit rate alone. Require improvement in proper scoring rules and no material deterioration in calibration or important subgroups.
- Run ablations to show whether each feature family adds value. Reject features that help only one league or one short time window unless explicitly scoped.

## Immediate implementation sequence

1. Build a data inventory and source-coverage report before fitting another model.
2. Expand historical team match histories beyond the 933 frozen exploratory fixtures.
3. Create immutable pre-match feature snapshots with six-hour cutoffs and source lineage.
4. Add diagnostics for score-distribution tails, dependence, over-dispersion, low-score residuals and open/closed profiles.
5. Implement the copula and bivariate Weibull challengers as separate research modules.
6. Run chronological multi-fold comparisons against the frozen Poisson benchmark.
7. Publish a reproducible report. Keep every candidate in shadow research until it passes all gates.

## Current known result

The 933-fixture adaptive open/balanced/closed experiment selected alpha=0 on its training split and therefore matched the baseline exactly on validation. This is a neutral/negative result, not evidence of improvement. Its team-history archive is too narrow to support a serious conclusion about richer form features. The next experiment must first expand the historical data.
