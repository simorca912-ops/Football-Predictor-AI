#!/usr/bin/env python3
"""M7: independent LOW and MEDIUM one-vs-rest specialists with temporal calibration.

HIGH/XGBoost M4 is deliberately frozen and not retrained or overwritten here.
Research-only: this script does not alter M0 score predictions or production.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, ExtraTreesClassifier, RandomForestClassifier
from sklearn.pipeline import Pipeline
from sklearn.utils.class_weight import compute_sample_weight
from sklearn.metrics import precision_score, recall_score, f1_score, accuracy_score
from run_adaptive_ensemble import make_preprocessor, LABELS, META, SEED

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED = ROOT / "nba_m7_low_medium_specialist_predictions.csv"
REPORT = ROOT / "nba_m7_low_medium_specialist_report.json"
CLASSES = ["low_under_200", "medium_200_224"]
ALL_BUCKETS = ["low_under_200", "medium_200_224", "high_225_plus"]
THRESHOLD_GRID = np.round(np.arange(0.10, 0.901, 0.01), 2)
CLASSIFIERS = ["histgb", "extratrees", "randomforest", "xgboost", "catboost"]


def bucket(total: float) -> str:
    if total < 200:
        return ALL_BUCKETS[0]
    if total < 225:
        return ALL_BUCKETS[1]
    return ALL_BUCKETS[2]


def build_model(name: str, cols: list[str]) -> Pipeline:
    prep = make_preprocessor(cols)
    if name == "histgb":
        est = HistGradientBoostingClassifier(max_iter=350, learning_rate=0.04,
            max_leaf_nodes=15, l2_regularization=4.0, min_samples_leaf=35,
            random_state=SEED)
    elif name == "extratrees":
        est = ExtraTreesClassifier(n_estimators=500, min_samples_leaf=8,
            max_features=0.8, n_jobs=2, random_state=SEED)
    elif name == "randomforest":
        est = RandomForestClassifier(n_estimators=400, min_samples_leaf=10,
            max_features=0.8, n_jobs=2, random_state=SEED)
    elif name == "xgboost":
        from xgboost import XGBClassifier
        est = XGBClassifier(n_estimators=350, max_depth=4, learning_rate=0.04,
            subsample=0.85, colsample_bytree=0.85, min_child_weight=8,
            reg_lambda=5.0, objective="binary:logistic", eval_metric="logloss",
            random_state=SEED, n_jobs=2, tree_method="hist")
    elif name == "catboost":
        from catboost import CatBoostClassifier
        est = CatBoostClassifier(iterations=350, depth=5, learning_rate=0.04,
            l2_leaf_reg=5.0, loss_function="Logloss", random_seed=SEED,
            verbose=False, thread_count=2, allow_writing_files=False)
    else:
        raise ValueError(name)
    return Pipeline([("prep", prep), ("model", est)])


def positive_probability(model: Pipeline, frame: pd.DataFrame, cols: list[str]) -> np.ndarray:
    probs = model.predict_proba(frame[cols])
    classes = list(model.named_steps["model"].classes_)
    return probs[:, classes.index(1)]


def choose_threshold(y: np.ndarray, p: np.ndarray) -> tuple[float, float]:
    best = (-1.0, -1.0, -1.0)
    best_t = 0.50
    for t in THRESHOLD_GRID:
        pred = (p >= t).astype(int)
        precision = precision_score(y, pred, zero_division=0)
        recall = recall_score(y, pred, zero_division=0)
        f1 = f1_score(y, pred, zero_division=0)
        # Primary objective F1; tie-break toward higher precision, then threshold nearer 0.5.
        score = (float(f1), float(precision), -abs(float(t) - 0.50))
        if score > best:
            best, best_t = score, float(t)
    return best_t, float(best[0])


def binary_metrics(y: np.ndarray, pred: np.ndarray) -> dict:
    return {
        "games": int(len(y)),
        "actual_positive_games": int(y.sum()),
        "predicted_positive_games": int(pred.sum()),
        "accuracy_pct": float(accuracy_score(y, pred) * 100),
        "precision_pct": float(precision_score(y, pred, zero_division=0) * 100),
        "recall_pct": float(recall_score(y, pred, zero_division=0) * 100),
        "f1_pct": float(f1_score(y, pred, zero_division=0) * 100),
        "false_positive": int(((y == 0) & (pred == 1)).sum()),
        "false_negative": int(((y == 1) & (pred == 0)).sum()),
    }


def fit_binary(name: str, train: pd.DataFrame, test: pd.DataFrame,
               target_class: str, cols: list[str]) -> tuple[Pipeline, np.ndarray]:
    y = (train.actual_bucket == target_class).astype(int).to_numpy()
    if len(np.unique(y)) != 2:
        raise RuntimeError(f"Binary training fold lacks both classes: {target_class}")
    weights = compute_sample_weight(class_weight="balanced", y=y)
    model = build_model(name, cols)
    model.fit(train[cols], y, model__sample_weight=weights)
    return model, positive_probability(model, test, cols)


def main() -> None:
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    forbidden_labels = set(LABELS + META + ["season"])
    cols = [c for c in df.columns if c not in forbidden_labels and not c.startswith("actual_")]
    forbidden = [c for c in cols if any(token in c.lower() for token in
        ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker", "market_line"))]
    leaked = [c for c in cols if c.startswith("actual_") or c == "target_bucket"]
    if forbidden or leaked:
        raise RuntimeError(f"Feature contract failed: market={forbidden}, outcome={leaked}")
    df = df.replace([np.inf, -np.inf], np.nan)
    df["actual_bucket"] = df.actual_total_points.map(bucket)
    outputs, fold_meta = [], []

    # Test seasons 2022-2026. For each test season, calibrate its threshold
    # using two prior walk-forward seasons only. Each calibration season's model
    # is trained on its own five preceding seasons, so calibration probabilities
    # are genuinely out-of-time, not in-sample predictions.
    for test_season in range(2022, 2027):
        train_final = df[df.season.between(test_season - 5, test_season - 1)].copy()
        if len(train_final) < 1500:
            raise RuntimeError(f"Insufficient final training rows for {test_season}")
        test = df[df.season == test_season].copy()
        if test.empty:
            raise RuntimeError(f"Missing test season {test_season}")

        for classifier in CLASSIFIERS:
            for target_class in CLASSES:
                cal_frames = []
                for cal_season in [test_season - 2, test_season - 1]:
                    cal_train = df[df.season.between(cal_season - 5, cal_season - 1)].copy()
                    cal_test = df[df.season == cal_season].copy()
                    if len(cal_train) < 1500 or cal_test.empty:
                        raise RuntimeError(f"Insufficient temporal calibration fold {classifier}/{target_class}/{cal_season}")
                    _, cal_prob = fit_binary(classifier, cal_train, cal_test, target_class, cols)
                    cal_frames.append(pd.DataFrame({
                        "actual": (cal_test.actual_bucket == target_class).astype(int).to_numpy(),
                        "probability": cal_prob,
                        "season": cal_season,
                    }))
                calibration = pd.concat(cal_frames, ignore_index=True)
                cal_y = calibration.actual.to_numpy(int)
                cal_p = calibration.probability.to_numpy(float)
                positives = int(cal_y.sum())
                if positives < 40:
                    raise RuntimeError(f"Too few calibration positives for stable threshold: {classifier}/{target_class}/{test_season}={positives}")
                threshold, cal_f1 = choose_threshold(cal_y, cal_p)

                final_y = (train_final.actual_bucket == target_class).astype(int).to_numpy()
                if len(np.unique(final_y)) != 2:
                    raise RuntimeError(f"Final training fold lacks both classes: {classifier}/{target_class}/{test_season}")
                final_weights = compute_sample_weight(class_weight="balanced", y=final_y)
                final_model = build_model(classifier, cols)
                final_model.fit(train_final[cols], final_y, model__sample_weight=final_weights)
                test_prob = positive_probability(final_model, test, cols)
                test_pred = (test_prob >= threshold).astype(int)

                part = pd.DataFrame({
                    "season": test.season.astype(int).to_numpy(),
                    "game_id": test.game_id.astype(str).to_numpy(),
                    "game_date": test.game_date.astype(str).to_numpy(),
                    "actual_bucket": test.actual_bucket.to_numpy(),
                    "classifier": classifier,
                    "specialist_class": target_class,
                    "probability": test_prob,
                    "threshold": threshold,
                    "predicted_positive": test_pred,
                    "calibration_games": int(len(calibration)),
                    "calibration_positive_games": positives,
                    "calibration_macro_window_f1_pct": cal_f1 * 100,
                })
                outputs.append(part)
                fold_meta.append({
                    "test_season": test_season, "classifier": classifier,
                    "specialist_class": target_class,
                    "final_train_seasons": [test_season - 5, test_season - 1],
                    "calibration_seasons": [test_season - 2, test_season - 1],
                    "calibration_games": int(len(calibration)),
                    "calibration_positive_games": positives,
                    "threshold": threshold,
                    "calibration_f1_pct": cal_f1 * 100,
                    "test_games": int(len(test)),
                })

    pred = pd.concat(outputs, ignore_index=True)
    pred.to_csv(PRED, index=False)
    reports = {}
    for classifier, group in pred.groupby("classifier"):
        reports[classifier] = {}
        for target_class in CLASSES:
            g = group[group.specialist_class == target_class]
            y = (g.actual_bucket == target_class).astype(int).to_numpy()
            p = g.predicted_positive.to_numpy(int)
            h = g[g.season == 2026]
            yh = (h.actual_bucket == target_class).astype(int).to_numpy()
            reports[classifier][target_class] = {
                "walk_forward_2022_2026": binary_metrics(y, p),
                "holdout_2026": binary_metrics(yh, h.predicted_positive.to_numpy(int)),
            }

    # Paired evaluation cohort is exact across all classifier/class outputs.
    ref = pred[(pred.classifier == "histgb") & (pred.specialist_class == CLASSES[0])]
    expected = set(zip(ref.season.astype(int), ref.game_id.astype(str)))
    for classifier in CLASSIFIERS:
        for target_class in CLASSES:
            g = pred[(pred.classifier == classifier) & (pred.specialist_class == target_class)]
            keys = set(zip(g.season.astype(int), g.game_id.astype(str)))
            if keys != expected:
                raise RuntimeError(f"Unpaired specialist evaluation: {classifier}/{target_class}")

    report = {
        "status": "research_only_no_production_changes",
        "protocol": "Two independent one-vs-rest binary specialists (LOW and MEDIUM). For each test season, the threshold is selected by F1 on two prior out-of-time calibration seasons; each calibration season is predicted by a model trained only on its own five preceding seasons. Final test model trains on the five seasons before test. HIGH XGBoost M4 remains frozen and is not modified.",
        "evaluation_seasons": [2022, 2023, 2024, 2025, 2026],
        "holdout_2026_games": int(pred[(pred.classifier == "histgb") & (pred.specialist_class == CLASSES[0]) & (pred.season == 2026)].shape[0]),
        "feature_count": len(cols),
        "bucket_definitions": {"low_under_200": "<200", "medium_200_224": "200-224", "high_225_plus": ">=225"},
        "specialists": reports,
        "folds": fold_meta,
        "paired_game_key_audit": {"exact_same_test_games_for_all_specialists": True,
                                  "paired_test_games": int(len(expected))},
        "guardrails": [
            "No odds, lines, spreads, or implied probabilities.",
            "No actual outcomes, realized pace, or target-game player rows in features.",
            "All team/player features come from the pregame-only audited dataset.",
            "Calibration uses only prior out-of-time seasons, never the target test season.",
            "HIGH XGBoost M4 is frozen; no retraining or overwriting.",
            "M0 score regression and all production code remain unchanged.",
            "Research-only; no merge, deployment, or automatic activation."
        ],
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": report["status"], "evaluation_seasons": report["evaluation_seasons"],
        "paired_test_games": report["paired_game_key_audit"]["paired_test_games"],
        "classifiers": CLASSIFIERS, "report": str(REPORT), "predictions": str(PRED)
    }, indent=2))


if __name__ == "__main__":
    main()
