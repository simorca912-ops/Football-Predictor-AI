# NBA Benchmark V2: Resumable Walk-Forward Evaluation

Status: research design, isolated branch. No production changes.

## Why V2 is required

The first model-zoo runner writes its prediction CSV and metrics JSON only after every candidate has completed. A timeout or runner interruption can therefore discard all completed model-season work. The first run also reports total-point interval coverage only, does not report interval width, and does not calculate paired model-vs-model uncertainty. The MLP currently uses scikit-learn's random internal early-stopping split, which is not aligned with the chronological evaluation protocol.

## Immutable experiment rules

- Keep the NBA study independent from the football application and all production code.
- No odds, market lines, implied probabilities, or sportsbook-derived features in features, tuning, ranking, or evaluation.
- Same frozen feature matrix, target rows, chronological folds, and paired game cohort for every candidate.
- Every feature for a target game must be available at the declared pregame cutoff. Never use target-game minutes, rotations, player status, or outcomes as features.
- Expanding walk-forward: train on seasons strictly earlier than the test season.
- Keep 2027 partial-season results separate from completed-season summaries.
- Persist pregame predictions as immutable rows keyed by model, season, game_id, and target.
- Research only. No activation or production integration.

## V2 execution design

1. Build and independently audit the feature dataset once; record its SHA-256, row count, date range, feature list, and source audit manifest.
2. Train one candidate and one test season at a time.
3. Immediately write each completed model-season prediction fold to a checkpoint file. Write via temporary file + atomic rename; include model ID, season, dataset hash, feature-contract version, code commit, and run ID in a manifest.
4. On restart, validate every checkpoint against the manifest and schema before skipping it. Never silently reuse a checkpoint from a different dataset, code revision, or feature contract.
5. Save failures per model-season without discarding successful folds. A failed model is excluded from the common paired cohort but its failure reason remains in the report.
6. Build the final comparison only from the exact intersection of game IDs predicted by every included model.
7. Save final CSV/JSON and a compact HTML/Markdown report after every stage.

## Required metrics

For home points, away points, and total points:
- MAE, RMSE, mean bias (prediction minus actual), and R-squared.
- Per-season metrics, with 2027 explicitly marked partial.
- 90% predictive interval coverage AND mean/median interval width, separately for home, away, and total.
- Number of games used for each interval calculation.

Paired comparisons:
- For every model pair on the same games, bootstrap the paired difference in MAE for home, away, and total.
- Report observed difference, 95% bootstrap interval, and probability the difference is below zero.
- Resample games, not individual home/away labels, to preserve within-game dependence.
- Do not claim a winner if the interval spans zero or the effect is practically negligible.

## V2 model improvements

- Replace MLP random early-stopping validation with a time-ordered validation split inside each training fold, or disable early stopping in the screening pass. Validation must never use the test season.
- Add a pace × efficiency structural candidate using only prior-game rolling pace and offensive/defensive efficiency.
- Add a distributional/quantile candidate for home and away points; evaluate calibration and sharpness of prediction intervals.
- Add a player-availability impact candidate using only archived pregame injury snapshots and rolling pregame role proxies. Missing injury reports remain unknown, never Available.
- Test a chronological out-of-fold ensemble only after base-model folds are available. Meta-model training must use prior-season out-of-fold predictions, never in-sample fitted predictions.

## Fairness and stopping

- Keep the initial 16 candidates and their frozen first-pass hyperparameters as the reference screen.
- Any tuning round receives the same predeclared search budget per candidate and uses only chronological validation within the training window.
- Use a final untouched temporal holdout for any shortlisted model.
- Report effect sizes and uncertainty, not just rank order. Multiple comparisons must be accounted for (e.g. Holm adjustment) before declaring superiority.
- Do not merge or activate any candidate based on this screening report alone.

## Current run dependency

The first run (Actions run 48924810993, attempt 2) is still being monitored on the original research branch. This V2 branch is deliberately separate so its commits cannot cancel that run through the original branch's concurrency group.
