#!/usr/bin/env python3
"""Date-cluster paired inference for the NBA V2 walk-forward model zoo."""
from __future__ import annotations

import itertools
import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
PREDICTIONS = ROOT / "nba_pace_efficiency_predictions.csv"
METRICS = ROOT / "nba_pace_efficiency_metrics.json"
OUT = ROOT / "nba_pace_efficiency_clustered_inference.json"
SEED = 20261212
BOOTSTRAP_REPS = 5000
PRIMARY_SEASONS = list(range(2018, 2027))
PARTIAL_SEASON = 2027


def holm_adjust(p_values):
    p = np.asarray(p_values, dtype=float)
    order = np.argsort(p)
    adjusted = np.empty(len(p), dtype=float)
    running = 0.0
    for rank, idx in enumerate(order):
        value = min(1.0, (len(p) - rank) * p[idx])
        running = max(running, value)
        adjusted[idx] = running
    return adjusted.tolist()


def point_metrics(frame):
    out = {}
    for model, part in frame.groupby("model"):
        out[model] = {
            "games": int(len(part)),
            "home_mae": float(np.mean(np.abs(part.actual_home_points - part.pred_home_points))),
            "away_mae": float(np.mean(np.abs(part.actual_away_points - part.pred_away_points))),
            "total_mae": float(np.mean(np.abs(part.actual_total_points - part.pred_total_points))),
            "home_bias_pred_minus_actual": float(np.mean(part.pred_home_points - part.actual_home_points)),
            "away_bias_pred_minus_actual": float(np.mean(part.pred_away_points - part.actual_away_points)),
            "total_bias_pred_minus_actual": float(np.mean(part.pred_total_points - part.actual_total_points)),
        }
    return out


def clustered_pair(frame, left, right, metric, date_order, sample_idx, date_counts):
    actual_col, pred_col = {
        "total": ("actual_total_points", "pred_total_points"),
        "home": ("actual_home_points", "pred_home_points"),
        "away": ("actual_away_points", "pred_away_points"),
    }[metric]
    pair = frame[frame.model.isin([left, right])].pivot(
        index=["game_date", "game_id"], columns="model", values=[actual_col, pred_col]
    )
    if pair.isna().any().any() or len(pair) != frame[frame.model == left].shape[0]:
        raise RuntimeError(f"Pair cohort mismatch: {left} vs {right}")
    left_error = np.abs(pair[(actual_col, left)].to_numpy(dtype=float) - pair[(pred_col, left)].to_numpy(dtype=float))
    right_error = np.abs(pair[(actual_col, right)].to_numpy(dtype=float) - pair[(pred_col, right)].to_numpy(dtype=float))
    diff = pd.DataFrame({
        "game_date": pair.index.get_level_values("game_date").astype(str),
        "difference": left_error - right_error,
    })
    observed = float(diff.difference.mean())
    cluster_sums = diff.groupby("game_date").difference.sum().reindex(date_order, fill_value=0.0).to_numpy(dtype=float)
    boot_denominator = date_counts[sample_idx].sum(axis=1)
    boot = cluster_sums[sample_idx].sum(axis=1) / boot_denominator
    low, high = np.quantile(boot, [0.025, 0.975])
    centered = boot - observed
    extreme = int(np.sum(np.abs(centered) >= abs(observed)))
    p_value = (extreme + 1) / (len(boot) + 1)
    return {
        "left_minus_right_mae": observed,
        "ci95_date_cluster": [float(low), float(high)],
        "bootstrap_test_p_raw": float(p_value),
        "games": int(len(diff)),
    }


