#!/usr/bin/env python3
"""Evaluate genuinely narrow (10-point total) NBA prediction ranges.

All corrections, model selection, and disagreement thresholds for a season are
estimated only from earlier out-of-sample seasons. Every game remains in the
all-games evaluation; selective subsets are reported separately.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
PREDICTIONS = ROOT / "nba_pace_efficiency_predictions.csv"
OUT_JSON = ROOT / "nba_narrow_10_point_range_metrics.json"
OUT_CSV = ROOT / "nba_narrow_10_point_range_predictions.csv"
SEASONS = list(range(2018, 2027))
WIDTH = 10.0
HALF = WIDTH / 2


def hit_rate(actual: np.ndarray, center: np.ndarray) -> float:
    return float(np.mean(np.abs(actual - center) <= HALF))


def summarize(actual: np.ndarray, center: np.ndarray) -> dict:
    error = actual - center
    return {
        "games": int(len(error)),
        "mae_points": float(np.mean(np.abs(error))),
        "bias_actual_minus_pred": float(np.mean(error)),
        "within_10_point_range_pct": 100 * float(np.mean(np.abs(error) <= HALF)),
        "within_8_points_pct": 100 * float(np.mean(np.abs(error) <= 4)),
        "within_12_points_pct": 100 * float(np.mean(np.abs(error) <= 6)),
        "outside_10_point_range_pct": 100 * float(np.mean(np.abs(error) > HALF)),
        "p90_absolute_error_points": float(np.quantile(np.abs(error), .90)),
    }


def main():
    if not PREDICTIONS.exists():
        raise FileNotFoundError(PREDICTIONS)
    raw = pd.read_csv(PREDICTIONS)
    required = {
        "model", "season", "game_id", "game_date", "actual_total_points",
        "pred_total_points", "common_cohort",
    }
    missing = sorted(required - set(raw.columns))
    if missing:
        raise RuntimeError(f"Missing columns: {missing}")
    raw = raw[raw.common_cohort.astype(bool) & raw.season.isin(SEASONS)].copy()
    raw["game_date"] = pd.to_datetime(raw.game_date, utc=True).dt.strftime("%Y-%m-%d")
    if raw.duplicated(["model", "season", "game_id"]).any():
        raise RuntimeError("Duplicate model/game rows.")
    wide = raw.pivot(index=["season", "game_id", "game_date"], columns="model", values="pred_total_points")
    actual = raw.drop_duplicates(["season", "game_id"]).set_index(["season", "game_id", "game_date"])["actual_total_points"]
    wide = wide.dropna()
    actual = actual.reindex(wide.index)
    models = sorted(wide.columns.tolist())
    if len(models) < 2 or actual.isna().any():
        raise RuntimeError("Incomplete all-model common cohort.")
    seasons = wide.index.get_level_values("season").to_numpy()
    dates = wide.index.get_level_values("game_date").to_numpy()
    y = actual.to_numpy(dtype=float)
    matrix = wide.to_numpy(dtype=float)
    disagreement = np.std(matrix, axis=1)
    ensemble = np.median(matrix, axis=1)

    rows = []
    for i, idx in enumerate(wide.index):
        rows.append({
            "season": int(idx[0]), "game_id": int(idx[1]), "game_date": idx[2],
            "actual_total_points": float(y[i]),
            "ensemble_median_pred": float(ensemble[i]),
            "ensemble_disagreement_sd": float(disagreement[i]),
        })
    out = pd.DataFrame(rows)
    for j, model in enumerate(models):
        out[f"pred__{model}"] = matrix[:, j]

    # Every season uses only earlier seasons' out-of-sample residuals.
    for season in SEASONS:
        mask = seasons == season
        prior = seasons < season
        if not mask.any():
            continue
        # Rolling bias correction per model; use a robust median residual.
        corrections = {}
        prior_model_scores = []
        for j, model in enumerate(models):
            pm = prior
            if pm.sum() >= 300:
                residual = y[pm] - matrix[pm, j]
                corrections[model] = float(np.median(residual))
                prior_model_scores.append((hit_rate(y[pm], matrix[pm, j] + corrections[model]),
                                           -float(np.mean(np.abs(residual))), model))
            else:
                corrections[model] = 0.0
        # Select one model by earlier OOS 10-point hit rate, tie-break by MAE.
        if prior_model_scores:
            champion = sorted(prior_model_scores, reverse=True)[0][2]
        else:
            champion = "oos_blend_full" if "oos_blend_full" in models else models[0]
        champion_j = models.index(champion)
        corrected_matrix = matrix[mask].copy()
        for j, model in enumerate(models):
            corrected_matrix[:, j] += corrections[model]
        corrected_ensemble = np.median(corrected_matrix, axis=1)
        chosen = corrected_matrix[:, champion_j]
        # A disagreement cut is learned from prior seasons only.
        if prior.sum() >= 300:
            thresholds = {str(p): float(np.quantile(disagreement[prior], p))
                          for p in (.10, .20, .30, .50, .70)}
        else:
            thresholds = {str(p): float("inf") for p in (.10, .20, .30, .50, .70)}
        season_idx = np.where(mask)[0]
        for local, global_i in enumerate(season_idx):
            rec = {
                "season": season, "game_id": int(wide.index[global_i][1]),
                "game_date": dates[global_i], "actual_total_points": y[global_i],
                "baseline_oos_blend_center": float(matrix[global_i, models.index("oos_blend_full")])
                    if "oos_blend_full" in models else float(ensemble[global_i]),
                "bias_corrected_ensemble_center": float(corrected_ensemble[local]),
                "prior_oos_champion": champion,
                "prior_oos_champion_corrected_center": float(chosen[local]),
                "ensemble_disagreement_sd": float(disagreement[global_i]),
            }
            for model in models:
                j = models.index(model)
                rec[f"bias_corrected__{model}"] = float(corrected_matrix[local, j])
            for p, threshold in thresholds.items():
                rec[f"selected_low_disagreement_{int(float(p)*100)}pct"] = bool(
                    disagreement[global_i] <= threshold
                )
            rows[global_i] = {**rows[global_i], **rec}

    result_df = pd.DataFrame(rows)
    result_df.to_csv(OUT_CSV, index=False)
    report = {
        "status": "research_only_narrow_range_evaluation",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "range_width_points": WIDTH,
        "success_definition": "actual total points are inclusively between center-5 and center+5",
        "primary_period": "2018-2026 complete seasons, strict walk-forward predictions",
        "games": int(len(result_df)),
        "models": models,
        "all_games": {},
        "per_season": {},
        "selective_low_disagreement": {},
        "limitations": [
            "The 10-point range is evaluated on all games; selective subsets are supplementary and must never be described as all-game accuracy.",
            "Bias correction, champion choice, and disagreement thresholds use only earlier seasons' OOS predictions.",
            "No odds, spreads, totals lines, or market-derived features are used.",
            "A high narrow-range hit rate is not guaranteed; results are research-only.",
        ],
    }
    for col, label in [
        ("baseline_oos_blend_center", "oos_blend_full_raw_center"),
        ("bias_corrected_ensemble_center", "bias_corrected_ensemble"),
        ("prior_oos_champion_corrected_center", "prior_oos_champion"),
    ]:
        report["all_games"][label] = summarize(
            result_df.actual_total_points.to_numpy(),
            result_df[col].to_numpy(),
        )
    for model in models:
        col = f"bias_corrected__{model}"
        report["all_games"][f"bias_corrected_{model}"] = summarize(
            result_df.actual_total_points.to_numpy(), result_df[col].to_numpy()
        )
    for season, part in result_df.groupby("season"):
        report["per_season"][str(int(season))] = {
            "games": int(len(part)),
            "baseline_10pt_hit_pct": 100 * float(np.mean(np.abs(part.actual_total_points - part.baseline_oos_blend_center) <= HALF)),
            "bias_corrected_ensemble_10pt_hit_pct": 100 * float(np.mean(np.abs(part.actual_total_points - part.bias_corrected_ensemble_center) <= HALF)),
            "prior_champion_10pt_hit_pct": 100 * float(np.mean(np.abs(part.actual_total_points - part.prior_oos_champion_corrected_center) <= HALF)),
        }
    for p in (10, 20, 30, 50, 70):
        flag = f"selected_low_disagreement_{p}pct"
        part = result_df[result_df[flag]]
        report["selective_low_disagreement"][f"lowest_{p}pct_threshold_from_prior_seasons"] = {
            "selected_games": int(len(part)),
            "share_of_all_games_pct": 100 * len(part) / len(result_df),
            "champion_10pt_hit_pct": (
                100 * float(np.mean(np.abs(part.actual_total_points - part.prior_oos_champion_corrected_center) <= HALF))
                if len(part) else None
            ),
        }
    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": report["status"], "games": report["games"],
        "baseline": report["all_games"]["oos_blend_full_raw_center"],
        "bias_corrected_ensemble": report["all_games"]["bias_corrected_ensemble"],
        "prior_oos_champion": report["all_games"]["prior_oos_champion"],
        "selective": report["selective_low_disagreement"],
        "outputs": [str(OUT_JSON), str(OUT_CSV)],
    }, indent=2))


if __name__ == "__main__":
    main()
