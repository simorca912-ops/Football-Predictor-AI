#!/usr/bin/env python3
"""Temporal calibration transfer study for NBA combined total >=225.

For each untouched test season, rolling OOF probabilities are generated using
only earlier seasons. The calibrator is fitted on earlier OOF seasons, while
the latest OOF season is reserved solely for threshold selection. The final
base model is refit on all pre-test games; calibrator and threshold are then
applied unchanged to the untouched test season.
Research only. No production imports or files are modified.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score, balanced_accuracy_score, f1_score, classification_report,
    confusion_matrix, brier_score_loss, log_loss,
)
from run_binary_225_rolling_oof import (
    DATA, TEST_SEASONS, OOF_START_SEASON, MODELS, THRESHOLDS,
    normalize_id, fit_model, prob_over, metrics, choose_threshold,
)

ROOT = Path("research/basketball/results")
OUT = ROOT / "nba_binary_225_temporal_calibration_predictions.csv"
REPORT = ROOT / "nba_binary_225_temporal_calibration_report.json"

def fit_calibrator(kind, p, y):
    p = np.clip(np.asarray(p, float), 1e-6, 1 - 1e-6)
    y = np.asarray(y, int)
    if kind == "raw":
        return None
    if kind == "platt":
        model = LogisticRegression(C=1e6, solver="lbfgs", max_iter=2000)
        model.fit(p.reshape(-1, 1), y)
        return model
    if kind == "isotonic":
        model = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip")
        model.fit(p, y)
        return model
    raise ValueError(kind)

def apply_calibrator(kind, model, p):
    p = np.clip(np.asarray(p, float), 1e-6, 1 - 1e-6)
    if kind == "raw":
        return p
    if kind == "platt":
        return model.predict_proba(p.reshape(-1, 1))[:, 1]
    return np.clip(model.predict(p), 1e-6, 1 - 1e-6)

def select_threshold(y, p):
    scored = []
    for t in THRESHOLDS:
        m = metrics(y, p, float(t))
        scored.append((m["balanced_accuracy_pct"], m["macro_f1_pct"], -abs(float(t)-0.5), float(t)))
    return max(scored)[3]

def main():
    if not DATA.exists():
        raise FileNotFoundError(DATA)
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).copy()
    required = {"season", "game_id", "game_date", "actual_total_points"}
    if not required.issubset(df.columns):
        raise RuntimeError(f"Missing columns: {required-set(df.columns)}")
    df["season"] = df.season.astype(int)
    df["game_id"] = df.game_id.map(normalize_id)
    if df.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate season/game key")
    df["target"] = (pd.to_numeric(df.actual_total_points, errors="raise") >= 225).astype(int)
    from run_adaptive_ensemble import LABELS as META_LABELS, META
    excluded = set(META_LABELS + META + ["season", "actual_total_points", "target"])
    cols = [c for c in df.columns if c not in excluded and not c.startswith("actual_")]
    forbidden = [c for c in cols if any(k in c.lower() for k in
        ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker"))]
    if forbidden:
        raise RuntimeError(f"Forbidden market features: {forbidden}")
    df = df.replace([np.inf, -np.inf], np.nan)

    rows, folds = [], []
    for test_season in TEST_SEASONS:
        pretest = df[df.season < test_season].copy()
        test = df[df.season == test_season].copy()
        oof_seasons = list(range(OOF_START_SEASON, test_season))
        if len(test) != 1230:
            raise RuntimeError(f"Expected 1230 test games in {test_season}, got {len(test)}")
        if len(oof_seasons) < 3:
            raise RuntimeError("Need at least three OOF seasons for temporal calibration split")
        calibration_seasons = oof_seasons[:-1]
        threshold_season = oof_seasons[-1]
        fold = {
            "test_season": test_season,
            "oof_seasons": oof_seasons,
            "calibration_fit_seasons": calibration_seasons,
            "threshold_selection_season": threshold_season,
            "test_games": len(test),
            "models": {},
        }
        for name in MODELS:
            oof_parts = []
            for val_season in oof_seasons:
                train = df[df.season < val_season]
                val = df[df.season == val_season]
                if len(train) < 10000 or len(val) < 1000:
                    raise RuntimeError(f"Invalid OOF fold {name}/{val_season}: train={len(train)}, val={len(val)}")
                model = fit_model(name, cols, train)
                part = val[["season", "game_id", "game_date", "target"]].copy()
                part["p_over"] = prob_over(model, val[cols])
                oof_parts.append(part)
            oof = pd.concat(oof_parts, ignore_index=True).sort_values(["season", "game_date", "game_id"])
            if oof.duplicated(["season", "game_id"]).any():
                raise RuntimeError("Duplicate OOF game keys")
            cal_train = oof[oof.season.isin(calibration_seasons)]
            threshold_val = oof[oof.season == threshold_season]
            if len(cal_train) < 2000 or len(threshold_val) < 1000:
                raise RuntimeError("Insufficient temporal calibration/threshold samples")
            final_model = fit_model(name, cols, pretest)
            p_test_raw = prob_over(final_model, test[cols])
            fold["models"][name] = {}
            for kind in ("raw", "platt", "isotonic"):
                if kind == "raw":
                    calibrator = None
                else:
                    calibrator = fit_calibrator(kind, cal_train.p_over.to_numpy(), cal_train.target.to_numpy())
                p_val = apply_calibrator(kind, calibrator, threshold_val.p_over.to_numpy())
                threshold = select_threshold(threshold_val.target.to_numpy(), p_val)
                p_test = apply_calibrator(kind, calibrator, p_test_raw)
                result = metrics(test.target.to_numpy(), p_test, threshold)
                result.update({
                    "model": name,
                    "calibration": kind,
                    "threshold": float(threshold),
                    "calibration_fit_games": int(len(cal_train)),
                    "threshold_selection_games": int(len(threshold_val)),
                    "calibration_fit_seasons": calibration_seasons,
                    "threshold_selection_season": threshold_season,
                })
                fold["models"][name][kind] = result
                pred = (p_test >= threshold).astype(int)
                part = test[["season", "game_id", "game_date", "target"]].copy()
                part["model_variant"] = name
                part["calibration"] = kind
                part["p_over"] = p_test
                part["threshold"] = threshold
                part["prediction"] = pred
                rows.append(part)
        folds.append(fold)

    predictions = pd.concat(rows, ignore_index=True)
    predictions.to_csv(OUT, index=False)
    report = {
        "status": "research_only_no_production_changes",
        "target": "UNDER_225 means combined game points <225; OVER_225 means >=225; exactly 225 is OVER.",
        "test_seasons": list(TEST_SEASONS),
        "total_test_games": int(len(predictions) // (len(MODELS) * 3)),
        "feature_count": len(cols),
        "protocol": (
            "For each untouched test season, generate rolling OOF predictions for all earlier seasons from 2021. "
            "Fit Platt or isotonic calibration only on earlier OOF seasons, reserve the latest OOF season solely "
            "for threshold selection, then refit the base model on all pre-test games and evaluate the untouched "
            "test season. Raw probabilities use the same latest-season-only threshold selection. "
            "No test-season outcomes influence fitting, calibration, or threshold choice."
        ),
        "results_by_test_season": folds,
        "guardrails": [
            "No odds, spreads, totals lines or implied probabilities as features.",
            "No test-season outcomes used for fitting, calibration or threshold selection.",
            "M4/M9 and production/M0 remain untouched.",
            "Research only; no merge, activation or deployment.",
        ],
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    main()