def main():
    if not PREDICTIONS.exists() or not METRICS.exists():
        raise FileNotFoundError("Pace-efficiency prediction CSV and metrics JSON must exist.")
    pred = pd.read_csv(PREDICTIONS)
    meta = json.loads(METRICS.read_text(encoding="utf-8"))
    required = {
        "model", "season", "game_id", "game_date", "common_cohort",
        "actual_home_points", "actual_away_points", "actual_total_points",
        "pred_home_points", "pred_away_points", "pred_total_points",
    }
    missing = sorted(required - set(pred.columns))
    if missing:
        raise RuntimeError(f"Missing prediction columns: {missing}")
    pred = pred[pred.common_cohort.astype(bool)].copy()
    pred["game_date"] = pd.to_datetime(pred.game_date, utc=True).dt.strftime("%Y-%m-%d")
    if pred.duplicated(["model", "season", "game_id"]).any():
        raise RuntimeError("Duplicate model/game prediction rows.")
    models = sorted(pred.model.unique().tolist())
    if len(models) < 2:
        raise RuntimeError("At least two successful models are required.")

    primary = pred[pred.season.isin(PRIMARY_SEASONS)].copy()
    counts = primary.groupby(["season", "game_id"]).model.nunique()
    common_keys = counts[counts == len(models)].index
    primary = primary.set_index(["season", "game_id"]).loc[
        lambda x: x.index.isin(common_keys)
    ].reset_index()
    if primary.empty:
        raise RuntimeError("No all-model common cohort for 2018-2026.")
    per_model_counts = primary.groupby("model").size()
    if per_model_counts.nunique() != 1:
        raise RuntimeError("Model game counts differ after common-cohort filtering.")

    date_order = sorted(primary.game_date.unique().tolist())
    date_counts = (
        primary[primary.model == models[0]].groupby("game_date").size()
        .reindex(date_order, fill_value=0).to_numpy(dtype=int)
    )
    rng = np.random.default_rng(SEED)
    sample_idx = rng.integers(0, len(date_order), size=(BOOTSTRAP_REPS, len(date_order)))

    comparisons = {}
    for metric in ("total", "home", "away"):
        rows = []
        for left, right in itertools.combinations(models, 2):
            result = clustered_pair(primary, left, right, metric, date_order, sample_idx, date_counts)
            result.update({"left_model": left, "right_model": right})
            rows.append(result)
        adjusted = holm_adjust([row["bootstrap_test_p_raw"] for row in rows])
        for row, p_adj in zip(rows, adjusted):
            row["holm_adjusted_p"] = float(p_adj)
        comparisons[metric] = rows

    partial = pred[pred.season == PARTIAL_SEASON].copy()
    per_season = {}
    for season in PRIMARY_SEASONS + [PARTIAL_SEASON]:
        season_frame = pred[pred.season == season]
        if not season_frame.empty:
            per_season[str(season)] = point_metrics(season_frame)

    result = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "research_only_date_cluster_inference",
        "dataset_sha256": meta.get("dataset_sha256"),
        "code_commit": meta.get("code_commit"),
        "data_rows": meta.get("data_rows"),
        "models": models,
        "primary_period": "2018-2026 complete seasons",
        "primary_games_per_model": int(per_model_counts.iloc[0]),
        "primary_unique_game_dates": int(len(date_order)),
        "bootstrap_method": "paired game-date cluster bootstrap; all games on a sampled date travel together",
        "bootstrap_replicates": BOOTSTRAP_REPS,
        "primary_metrics": point_metrics(primary),
        "pairwise_comparisons": comparisons,
        "per_season_metrics": per_season,
        "partial_2027_games_per_model": {
            model: int(len(partial[partial.model == model])) for model in models
        },
        "limitations": [
            "Inference is conditional on the already generated walk-forward predictions.",
            "Holm adjustment is applied separately to total, home, and away pairwise comparison families.",
            "2027 is partial and excluded from primary inference.",
            "No model is selected or activated by this report.",
        ],
    }
    OUT.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": result["status"],
        "primary_games_per_model": result["primary_games_per_model"],
        "primary_unique_game_dates": result["primary_unique_game_dates"],
        "bootstrap_replicates": BOOTSTRAP_REPS,
        "models": len(models),
        "pairwise_comparisons_per_metric": len(comparisons["total"]),
        "output": str(OUT),
    }, indent=2))


if __name__ == "__main__":
    main()
