#!/usr/bin/env python3
"""NBA Match Splitter: direct walk-forward Over/Under probability tests.

Trains independent binary classifiers on pregame-only features. For each season,
the model is trained only on earlier seasons. Confidence cutoffs are selected
from prior out-of-time predictions only, then evaluated on the untouched season.
No odds, spreads, bookmaker lines, or implied probabilities are features.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier
from sklearn.metrics import accuracy_score, balanced_accuracy_score, f1_score, brier_score_loss, log_loss
from sklearn.pipeline import Pipeline
from sklearn.utils.class_weight import compute_sample_weight
from run_adaptive_ensemble import make_preprocessor, LABELS, META, SEED

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
M4_INPUT = ROOT / "nba_m4_bucket_classifier_predictions.csv"
PRED = ROOT / "nba_match_splitter_predictions.csv"
REPORT = ROOT / "nba_match_splitter_report.json"
TEST_SEASONS = [2024, 2025, 2026]
TRAIN_SEASONS = range(2019, 2027)
PRECISION_TARGETS = [0.70, 0.75]
MIN_CALIBRATION_SELECTIONS = 25
TASKS = [
    ("OVER_210", "over", 210),
    ("OVER_215", "over", 215),
    ("OVER_220", "over", 220),
    ("UNDER_210", "under", 210),
    ("UNDER_215", "under", 215),
    ("UNDER_225", "under", 225),
    ("UNDER_230", "under", 230),
]
LEARNERS = ["histgb", "extratrees", "xgboost"]


def build_model(name: str, cols: list[str]):
    prep = make_preprocessor(cols)
    if name == "histgb":
        est = HistGradientBoostingClassifier(max_iter=350, learning_rate=0.04,
            max_leaf_nodes=15, l2_regularization=4.0, min_samples_leaf=35,
            random_state=SEED)
    elif name == "extratrees":
        est = ExtraTreesClassifier(n_estimators=500, min_samples_leaf=8,
            max_features=0.8, n_jobs=2, random_state=SEED)
    elif name == "xgboost":
        from xgboost import XGBClassifier
        est = XGBClassifier(n_estimators=350, max_depth=4, learning_rate=0.04,
            subsample=0.85, colsample_bytree=0.85, min_child_weight=8,
            reg_lambda=5.0, objective="binary:logistic", eval_metric="logloss",
            random_state=SEED, n_jobs=2, tree_method="hist")
    else:
        raise ValueError(name)
    return Pipeline([("prep", prep), ("model", est)])


def normalize_game_id(value):
    if pd.isna(value):
        return None
    raw = str(value).strip()
    if raw.endswith(".0") and raw[:-2].isdigit():
        raw = raw[:-2]
    return raw.zfill(10) if raw.isdigit() else raw


def make_target(total: pd.Series, direction: str, line: int) -> np.ndarray:
    """Over includes exact-line totals (>= line); Under treats exact-line totals as pushes."""
    values = total.to_numpy(float)
    if direction == "over":
        return (values >= line).astype(int)
    return np.where(values < line, 1, np.where(values > line, 0, -1)).astype(int)


def choose_precision_cutoff(history: pd.DataFrame, target_precision: float):
    """Maximize calibration coverage subject to precision floor, using OOS rows only."""
    if history.empty or history.label.sum() == 0:
        return None
    scores = history.probability.to_numpy(float)
    labels = history.label.to_numpy(int)
    candidates = np.unique(np.r_[0.0, scores, 1.0])
    eligible = []
    for cutoff in candidates:
        mask = scores >= cutoff
        count = int(mask.sum())
        if count < MIN_CALIBRATION_SELECTIONS:
            continue
        precision = float(labels[mask].mean())
        if precision >= target_precision:
            eligible.append((count, float(cutoff), precision))
    if not eligible:
        return None
    # Highest coverage; for ties choose the stricter cutoff.
    count, cutoff, precision = sorted(eligible, key=lambda x: (x[0], x[1]), reverse=True)[0]
    return {"cutoff": cutoff, "calibration_precision_pct": precision * 100,
            "calibration_selected": count}


def daily_gate_stats(frame: pd.DataFrame, cutoff: float):
    """Daily slate coverage and hit-rate diagnostics, not just pooled game-level precision."""
    rows = []
    for day, slate in frame.groupby("game_date"):
        selected = slate[slate.probability >= cutoff]
        rows.append({
            "date": str(day),
            "slate_games": int(len(slate)),
            "selected_games": int(len(selected)),
            "hits": int(selected.label.sum()),
            "precision_pct": float(selected.label.mean() * 100) if len(selected) else None,
        })
    daily = pd.DataFrame(rows)
    active = daily[daily.selected_games > 0]
    return {
        "slate_days": int(len(daily)),
        "days_with_at_least_one_pick_pct": float((daily.selected_games > 0).mean() * 100) if len(daily) else 0.0,
        "average_picks_per_day": float(daily.selected_games.mean()) if len(daily) else 0.0,
        "median_picks_per_day": float(daily.selected_games.median()) if len(daily) else 0.0,
        "p90_picks_per_day": float(daily.selected_games.quantile(0.90)) if len(daily) else 0.0,
        "active_day_precision_pct": float(active.hits.sum() / max(1, active.selected_games.sum()) * 100) if len(active) else None,
        "days_with_zero_picks": int((daily.selected_games == 0).sum()),
        "daily_rows": rows,
    }


def score(frame: pd.DataFrame, cutoff: float | None = None):
    y = frame.label.to_numpy(int)
    p = np.clip(frame.probability.to_numpy(float), 1e-7, 1 - 1e-7)
    pred = (p >= 0.5).astype(int)
    result = {
        "games": int(len(frame)),
        "positive_base_rate_pct": float(y.mean() * 100),
        "accuracy_at_50_pct": float(accuracy_score(y, pred) * 100),
        "balanced_accuracy_at_50_pct": float(balanced_accuracy_score(y, pred) * 100),
        "precision_at_50_pct": float((y[pred == 1].mean() * 100) if pred.sum() else 0.0),
        "recall_at_50_pct": float((y[pred == 1].sum() / max(1, y.sum())) * 100),
        "f1_at_50_pct": float(f1_score(y, pred, zero_division=0) * 100),
        "brier_pct": float(brier_score_loss(y, p) * 100),
        "log_loss": float(log_loss(y, p, labels=[0, 1])),
    }
    if cutoff is not None:
        selected = p >= cutoff
        result["precision_gated"] = {
            "cutoff": float(cutoff),
            "selected_games": int(selected.sum()),
            "coverage_pct": float(selected.mean() * 100),
            "precision_pct": float(y[selected].mean() * 100) if selected.any() else None,
            "recall_pct": float(y[selected].sum() / max(1, y.sum()) * 100),
            "missed_positive_games": int((~selected & (y == 1)).sum()),
            "false_positive_games": int((selected & (y == 0)).sum()),
        }
    return result


def main():
    if not DATA.exists():
        raise FileNotFoundError(DATA)
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    required = set(LABELS + ["season", "game_id", "game_date", "actual_total_points"])
    missing = sorted(required - set(df.columns))
    if missing:
        raise RuntimeError(f"Missing required fields: {missing}")
    if df.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate season/game_id keys")
    feature_cols = [c for c in df.columns if c not in set(LABELS + META + ["season"])
                    and not c.startswith("actual_")]
    forbidden_tokens = ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker", "sportsbook")
    forbidden = [c for c in feature_cols if any(t in c.lower() for t in forbidden_tokens)]
    leaked = [c for c in feature_cols if c.startswith("actual_")]
    if forbidden or leaked:
        raise RuntimeError(f"Feature contract failed: forbidden={forbidden}, leaked={leaked}")
    if not feature_cols:
        raise RuntimeError("No model features")
    df = df.replace([np.inf, -np.inf], np.nan)
    rows = []
    fold_notes = []
    # Retain every season's untouched predictions so later folds can calibrate
    # confidence thresholds only on previous out-of-time examples.
    for season in TRAIN_SEASONS:
        train = df[df.season < season].copy()
        test = df[df.season == season].copy()
        if len(train) < 1500 or test.empty:
            continue
        X_train, X_test = train[feature_cols], test[feature_cols]
        season_note = {"season": int(season), "train_games": int(len(train)),
                       "test_games": int(len(test)), "tasks": {}}
        for task, direction, line in TASKS:
            y_train_all = make_target(train.actual_total_points, direction, line)
            y_test_all = make_target(test.actual_total_points, direction, line)
            train_mask = y_train_all >= 0
            test_mask = y_test_all >= 0
            y_train = y_train_all[train_mask]
            y_test = y_test_all[test_mask]
            if len(np.unique(y_train)) != 2:
                raise RuntimeError(f"Single-class training target after push exclusion: {task} season {season}")
            if not test_mask.any():
                raise RuntimeError(f"No settled test outcomes after push exclusion: {task} season {season}")
            X_train_task = X_train.loc[train_mask]
            X_test_task = X_test.loc[test_mask]
            train_task = train.loc[train_mask]
            test_task = test.loc[test_mask]
            weights = compute_sample_weight(class_weight="balanced", y=y_train)
            for learner in LEARNERS:
                model = build_model(learner, feature_cols)
                model.fit(X_train_task, y_train, model__sample_weight=weights)
                classes = list(model.named_steps["model"].classes_)
                positive_col = classes.index(1)
                probs = model.predict_proba(X_test_task)[:, positive_col]
                part = pd.DataFrame({
                    "season": int(season), "game_id": test_task.game_id.astype(str).to_numpy(),
                    "game_date": test_task.game_date.astype(str).astype(str).to_numpy(),
                    "actual_total": test_task.actual_total_points.to_numpy(float),
                    "task": task, "direction": direction, "line": int(line),
                    "label": y_test, "learner": learner, "probability": probs,
                })
                rows.append(part)
            season_note["tasks"][task] = {
                "train_positive_rate_pct": float(y_train.mean() * 100),
                "test_positive_rate_pct": float(y_test.mean() * 100),
                "train_pushes_excluded": int((y_train_all == -1).sum()),
                "test_pushes_excluded": int((y_test_all == -1).sum()),
                "train_games_settled": int(train_mask.sum()),
                "test_games_settled": int(test_mask.sum()),
            }
        fold_notes.append(season_note)

    pred = pd.concat(rows, ignore_index=True)
    if pred.duplicated(["season", "game_id", "task", "learner"]).any():
        raise RuntimeError("Duplicate OOS prediction keys")
    # Join the unchanged M4 HIGH probabilities as a comparator for the 225 line.
    if not M4_INPUT.exists():
        raise FileNotFoundError(f"Missing unchanged M4 comparator predictions: {M4_INPUT}")
    m4 = pd.read_csv(M4_INPUT)
    m4 = m4[(m4.classifier == "xgboost") & m4.season.between(2019, 2026)].copy()
    m4["game_id"] = m4.game_id.map(normalize_game_id)
    m4["season"] = m4.season.astype(int)
    if m4.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate unchanged M4 XGBoost prediction keys")
    base225 = pred[(pred.task == "OVER_220")].copy()
    # 225 is evaluated with the M4 HIGH specialist probability, independently
    # from the direct 220 model; append a dedicated M4 >=225 probability row.
    m4_rows = m4[["season", "game_id", "prob_high_225_plus"]].copy()
    labels = df[["season", "game_id", "actual_total_points"]].copy()
    labels["game_id"] = labels.game_id.map(normalize_game_id)
    labels["season"] = labels.season.astype(int)
    m4_rows = m4_rows.merge(labels, on=["season", "game_id"], how="inner", validate="one_to_one")
    m4_rows = m4_rows[m4_rows.season.between(2019, 2026)].copy()
    m4_part = pd.DataFrame({
        "season": m4_rows.season, "game_id": m4_rows.game_id,
        "game_date": pd.to_datetime(m4_rows.season.astype(str) + "-01-01").astype(str),
        "actual_total": m4_rows.actual_total_points,
        "task": "HIGH_BUCKET_225", "direction": "bucket", "line": 225,
        "label": (m4_rows.actual_total_points.to_numpy(float) >= 225).astype(int),
        "learner": "M4_XGBOOST_unchanged", "probability": m4_rows.prob_high_225_plus.to_numpy(float),
    })
    pred = pd.concat([pred, m4_part], ignore_index=True)

    # Recover canonical dates for every prediction before any daily-slate metrics.
    # M4's source export does not carry the real game date, so its placeholder
    # date must never be used for daily grouping.
    date_map = df[["season", "game_id", "game_date"]].copy()
    date_map["game_id"] = date_map.game_id.map(normalize_game_id)
    date_map["season"] = date_map.season.astype(int)
    pred["game_id"] = pred.game_id.map(normalize_game_id)
    pred = pred.drop(columns=["game_date"], errors="ignore").merge(
        date_map, on=["season", "game_id"], how="left", validate="many_to_one")
    if pred.game_date.isna().any():
        raise RuntimeError("OOS predictions missing canonical game dates")

    pred = pred[pred.season.between(2019, 2026)].copy()
    summaries = {}
    season_summaries = {}
    for (task, learner), group in pred.groupby(["task", "learner"]):
        group = group.sort_values(["season", "game_date", "game_id"])
        summaries.setdefault(task, {})[learner] = score(group)
        for season in TEST_SEASONS:
            test = group[group.season == season].copy()
            if test.empty:
                continue
            prior = group[group.season < season].copy()
            season_result = {"standard": score(test), "prior_oos_calibration_games": int(len(prior))}
            for target_precision in PRECISION_TARGETS:
                cutoff = choose_precision_cutoff(prior[["label", "probability"]].rename(
                    columns={"label": "label", "probability": "probability"}), target_precision)
                season_result[f"precision_target_{int(target_precision*100)}"] = (
                    score(test, cutoff["cutoff"]) if cutoff else {
                        "available": False,
                        "reason": "No prior-season out-of-time cutoff met precision floor and minimum selection count."
                    }
                )
                if cutoff:
                    gate_key = f"precision_target_{int(target_precision*100)}"
                    season_result[gate_key]["calibration"] = cutoff
                    season_result[gate_key]["daily_slate_diagnostics"] = daily_gate_stats(test, cutoff["cutoff"])
            season_summaries.setdefault(task, {}).setdefault(learner, {})[str(season)] = season_result

    pred.to_csv(PRED, index=False)
    report = {
        "status": "research_only_no_production_changes",
        "experiment": "NBA Match Splitter direct binary Over/Under probability study.",
        "dataset_rows": int(len(df)), "feature_count": int(len(feature_cols)),
        "feature_columns": feature_cols,
        "tested_seasons": TEST_SEASONS,
        "tasks": [{"task": t, "direction": d, "line": l,
                   "positive_definition": f"actual_total >= {l}" if d == "over" else f"actual_total < {l}"}
                  for t, d, l in TASKS] + [{"task": "HIGH_BUCKET_225", "direction": "bucket", "line": 225,
                                            "positive_definition": "actual_total >= 225 (bucket label, not betting settlement)",
                                            "model": "unchanged M4 XGBoost HIGH probability comparator"}],
        "learners": LEARNERS,
        "precision_gate_targets_pct": [int(x*100) for x in PRECISION_TARGETS],
        "overall_oos_metrics_2019_2026": summaries,
        "untouched_test_season_metrics_2024_2026": season_summaries,
        "walk_forward_folds": fold_notes,
        "guardrails": [
            "Expanding season training: each target season model sees only earlier seasons.",
            "Precision cutoffs use only prior out-of-time predictions, never the target season.",
            "Pregame-only feature matrix; all actual_* labels excluded from features.",
            "No odds, spreads, bookmaker lines, totals lines, or implied probabilities used.",
            "M4 XGBoost probabilities are read-only comparator; M4 is not retrained or modified by this script.",
            "No production app, football Poisson, M4, or M7 files are modified.",
            "Research only; no merge, deployment, or activation."
        ],
        "limitations": [
            "A 70% or 75% precision gate can have low coverage; both precision and coverage are reported.",
            "Daily slate diagnostics report average, median, and 90th-percentile selections per date, zero-pick days, and active-day precision.",
            "Over labels include exact-line totals (actual_total >= line); Under labels exclude exact-line totals as pushes (actual_total < line).",
            "The unchanged M4 >=225 output is a HIGH bucket comparator, not a settled Over 225 betting label."
            "Season-level validation does not fully replace a live daily-slate shadow test.",
            "The M4 >=225 comparator is a bucket probability, not a direct line-specific Over/Under betting model."
        ],
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "dataset_rows": report["dataset_rows"],
        "feature_count": report["feature_count"], "tested_seasons": TEST_SEASONS,
        "tasks": list(summaries), "learners": LEARNERS,
        "prediction_rows": int(len(pred)), "report": str(REPORT), "predictions": str(PRED)}, indent=2))


if __name__ == "__main__":
    main()
