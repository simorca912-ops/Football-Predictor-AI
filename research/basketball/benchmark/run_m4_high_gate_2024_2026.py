#!/usr/bin/env python3
"""Independent M4 XGBoost HIGH-gate threshold study, 2024-2026.

Uses unchanged out-of-time M4 XGBoost probabilities. For each target season,
choose the highest HIGH-probability threshold that retained >=95% HIGH recall
on the two immediately preceding seasons, then evaluate on the untouched target
season. No M4 retraining or modification occurs in this evaluator.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
INPUT = ROOT / "nba_m4_bucket_classifier_predictions.csv"
OUT_CSV = ROOT / "nba_m4_high_gate_threshold_predictions.csv"
OUT_JSON = ROOT / "nba_m4_high_gate_threshold_report.json"
TARGET_SEASONS = [2024, 2025, 2026]
CALIBRATION_SEASONS = 2
MIN_CALIBRATION_RECALL = 0.95
HIGH = "high_225_plus"
LOW = "low_under_200"
MEDIUM = "medium_200_224"


def metrics(frame: pd.DataFrame, selected: np.ndarray, threshold: float | None) -> dict:
    actual_high = frame.actual_bucket.eq(HIGH).to_numpy()
    tp = int((selected & actual_high).sum())
    fp = int((selected & ~actual_high).sum())
    fn = int((~selected & actual_high).sum())
    tn = int((~selected & ~actual_high).sum())
    n_selected = int(selected.sum())
    n_not_selected = int((~selected).sum())
    return {
        "games": int(len(frame)),
        "threshold": None if threshold is None else float(threshold),
        "selected_high_group": n_selected,
        "not_selected_group": n_not_selected,
        "actual_high_games": int(actual_high.sum()),
        "true_high_selected": tp,
        "false_high_selected": fp,
        "actual_high_missed": fn,
        "actual_below_225_not_selected": tn,
        "high_precision_pct": 100 * tp / n_selected if n_selected else None,
        "high_recall_pct": 100 * tp / int(actual_high.sum()) if actual_high.sum() else None,
        "not_selected_below_225_purity_pct": 100 * tn / n_not_selected if n_not_selected else None,
        "not_selected_high_leakage_pct": 100 * fn / n_not_selected if n_not_selected else None,
        "below_225_specificity_pct": 100 * tn / int((~actual_high).sum()) if (~actual_high).sum() else None,
        "not_selected_actual_low": int(((~selected) & frame.actual_bucket.eq(LOW).to_numpy()).sum()),
        "not_selected_actual_medium": int(((~selected) & frame.actual_bucket.eq(MEDIUM).to_numpy()).sum()),
        "not_selected_actual_high": fn,
    }


def select_threshold(calibration: pd.DataFrame) -> float:
    scores = calibration.prob_high_225_plus.to_numpy(dtype=float)
    actual_high = calibration.actual_bucket.eq(HIGH).to_numpy()
    if not actual_high.any():
        raise RuntimeError("Calibration cohort contains no actual HIGH games")
    # Evaluate observed probability cut-points and select the strictest gate
    # that still captures at least 95% of actual HIGH games in calibration.
    candidates = np.unique(np.r_[0.0, scores, 1.0])
    eligible = []
    for threshold in candidates:
        recall = float(((scores >= threshold) & actual_high).sum() / actual_high.sum())
        if recall >= MIN_CALIBRATION_RECALL:
            eligible.append(float(threshold))
    if not eligible:
        return 0.0
    return max(eligible)


def main() -> None:
    if not INPUT.exists():
        raise FileNotFoundError(f"Missing unchanged M4 predictions: {INPUT}")
    raw = pd.read_csv(INPUT)
    required = {"season", "game_id", "actual_bucket", "predicted_bucket",
                "prob_high_225_plus", "classifier"}
    missing = sorted(required - set(raw.columns))
    if missing:
        raise RuntimeError(f"M4 prediction file missing columns: {missing}")
    frame = raw[(raw.classifier == "xgboost") & raw.season.isin(range(2018, 2027))].copy()
    if frame.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate season/game_id rows in M4 XGBoost cohort")
    if not set(TARGET_SEASONS).issubset(set(frame.season.astype(int))):
        raise RuntimeError("Missing one or more target seasons 2024-2026")
    if frame.prob_high_225_plus.isna().any():
        raise RuntimeError("Missing HIGH probabilities")
    if not frame.prob_high_225_plus.between(0, 1).all():
        raise RuntimeError("HIGH probabilities outside [0,1]")

    rows = []
    season_reports = {}
    for season in TARGET_SEASONS:
        cal_seasons = [season - CALIBRATION_SEASONS, season - 1]
        calibration = frame[frame.season.isin(cal_seasons)].copy()
        test = frame[frame.season.eq(season)].copy()
        if sorted(calibration.season.astype(int).unique().tolist()) != cal_seasons:
            raise RuntimeError(f"Missing calibration seasons {cal_seasons} for {season}")
        threshold = select_threshold(calibration)
        cal_selected = calibration.prob_high_225_plus.to_numpy() >= threshold
        test_selected = test.prob_high_225_plus.to_numpy() >= threshold

        # Original M4 argmax gate is retained as the baseline comparator.
        baseline_selected = test.predicted_bucket.eq(HIGH).to_numpy()
        season_reports[str(season)] = {
            "calibration_seasons": cal_seasons,
            "calibration_minimum_high_recall_pct": 100 * MIN_CALIBRATION_RECALL,
            "calibration_result": metrics(calibration, cal_selected, threshold),
            "untouched_test_threshold_gate": metrics(test, test_selected, threshold),
            "untouched_test_original_m4_argmax_gate": metrics(test, baseline_selected, None),
        }
        out = test[["season", "game_id", "actual_bucket", "predicted_bucket",
                    "prob_high_225_plus"]].copy()
        out["walk_forward_threshold"] = threshold
        out["threshold_gate_selected_high"] = test_selected
        out["original_m4_argmax_selected_high"] = baseline_selected
        rows.append(out)

    result = pd.concat(rows, ignore_index=True)
    result.to_csv(OUT_CSV, index=False)

    pooled_selected = result.threshold_gate_selected_high.to_numpy(dtype=bool)
    pooled_baseline = result.original_m4_argmax_selected_high.to_numpy(dtype=bool)
    pooled_frame = frame[frame.season.isin(TARGET_SEASONS)].copy()
    pooled = {
        "walk_forward_threshold_gate": metrics(pooled_frame, pooled_selected, None),
        "original_m4_argmax_gate": metrics(pooled_frame, pooled_baseline, None),
    }
    report = {
        "status": "research_only_no_production_changes",
        "experiment": "Walk-forward threshold calibration for unchanged M4 XGBoost HIGH probability gate.",
        "model_source": "Existing M4 XGBoost out-of-time predictions; no retraining or model changes.",
        "target_seasons": TARGET_SEASONS,
        "threshold_calibration": {
            "prior_seasons_per_test": CALIBRATION_SEASONS,
            "minimum_high_recall_on_calibration_pct": 100 * MIN_CALIBRATION_RECALL,
            "selection_rule": "Choose the highest observed probability threshold retaining at least 95% HIGH recall on the two immediately preceding seasons.",
        },
        "bucket_definitions": {"LOW": "<200", "MEDIUM": "200-224", "HIGH": ">=225"},
        "pooled_2024_2026": pooled,
        "per_season": season_reports,
        "interpretation": {
            "high_precision_pct": "Of games selected by the HIGH gate, percentage actually >=225.",
            "high_recall_pct": "Of all actual >=225 games, percentage selected by the gate.",
            "not_selected_below_225_purity_pct": "Of games rejected by the HIGH gate, percentage actually below 225. This directly tests the proposed second group.",
            "not_selected_high_leakage_pct": "Of rejected games that were actually HIGH.",
            "baseline": "Original M4 argmax classification, unchanged.",
        },
        "guardrails": [
            "No changes to M4 model, training, code, or original outputs.",
            "No odds, spreads, totals lines, or implied probabilities.",
            "Threshold for each test season is chosen only from the two prior seasons.",
            "2024, 2025, and 2026 are evaluated separately and pooled only after their out-of-time predictions are fixed.",
            "No production files changed; no merge, deployment, or activation.",
        ],
    }
    OUT_JSON.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
