#!/usr/bin/env python3
"""Research-only direct NBA binary classifier for full-game total >=225.

Trains directly on pregame score features, with expanding chronological folds.
Compares against unchanged M4 three-bucket predictions collapsed to binary and
M9 three-class predictions collapsed to binary on identical 2024-2026 games.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import (accuracy_score, balanced_accuracy_score,
    classification_report, confusion_matrix, f1_score, brier_score_loss, log_loss)
from sklearn.utils.class_weight import compute_sample_weight
from run_m4_bucket_classifier import build_model

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
M4 = ROOT / "nba_m4_bucket_classifier_predictions.csv"
M9 = ROOT / "nba_m9_calibrated_arbitration_predictions.csv"
OUT = ROOT / "nba_binary_225_under_over_predictions.csv"
REPORT = ROOT / "nba_binary_225_under_over_report.json"
TEST_SEASONS = (2024, 2025, 2026)
MODELS = ("histgb", "extratrees", "randomforest", "xgboost", "catboost")
LABELS = ("UNDER_225", "OVER_225")


def normalize_game_id(value):
    if pd.isna(value):
        return None
    raw = str(value).strip()
    if raw.endswith('.0') and raw[:-2].isdigit():
        raw = raw[:-2]
    return raw.zfill(10) if raw.isdigit() else raw


def normalize_ids(values):
    return values.map(normalize_game_id)


def binary_metrics(actual, predicted, probability=None):
    actual = np.asarray(actual, dtype=int)
    predicted = np.asarray(predicted, dtype=int)
    rep = classification_report(actual, predicted, labels=[0, 1],
                                target_names=LABELS, output_dict=True,
                                zero_division=0)
    cm = confusion_matrix(actual, predicted, labels=[0, 1])
    result = {
        "games": int(len(actual)),
        "accuracy_pct": float(accuracy_score(actual, predicted) * 100),
        "balanced_accuracy_pct": float(balanced_accuracy_score(actual, predicted) * 100),
        "macro_f1_pct": float(f1_score(actual, predicted, average="macro", zero_division=0) * 100),
        "per_class": {
            label: {
                "precision_pct": float(rep[label]["precision"] * 100),
                "recall_pct": float(rep[label]["recall"] * 100),
                "f1_pct": float(rep[label]["f1-score"] * 100),
                "support": int(rep[label]["support"]),
            } for label in LABELS
        },
        "confusion_matrix_actual_rows_predicted_columns": cm.tolist(),
        "actual_over_rate_pct": float(actual.mean() * 100),
        "predicted_over_rate_pct": float(predicted.mean() * 100),
    }
    if probability is not None:
        p = np.clip(np.asarray(probability, dtype=float), 1e-6, 1 - 1e-6)
        result["probability_metrics"] = {
            "brier": float(brier_score_loss(actual, p)),
            "log_loss": float(log_loss(actual, p, labels=[0, 1])),
        }
    return result


def paired_bootstrap_delta(actual, candidate, reference, n_boot=5000, seed=2252026):
    actual = np.asarray(actual, dtype=int)
    candidate = np.asarray(candidate, dtype=int)
    reference = np.asarray(reference, dtype=int)
    rng = np.random.default_rng(seed)
    by_class = [np.flatnonzero(actual == c) for c in (0, 1)]
    if any(len(x) == 0 for x in by_class):
        raise RuntimeError("Both binary classes are required for stratified bootstrap")
    vals = {"accuracy": [], "balanced_accuracy": [], "macro_f1": []}
    for _ in range(n_boot):
        idx = np.concatenate([rng.choice(x, size=len(x), replace=True) for x in by_class])
        y, cp, rp = actual[idx], candidate[idx], reference[idx]
        vals["accuracy"].append(accuracy_score(y, cp) - accuracy_score(y, rp))
        vals["balanced_accuracy"].append(balanced_accuracy_score(y, cp) - balanced_accuracy_score(y, rp))
        vals["macro_f1"].append(f1_score(y, cp, average="macro", zero_division=0) -
                                f1_score(y, rp, average="macro", zero_division=0))
    return {
        name: {
            "delta_percentage_points": float((score(candidate, actual) - score(reference, actual)) * 100),
            "ci_95_low_percentage_points": float(np.quantile(samples, .025) * 100),
            "ci_95_high_percentage_points": float(np.quantile(samples, .975) * 100),
            "bootstrap_replicates": n_boot,
        }
        for name, samples in vals.items()
        for score in [{
            "accuracy": lambda pred, y: accuracy_score(y, pred),
            "balanced_accuracy": lambda pred, y: balanced_accuracy_score(y, pred),
            "macro_f1": lambda pred, y: f1_score(y, pred, average="macro", zero_division=0),
        }[name]]
    }


def main():
    for path in (DATA, M4, M9):
        if not path.exists():
            raise FileNotFoundError(f"Required research input missing: {path}")
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).copy()
    required = {"season", "game_id", "actual_total_points"}
    if not required.issubset(df.columns):
        raise RuntimeError(f"Pregame feature dataset missing: {sorted(required-set(df.columns))}")
    df["season"] = df.season.astype(int)
    df["game_id"] = normalize_ids(df.game_id)
    if df.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate canonical season/game keys")
    df["actual_binary"] = (pd.to_numeric(df.actual_total_points, errors="raise") >= 225).astype(int)
    from run_adaptive_ensemble import LABELS as META_LABELS, META, SEED
    feature_cols = [c for c in df.columns
                    if c not in set(META_LABELS + META + ["season", "actual_total_points", "actual_binary"])
                    and not c.startswith("actual_")]
    forbidden = [c for c in feature_cols if any(k in c.lower() for k in
                 ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker"))]
    if forbidden:
        raise RuntimeError(f"Forbidden market features detected: {forbidden}")
    df = df.replace([np.inf, -np.inf], np.nan)

    m4 = pd.read_csv(M4)
    m4 = m4[(m4.classifier == "xgboost") & m4.season.isin(TEST_SEASONS)].copy()
    m4["season"] = m4.season.astype(int)
    m4["game_id"] = normalize_ids(m4.game_id)
    if m4.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate M4 comparison keys")
    m4["m4_binary"] = (m4.predicted_bucket == "high_225_plus").astype(int)
    m4["m4_actual_binary"] = (m4.actual_bucket == "high_225_plus").astype(int)

    m9 = pd.read_csv(M9)
    m9 = m9[m9.season.isin(TEST_SEASONS)].copy()
    m9["season"] = m9.season.astype(int)
    m9["game_id"] = normalize_ids(m9.game_id)
    if m9.duplicated(["method", "season", "game_id"]).any():
        raise RuntimeError("Duplicate M9 method/game comparison keys")
    m9["m9_actual_binary"] = (m9.actual_bucket == "high_225_plus").astype(int)

    outputs = []
    fold_reports = []
    for season in TEST_SEASONS:
        train = df[df.season < season].copy()
        test = df[df.season == season].copy()
        if len(test) != 1230 or len(train) < 1500:
            raise RuntimeError(f"Unexpected fold sizes for {season}: train={len(train)}, test={len(test)}")
        y_train = train.actual_binary.to_numpy(dtype=int)
        y_test = test.actual_binary.to_numpy(dtype=int)
        fold_part = test[["season", "game_id", "game_date", "actual_binary"]].copy()
        fold_part["actual_label"] = np.where(y_test == 1, LABELS[1], LABELS[0])
        model_metrics = {}
        for name in MODELS:
            model = build_model(name, feature_cols)
            estimator = model.named_steps['model']
            if name == 'xgboost':
                estimator.set_params(objective='binary:logistic', eval_metric='logloss')
            elif name == 'catboost':
                estimator.set_params(loss_function='Logloss')
            weights = compute_sample_weight(class_weight="balanced", y=y_train)
            model.fit(train[feature_cols], y_train, model__sample_weight=weights)
            estimator = model.named_steps["model"]
            classes = list(estimator.classes_)
            if 1 not in classes:
                raise RuntimeError(f"{name} did not learn the OVER class")
            p_over = model.predict_proba(test[feature_cols])[:, classes.index(1)]
            pred = (p_over >= 0.5).astype(int)
            fold_part[f"{name}_p_over"] = p_over
            fold_part[f"{name}_prediction"] = pred
            model_metrics[name] = binary_metrics(y_test, pred, p_over)
        outputs.append(fold_part)
        fold_reports.append({"test_season": season, "train_seasons": sorted(train.season.unique().tolist()),
                             "train_games": len(train), "test_games": len(test),
                             "actual_under_games": int((y_test == 0).sum()),
                             "actual_over_games": int((y_test == 1).sum()),
                             "direct_binary_models": model_metrics})

    direct = pd.concat(outputs, ignore_index=True)
    if direct.duplicated(["season", "game_id"]).any() or len(direct) != 3690:
        raise RuntimeError("Direct binary predictions do not cover exactly 3690 unique held-out games")

    keys = ["season", "game_id"]
    canonical = df[df.season.isin(TEST_SEASONS)][keys + ["actual_binary"]]
    if len(canonical) != 3690:
        raise RuntimeError("Canonical held-out cohort size mismatch")


    predictions = direct.copy()
    predictions = predictions.merge(m4[keys + ["m4_binary", "m4_actual_binary"]], on=keys, validate="one_to_one")
    if not (predictions.actual_binary == predictions.m4_actual_binary).all():
        raise RuntimeError("M4 actual labels disagree with canonical binary targets")
    predictions = predictions.drop(columns=["m4_actual_binary"])
    m9_original = m9[m9.method == "platt"][keys + ["original_m9_two_season_prediction", "m9_actual_binary"]].drop_duplicates(keys)
    if len(m9_original) != 3690:
        raise RuntimeError("M9 original comparison cohort is incomplete")
    predictions = predictions.merge(m9_original, on=keys, validate="one_to_one")
    if not (predictions.actual_binary == predictions.m9_actual_binary).all():
        raise RuntimeError("M9 actual labels disagree with canonical binary targets")
    predictions = predictions.drop(columns=["m9_actual_binary"])
    predictions["m9_original_binary"] = (predictions.original_m9_two_season_prediction == "high_225_plus").astype(int)
    predictions.to_csv(OUT, index=False)

    y = predictions.actual_binary.to_numpy(dtype=int)
    comparison_predictions = {"M4_XGBoost_collapsed": predictions.m4_binary.to_numpy(dtype=int),
        "M9_original_collapsed": predictions.m9_original_binary.to_numpy(dtype=int)}
    for name in MODELS:
        comparison_predictions[f"Direct_binary_{name}"] = predictions[f"{name}_prediction"].to_numpy(dtype=int)
    for method in ("isotonic", "platt"):
        sub = m9[m9.method == method][keys + ["prediction", "m9_actual_binary"]].copy()
        if len(sub) != 3690 or sub.duplicated(keys).any():
            raise RuntimeError(f"M9 {method} coverage/key mismatch")
        aligned = predictions[keys + ["actual_binary"]].merge(
            sub, on=keys, how="left", validate="one_to_one", indicator=True)
        if not (aligned["_merge"] == "both").all():
            raise RuntimeError(f"M9 {method} is missing comparison games")
        if not (aligned.actual_binary == aligned.m9_actual_binary).all():
            raise RuntimeError(f"M9 {method} actual labels disagree with canonical targets")
        comparison_predictions[f"M9_{method}_collapsed"] = (
            aligned.prediction.to_numpy() == "high_225_plus").astype(int)

    pooled = {name: binary_metrics(y, pred,
                predictions[f"{name.split('_')[-1]}_p_over"].to_numpy()
                if name.startswith("Direct_binary_") else None)
              for name, pred in comparison_predictions.items()}
    reference = comparison_predictions["M9_original_collapsed"]
    paired = {name: paired_bootstrap_delta(y, pred, reference)
              for name, pred in comparison_predictions.items() if name != "M9_original_collapsed"}
    report = {
        "status": "research_only_no_production_changes",
        "target": "Full-game combined points: UNDER_225 means total <225; OVER_225 means total >=225.",
        "boundary_rule": "Exactly 225 points is OVER_225.",
        "protocol": "Direct binary classifiers are trained on the pregame-only feature dataset using expanding chronological training (all seasons before each held-out season). Test seasons 2024, 2025, and 2026 are untouched. All comparisons use the identical 3690 game IDs. M4 and M9 are unchanged three-class predictions collapsed to binary only for comparison.",
        "games": 3690,
        "feature_count": len(feature_cols),
        "direct_models": list(MODELS),
        "pooled_2024_2026": pooled,
        "paired_bootstrap_vs_m9_original": paired,
        "per_season": fold_reports,
        "guardrails": ["No odds, lines, spreads, or implied probabilities in features.",
            "No target-season outcomes in fitting.", "M4/M9 source predictions are read-only.",
            "No changes to production or M0.", "No merge, activation, or deployment.",
            "Threshold fixed at 0.50; no target-season threshold tuning."]
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "games": report["games"],
                      "pooled_2024_2026": pooled, "paired_bootstrap_vs_m9_original": paired,
                      "per_season": fold_reports}, indent=2))


if __name__ == "__main__":
    main()
