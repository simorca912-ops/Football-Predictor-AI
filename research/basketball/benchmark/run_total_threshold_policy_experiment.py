#!/usr/bin/env python3
"""Nested walk-forward class-threshold policy experiment.

Thresholds for low/high are learned only from prior seasons' OOS predictions,
then frozen for the next season. No odds or market inputs are used.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1] / "results"
INPUT = ROOT / "nba_total_three_band_full_context_predictions.csv"
OUTPUT = ROOT / "nba_total_threshold_policy_predictions.csv"
REPORT = ROOT / "nba_total_threshold_policy_metrics.json"
LABELS = ("low", "medium", "high")
POLICIES = {
    "f1_only": {"low": 0.0, "high": 0.0},
    "guarded": {"low": 0.05, "high": 0.45},
    "strict": {"low": 0.10, "high": 0.55},
}


def choose_threshold(y: np.ndarray, p: np.ndarray, precision_floor: float) -> dict:
    y = np.asarray(y, dtype=int)
    p = np.asarray(p, dtype=float)
    candidates = np.unique(np.r_[0.001, np.linspace(0.001, 0.8, 400), p])
    rows = []
    positives = int(y.sum())
    for threshold in candidates:
        pred = p >= threshold
        tp = int(np.sum(pred & (y == 1)))
        fp = int(np.sum(pred & (y == 0)))
        fn = positives - tp
        precision = tp / (tp + fp) if tp + fp else 0.0
        recall = tp / positives if positives else 0.0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
        rows.append((float(threshold), precision, recall, f1, tp + fp))
    eligible = [r for r in rows if r[1] >= precision_floor and r[4] > 0]
    if precision_floor <= 0:
        best = max(rows, key=lambda r: (r[3], r[1], r[0]))
        objective = "max_f1"
    elif eligible:
        best = max(eligible, key=lambda r: (r[2], r[1], r[0]))
        objective = "max_recall_at_precision_floor"
    else:
        best = max(rows, key=lambda r: (r[1], r[2], r[0]))
        objective = "fallback_max_precision_no_floor_met"
    return {"threshold": best[0], "train_precision": best[1],
            "train_recall": best[2], "train_f1": best[3],
            "train_alerts": best[4], "objective": objective,
            "precision_floor": precision_floor, "train_positives": positives}


def metrics(y: np.ndarray, pred: np.ndarray) -> dict:
    y = np.asarray(y, dtype=str)
    pred = np.asarray(pred, dtype=str)
    matrix = [[int(np.sum((y == a) & (pred == b))) for b in LABELS] for a in LABELS]
    recall, precision, f1 = {}, {}, {}
    for i, label in enumerate(LABELS):
        tp = matrix[i][i]
        actual = sum(matrix[i])
        predicted = sum(matrix[r][i] for r in range(3))
        recall[label] = tp / actual if actual else None
        precision[label] = tp / predicted if predicted else 0.0
        r = recall[label] or 0.0
        q = precision[label]
        f1[label] = 2 * q * r / (q + r) if q + r else 0.0
    return {
        "games": len(y),
        "accuracy_pct": float(np.mean(y == pred) * 100),
        "balanced_accuracy_pct": float(np.mean([v for v in recall.values() if v is not None]) * 100),
        "macro_f1_pct": float(np.mean(list(f1.values())) * 100),
        "confusion_matrix_actual_rows_predicted_columns": matrix,
        "class_precision_pct": {k: (v * 100 if v is not None else None) for k, v in precision.items()},
        "class_recall_pct": {k: (v * 100 if v is not None else None) for k, v in recall.items()},
        "class_f1_pct": {k: v * 100 for k, v in f1.items()},
        "predicted_counts": {k: int(np.sum(pred == k)) for k in LABELS},
    }


def apply_policy(frame: pd.DataFrame, low_t: float, high_t: float) -> np.ndarray:
    low = frame.p_low.to_numpy(float) >= low_t
    high = frame.p_high.to_numpy(float) >= high_t
    result = np.full(len(frame), "medium", dtype=object)
    result[low] = "low"
    result[high] = "high"
    both = low & high
    if both.any():
        ix = np.flatnonzero(both)
        low_strength = frame.p_low.to_numpy(float)[ix] / max(low_t, 1e-12)
        high_strength = frame.p_high.to_numpy(float)[ix] / max(high_t, 1e-12)
        result[ix[low_strength >= high_strength]] = "low"
        result[ix[low_strength < high_strength]] = "high"
    return result


def main() -> None:
    if not INPUT.exists():
        raise FileNotFoundError(f"Missing input predictions: {INPUT}")
    df = pd.read_csv(INPUT)
    required = {"model", "season", "actual_band", "p_low", "p_high", "p_medium", "game_id"}
    missing = required - set(df.columns)
    if missing:
        raise RuntimeError(f"Missing prediction columns: {sorted(missing)}")
    df = df[df.model == "full_team_context"].copy()
    if df.empty:
        raise RuntimeError("No full_team_context predictions found")
    df["season"] = df.season.astype(int)
    seasons = sorted(df.season.unique())
    out_rows = []
    report = {
        "status": "research_only_nested_walk_forward_threshold_policy",
        "input": INPUT.name,
        "threshold_selection": "Prior seasons' out-of-sample predictions only; thresholds frozen before each test season.",
        "market_or_odds_features_used": False,
        "production_changed": False,
        "policies": {},
        "excluded_first_season": None,
    }
    for policy_name, floors in POLICIES.items():
        policy_parts = []
        season_reports = {}
        for season in seasons:
            train = df[df.season < season]
            test = df[df.season == season].copy()
            if train.empty:
                report["excluded_first_season"] = int(season)
                continue
            thresholds = {}
            for label in ("low", "high"):
                y_train = (train.actual_band.to_numpy() == label).astype(int)
                thresholds[label] = choose_threshold(y_train, train[f"p_{label}"].to_numpy(float), floors[label])
            pred = apply_policy(test, thresholds["low"]["threshold"], thresholds["high"]["threshold"])
            test["policy"] = policy_name
            test["predicted_policy_band"] = pred
            test["low_threshold"] = thresholds["low"]["threshold"]
            test["high_threshold"] = thresholds["high"]["threshold"]
            policy_parts.append(test)
            season_reports[str(int(season))] = {
                "train_seasons": sorted(int(x) for x in train.season.unique()),
                "thresholds": thresholds,
                "metrics": metrics(test.actual_band.to_numpy(), pred),
            }
        if not policy_parts:
            continue
        combined = pd.concat(policy_parts, ignore_index=True)
        report["policies"][policy_name] = {
            "precision_floors": floors,
            "seasons": season_reports,
            "pooled_oos": metrics(combined.actual_band.to_numpy(), combined.predicted_policy_band.to_numpy()),
        }
        out_rows.append(combined)
    if not out_rows:
        raise RuntimeError("No nested walk-forward policy results produced")
    out = pd.concat(out_rows, ignore_index=True)
    out.to_csv(OUTPUT, index=False)
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
