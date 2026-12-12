# NBA clustered inference V1

This is a separate research-only postprocessor for the V2 walk-forward prediction CSV.

## Run

After the V2 artifact is downloaded and its prediction CSV is placed at
`research/basketball/results/nba_model_zoo_walkforward_predictions_v2.csv`:

```bash
python research/basketball/benchmark/evaluate_clustered_inference_v1.py --reps 2000
```

The script:
- restricts inference to the V2 `common_cohort`;
- pairs model errors on identical `season + game_id` rows;
- resamples whole `game_date` clusters, preserving same-slate dependence;
- reports paired MAE differences and 95% cluster-bootstrap intervals;
- applies Holm step-down correction across all model-pair and target comparisons
  (home points, away points, and total points).

Negative left-minus-right MAE means the left model has lower error. The script
is not a model trainer and never changes prediction files. It is not wired into
production or the active V2 workflow. Treat the report as inferential support,
not as a standalone promotion decision.

## Important limitation

This is a date-cluster bootstrap, not a season-block bootstrap. It preserves
within-date dependence but does not fully model longer temporal dependence
across adjacent dates. A later sensitivity analysis should compare date,
week-block, and season-level resampling, especially when the number of test
seasons is small.
