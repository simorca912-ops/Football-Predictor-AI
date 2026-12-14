#!/usr/bin/env python3
"""M9: temporal arbitration of the frozen M4 HIGH specialist and M8 LOW/MEDIUM specialists.

All source predictions are walk-forward/out-of-time. For each target season, two
previous seasons alone select LOW/MEDIUM thresholds by macro-F1. M4 XGBoost
remains the HIGH specialist and its own prediction is the fallback. Research only.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    balanced_accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
)

ROOT = Path("research/basketball/results")
M4_PATH = ROOT / "nba_m4_bucket_classifier_predictions.csv"
M8_PATH = ROOT / "nba_m8_m0_guided_specialist_predictions.csv"
PRED_PATH = ROOT / "nba_m9_three_specialist_arbitration_predictions.csv"
REPORT_PATH = ROOT / "nba_m9_three_specialist_arbitration_report.json"

CLASSES = ["low_under_200", "medium_200_224", "high_225_plus"]
THRESHOLD_GRID = np.round(np.arange(0.10, 0.901, 0.02), 2)


def normalize_game_id(values: pd.Series) -> pd.Series:
    return (
        values.astype(str)
        .str.replace(r"\.0$", "", regex=True)
        .str.zfill(8)
    )


def metrics(actual: np.ndarray, predicted: np.ndarray) -> dict:
    report = classification_report(
        actual,
        predicted,
        labels=CLASSES,
        output_dict=True,
        zero_division=0,
    )
    matrix = confusion_matrix(actual, predicted, labels=CLASSES)
    return {
        "games": int(len(actual)),
        "accuracy_pct": float(accuracy_score(actual, predicted) * 100),
        "balanced_accuracy_pct": float(balanced_accuracy_score(actual, predicted) * 100),
        "macro_f1_pct": float(f1_score(actual, predicted, labels=CLASSES, average="macro", zero_division=0) * 100),
        "per_class": {
            label: {
                "precision_pct": float(report[label]["precision"] * 100),
                "recall_pct": float(report[label]["recall"] * 100),
                "f1_pct": float(report[label]["f1-score"] * 100),
                "support": int(report[label]["support"]),
            }
            for label in CLASSES
        },
        "confusion_matrix_actual_rows_predicted_columns": {
            actual_label: {
                predicted_label: int(matrix[i, j])
                for j, predicted_label in enumerate(CLASSES)
            }
            for i, actual_label in enumerate(CLASSES)
        },
    }


def arbitrate(frame: pd.DataFrame, low_threshold: float, medium_threshold: float,
              high_threshold: float = 0.50) -> np.ndarray:
    scores = np.column_stack([
        frame["p_low"].to_numpy(float) / low_threshold,
        frame["p_medium"].to_numpy(float) / medium_threshold,
        frame["p_high"].to_numpy(float) / high_threshold,
    ])
    winner = np.asarray(CLASSES, dtype=object)[scores.argmax(axis=1)]
    # If no specialist crosses its calibrated threshold, preserve M4's original
    # bucket decision rather than inventing a new fallback.
    below_all_thresholds = scores.max(axis=1) < 1.0
    winner[below_all_thresholds] = frame["m4_prediction"].to_numpy()[below_all_thresholds]
    return winner


def select_thresholds(calibration: pd.DataFrame) -> tuple[float, float, float]:
    actual = calibration["actual_bucket"].to_numpy()
    best_score = -1.0
    best_pair = (0.50, 0.50)
    for low_threshold in THRESHOLD_GRID:
        for medium_threshold in THRESHOLD_GRID:
            predicted = arbitrate(calibration, float(low_threshold), float(medium_threshold))
            score = f1_score(actual, predicted, labels=CLASSES, average="macro", zero_division=0)
            # Stable tie-break: prefer thresholds nearer 0.50, then the more
            # conservative pair. This prevents arbitrary grid-edge selection.
            distance = abs(float(low_threshold) - 0.50) + abs(float(medium_threshold) - 0.50)
            best_distance = abs(best_pair[0] - 0.50) + abs(best_pair[1] - 0.50)
            if score > best_score + 1e-12 or (
                abs(score - best_score) <= 1e-12 and distance < best_distance
            ):
                best_score = float(score)
                best_pair = (float(low_threshold), float(medium_threshold))
    return best_pair[0], best_pair[1], best_score


def main() -> None:
    m4 = pd.read_csv(M4_PATH)
    m8 = pd.read_csv(M8_PATH)
    m4 = m4[(m4["classifier"] == "xgboost") & m4["season"].between(2022, 2026)].copy()
    low = m8[m8["specialist_class"] == "low_under_200"].copy()
    medium = m8[m8["specialist_class"] == "medium_200_224"].copy()

    for frame in (m4, low, medium):
        frame["season"] = frame["season"].astype(int)
        frame["game_id"] = normalize_game_id(frame["game_id"])
    if m4.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate season/game_id keys in M4 HIGH predictions")
    if low.duplicated(["classifier", "season", "game_id"]).any():
        raise RuntimeError("Duplicate classifier/game keys in M8 LOW predictions")
    if medium.duplicated(["classifier", "season", "game_id"]).any():
        raise RuntimeError("Duplicate classifier/game keys in M8 MEDIUM predictions")

    # Average all five independently trained classifiers for each class. This
    # avoids choosing a single specialist based on the target holdout.
    low = low.groupby(["season", "game_id"]).agg(
        p_low=("probability", "mean"),
        actual_low=("actual_bucket", "first"),
        low_model_count=("classifier", "nunique"),
    ).reset_index()
    medium = medium.groupby(["season", "game_id"]).agg(
        p_medium=("probability", "mean"),
        actual_medium=("actual_bucket", "first"),
        medium_model_count=("classifier", "nunique"),
    ).reset_index()
    if not (low["low_model_count"] == 5).all():
        raise RuntimeError("M8 LOW ensemble does not contain all five classifiers for every game")
    if not (medium["medium_model_count"] == 5).all():
        raise RuntimeError("M8 MEDIUM ensemble does not contain all five classifiers for every game")

    m4 = m4[["season", "game_id", "actual_bucket", "predicted_bucket", "prob_high_225_plus"]]

    joined = m4.merge(low, on=["season", "game_id"], how="inner", validate="one_to_one")
    joined = joined.merge(medium, on=["season", "game_id"], how="inner", validate="one_to_one")
    if len(joined) != len(m4) or len(joined) != 6150:
        raise RuntimeError(f"Unpaired specialist predictions: M4={len(m4)} joined={len(joined)}")
    if not (joined["actual_bucket"] == joined["actual_low"]).all():
        raise RuntimeError("M4 and M8 LOW actual labels do not match")
    if not (joined["actual_bucket"] == joined["actual_medium"]).all():
        raise RuntimeError("M4 and M8 MEDIUM actual labels do not match")

    joined = joined.rename(columns={
        "predicted_bucket": "m4_prediction",
        "prob_high_225_plus": "p_high",
    })
    for col in ("p_low", "p_medium", "p_high"):
        if not np.isfinite(joined[col]).all() or not joined[col].between(0, 1).all():
            raise RuntimeError(f"Invalid probability values in {col}")

    outputs = []
    fold_report = []
    for test_season in (2024, 2025, 2026):
        calibration = joined[joined["season"].isin([test_season - 2, test_season - 1])].copy()
        test = joined[joined["season"] == test_season].copy()
        if len(calibration) != 2460 or len(test) != 1230:
            raise RuntimeError(
                f"Unexpected temporal fold sizes for {test_season}: "
                f"calibration={len(calibration)} test={len(test)}"
            )
        low_threshold, medium_threshold, calibration_macro_f1 = select_thresholds(calibration)
        test["m9_prediction"] = arbitrate(test, low_threshold, medium_threshold)
        test["m9_low_threshold"] = low_threshold
        test["m9_medium_threshold"] = medium_threshold
        test["m9_high_threshold"] = 0.50
        test["calibration_seasons"] = f"{test_season - 2},{test_season - 1}"
        outputs.append(test)
        fold_report.append({
            "test_season": test_season,
            "calibration_seasons": [test_season - 2, test_season - 1],
            "calibration_games": int(len(calibration)),
            "test_games": int(len(test)),
            "low_threshold": low_threshold,
            "medium_threshold": medium_threshold,
            "high_threshold": 0.50,
            "calibration_macro_f1_pct": calibration_macro_f1 * 100,
            "m4_baseline": metrics(test.actual_bucket.to_numpy(), test.m4_prediction.to_numpy()),
            "m9_arbitrated": metrics(test.actual_bucket.to_numpy(), test.m9_prediction.to_numpy()),
        })

    predictions = pd.concat(outputs, ignore_index=True)
    predictions.to_csv(PRED_PATH, index=False)
    report = {
        "status": "research_only_no_production_changes",
        "protocol": (
            "M9 coordinates the unchanged M4 XGBoost three-class classifier as the HIGH specialist "
            "with the mean probabilities of all five M8 LOW classifiers and all five M8 MEDIUM "
            "classifiers. Each test season's LOW and MEDIUM thresholds are selected by macro-F1 "
            "on the two preceding seasons' out-of-time "
            "predictions only. If no class score crosses its threshold, the original M4 prediction "
            "is retained. Evaluation begins in 2024 because M8 specialist forecasts begin in 2022."
        ),
        "evaluation_seasons": [2024, 2025, 2026],
        "paired_games": int(len(predictions)),
        "feature_inputs": [
            "M4 XGBoost probability for HIGH",
            "Mean probability across five independent M8 LOW classifiers",
            "Mean probability across five independent M8 MEDIUM classifiers",
        ],
        "bucket_definitions": {
            "low_under_200": "<200",
            "medium_200_224": "200-224",
            "high_225_plus": ">=225",
        },
        "overall_m4_baseline": metrics(
            predictions.actual_bucket.to_numpy(), predictions.m4_prediction.to_numpy()
        ),
        "overall_m9_arbitrated": metrics(
            predictions.actual_bucket.to_numpy(), predictions.m9_prediction.to_numpy()
        ),
        "folds": fold_report,
        "guardrails": [
            "No odds, spreads, lines, or implied probabilities.",
            "M4 HIGH specialist source code and model settings are unchanged.",
            "M8 LOW and MEDIUM each combine all five independent binary specialists by mean probability.",
            "All source predictions are walk-forward/out-of-time.",
            "Thresholds use only the two prior seasons, never the target test season.",
            "Exact same game IDs and actual labels are required across all specialists.",
            "No production code changes, merge, deployment, or activation.",
        ],
    }
    REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": report["status"],
        "paired_games": report["paired_games"],
        "overall_m4": report["overall_m4_baseline"],
        "overall_m9": report["overall_m9_arbitrated"],
        "folds": fold_report,
        "report": str(REPORT_PATH),
        "predictions": str(PRED_PATH),
    }, indent=2))


if __name__ == "__main__":
    main()
