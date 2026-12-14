#!/usr/bin/env python3
"""M10: second-stage LOW/MEDIUM false-positive filter using only OOT M7/M8 outputs.

Stage 1 probabilities come from walk-forward M7 and M8 models. Stage 2 learns
when those specialist signals are trustworthy. For each target season, the
stage-2 threshold is selected on the immediately prior season by a model
trained only on earlier seasons; the final stage-2 model is then refit on all
available prior seasons. Research-only; no production integration.
"""
from __future__ import annotations
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import precision_score, recall_score, f1_score, accuracy_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.utils.class_weight import compute_sample_weight

ROOT = Path("research/basketball/results")
M7 = ROOT / "nba_m7_low_medium_specialist_predictions.csv"
M8 = ROOT / "nba_m8_m0_guided_specialist_predictions.csv"
PRED = ROOT / "nba_m10_second_stage_filter_predictions.csv"
REPORT = ROOT / "nba_m10_second_stage_filter_report.json"
TARGETS = ["low_under_200", "medium_200_224"]
MODELS = ["logistic", "histgb", "randomforest"]


def normalize(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    out["season"] = out["season"].astype(int)
    out["game_id"] = out["game_id"].astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(8)
    return out


def make_features(m7: pd.DataFrame, m8: pd.DataFrame, target: str) -> pd.DataFrame:
    a = normalize(m7[m7.specialist_class == target])
    b = normalize(m8[m8.specialist_class == target])
    keys = ["season", "game_id"]
    if a.duplicated(keys + ["classifier"]).any() or b.duplicated(keys + ["classifier"]).any():
        raise RuntimeError(f"Duplicate source prediction rows for {target}")
    parts = []
    for tag, frame in [("m7", a), ("m8", b)]:
        wide = frame.pivot(index=keys, columns="classifier", values="probability")
        wide.columns = [f"{tag}_{c}_p" for c in wide.columns]
        parts.append(wide)
        predwide = frame.pivot(index=keys, columns="classifier", values="predicted_positive")
        predwide.columns = [f"{tag}_{c}_flag" for c in predwide.columns]
        parts.append(predwide)
    out = pd.concat(parts, axis=1).reset_index()
    labels = a[keys + ["actual_bucket"]].drop_duplicates()
    out = out.merge(labels, on=keys, validate="one_to_one")
    if len(out) != 6150:
        raise RuntimeError(f"Expected 6150 paired OOT games for {target}, got {len(out)}")
    if out.isna().any().any():
        raise RuntimeError(f"Missing second-stage input feature for {target}")
    return out.sort_values(["season", "game_id"]).reset_index(drop=True)


def build_model(name: str):
    if name == "logistic":
        return make_pipeline(StandardScaler(), LogisticRegression(C=0.2, max_iter=2000, class_weight="balanced"))
    if name == "histgb":
        return HistGradientBoostingClassifier(max_iter=180, learning_rate=0.035,
            max_leaf_nodes=9, l2_regularization=8.0, min_samples_leaf=35, random_state=42)
    if name == "randomforest":
        return RandomForestClassifier(n_estimators=350, max_depth=7, min_samples_leaf=18,
            max_features=0.8, class_weight="balanced_subsample", n_jobs=2, random_state=42)
    raise ValueError(name)


def fit_predict(name: str, train: pd.DataFrame, test: pd.DataFrame, features: list[str], target: str):
    y = (train.actual_bucket == target).astype(int).to_numpy()
    if len(np.unique(y)) != 2:
        raise RuntimeError(f"Training data lacks both classes for {target}")
    model = build_model(name)
    if name == "histgb":
        model.fit(train[features], y, sample_weight=compute_sample_weight("balanced", y))
    else:
        model.fit(train[features], y)
    return model.predict_proba(test[features])[:, 1]


def select_f1_threshold(y: np.ndarray, p: np.ndarray) -> tuple[float, float]:
    best = (-1.0, -1.0)
    best_t = 0.5
    for t in np.round(np.arange(0.10, 0.901, 0.01), 2):
        pred = (p >= t).astype(int)
        precision = precision_score(y, pred, zero_division=0)
        f1 = f1_score(y, pred, zero_division=0)
        score = (float(f1), float(precision))
        if score > best:
            best, best_t = score, float(t)
    return best_t, best[0]


def metrics(y: np.ndarray, pred: np.ndarray) -> dict:
    return {
        "games": int(len(y)),
        "actual_positive": int(y.sum()),
        "predicted_positive": int(pred.sum()),
        "precision_pct": float(precision_score(y, pred, zero_division=0) * 100),
        "recall_pct": float(recall_score(y, pred, zero_division=0) * 100),
        "f1_pct": float(f1_score(y, pred, zero_division=0) * 100),
        "accuracy_pct": float(accuracy_score(y, pred) * 100),
        "false_positive": int(((y == 0) & (pred == 1)).sum()),
        "false_negative": int(((y == 1) & (pred == 0)).sum()),
    }


def main():
    m7, m8 = pd.read_csv(M7), pd.read_csv(M8)
    outputs, report = [], {}
    for target in TARGETS:
        frame = make_features(m7, m8, target)
        features = [c for c in frame.columns if c not in {"season", "game_id", "actual_bucket"}]
        report[target] = {}
        for model_name in MODELS:
            folds = []
            for test_season in (2024, 2025, 2026):
                calibration_season = test_season - 1
                calibration_train = frame[frame.season < calibration_season]
                calibration = frame[frame.season == calibration_season]
                final_train = frame[frame.season < test_season]
                test = frame[frame.season == test_season]
                if len(calibration_train) < 1000 or len(calibration) != 1230 or len(test) != 1230:
                    raise RuntimeError(f"Unexpected M10 temporal fold sizes {target}/{model_name}/{test_season}")
                # The threshold-calibration model has never seen the calibration season.
                p_cal = fit_predict(model_name, calibration_train, calibration, features, target)
                y_cal = (calibration.actual_bucket == target).astype(int).to_numpy()
                threshold, cal_f1 = select_f1_threshold(y_cal, p_cal)
                # Refit stage 2 on all prior OOT rows, then score the untouched test season.
                p_test = fit_predict(model_name, final_train, test, features, target)
                y_test = (test.actual_bucket == target).astype(int).to_numpy()
                pred_test = (p_test >= threshold).astype(int)
                part = test[["season", "game_id", "actual_bucket"]].copy()
                part["specialist_class"] = target
                part["second_stage_model"] = model_name
                part["probability"] = p_test
                part["threshold"] = threshold
                part["predicted_positive"] = pred_test
                part["calibration_season"] = calibration_season
                outputs.append(part)
                folds.append({
                    "test_season": test_season,
                    "calibration_train_seasons": sorted(calibration_train.season.unique().tolist()),
                    "threshold_calibration_season": calibration_season,
                    "threshold": threshold,
                    "calibration_f1_pct": cal_f1 * 100,
                    "test": metrics(y_test, pred_test),
                })
            all_test = pd.concat([x for x in outputs if x.specialist_class.iloc[0] == target and x.second_stage_model.iloc[0] == model_name], ignore_index=True)
            y_all = (all_test.actual_bucket == target).astype(int).to_numpy()
            report[target][model_name] = {
                "walk_forward_2024_2026": metrics(y_all, all_test.predicted_positive.to_numpy(int)),
                "folds": folds,
                "input_feature_count": len(features),
                "input_features": features,
            }
    predictions = pd.concat(outputs, ignore_index=True)
    predictions.to_csv(PRED, index=False)
    final = {
        "status": "research_only_no_production_changes",
        "protocol": "M10 is a second-stage false-positive filter. Inputs are only OOT probabilities and binary decisions from all five M7 and all five M8 classifiers for the same class. For each test season, threshold is selected on the immediately prior season using a stage-2 model trained only on earlier seasons; the final stage-2 model is refit on all prior seasons. No odds or target-season outcomes are used.",
        "evaluation_seasons": [2024, 2025, 2026],
        "paired_games_per_class": 3690,
        "specialists": report,
        "guardrails": [
            "M7 and M8 source predictions are walk-forward/out-of-time.",
            "No target-season labels or predictions influence threshold/model fitting.",
            "No odds, spreads, lines, or implied probabilities.",
            "M4 HIGH model is not modified.",
            "Research only; no production edits, merge, or deployment.",
        ],
    }
    REPORT.write_text(json.dumps(final, indent=2), encoding="utf-8")
    print(json.dumps(final, indent=2))


if __name__ == "__main__":
    main()
