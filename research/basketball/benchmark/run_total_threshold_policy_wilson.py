#!/usr/bin/env python3
"""Nested walk-forward threshold policies with Wilson precision safeguards.

Thresholds are learned only from prior seasons' out-of-sample predictions.
If the prior sample is too small or no threshold clears the Wilson lower-bound
precision floor, the policy abstains instead of silently violating the floor.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1] / "results"
INPUT = ROOT / "nba_total_three_band_full_context_predictions.csv"
OUTPUT = ROOT / "nba_total_threshold_policy_wilson_predictions.csv"
REPORT = ROOT / "nba_total_threshold_policy_wilson_metrics.json"
LABELS = ("low", "medium", "high")
MIN_TRAIN_POSITIVES = 25
Z = 1.96
POLICIES = {
    "wilson_guarded": {"low": 0.05, "high": 0.30},
    "wilson_strict": {"low": 0.10, "high": 0.40},
}


def wilson_lower(successes: int, trials: int, z: float = Z) -> float:
    if trials <= 0:
        return 0.0
    p = successes / trials
    z2 = z * z
    denom = 1.0 + z2 / trials
    center = p + z2 / (2.0 * trials)
    margin = z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * trials)) / trials)
    return max(0.0, (center - margin) / denom)


def choose_threshold(y: np.ndarray, p: np.ndarray, precision_floor: float) -> dict:
    y = np.asarray(y, dtype=int)
    p = np.asarray(p, dtype=float)
    positives = int(y.sum())
    if positives < MIN_TRAIN_POSITIVES:
        return {
            "threshold": 1.0000001, "status": "abstain_insufficient_prior_positives",
            "train_positives": positives, "min_train_positives": MIN_TRAIN_POSITIVES,
            "precision_floor": precision_floor, "train_alerts": 0,
            "train_precision": None, "train_precision_wilson_lower": None,
            "train_recall": 0.0,
        }
    candidates = np.unique(np.r_[0.001, np.linspace(0.001, 0.8, 400), p])
    eligible = []
    for threshold in candidates:
        pred = p >= threshold
        n = int(pred.sum())
        if not n:
            continue
        tp = int(np.sum(pred & (y == 1)))
        precision = tp / n
        lower = wilson_lower(tp, n)
        recall = tp / positives
        if lower >= precision_floor:
            eligible.append((recall, lower, precision, float(threshold), n, tp))
    if not eligible:
        return {
            "threshold": 1.0000001, "status": "abstain_no_threshold_clears_wilson_floor",
            "train_positives": positives, "min_train_positives": MIN_TRAIN_POSITIVES,
            "precision_floor": precision_floor, "train_alerts": 0,
            "train_precision": None, "train_precision_wilson_lower": None,
            "train_recall": 0.0,
        }
    best = max(eligible, key=lambda r: (r[0], r[1], r[2], r[3]))
    recall, lower, precision, threshold, alerts, tp = best
    return {
        "threshold": threshold, "status": "threshold_selected",
        "train_positives": positives, "min_train_positives": MIN_TRAIN_POSITIVES,
        "precision_floor": precision_floor, "train_alerts": alerts,
        "train_true_positives": tp, "train_precision": precision,
        "train_precision_wilson_lower": lower, "train_recall": recall,
    }


def score_metrics(y: np.ndarray, pred: np.ndarray) -> dict:
    y = np.asarray(y, dtype=str)
    pred = np.asarray(pred, dtype=str)
    matrix = [[int(np.sum((y == a) & (pred == b))) for b in LABELS] for a in LABELS]
    precision, recall, f1 = {}, {}, {}
    for i, label in enumerate(LABELS):
        tp = matrix[i][i]
        actual = sum(matrix[i])
        predicted = sum(matrix[r][i] for r in range(3))
        recall[label] = tp / actual if actual else None
        precision[label] = tp / predicted if predicted else 0.0
        r, q = recall[label] or 0.0, precision[label]
        f1[label] = 2 * q * r / (q + r) if q + r else 0.0
    return {
        "games": len(y), "accuracy_pct": float(np.mean(y == pred) * 100),
        "balanced_accuracy_pct": float(np.mean([v for v in recall.values() if v is not None]) * 100),
        "macro_f1_pct": float(np.mean(list(f1.values())) * 100),
        "confusion_matrix_actual_rows_predicted_columns": matrix,
        "class_precision_pct": {k: v * 100 for k, v in precision.items()},
        "class_recall_pct": {k: (v * 100 if v is not None else None) for k, v in recall.items()},
        "class_f1_pct": {k: v * 100 for k, v in f1.items()},
        "predicted_counts": {k: int(np.sum(pred == k)) for k in LABELS},
    }


def apply_policy(frame: pd.DataFrame, low_t: float, high_t: float) -> np.ndarray:
    low_p = frame.p_low.to_numpy(float)
    high_p = frame.p_high.to_numpy(float)
    low, high = low_p >= low_t, high_p >= high_t
    result = np.full(len(frame), "medium", dtype=object)
    result[low] = "low"
    result[high] = "high"
    both = low & high
    if both.any():
        ix = np.flatnonzero(both)
        low_strength = low_p[ix] / max(low_t, 1e-12)
        high_strength = high_p[ix] / max(high_t, 1e-12)
        result[ix[low_strength >= high_strength]] = "low"
        result[ix[low_strength < high_strength]] = "high"
    return result


def main() -> None:
    if not INPUT.exists():
        raise FileNotFoundError(f"Missing input predictions: {INPUT}")
    df = pd.read_csv(INPUT)
    required = {"model", "season", "actual_band", "p_low", "p_high", "game_id"}
    missing = required - set(df.columns)
    if missing:
        raise RuntimeError(f"Missing prediction columns: {sorted(missing)}")
    df = df[df.model == "full_team_context"].copy()
    if df.empty:
        raise RuntimeError("No full_team_context predictions found")
    df["season"] = df.season.astype(int)
    seasons = sorted(df.season.unique())
    report = {
        "status": "research_only_nested_walk_forward_wilson_threshold_policy",
        "input": INPUT.name,
        "threshold_selection": "Prior seasons' OOS predictions only; thresholds frozen before each test season.",
        "precision_guard": "95% Wilson lower confidence bound must clear the floor; otherwise abstain.",
        "minimum_prior_positives": MIN_TRAIN_POSITIVES,
        "market_or_odds_features_used": False, "production_changed": False,
        "policies": {}, "excluded_first_season": None,
    }
    all_outputs = []
    for policy_name, floors in POLICIES.items():
        parts, season_reports = [], {}
        for season in seasons:
            train, test = df[df.season < season], df[df.season == season].copy()
            if train.empty:
                report["excluded_first_season"] = int(season)
                continue
            thresholds = {}
            for label in ("low", "high"):
                thresholds[label] = choose_threshold(
                    (train.actual_band.to_numpy() == label).astype(int),
                    train[f"p_{label}"].to_numpy(float), floors[label])
            test["policy"] = policy_name
            test["predicted_policy_band"] = apply_policy(
                test, thresholds["low"]["threshold"], thresholds["high"]["threshold"])
            test["low_threshold"] = thresholds["low"]["threshold"]
            test["high_threshold"] = thresholds["high"]["threshold"]
            parts.append(test)
            season_reports[str(int(season))] = {
                "train_seasons": sorted(int(x) for x in train.season.unique()),
                "thresholds": thresholds,
                "metrics": score_metrics(test.actual_band.to_numpy(), test.predicted_policy_band.to_numpy()),
            }
        if parts:
            combined = pd.concat(parts, ignore_index=True)
            report["policies"][policy_name] = {
                "precision_floors": floors, "seasons": season_reports,
                "pooled_oos": score_metrics(combined.actual_band.to_numpy(), combined.predicted_policy_band.to_numpy()),
            }
            all_outputs.append(combined)
    if not all_outputs:
        raise RuntimeError("No nested walk-forward Wilson policy results produced")
    pd.concat(all_outputs, ignore_index=True).to_csv(OUTPUT, index=False)
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
