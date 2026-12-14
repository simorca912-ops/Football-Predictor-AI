#!/usr/bin/env python3
"""Frozen 2020-24 training, unseen 2025-26 NBA test, four independent research models."""
from __future__ import annotations
import hashlib, json, os
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import accuracy_score, balanced_accuracy_score, confusion_matrix, f1_score, precision_recall_fscore_support
from run_pace_efficiency_ablation import make_pipe, feature_types

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_strength_v2.parquet"
PRED = ROOT / "nba_four_model_holdout_predictions.csv"
REPORT = ROOT / "nba_four_model_holdout_metrics.json"
SEED = 20261214
TRAIN_FIRST, TRAIN_LAST = 2020, 2024
TEST_FIRST, TEST_LAST = 2025, 2026
BANDS = ["Low", "Medium", "High"]
LABELS = ["actual_home_points", "actual_away_points", "actual_total_points",
          "actual_home_pace", "actual_away_pace", "actual_home_possessions",
          "actual_away_possessions"]
META = ["game_id", "game_date", "start_time", "feature_cutoff_utc",
        "home_top_scorer_id", "home_second_scorer_id", "away_top_scorer_id",
        "away_second_scorer_id", "home_team_history_latest_game_date",
        "away_team_history_latest_game_date", "home_latest_player_history_date",
        "away_latest_player_history_date", "home_top_scorer_injury_report_time",
        "home_second_scorer_injury_report_time", "away_top_scorer_injury_report_time",
        "away_second_scorer_injury_report_time"]
STRENGTH_TOKENS = ("league_rank_pregame", "pregame_win_pct",
    "pregame_point_diff_avg", "pregame_net_rating_10",
    "league_strength_percentile", "points_vs_strong", "allowed_vs_strong",
    "points_vs_weak", "allowed_vs_weak", "prior_games_vs_strong",
    "prior_games_vs_weak")
FORBIDDEN = ("odds", "spread", "implied", "bookmaker", "moneyline", "market_line")

def band(total):
    if total <= 200: return "Low"
    if total <= 225: return "Medium"
    return "High"

def fit_direct(train, test, cols, prefix):
    nums, cats = feature_types(cols)
    out = {}
    for target, side in (("actual_home_points", "home"), ("actual_away_points", "away")):
        model = make_pipe(nums, cats, SEED)
        model.fit(train[cols], train[target])
        out[side] = model.predict(test[cols])
    return out

