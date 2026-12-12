# NBA Over-Only Three-Model Test Protocol

Status: Frozen research protocol draft, pending odds-source validation
Date: 2026-12-12
Branch: research/nba-basketball-ai-foundation-20261212

## Objective

Compare three research candidates on full-game NBA total points (home + away) using Over-only selections. Odds are an external evaluation field only. No odds, implied probabilities, bookmaker lines, or postgame data may enter model features, projections, candidate selection, or thresholds.

## Candidate eligibility

- A: existing rolling-points score forecast.
- B: existing pace/efficiency score forecast.
- C: current Elo candidate remains moneyline-only. C-Total is a separate research-only rolling recent-game-total baseline, not the existing Elo model. It is labeled separately and does not change Elo.
- All candidates must issue forecasts before each game's tip-off using only prior games. Same-day results remain unavailable until all games on that date have predictions.
- Compare only identical game IDs and dates across candidates.

## Over selection

A model must publish a numeric projected game total and a selected Over line before results are read. The line must be a valid predeclared half-point line. Do not choose or move the line after seeing the result.

For the odds-linked test, A/B/C-Total publish an expected full-game total without odds. After forecasts are frozen, compare that projection with the exact historical closing main total: a model supports Over only when its projected total is strictly greater than that line. Grade the Over at that same line and its paired Over price. This does not claim that the model selected an alternate line. Also retain forecast error and a fixed-grid diagnostic (200.5 through 250.5 in 5-point increments) as a separate score-only analysis.

## Odds matching

Only match a model-supported Over to the exact historical closing main total and its paired Over price for the same game, market, period and source. Preserve:
- source and bookmaker;
- quote timestamp and timezone;
- line and decimal odds;
- whether quote is opening, closing, or timestamped movement;
- game ID and scheduled tip-off;
- exact matching method and any missingness.

A closing quote is not automatically proof that it was available at the model's prediction timestamp. Keep timestamp-verified quotes separate from closing-only quotes. The current public catalog's betting_lines table has main opening/closing totals and Over prices only for recent seasons; historical alternate totals are not included in this view. Never substitute a nearby line silently. Do not infer odds from scores or other lines.

## Odds cohorts

Report separate cohorts:
- decimal odds < 1.30;
- 1.30 to < 1.50;
- 1.50 to < 1.80;
- 1.80+.

Also report all matched picks, sample size, Over hit rate, Wilson 95% interval, profit/loss at flat 1-unit stakes, ROI, and maximum losing run. No cohort is considered reliable with a small sample; show sample sizes and uncertainty.

## Leakage and fairness controls

- Predictions are generated without odds access.
- Same eligible games for all candidates.
- All games on a date predicted before any results from that date update histories.
- Train/validation/test are chronological. No threshold or line rule may be tuned on the final holdout.
- Preserve immutable pregame forecasts and actual scores separately.
- Report missing odds and unmatched lines; do not silently discard them from coverage accounting.
- No production integration, activation, paid data purchase, or changes to football/Poisson code.

## Important interpretation

Odds >= 1.30 is a user-defined screening cohort, not a guarantee or proof of safety. A high hit rate alone is insufficient; profitability after bookmaker margin, uncertainty, temporal stability, and sample size must also be checked.
