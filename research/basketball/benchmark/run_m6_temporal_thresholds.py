#!/usr/bin/env python3
"""M6: temporal class-threshold calibration over M5 probabilities; M0 remains immutable."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, balanced_accuracy_score, f1_score, confusion_matrix

ROOT = Path("research/basketball/results")
M5 = ROOT / "nba_m5_recent_window_predictions.csv"
M0 = ROOT / "nba_m0_m1_matchup_predictions.csv"
PRED = ROOT / "nba_m6_temporal_threshold_predictions.csv"
REPORT = ROOT / "nba_m6_temporal_threshold_report.json"
CLASSES = ["low_under_200", "medium_200_224", "high_225_plus"]
PROB_COLS = [f"prob_{c}" for c in CLASSES]
GRID = np.round(np.arange(0.50, 1.501, 0.05), 2)


def predict(probs: np.ndarray, thresholds: np.ndarray) -> np.ndarray:
    # A class is favored when its probability is high relative to its learned threshold.
    return np.asarray(CLASSES, dtype=object)[np.argmax(probs / thresholds[None, :], axis=1)]


def macro_f1(y: np.ndarray, pred: np.ndarray) -> float:
    # Fast fixed-label macro-F1, avoiding thousands of sklearn metric calls.
    lookup = {label: i for i, label in enumerate(CLASSES)}
    yi = np.fromiter((lookup[v] for v in y), dtype=np.int8, count=len(y))
    pi = np.fromiter((lookup[v] for v in pred), dtype=np.int8, count=len(pred))
    cm = np.bincount(3 * yi + pi, minlength=9).reshape(3, 3)
    denominator = cm.sum(axis=0) + cm.sum(axis=1)
    per_class = np.divide(2 * np.diag(cm), denominator,
                          out=np.zeros(3, dtype=float), where=denominator > 0)
    return float(per_class.mean())


def fit_thresholds(cal: pd.DataFrame) -> tuple[np.ndarray, float]:
    probs = cal[PROB_COLS].to_numpy(float)
    y = cal.actual_bucket.to_numpy(str)
    thresholds = np.ones(3, dtype=float)
    best = macro_f1(y, predict(probs, thresholds))
    # Deterministic coordinate search. Only past-season out-of-fold probabilities
    # are used; the target season is never consulted during threshold fitting.
    for _ in range(6):
        changed = False
        for j in range(3):
            candidates = []
            for value in GRID:
                trial = thresholds.copy()
                trial[j] = value
                candidates.append((macro_f1(y, predict(probs, trial)), float(value)))
            score, value = max(candidates, key=lambda item: (item[0], -abs(item[1] - 1.0)))
            if score > best + 1e-12:
                thresholds[j] = value
                best = score
                changed = True
        if not changed:
            break
    return thresholds, best


def summarize(frame: pd.DataFrame, pred_col: str) -> dict:
    y = frame.actual_bucket.to_numpy(str)
    pred = frame[pred_col].to_numpy(str)
    cm = confusion_matrix(y, pred, labels=CLASSES)
    return {
        "games": int(len(frame)),
        "accuracy_pct": float(accuracy_score(y, pred) * 100),
        "balanced_accuracy_pct": float(balanced_accuracy_score(y, pred) * 100),
        "macro_f1_pct": float(macro_f1(y, pred) * 100),
        "per_class_recall_pct": {
            c: float(cm[i, i] / max(1, cm[i].sum()) * 100)
            for i, c in enumerate(CLASSES)
        },
        "confusion_matrix_actual_rows_predicted_columns": {
            actual: {predicted: int(cm[i, j]) for j, predicted in enumerate(CLASSES)}
            for i, actual in enumerate(CLASSES)
        },
    }


def main() -> None:
    m5 = pd.read_csv(M5)
    m0 = pd.read_csv(M0)
    m0 = m0[(m0.model == "M0_original") & (m0.learner == "catboost")
            & m0.season.between(2019, 2026)].copy()
    m0["game_id"] = m0.game_id.astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(10)
    m0["season"] = m0.season.astype(int)
    m0["actual_bucket"] = np.where(m0.actual_total < 200, CLASSES[0],
                            np.where(m0.actual_total < 225, CLASSES[1], CLASSES[2]))
    m0["m0_prediction"] = np.where(m0.pred_total < 200, CLASSES[0],
                            np.where(m0.pred_total < 225, CLASSES[1], CLASSES[2]))
    m5["game_id"] = m5.game_id.astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(10)
    outputs = []
    fold_meta = []
    for classifier, group in m5.groupby("classifier"):
        group = group[group.season.between(2019, 2026)].copy()
        for season in range(2022, 2027):
            calibration = group[group.season.between(2019, season - 1)]
            test = group[group.season == season].copy()
            if len(calibration) < 2500 or test.empty:
                raise RuntimeError(f"Insufficient prior calibration data for {classifier}/{season}")
            thresholds, calibration_f1 = fit_thresholds(calibration)
            probs = test[PROB_COLS].to_numpy(float)
            test["m5_argmax_prediction"] = test.predicted_bucket
            test["m6_prediction"] = predict(probs, thresholds)
            test["threshold_low"] = thresholds[0]
            test["threshold_medium"] = thresholds[1]
            test["threshold_high"] = thresholds[2]
            test["calibration_games"] = len(calibration)
            test["calibration_start_season"] = int(calibration.season.min())
            test["calibration_end_season"] = int(calibration.season.max())
            test["calibration_macro_f1_pct"] = calibration_f1 * 100
            outputs.append(test)
            fold_meta.append({
                "classifier": classifier, "test_season": season,
                "calibration_games": int(len(calibration)),
                "calibration_seasons": [int(calibration.season.min()), int(calibration.season.max())],
                "thresholds": dict(zip(CLASSES, [float(x) for x in thresholds])),
                "calibration_macro_f1_pct": float(calibration_f1 * 100),
                "test_games": int(len(test)),
            })
    pred = pd.concat(outputs, ignore_index=True)
    pred.to_csv(PRED, index=False)

    # Paired comparison against exact M0 original CatBoost rows.
    key_cols = ["season", "game_id"]
    m0_eval = m0[m0.season.between(2022, 2026)].copy()
    m0_keys = set(zip(m0_eval.season, m0_eval.game_id))
    ref = pred[pred.classifier == "histgb"]
    eval_keys = set(zip(ref.season.astype(int), ref.game_id.astype(str)))
    if eval_keys != m0_keys:
        raise RuntimeError(f"M6/M0 key mismatch: M6={len(eval_keys)} M0={len(m0_keys)}")
    actual = ref[key_cols + ["actual_bucket"]].drop_duplicates()
    if actual.duplicated(key_cols).any():
        raise RuntimeError("Duplicate M6 evaluation keys")
    paired = actual.merge(m0_eval[key_cols + ["actual_bucket", "m0_prediction"]],
                          on=key_cols, how="inner", validate="one_to_one",
                          suffixes=("_m6", "_m0"))
    if not (paired.actual_bucket_m6 == paired.actual_bucket_m0).all():
        raise RuntimeError("M6/M0 canonical actual labels mismatch")

    reports = {}
    for classifier, group in pred.groupby("classifier"):
        group = group[group.season.between(2022, 2026)]
        hold = group[group.season == 2026]
        reports[classifier] = {
            "walk_forward_2022_2026": {
                "m6": summarize(group, "m6_prediction"),
                "m5_argmax": summarize(group, "m5_argmax_prediction"),
            },
            "holdout_2026": {
                "m6": summarize(hold, "m6_prediction"),
                "m5_argmax": summarize(hold, "m5_argmax_prediction"),
            },
        }
    m0_walk = paired[paired.season.between(2022, 2026)].copy()
    m0_hold = paired[paired.season == 2026].copy()
    report = {
        "status": "research_only_no_production_changes",
        "protocol": "M6 fits class-specific probability decision thresholds using only prior-season M5 out-of-fold predictions, then evaluates the next unseen season. Seasons 2022-2026 are evaluated walk-forward; 2026 is the final holdout. M0 original CatBoost regression predictions are unchanged.",
        "threshold_rule": "argmax(class_probability / class_threshold); thresholds coordinate-searched on prior seasons only; grid 0.50-1.50 step 0.05.",
        "evaluation_seasons": [2022, 2023, 2024, 2025, 2026],
        "holdout_2026_games": int(len(m0_hold)),
        "paired_m0_audit": {"exact_game_key_match": True,
                            "canonical_actual_labels_match": True,
                            "paired_walk_forward_games": int(len(m0_walk)),
                            "paired_holdout_2026_games": int(len(m0_hold))},
        "M0_original_catboost": {
            "walk_forward_2022_2026": summarize(m0_walk.rename(columns={"actual_bucket_m0":"actual_bucket", "m0_prediction":"prediction"}), "prediction"),
            "holdout_2026": summarize(m0_hold.rename(columns={"actual_bucket_m0":"actual_bucket", "m0_prediction":"prediction"}), "prediction"),
        },
        "classifiers": reports,
        "folds": fold_meta,
        "guardrails": ["No odds, lines, spreads, or market features.",
                       "No actual results enter threshold fitting.",
                       "Thresholds for each test season use earlier seasons only.",
                       "M0 score predictions are not modified.",
                       "No production changes or automatic activation."]
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "paired_m0_audit": report["paired_m0_audit"],
                      "classifiers": list(reports)}, indent=2))


if __name__ == "__main__":
    main()