def fit_decomposed(train, test, cols):
    nums, cats = feature_types(cols)
    xtr, xte = train[cols], test[cols]
    train_pos = (train.actual_home_possessions.to_numpy(float) +
                 train.actual_away_possessions.to_numpy(float)) / 2
    home_eff = train.actual_home_points.to_numpy(float) / train.actual_home_possessions.to_numpy(float)
    away_eff = train.actual_away_points.to_numpy(float) / train.actual_away_possessions.to_numpy(float)
    pace = make_pipe(nums, cats, SEED)
    home = make_pipe(nums, cats, SEED)
    away = make_pipe(nums, cats, SEED)
    pace.fit(xtr, train_pos)
    home.fit(xtr, home_eff)
    away.fit(xtr, away_eff)
    pace_hat = np.maximum(pace.predict(xte), 1.0)
    return {"home": pace_hat * home.predict(xte), "away": pace_hat * away.predict(xte)}

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    required = set(LABELS + ["season", "game_id", "game_date"])
    missing = sorted(required - set(df.columns))
    if missing: raise RuntimeError(f"Missing required columns: {missing}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    train = df[df.season.between(TRAIN_FIRST, TRAIN_LAST)].copy()
    test = df[df.season.between(TEST_FIRST, TEST_LAST)].copy()
    if train.empty or test.empty: raise RuntimeError("Training or holdout cohort is empty")
    if set(train.game_id.astype(str)) & set(test.game_id.astype(str)):
        raise RuntimeError("Train/test game ID overlap")
    if ((train.actual_home_possessions <= 0) | (train.actual_away_possessions <= 0)).any():
        raise RuntimeError("Non-positive training possessions")
    all_features = [c for c in df.columns if c not in set(LABELS + META + ["season"])]
    forbidden = [c for c in all_features if any(t in c.lower() for t in FORBIDDEN)]
    if forbidden: raise RuntimeError(f"Forbidden market/odds features present: {forbidden}")
    strength = [c for c in all_features if any(t in c for t in STRENGTH_TOKENS)]
    base = [c for c in all_features if c not in strength]
    if not strength: raise RuntimeError("No standings/opponent-tier features found")
    # Historical snapshots must be strictly earlier than each target game.
    date = pd.to_datetime(test.game_date)
    for col in ("home_team_history_latest_game_date", "away_team_history_latest_game_date",
                "home_latest_player_history_date", "away_latest_player_history_date"):
        if col in test.columns:
            hist = pd.to_datetime(test[col], errors="coerce")
            if (hist.notna() & (hist >= date)).any():
                raise RuntimeError(f"Leakage: {col} is not strictly pregame")
    train = train.replace([np.inf, -np.inf], np.nan)
    test = test.replace([np.inf, -np.inf], np.nan)
    specs = [
        ("M1_baseline_direct", base, "direct"),
        ("M2_baseline_pace_efficiency", base, "decomposed"),
        ("M3_strength_matchup_direct", all_features, "direct"),
        ("M4_strength_matchup_pace_efficiency", all_features, "decomposed"),
    ]
    rows = []
    for name, cols, architecture in specs:
        pred = fit_direct(train, test, cols, name) if architecture == "direct" else fit_decomposed(train, test, cols)
        part = pd.DataFrame({
            "model": name, "season": test.season.astype(int).to_numpy(),
            "game_id": test.game_id.astype(str).to_numpy(),
            "game_date": test.game_date.astype(str).to_numpy(),
            "actual_home_points": test.actual_home_points.to_numpy(float),
            "actual_away_points": test.actual_away_points.to_numpy(float),
            "actual_total_points": test.actual_total_points.to_numpy(float),
            "pred_home_points": pred["home"], "pred_away_points": pred["away"],
            "pred_total_points": pred["home"] + pred["away"],
        })
        part["actual_band"] = part.actual_total_points.map(band)
        part["predicted_band"] = part.pred_total_points.map(band)
        rows.append(part)
    predictions = pd.concat(rows, ignore_index=True)
    predictions.to_csv(PRED, index=False)
    reports = {}
    for name, part in predictions.groupby("model", sort=False):
        actual = part.actual_band
        predicted = part.predicted_band
        precision, recall, f1, support = precision_recall_fscore_support(
            actual, predicted, labels=BANDS, zero_division=0)
        cm = confusion_matrix(actual, predicted, labels=BANDS)
        home_err = np.abs(part.actual_home_points - part.pred_home_points)
        away_err = np.abs(part.actual_away_points - part.pred_away_points)
        total_err = np.abs(part.actual_total_points - part.pred_total_points)
        reports[name] = {
            "games": int(len(part)),
            "accuracy_pct": float(accuracy_score(actual, predicted) * 100),
            "balanced_accuracy_pct": float(balanced_accuracy_score(actual, predicted) * 100),
            "macro_f1_pct": float(f1_score(actual, predicted, labels=BANDS, average="macro", zero_division=0) * 100),
            "class_metrics": {b: {"support": int(support[i]), "precision_pct": float(precision[i]*100),
                "recall_pct": float(recall[i]*100), "f1_pct": float(f1[i]*100)} for i,b in enumerate(BANDS)},
            "confusion_matrix_actual_rows_predicted_columns": cm.tolist(),
            "home_points_mae": float(home_err.mean()),
            "away_points_mae": float(away_err.mean()),
            "team_points_mae": float(np.mean(np.r_[home_err, away_err])),
            "total_points_mae": float(total_err.mean()),
            "team_predictions_within_8_points_pct": float(np.mean(np.r_[home_err<=8, away_err<=8])*100),
            "team_predictions_within_10_points_pct": float(np.mean(np.r_[home_err<=10, away_err<=10])*100),
            "team_predictions_within_15_points_pct": float(np.mean(np.r_[home_err<=15, away_err<=15])*100),
            "total_predictions_within_10_points_pct": float((total_err<=10).mean()*100),
            "total_predictions_within_15_points_pct": float((total_err<=15).mean()*100),
        }
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "research_only_frozen_train_2020_2024_unseen_test_2025_2026",
        "code_commit": os.environ.get("GITHUB_SHA", "local"),
        "dataset_sha256": hashlib.sha256(DATA.read_bytes()).hexdigest(),
        "training_seasons": [TRAIN_FIRST, TRAIN_LAST],
        "holdout_seasons": [TEST_FIRST, TEST_LAST],
        "training_games": int(len(train)), "holdout_games": int(len(test)),
        "unique_holdout_game_ids": int(test.game_id.nunique()),
        "four_models": [x[0] for x in specs],
        "feature_counts": {"baseline": len(base), "strength_enhanced": len(all_features),
                           "standings_and_opponent_tier_added": len(strength)},
        "class_definition": {"Low": "<=200", "Medium": "201-225", "High": ">=226"},
        "holdout_class_support": {b: int((test.actual_total_points.map(band)==b).sum()) for b in BANDS},
        "model_metrics": reports,
        "protocol": "All four regressors are fit once using only 2020-2024 labeled games. 2025-2026 labels are never used for fitting or threshold selection. Pregame team/opponent features for each holdout game are generated from strictly earlier completed games; 2025 results may appear only as historical features for later 2026 fixtures.",
        "market_or_odds_features_used": False,
        "production_changed": False,
        "activation": "No automatic activation; research only."
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

if __name__ == "__main__": main()
