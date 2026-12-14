#!/usr/bin/env python3
"""M11: multi-season out-of-time threshold calibration for second-stage filters.

M11 reuses only the strictly OOT M7/M8 specialist probabilities. For each test
season, it creates calibration predictions for every available prior season
from a stage-2 model trained strictly before that calibration season, pools
those OOT calibration predictions to choose thresholds, then refits on all
prior seasons and evaluates the untouched test season. Compares F1 and F0.5
threshold objectives. Research only.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import precision_score, fbeta_score, f1_score
from run_m10_second_stage_filter import (
    ROOT, M7, M8, TARGETS, MODELS, make_features, fit_predict, metrics
)

PRED = ROOT / "nba_m11_multiseason_calibration_predictions.csv"
REPORT = ROOT / "nba_m11_multiseason_calibration_report.json"


def choose_threshold(y: np.ndarray, p: np.ndarray, objective: str) -> tuple[float, float]:
    best_score, best_precision, best_t = -1.0, -1.0, 0.5
    for t in np.round(np.arange(0.10, 0.901, 0.01), 2):
        pred = (p >= t).astype(int)
        precision = precision_score(y, pred, zero_division=0)
        if objective == "f1":
            score = f1_score(y, pred, zero_division=0)
        elif objective == "f0_5":
            score = fbeta_score(y, pred, beta=0.5, zero_division=0)
        else:
            raise ValueError(objective)
        if (float(score), float(precision), -abs(float(t)-0.5)) > (best_score, best_precision, -abs(best_t-0.5)):
            best_score, best_precision, best_t = float(score), float(precision), float(t)
    return best_t, best_score


def main():
    m7, m8 = pd.read_csv(M7), pd.read_csv(M8)
    outputs, report = [], {}
    for target in TARGETS:
        frame = make_features(m7, m8, target)
        features = [c for c in frame.columns if c not in {"season", "game_id", "actual_bucket"}]
        report[target] = {}
        for model_name in MODELS:
            for objective in ("f1", "f0_5"):
                folds = []
                for test_season in (2024, 2025, 2026):
                    test = frame[frame.season == test_season].copy()
                    prior = frame[frame.season < test_season].copy()
                    calibration_parts = []
                    # Each historical calibration season is predicted by a
                    # stage-2 model trained only on still-earlier OOT rows.
                    for cal_season in sorted(prior.season.unique()):
                        cal_train = frame[frame.season < cal_season]
                        cal_test = frame[frame.season == cal_season]
                        if len(cal_train) < 500 or cal_test.empty:
                            continue
                        p_cal = fit_predict(model_name, cal_train, cal_test, features, target)
                        calibration_parts.append(pd.DataFrame({
                            "season": cal_test.season.to_numpy(),
                            "game_id": cal_test.game_id.to_numpy(),
                            "actual_bucket": cal_test.actual_bucket.to_numpy(),
                            "probability": p_cal,
                        }))
                    if not calibration_parts:
                        raise RuntimeError(f"No valid OOT threshold calibration rows: {target}/{model_name}/{test_season}")
                    calibration = pd.concat(calibration_parts, ignore_index=True)
                    y_cal = (calibration.actual_bucket == target).astype(int).to_numpy()
                    p_cal = calibration.probability.to_numpy(float)
                    if y_cal.sum() < 20:
                        raise RuntimeError(f"Too few calibration positives: {target}/{model_name}/{test_season}")
                    threshold, cal_score = choose_threshold(y_cal, p_cal, objective)
                    y_test = (test.actual_bucket == target).astype(int).to_numpy()
                    p_test = fit_predict(model_name, prior, test, features, target)
                    pred_test = (p_test >= threshold).astype(int)
                    part = test[["season", "game_id", "actual_bucket"]].copy()
                    part["specialist_class"] = target
                    part["second_stage_model"] = model_name
                    part["threshold_objective"] = objective
                    part["probability"] = p_test
                    part["threshold"] = threshold
                    part["predicted_positive"] = pred_test
                    outputs.append(part)
                    folds.append({
                        "test_season": test_season,
                        "calibration_seasons": sorted(calibration.season.unique().astype(int).tolist()),
                        "calibration_games": int(len(calibration)),
                        "calibration_positive_games": int(y_cal.sum()),
                        "threshold": threshold,
                        "threshold_objective": objective,
                        "calibration_objective_score_pct": cal_score * 100,
                        "test": metrics(y_test, pred_test),
                    })
                selected = [x for x in outputs if x.specialist_class.iloc[0] == target
                            and x.second_stage_model.iloc[0] == model_name
                            and x.threshold_objective.iloc[0] == objective]
                all_test = pd.concat(selected, ignore_index=True)
                y_all = (all_test.actual_bucket == target).astype(int).to_numpy()
                report[target][f"{model_name}_{objective}"] = {
                    "walk_forward_2024_2026": metrics(y_all, all_test.predicted_positive.to_numpy(int)),
                    "folds": folds,
                    "input_feature_count": len(features),
                }
    predictions = pd.concat(outputs, ignore_index=True)
    predictions.to_csv(PRED, index=False)
    final = {
        "status": "research_only_no_production_changes",
        "protocol": "M11 pools multiple prior out-of-time calibration seasons. Each calibration season is scored by a second-stage model trained only on earlier seasons. Thresholds are selected by F1 or F0.5, then the stage-2 model is refit on all prior seasons and evaluated on the untouched test season. Inputs remain only M7/M8 OOT predictions.",
        "evaluation_seasons": [2024, 2025, 2026],
        "paired_games_per_class_per_model_objective": 3690,
        "specialists": report,
        "guardrails": [
            "M7/M8 predictions are strictly walk-forward/out-of-time.",
            "Each threshold calibration prediction is generated by a model trained only on earlier seasons.",
            "No target-season outcomes enter fitting or threshold selection.",
            "No odds, spreads, lines, or implied probabilities.",
            "M4 HIGH remains unchanged.",
            "Research only; no production integration or deployment.",
        ],
    }
    REPORT.write_text(json.dumps(final, indent=2), encoding="utf-8")
    print(json.dumps(final, indent=2))


if __name__ == "__main__":
    main()
