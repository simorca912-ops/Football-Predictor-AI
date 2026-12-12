# NBA Three-Candidate Walk-Forward Results

Run date: 2026-12-12
Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/48917551393
Status: Successful exploratory comparison; no candidate approved.

## Common dataset and controls

- Source rows: 32,026 team-game rows.
- Evaluation: 7,239 regular-season games from season-ending years 2021–2027.
- Same 7,239 eligible games for all three candidates.
- 669 early-season games excluded from the common comparison because at least one team had fewer than 3 prior games.
- Neutral-site games excluded.
- No odds, spreads, sportsbook totals, player props, injury features, or future results used.
- All games on the same date predicted before any result from that date updated model history or Elo.
- Team rolling histories reset at season boundaries.
- A/B use a 10-game rolling window and a prior-only home-court adjustment.
- Probability metrics use no fitted calibration layer. A/B use fixed logistic scale 12.5 points; C uses fixed Elo parameters.

## Candidates

- A — Rolling points baseline: last-10 points scored/allowed plus prior-only home-court adjustment.
- B — Pace and efficiency: last-10 pace, offensive rating and defensive rating plus the same prior-only home-court adjustment.
- C — Simple Elo moneyline: 1500 starting rating each season, +100 home-court Elo points, K=20, divisor=400. All games update Elo after same-day predictions. C predicts moneyline only, not points.

## Overall results

| Metric | A | B | C | Best observed |
|---|---:|---:|---:|---|
| Games | 7,239 | 7,239 | 7,239 | Same |
| Moneyline Brier (lower) | 0.228213 | 0.228265 | 0.227438 | C, tiny |
| Moneyline Log Loss (lower) | 0.648237 | 0.648356 | 0.645520 | C, tiny |
| ECE, 10 bins (lower) | 0.042985 | 0.044146 | 0.079485 | A |
| Home-win accuracy | 62.69% | 62.76% | 61.79% | B |
| Per-team score MAE | 9.444 | 9.439 | N/A | B, negligible vs A |
| Total-points MAE | 14.950 | 14.923 | N/A | B, negligible vs A |
| Margin MAE | 11.347 | 11.349 | N/A | A, negligible vs B |

## Paired bootstrap

2,000 paired game-level bootstrap repetitions, deterministic seed 20261212. All deltas are right candidate minus left candidate. Negative favors the right candidate.

| Comparison | Metric | Mean difference | 95% interval | Result |
|---|---|---:|---:|---|
| A vs B | Brier | +0.0000524 | [-0.0000876, +0.0001963] | Includes zero |
| A vs B | Log Loss | +0.0001191 | [-0.0001825, +0.0004262] | Includes zero |
| A vs B | Score MAE | -0.0050475 | [-0.0215816, +0.0125407] | Includes zero |
| A vs C | Brier | -0.0007749 | [-0.0035417, +0.0021436] | Includes zero |
| A vs C | Log Loss | -0.0027169 | [-0.0088440, +0.0034376] | Includes zero |
| B vs C | Brier | -0.0008273 | [-0.0036303, +0.0019082] | Includes zero |
| B vs C | Log Loss | -0.0028360 | [-0.0089951, +0.0034707] | Includes zero |

The intervals include zero in every comparison. No model has demonstrated a statistically persuasive improvement.

## Interpretation

- A is the strongest current reference for probability calibration: best overall ECE and marginally better Brier/Log Loss than B.
- B is nearly tied with A on win probabilities and has a negligible edge in score MAE and total-points MAE. The difference is not statistically persuasive.
- C shows slightly lower aggregate Brier and Log Loss, but it is poorly calibrated by ECE (0.079485 versus 0.042985 for A), has lower home-win accuracy, and is inconsistent across seasons. Its fixed home bonus may be too aggressive; do not tune it on this already-inspected evaluation set.
- No candidate wins consistently across seasons and metrics.

## Decision and next step

1. No winner is selected and no model is approved for production.
2. Retain A as the transparent reference baseline only.
3. Keep B as a score-forecast challenger and C as a moneyline-only challenger.
4. Do not adjust parameters using these 7,239 games. This historical set is now an exploratory comparison set.
5. Next, complete a data-source integrity/coverage and usage-terms audit, then freeze a forward-only shadow protocol using future 2026-27 games. Candidate parameters must remain fixed during that prospective test.
6. Keep all code and outputs in the research branch. No production files, app UI, Supabase tables, or football engine files were changed.

## Limitations

- Team-level regular-season test only; no playoffs, player props, injuries, or lineup effects.
- The data catalog is maintained by a third party and derives primarily from NBA Stats. It is a research candidate, not a production provider approval.
- Independent reconciliation of a sample of games and data reuse/redistribution terms must be checked before production use.
- ECE uses fixed 10 equal-width probability bins and should be read alongside Brier, Log Loss and sample sizes.
