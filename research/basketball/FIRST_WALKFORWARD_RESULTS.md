# NBA Walk-Forward Benchmark — First Results

Run date: 2026-12-12
Workflow run: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/48917380036
Status: Successful exploratory benchmark; no candidate approved.

## Dataset and protocol

- Source: public third-party DuckDB catalog derived primarily from NBA Stats: https://basketball-data.billmill.org/nba/nba.duckdb
- Source rows read: 32,026 team-game rows.
- Evaluation: 7,239 regular-season games across season-ending years 2021–2027 (2020-21 through the partial 2026-27 season).
- Both candidates evaluated on exactly the same 7,239 games.
- 669 early-season games excluded because at least one team had fewer than three prior games.
- No malformed two-team pair, home/away mismatch, or invalid opponent mapping was observed in the selected rows.
- Neutral-site games excluded.
- No odds, spreads, totals, player props, injuries, or future game data used.
- Games on the same calendar date were all predicted before any result from that date was added to team history.
- Histories reset at each season boundary.
- Rolling window: 10 prior games. Minimum prior games per team: 3.
- Home-court adjustment: estimated from prior games in the same season only.
- Home-win probability mapping: fixed logistic scale of 12.5 points, identical for A and B.

## Frozen candidates

- A: rolling points baseline. Last-10 points scored/allowed, matchup average, prior-only home-court adjustment.
- B: pace and efficiency. Last-10 pace, offensive rating and defensive rating, matchup pace/efficiency, same prior-only home-court adjustment.

## Aggregate results

| Metric | Candidate A | Candidate B | Better observed |
|---|---:|---:|---|
| Games | 7,239 | 7,239 | Same |
| Home-win Brier (lower) | 0.228213 | 0.228265 | A, tiny |
| Home-win Log Loss (lower) | 0.648237 | 0.648356 | A, tiny |
| ECE, 10 bins (lower) | 0.042985 | 0.044146 | A |
| Home-win accuracy | 62.69% | 62.76% | B, tiny |
| Per-team score MAE (lower) | 9.444 | 9.439 | B, tiny |
| Total-points MAE (lower) | 14.950 | 14.923 | B, tiny |
| Margin MAE (lower) | 11.347 | 11.349 | A, tiny |

## Paired bootstrap uncertainty

2,000 paired game-level bootstrap repetitions, deterministic seed 20261212. Deltas are B minus A; negative favors B and positive favors A.

| Difference | Mean B − A | 95% interval | Interpretation |
|---|---:|---:|---|
| Brier | +0.0000524 | [-0.0000876, +0.0001963] | Includes zero |
| Log Loss | +0.0001191 | [-0.0001825, +0.0004262] | Includes zero |
| Score MAE | -0.0050475 | [-0.0215816, +0.0125407] | Includes zero |

All three paired intervals include zero. The observed differences are not statistically persuasive. Candidate A has slightly better overall probability metrics, while B has very slightly better score-error metrics. Neither candidate has demonstrated a reliable advantage.

## Season stability

Candidate A had lower Brier and Log Loss in five of the seven evaluated seasons; B was marginally better in two. The size of the differences was very small. Score MAE alternated by season and did not establish a clear winner. The 2026-27 season is partial (306 eligible games), so it is not treated as a full-season confirmation.

## Decision

1. Do not declare a winner.
2. Keep A as the simple reference baseline for subsequent experiments only; this is not production approval.
3. Keep B as a challenger because it produces marginally different score estimates, but do not promote it.
4. Do not tune either candidate against the full 2021–2027 evaluation set. This exploratory holdout has now been inspected.
5. Before further model selection, audit source freshness, game coverage, score integrity, duplicate IDs, and usage terms. Then define any next candidate and its parameters on earlier development seasons, with a fresh prospective holdout from future 2026-27 games.
6. Keep the research branch isolated. No production files, Supabase tables, app UI, or football engine files were changed.

## Limitations

- This is a team-level, regular-season-only experiment, not a full product validation.
- No historical pregame injury snapshots or player availability adjustments were included.
- The public data catalog is maintained by a third party. Its coverage and technical documentation are useful, but independent source reconciliation and terms-of-use review remain necessary before production or redistribution.
- The fixed 12.5-point logistic scale was held constant for fairness; probability calibration can be studied separately on development data only.
