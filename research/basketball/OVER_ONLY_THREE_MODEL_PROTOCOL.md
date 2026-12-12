# NBA Over-Only Three-Model Test Protocol

Status: Frozen research protocol draft, pending odds-source validation
Date: 2026-12-12
Branch: research/nba-basketball-ai-foundation-20261212

## Objective

Compare three research candidates on full-game NBA total points (home + away) using Over-only selections. Odds are an external evaluation field only. No odds, implied probabilities, bookmaker lines, or postgame data may enter model features, projections, candidate selection, or thresholds.

## Candidate eligibility

- A: existing rolling-points score forecast.
- B: existing pace/efficiency score forecast.
- C: current Elo candidate is moneyline-only and cannot honestly be scored as a total-points model. A separate C-Total research extension must be specified and labeled as a new candidate; it must not be represented as the existing Elo model.
- All candidates must issue forecasts before each game's tip-off using only prior games. Same-day results remain unavailable until all games on that date have predictions.
- Compare only identical game IDs and dates across candidates.

## Over selection

A model must publish a numeric projected game total and a selected Over line before results are read. The line must be a valid predeclared half-point line. Do not choose or move the line after seeing the result.

For the initial diagnostic, report each model's forecast error and Over hit-rate across a fixed grid of totals (200.5 through 250.5 in 5-point increments). This grid is descriptive and does not claim that the model independently selected a betting line. A later selection test must freeze a line-selection rule on training data only, then apply it unchanged to temporal holdout.

## Odds matching

Only match a model's predeclared Over line to a genuine pregame bookmaker quote for the same game, market, period, side, and line. Preserve:
- source and bookmaker;
- quote timestamp and timezone;
- line and decimal odds;
- whether quote is opening, closing, or timestamped movement;
- game ID and scheduled tip-off;
- exact matching method and any missingness.

A closing quote is not automatically proof that it was available at the model's prediction timestamp. Keep timestamp-verified quotes separate from closing-only quotes. Never substitute a nearby line silently. Do not infer odds from scores or other lines.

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
