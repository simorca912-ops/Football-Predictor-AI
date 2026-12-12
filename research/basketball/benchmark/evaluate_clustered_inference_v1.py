#!/usr/bin/env python3
"""Date-clustered paired inference for NBA walk-forward model predictions.

Research-only postprocessor. It does not retrain models or alter predictions.
Default inference resamples whole game dates, preserving same-day dependence.
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
DEFAULT_INPUT = ROOT / "nba_model_zoo_walkforward_predictions_v2.csv"
DEFAULT_OUTPUT = ROOT / "nba_clustered_inference_v1.json"
SEED = 20261212
TARGETS = {
    "home_points": ("actual_home_points", "pred_home_points"),
    "away_points": ("actual_away_points", "pred_away_points"),
    "total_points": ("actual_total_points", "pred_total_points"),
}


def holm_adjust(p_values: list[float]) -> list[float]:
    """Holm step-down adjusted p-values, returned in original order."""
    p = np.asarray(p_values, dtype=float)
    n = len(p)
    order = np.argsort(p)
    adjusted_sorted = np.empty(n, dtype=float)
    running = 0.0
    for rank, idx in enumerate(order):
        candidate = min(1.0, (n - rank) * p[idx])
        running = max(running, candidate)
        adjusted_sorted[rank] = running
    adjusted = np.empty(n, dtype=float)
    adjusted[order] = adjusted_sorted
    return adjusted.tolist()


def clustered_paired_stats(
    left: pd.DataFrame,
    right: pd.DataFrame,
    actual_col: str,
    pred_col: str,
    reps: int,
    rng: np.random.Generator,
) -> dict:
    keys = ["season", "game_id"]
    l = left[keys + ["game_date", actual_col, pred_col]].rename(
        columns={actual_col: "actual_l", pred_col: "pred_l", "game_date": "date_l"}
    )
    r = right[keys + ["game_date", actual_col, pred_col]].rename(
        columns={actual_col: "actual_r", pred_col: "pred_r", "game_date": "date_r"}
    )
    paired = l.merge(r, on=keys, how="inner", validate="one_to_one")
    if paired.empty:
        raise ValueError("No paired games for model comparison.")
    if not np.allclose(paired.actual_l, paired.actual_r, equal_nan=False):
        raise ValueError("Actual labels differ between models on paired games.")
    if not paired.date_l.astype(str).equals(paired.date_r.astype(str)):
        raise ValueError("Game dates differ between paired model rows.")

    paired["date"] = paired.date_l.astype(str)
    paired["loss_difference"] = (
        np.abs(paired.pred_l.to_numpy(dtype=float) - paired.actual_l.to_numpy(dtype=float))
        - np.abs(paired.pred_r.to_numpy(dtype=float) - paired.actual_r.to_numpy(dtype=float))
    )
    # Negative means the left model has lower MAE (better).
    grouped = paired.groupby("date", sort=True).loss_difference.agg(["sum", "count"])
    sums = grouped["sum"].to_numpy(dtype=float)
    counts = grouped["count"].to_numpy(dtype=float)
    n_dates = len(grouped)
    observed = float(sums.sum() / counts.sum())

    # Resample whole dates, not individual games. All games from a sampled
    # date travel together, retaining same-slate dependence.
    boot = np.empty(reps, dtype=float)
    batch = 100
    for start in range(0, reps, batch):
        size = min(batch, reps - start)
        sampled = rng.integers(0, n_dates, size=(size, n_dates))
        boot_sums = sums[sampled].sum(axis=1)
        boot_counts = counts[sampled].sum(axis=1)
        boot[start:start + size] = boot_sums / boot_counts

    centered = boot - observed
    p_value = float(np.mean(np.abs(centered) >= abs(observed)))
    return {
        "games": int(len(paired)),
        "game_dates": int(n_dates),
        "mae_difference_left_minus_right": observed,
        "cluster_bootstrap_ci95": [
            float(np.quantile(boot, 0.025)),
            float(np.quantile(boot, 0.975)),
        ],
        "probability_left_lower_mae": float(np.mean(boot < 0)),
        "two_sided_cluster_bootstrap_p": p_value,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--reps", type=int, default=2000)
    parser.add_argument("--seed", type=int, default=SEED)
    args = parser.parse_args()
    if args.reps < 1000:
        raise ValueError("Use at least 1,000 repetitions for this research report.")
    if not args.input.exists():
        raise FileNotFoundError(args.input)

    pred = pd.read_csv(args.input)
    required = {
        "model", "season", "game_id", "game_date", "common_cohort",
        *[c for pair in TARGETS.values() for c in pair],
    }
    missing = sorted(required - set(pred.columns))
    if missing:
        raise ValueError(f"Prediction file missing columns: {missing}")
    common_flag = pred["common_cohort"].astype(str).str.lower().isin({"true", "1", "yes"})
    pred = pred.loc[common_flag].copy()
    pred["season"] = pred["season"].astype(int)
    if pred.duplicated(["model", "season", "game_id"]).any():
        raise ValueError("Duplicate model/game rows in prediction file.")

    models = sorted(pred.model.astype(str).unique())
    if len(models) < 2:
        raise ValueError("At least two successful models are required.")
    frames = {m: pred[pred.model.astype(str) == m].copy() for m in models}
    rng = np.random.default_rng(args.seed)
    comparisons = []

    for i, left_id in enumerate(models):
        for right_id in models[i + 1:]:
            left, right = frames[left_id], frames[right_id]
            for target_name, (actual_col, pred_col) in TARGETS.items():
                stats = clustered_paired_stats(
                    left, right, actual_col, pred_col, args.reps, rng
                )
                comparisons.append({
                    "left_model": left_id,
                    "right_model": right_id,
                    "target": target_name,
                    **stats,
                })

    adjusted = holm_adjust([x["two_sided_cluster_bootstrap_p"] for x in comparisons])
    for item, p_adj in zip(comparisons, adjusted):
        item["holm_adjusted_p"] = p_adj
        item["significant_at_0_05_after_holm"] = bool(p_adj < 0.05)

    result = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "research_only_clustered_paired_inference",
        "input": str(args.input),
        "bootstrap_repetitions": args.reps,
        "seed": args.seed,
        "resampling_unit": "whole game_date clusters; all games on sampled dates remain together",
        "primary_metric": "MAE difference; negative left-minus-right favours left model",
        "multiple_testing": "Holm step-down correction across all model-pair and target comparisons",
        "common_cohort_games_by_model": {
            model: int(len(frames[model])) for model in models
        },
        "models": models,
        "comparison_count": len(comparisons),
        "comparisons": comparisons,
        "interpretation_guardrail": (
            "A model is not a production winner from this report alone. "
            "Require stable season-level performance, useful interval coverage, "
            "independent holdout confirmation, and review of data quality."
        ),
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": result["status"],
        "models": len(models),
        "comparisons": len(comparisons),
        "bootstrap_repetitions": args.reps,
        "output": str(args.output),
    }, indent=2))


if __name__ == "__main__":
    main()
