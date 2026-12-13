#!/usr/bin/env python3
"""Walk-forward NBA team-by-team points experiment.

Predicts each team's score independently from pregame team attack, opponent
defense, recent form, home/away splits, head-to-head history and a direct ML
regressor. The target is team points, never game total. Research only.
"""
# Error-profile diagnostics consume the frozen walk-forward predictions produced here.\nfrom __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_team_by_team_predictions.csv"
REPORT = ROOT / "nba_team_by_team_metrics.json"
SEED = 20261213
PRIMARY_FIRST, PRIMARY_LAST = 2019, 2026
LAST_SEASON = 2027

META = {
    "season", "game_id", "game_date", "start_time", "feature_cutoff_utc",
    "actual_home_points", "actual_away_points", "actual_total_points",
    "actual_home_pace", "actual_away_pace", "actual_home_possessions",
    "actual_away_possessions", "home_team_history_latest_game_date",
    "away_team_history_latest_game_date", "home_latest_player_history_date",
    "away_latest_player_history_date", "home_top_scorer_id",
    "home_second_scorer_id", "away_top_scorer_id", "away_second_scorer_id",
    "home_top_scorer_injury_report_time", "home_second_scorer_injury_report_time",
    "away_top_scorer_injury_report_time", "away_second_scorer_injury_report_time",
}
FORBIDDEN = ("odds", "implied", "bookmaker", "sportsbook", "spread",
             "total_line", "moneyline", "market")
CATEGORICAL = {"team_id", "opponent_id"}


def make_team_rows(df: pd.DataFrame) -> pd.DataFrame:
    home = pd.DataFrame({
        "season": df.season, "game_id": df.game_id, "game_date": df.game_date,
        "team_id": df.home_team_id, "opponent_id": df.away_team_id,
        "is_home": 1, "actual_points": df.actual_home_points,
        "own_pts_5": df.home_pts_avg_5, "own_pts_10": df.home_pts_avg_10,
        "own_allowed_10": df.home_allowed_avg_10,
        "own_season_pts": df.home_season_pts_avg,
        "own_season_allowed": df.home_season_allowed_avg,
        "own_pace_10": df.home_pace_avg_10, "own_ortg_10": df.home_ortg_avg_10,
        "own_drtg_10": df.home_drtg_avg_10, "own_net_10": df.home_net_avg_10,
        "own_split_pts_10": df.home_home_pts_avg_10,
        "own_split_allowed_10": df.home_home_allowed_avg_10,
        "own_rest_days": df.home_rest_days,
        "own_games_4d": df.home_games_last_4d,
        "own_games_7d": df.home_games_last_7d,
        "opp_pts_10": df.away_pts_avg_10,
        "opp_allowed_10": df.away_allowed_avg_10,
        "opp_season_pts": df.away_season_pts_avg,
        "opp_season_allowed": df.away_season_allowed_avg,
        "opp_pace_10": df.away_pace_avg_10, "opp_ortg_10": df.away_ortg_avg_10,
        "opp_drtg_10": df.away_drtg_avg_10, "opp_net_10": df.away_net_avg_10,
        "opp_split_pts_10": df.away_away_pts_avg_10,
        "opp_split_allowed_10": df.away_away_allowed_avg_10,
        "opp_rest_days": df.away_rest_days,
        "top_scorer_pts": df.home_top_scorer_pts_pg,
        "second_scorer_pts": df.home_second_scorer_pts_pg,
        "top_scorer_minutes": df.home_top_scorer_expected_minutes,
        "second_scorer_minutes": df.home_second_scorer_expected_minutes,
        "top_two_usage": df.home_top_two_usage_share,
        "top_two_scoring_share": df.home_top_two_scoring_share,
        "top_injury_status": df.home_top_scorer_injury_status,
        "second_injury_status": df.home_second_scorer_injury_status,
        "top_injury_report": df.home_top_scorer_injury_report_present,
        "second_injury_report": df.home_second_scorer_injury_report_present,
    })
    away = pd.DataFrame({
        "season": df.season, "game_id": df.game_id, "game_date": df.game_date,
        "team_id": df.away_team_id, "opponent_id": df.home_team_id,
        "is_home": 0, "actual_points": df.actual_away_points,
        "own_pts_5": df.away_pts_avg_5, "own_pts_10": df.away_pts_avg_10,
        "own_allowed_10": df.away_allowed_avg_10,
        "own_season_pts": df.away_season_pts_avg,
        "own_season_allowed": df.away_season_allowed_avg,
        "own_pace_10": df.away_pace_avg_10, "own_ortg_10": df.away_ortg_avg_10,
        "own_drtg_10": df.away_drtg_avg_10, "own_net_10": df.away_net_avg_10,
        "own_split_pts_10": df.away_away_pts_avg_10,
        "own_split_allowed_10": df.away_away_allowed_avg_10,
        "own_rest_days": df.away_rest_days,
        "own_games_4d": df.away_games_last_4d,
        "own_games_7d": df.away_games_last_7d,
        "opp_pts_10": df.home_pts_avg_10,
        "opp_allowed_10": df.home_allowed_avg_10,
        "opp_season_pts": df.home_season_pts_avg,
        "opp_season_allowed": df.home_season_allowed_avg,
        "opp_pace_10": df.home_pace_avg_10, "opp_ortg_10": df.home_ortg_avg_10,
        "opp_drtg_10": df.home_drtg_avg_10, "opp_net_10": df.home_net_avg_10,
        "opp_split_pts_10": df.home_home_pts_avg_10,
        "opp_split_allowed_10": df.home_home_allowed_avg_10,
        "opp_rest_days": df.home_rest_days,
        "top_scorer_pts": df.away_top_scorer_pts_pg,
        "second_scorer_pts": df.away_second_scorer_pts_pg,
        "top_scorer_minutes": df.away_top_scorer_expected_minutes,
        "second_scorer_minutes": df.away_second_scorer_expected_minutes,
        "top_two_usage": df.away_top_two_usage_share,
        "top_two_scoring_share": df.away_top_two_scoring_share,
        "top_injury_status": df.away_top_scorer_injury_status,
        "second_injury_status": df.away_second_scorer_injury_status,
        "top_injury_report": df.away_top_scorer_injury_report_present,
        "second_injury_report": df.away_second_scorer_injury_report_present,
    })
    long = pd.concat([home, away], ignore_index=True)
    long["game_date"] = pd.to_datetime(long.game_date, utc=True)
    long = long.sort_values(["team_id", "opponent_id", "game_date", "game_id"]).reset_index(drop=True)
    # Previous meetings only. Shift occurs before rolling, so today's result
    # cannot enter its own head-to-head feature.
    grp = long.groupby(["team_id", "opponent_id"], sort=False)
    long["h2h_pts_for_avg_5"] = grp.actual_points.transform(
        lambda s: s.shift(1).rolling(5, min_periods=1).mean())
    long["h2h_meetings_prior"] = grp.actual_points.transform(
        lambda s: s.shift(1).expanding().count())
    long["h2h_pts_for_avg_all"] = grp.actual_points.transform(
        lambda s: s.shift(1).expanding().mean())
    long["h2h_pts_for_avg_5"] = long.h2h_pts_for_avg_5.where(long.h2h_meetings_prior >= 1)
    long["h2h_pts_for_avg_all"] = long.h2h_pts_for_avg_all.where(long.h2h_meetings_prior >= 1)
    return long.sort_values(["season", "game_date", "game_id", "is_home"], kind="stable").reset_index(drop=True)


def add_simple_predictions(rows: pd.DataFrame) -> pd.DataFrame:
    r = rows.copy()
    recent = 0.4 * r.own_pts_5 + 0.6 * r.own_pts_10
    own_base = 0.65 * recent + 0.35 * r.own_season_pts
    opp_allow = 0.65 * r.opp_allowed_10 + 0.35 * r.opp_season_allowed
    split = 0.65 * r.own_split_pts_10 + 0.35 * own_base
    # Every formula predicts this team's score alone, not the game total.
    r["pred_own_recent"] = own_base
    r["pred_attack_defense"] = 0.50 * own_base + 0.50 * opp_allow
    r["pred_home_away_split"] = 0.70 * split + 0.30 * opp_allow
    h2h = r.h2h_pts_for_avg_5.fillna(r.h2h_pts_for_avg_all)
    h2h_weight = np.where(r.h2h_meetings_prior >= 3, 0.15, 0.0)
    r["pred_h2h_context"] = (1-h2h_weight) * r.pred_attack_defense + h2h_weight * h2h
    return r


def make_model(feature_cols: list[str], loss: str = "squared_error") -> Pipeline:
    cats = [c for c in feature_cols if c in CATEGORICAL or c in ("top_injury_status", "second_injury_status")]
    nums = [c for c in feature_cols if c not in cats]
    prep = ColumnTransformer([
        ("num", SimpleImputer(strategy="median", add_indicator=True), nums),
        ("cat", Pipeline([
            ("impute", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]), cats),
    ], remainder="drop", sparse_threshold=0.0)
    model = HistGradientBoostingRegressor(
        loss=loss, max_iter=220, learning_rate=0.04, max_leaf_nodes=15,
        l2_regularization=5.0, min_samples_leaf=40,
        early_stopping=False, random_state=SEED,
    )
    return Pipeline([("prep", prep), ("model", model)])


def make_regime_classifier(feature_cols: list[str]) -> Pipeline:
    cats = [c for c in feature_cols if c in CATEGORICAL or c in ("top_injury_status", "second_injury_status")]
    nums = [c for c in feature_cols if c not in cats]
    prep = ColumnTransformer([
        ("num", SimpleImputer(strategy="median", add_indicator=True), nums),
        ("cat", Pipeline([
            ("impute", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]), cats),
    ], remainder="drop", sparse_threshold=0.0)
    model = HistGradientBoostingClassifier(
        max_iter=160, learning_rate=0.04, max_leaf_nodes=15,
        l2_regularization=8.0, min_samples_leaf=40,
        early_stopping=False, random_state=SEED,
    )
    return Pipeline([("prep", prep), ("model", model)])


def metrics(part: pd.DataFrame, pred_col: str) -> dict:
    err = part.actual_points.to_numpy(float) - part[pred_col].to_numpy(float)
    ae = np.abs(err)
    return {
        "team_game_rows": int(len(part)),
        "mae_points": float(np.mean(ae)),
        "rmse_points": float(np.sqrt(np.mean(err**2))),
        "bias_actual_minus_pred_points": float(np.mean(err)),
        "within_5_points_pct": 100 * float(np.mean(ae <= 5)),
        "within_10_points_pct": 100 * float(np.mean(ae <= 10)),
        "within_15_points_pct": 100 * float(np.mean(ae <= 15)),
        "within_20_points_pct": 100 * float(np.mean(ae <= 20)),
        "outside_20_points_pct": 100 * float(np.mean(ae > 20)),
        "outside_30_points_pct": 100 * float(np.mean(ae > 30)),
    }


def joint_metrics(part: pd.DataFrame, pred_col: str) -> dict:
    q = part.copy()
    q["hit10"] = (q.actual_points - q[pred_col]).abs() <= 10
    q["hit15"] = (q.actual_points - q[pred_col]).abs() <= 15
    g = q.groupby(["season", "game_id"], as_index=False).agg(
        team_rows=("is_home", "size"),
        both_within_10=("hit10", "all"), both_within_15=("hit15", "all"))
    g = g[g.team_rows == 2].copy()
    if g.empty:
        return {"games": 0, "both_teams_within_10_points_pct": None,
                "both_teams_within_15_points_pct": None}
    return {
        "games": int(len(g)),
        "both_teams_within_10_points_pct": 100 * float(g.both_within_10.mean()),
        "both_teams_within_15_points_pct": 100 * float(g.both_within_15.mean()),
    }


def main() -> None:
    if not DATA.exists():
        raise FileNotFoundError(DATA)
    source = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    required = {
        "season", "game_id", "game_date", "home_team_id", "away_team_id",
        "actual_home_points", "actual_away_points", "actual_total_points",
        "home_pts_avg_5", "home_pts_avg_10", "away_pts_avg_5", "away_pts_avg_10",
        "home_allowed_avg_10", "away_allowed_avg_10",
        "home_season_pts_avg", "away_season_pts_avg",
        "home_season_allowed_avg", "away_season_allowed_avg",
    }
    missing = sorted(required - set(source.columns))
    if missing:
        raise RuntimeError(f"Missing required pregame columns: {missing}")
    bad = [c for c in source.columns if any(t in c.lower() for t in FORBIDDEN)]
    if bad:
        raise RuntimeError(f"Forbidden market/odds columns found: {bad}")
    if source.duplicated(["season", "game_id"]).any():
        raise RuntimeError("Duplicate game key in source dataset.")
    if (source.home_team_id == source.away_team_id).any():
        raise RuntimeError("Same-team fixture found.")
    if (source.actual_total_points != source.actual_home_points + source.actual_away_points).any():
        raise RuntimeError("Actual total label inconsistent with team scores.")

    rows = add_simple_predictions(make_team_rows(source))
    feature_cols = [
        "team_id", "opponent_id", "is_home",
        "own_pts_5", "own_pts_10", "own_allowed_10", "own_season_pts",
        "own_season_allowed", "own_pace_10", "own_ortg_10", "own_drtg_10",
        "own_net_10", "own_split_pts_10", "own_split_allowed_10",
        "own_rest_days", "own_games_4d", "own_games_7d",
        "opp_pts_10", "opp_allowed_10", "opp_season_pts", "opp_season_allowed",
        "opp_pace_10", "opp_ortg_10", "opp_drtg_10", "opp_net_10",
        "opp_split_pts_10", "opp_split_allowed_10", "opp_rest_days",
        "top_scorer_pts", "second_scorer_pts", "top_scorer_minutes",
        "second_scorer_minutes", "top_two_usage", "top_two_scoring_share",
        "top_injury_status", "second_injury_status",
        "top_injury_report", "second_injury_report",
        "h2h_pts_for_avg_5", "h2h_pts_for_avg_all", "h2h_meetings_prior",
    ]
    rows["pred_ml_direct"] = np.nan
    rows["pred_ml_residual_calibrated"] = np.nan
    rows["pred_ml_absolute_error"] = np.nan
    rows["pred_ml_poisson"] = np.nan
    rows["pred_ml_quantile45"] = np.nan
    rows["pred_ml_quantile55"] = np.nan
    rows["pred_ml_quantile_blend"] = np.nan
    rows["pred_ml_regime_mixture"] = np.nan
    rows["risk_error20_probability"] = np.nan
    rows["pred_ml_tail_risk_soft"] = np.nan
    rows["pred_ml_tail_risk_gate15"] = np.nan
    rows["pred_ml_tail_risk_gate25"] = np.nan
    season_log = []
    for season in range(2018, LAST_SEASON + 1):
        train = rows[rows.season < season]
        test_idx = rows.index[rows.season == season]
        if len(test_idx) == 0:
            continue
        if len(train) < 1500:
            season_log.append({"season": int(season), "train_team_games": int(len(train)),
                               "status": "warmup_no_ml_prediction"})
            continue
        model = make_model(feature_cols)
        model.fit(train[feature_cols], train.actual_points)
        test_x = rows.loc[test_idx, feature_cols]
        direct_pred = model.predict(test_x)
        rows.loc[test_idx, "pred_ml_direct"] = direct_pred

        # Conservative walk-forward residual calibration. Learn score-band bias
        # only from prior seasons' out-of-fold direct predictions, never fitted
        # residuals. Require support, shrink strongly, and cap correction.
        residual_history = train[train.pred_ml_direct.notna()].copy()
        if len(residual_history) >= 500:
            residual_history["score_bin"] = (np.floor(residual_history.pred_ml_direct / 5) * 5).astype(int)
            residual_history["oof_residual"] = residual_history.actual_points - residual_history.pred_ml_direct
            calibration = residual_history.groupby("score_bin").oof_residual.agg(["mean", "count"])
            test_bins = (np.floor(direct_pred / 5) * 5).astype(int)
            corrections = []
            for score_bin in test_bins:
                if score_bin in calibration.index and calibration.loc[score_bin, "count"] >= 60:
                    n_bin = float(calibration.loc[score_bin, "count"])
                    shrink = n_bin / (n_bin + 200.0)
                    correction = float(calibration.loc[score_bin, "mean"]) * shrink
                    corrections.append(float(np.clip(correction, -2.5, 2.5)))
                else:
                    corrections.append(0.0)
            rows.loc[test_idx, "pred_ml_residual_calibrated"] = direct_pred + np.asarray(corrections)
        else:
            rows.loc[test_idx, "pred_ml_residual_calibrated"] = direct_pred

        # Alternative loss functions, trained on the same past-only cohort.
        # Absolute error targets median-like robustness; Poisson deviance is
        # tested as a count-model objective for nonnegative team points.
        for variant, loss_name in (("absolute_error", "absolute_error"), ("poisson", "poisson")):
            loss_model = make_model(feature_cols, loss=loss_name)
            loss_model.fit(train[feature_cols], train.actual_points)
            rows.loc[test_idx, f"pred_ml_{variant}"] = loss_model.predict(test_x)

        # Quantile objectives test whether a slightly lower/higher conditional
        # quantile improves point estimates or tail-error behavior out of sample.
        quantile_predictions = {}
        for quantile in (0.45, 0.55):
            quantile_model = make_model(feature_cols, loss="quantile")
            quantile_model.set_params(model__quantile=quantile)
            quantile_model.fit(train[feature_cols], train.actual_points)
            quantile_predictions[quantile] = quantile_model.predict(test_x)
        rows.loc[test_idx, "pred_ml_quantile45"] = quantile_predictions[0.45]
        rows.loc[test_idx, "pred_ml_quantile55"] = quantile_predictions[0.55]
        rows.loc[test_idx, "pred_ml_quantile_blend"] = (
            quantile_predictions[0.45] + quantile_predictions[0.55]
        ) / 2.0

        # Regime-mixture candidate: first estimate low/normal/high scoring
        # probabilities from past seasons only, then blend regime-specific
        # score regressors. Thresholds define labels, not prediction bands.
        train_regime = np.select(
            [train.actual_points.to_numpy(float) < 90,
             train.actual_points.to_numpy(float) >= 130],
            [0, 2], default=1
        )
        classifier = make_regime_classifier(feature_cols)
        classifier.fit(train[feature_cols], train_regime)
        regime_prob = classifier.predict_proba(test_x)
        regime_classes = classifier.named_steps["model"].classes_
        regime_predictions = {}
        for regime_id in (0, 1, 2):
            regime_train = train.loc[train_regime == regime_id]
            if len(regime_train) < 150:
                regime_predictions[regime_id] = direct_pred
                continue
            regime_model = make_model(feature_cols)
            regime_model.fit(regime_train[feature_cols], regime_train.actual_points)
            regime_predictions[regime_id] = regime_model.predict(test_x)
        prob_by_regime = {
            int(class_id): regime_prob[:, col_idx]
            for col_idx, class_id in enumerate(regime_classes)
        }
        mixture_pred = np.zeros(len(test_idx), dtype=float)
        for regime_id in (0, 1, 2):
            weights = prob_by_regime.get(regime_id, np.zeros(len(test_idx), dtype=float))
            mixture_pred += weights * regime_predictions[regime_id]
        rows.loc[test_idx, "pred_ml_regime_mixture"] = mixture_pred

        # Tail-risk model: its training labels are errors from earlier
        # walk-forward predictions, never in-sample fitted residuals.
        risk_train = train[train.pred_ml_direct.notna()].copy()
        risk_labels = ((risk_train.actual_points - risk_train.pred_ml_direct).abs() > 20).astype(int)
        risk_positive = int(risk_labels.sum())
        risk_negative = int(len(risk_labels) - risk_positive)
        if risk_positive >= 50 and risk_negative >= 100:
            risk_model = make_regime_classifier(feature_cols)
            risk_model.fit(risk_train[feature_cols], risk_labels)
            risk_classes = risk_model.named_steps["model"].classes_
            risk_probability_matrix = risk_model.predict_proba(test_x)
            risk_col = int(np.where(risk_classes == 1)[0][0]) if 1 in risk_classes else None
            risk_probability = (risk_probability_matrix[:, risk_col] if risk_col is not None
                                else np.zeros(len(test_idx), dtype=float))
        else:
            risk_probability = np.zeros(len(test_idx), dtype=float)
        fallback_pred = rows.loc[test_idx, "pred_h2h_context"].fillna(
            rows.loc[test_idx, "pred_own_recent"]).to_numpy(float)
        rows.loc[test_idx, "risk_error20_probability"] = risk_probability
        rows.loc[test_idx, "pred_ml_tail_risk_soft"] = (
            (1.0 - risk_probability) * direct_pred + risk_probability * fallback_pred
        )
        rows.loc[test_idx, "pred_ml_tail_risk_gate15"] = np.where(
            risk_probability >= 0.15, fallback_pred, direct_pred)
        rows.loc[test_idx, "pred_ml_tail_risk_gate25"] = np.where(
            risk_probability >= 0.25, fallback_pred, direct_pred)
        season_log.append({"season": int(season), "train_team_games": int(len(train)),
                           "test_team_games": int(len(test_idx)), "status": "walkforward_fit",
                           "low_regime_train_rows": int((train_regime == 0).sum()),
                           "normal_regime_train_rows": int((train_regime == 1).sum()),
                           "high_regime_train_rows": int((train_regime == 2).sum()),
                           "tail_risk_train_rows": int(len(risk_train)),
                           "tail_risk_positive_rows": risk_positive,
                           "tail_risk_positive_pct": 100 * risk_positive / len(risk_train) if len(risk_train) else None})

    # Evaluate every model on the exact same complete prediction cohort.
    eval_rows_all = rows[rows.pred_ml_direct.notna()].copy()
    if eval_rows_all.empty:
        raise RuntimeError("No walk-forward ML predictions were produced.")
    models = ["pred_own_recent", "pred_attack_defense", "pred_home_away_split",
              "pred_h2h_context", "pred_ml_direct", "pred_ml_absolute_error",
              "pred_ml_poisson", "pred_ml_residual_calibrated", "pred_ml_quantile45", "pred_ml_quantile55",
              "pred_ml_quantile_blend", "pred_ml_regime_mixture",
              "pred_ml_tail_risk_soft", "pred_ml_tail_risk_gate15", "pred_ml_tail_risk_gate25"]
    prediction_coverage = {
        m: {
            "available_team_rows": int(eval_rows_all[m].notna().sum()),
            "total_team_rows": int(len(eval_rows_all)),
            "coverage_pct": 100 * float(eval_rows_all[m].notna().mean())
        } for m in models
    }
    eval_rows = eval_rows_all.dropna(subset=models).copy()
    if eval_rows.empty:
        raise RuntimeError("No common complete-prediction cohort across all models.")
    eval_rows["side"] = np.where(eval_rows.is_home.eq(1), "home", "away")

    results = {}
    per_side = {}
    for model_col in models:
        results[model_col] = {
            "all_team_rows": metrics(eval_rows, model_col),
            "home_team_rows": metrics(eval_rows[eval_rows.is_home.eq(1)], model_col),
            "away_team_rows": metrics(eval_rows[eval_rows.is_home.eq(0)], model_col),
            "both_teams_joint": joint_metrics(eval_rows, model_col),
        }
        per_side[model_col] = {}
        for season, q in eval_rows.groupby("season"):
            per_side[model_col][str(int(season))] = {
                "all_team_rows": metrics(q, model_col),
                "both_teams_joint": joint_metrics(q, model_col),
            }

    primary = eval_rows[eval_rows.season.between(PRIMARY_FIRST, PRIMARY_LAST)].copy()
    holdout = eval_rows[eval_rows.season.eq(2027)].copy()
    if primary.empty:
        raise RuntimeError("Primary complete-season evaluation is empty.")
    primary_results = {
        m: {
            "all_team_rows": metrics(primary, m),
            "home_team_rows": metrics(primary[primary.is_home.eq(1)], m),
            "away_team_rows": metrics(primary[primary.is_home.eq(0)], m),
            "both_teams_joint": joint_metrics(primary, m),
        } for m in models
    }
    holdout_results = {
        m: {
            "all_team_rows": metrics(holdout, m),
            "home_team_rows": metrics(holdout[holdout.is_home.eq(1)], m),
            "away_team_rows": metrics(holdout[holdout.is_home.eq(0)], m),
            "both_teams_joint": joint_metrics(holdout, m),
        } for m in models
    } if not holdout.empty else {}

    # Paired date-cluster bootstrap: ML direct versus strongest simple method,
    # selected only on the primary-period results.
    simple_models = ["pred_own_recent", "pred_attack_defense", "pred_home_away_split", "pred_h2h_context"]
    best_simple = min(simple_models, key=lambda m: primary_results[m]["all_team_rows"]["mae_points"])
    paired = primary[["game_date", "season", "game_id", "is_home", "actual_points",
                      best_simple, "pred_ml_direct"]].copy()
    paired["ml_ae"] = (paired.actual_points - paired.pred_ml_direct).abs()
    paired["simple_ae"] = (paired.actual_points - paired[best_simple]).abs()
    paired["ml_hit10"] = paired.ml_ae <= 10
    paired["simple_hit10"] = paired.simple_ae <= 10
    grouped = paired.groupby("game_date")[["ml_ae", "simple_ae", "ml_hit10", "simple_hit10"]].agg(
        {"ml_ae": "sum", "simple_ae": "sum", "ml_hit10": "sum", "simple_hit10": "sum"})
    counts = paired.groupby("game_date").size()
    grouped["n"] = counts
    rng = np.random.default_rng(SEED)
    dates = grouped.index.to_numpy()
    deltas_mae, deltas_hit = [], []
    for _ in range(3000):
        sampled = rng.integers(0, len(dates), len(dates))
        g = grouped.iloc[sampled]
        n = g.n.sum()
        deltas_mae.append((g.ml_ae.sum() - g.simple_ae.sum()) / n)
        deltas_hit.append(100 * (g.ml_hit10.sum() - g.simple_hit10.sum()) / n)
    observed_mae = primary_results["pred_ml_direct"]["all_team_rows"]["mae_points"] - primary_results[best_simple]["all_team_rows"]["mae_points"]
    observed_hit = primary_results["pred_ml_direct"]["all_team_rows"]["within_10_points_pct"] - primary_results[best_simple]["all_team_rows"]["within_10_points_pct"]

    # Paired date-cluster bootstrap for the regime-mixture candidate.
    paired_regime = primary[["game_date", "actual_points", best_simple,
                             "pred_ml_regime_mixture"]].copy()
    paired_regime["mix_ae"] = (paired_regime.actual_points - paired_regime.pred_ml_regime_mixture).abs()
    paired_regime["simple_ae"] = (paired_regime.actual_points - paired_regime[best_simple]).abs()
    paired_regime["mix_hit10"] = paired_regime.mix_ae <= 10
    paired_regime["simple_hit10"] = paired_regime.simple_ae <= 10
    grouped_regime = paired_regime.groupby("game_date").agg(
        mix_ae=("mix_ae", "sum"), simple_ae=("simple_ae", "sum"),
        mix_hit10=("mix_hit10", "sum"), simple_hit10=("simple_hit10", "sum"),
        n=("mix_ae", "size"))
    rng_regime = np.random.default_rng(SEED + 1)
    regime_dates = grouped_regime.index.to_numpy()
    mix_deltas_mae, mix_deltas_hit = [], []
    for _ in range(3000):
        sampled = rng_regime.integers(0, len(regime_dates), len(regime_dates))
        g = grouped_regime.iloc[sampled]
        n = g.n.sum()
        mix_deltas_mae.append((g.mix_ae.sum() - g.simple_ae.sum()) / n)
        mix_deltas_hit.append(100 * (g.mix_hit10.sum() - g.simple_hit10.sum()) / n)
    mix_observed_mae = primary_results["pred_ml_regime_mixture"]["all_team_rows"]["mae_points"] - primary_results[best_simple]["all_team_rows"]["mae_points"]
    mix_observed_hit = primary_results["pred_ml_regime_mixture"]["all_team_rows"]["within_10_points_pct"] - primary_results[best_simple]["all_team_rows"]["within_10_points_pct"]

    # Evaluate the pregame risk classifier itself on the same OOS primary rows.
    risk_eval = primary.dropna(subset=["risk_error20_probability"]).copy()
    risk_truth = ((risk_eval.actual_points - risk_eval.pred_ml_direct).abs() > 20).astype(int)
    risk_prob = risk_eval.risk_error20_probability.to_numpy(float)
    tail_risk_diagnostics = {
        "team_rows": int(len(risk_eval)),
        "actual_error_over_20_pct": 100 * float(risk_truth.mean()),
        "predicted_risk_over_20_pct": 100 * float(risk_prob.mean()),
        "roc_auc": float(roc_auc_score(risk_truth, risk_prob)) if risk_truth.nunique() > 1 else None,
        "average_precision": float(average_precision_score(risk_truth, risk_prob)) if risk_truth.nunique() > 1 else None,
        "brier_score": float(brier_score_loss(risk_truth, risk_prob)) if risk_truth.nunique() > 1 else None,
        "risk_threshold_15_pct": {
            "selected_rows_pct": 100 * float((risk_prob >= 0.15).mean()),
            "recall_of_actual_errors_over_20_pct": 100 * float(((risk_prob >= 0.15) & (risk_truth == 1)).sum() / max(1, (risk_truth == 1).sum()))
        },
        "risk_threshold_25_pct": {
            "selected_rows_pct": 100 * float((risk_prob >= 0.25).mean()),
            "recall_of_actual_errors_over_20_pct": 100 * float(((risk_prob >= 0.25) & (risk_truth == 1)).sum() / max(1, (risk_truth == 1).sum()))
        },
        "training_label_rule": "Only prior-season absolute residuals from earlier walk-forward direct-model predictions >20 points."
    }

    rows_out = eval_rows_all[["season", "game_id", "game_date", "team_id", "opponent_id",
                              "is_home", "actual_points", "risk_error20_probability"] + models].copy()
    rows_out.to_csv(OUT, index=False)
    report = {
        "status": "research_only_team_by_team_scoring",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_rows": int(len(source)),
        "team_game_rows": int(len(rows)),
        "walkforward_team_game_rows": int(len(eval_rows)),
        "walkforward_team_game_rows_before_common_cohort_filter": int(len(eval_rows_all)),
        "common_complete_prediction_cohort_team_rows": int(len(eval_rows)),
        "common_complete_prediction_cohort_games": int(eval_rows[["season", "game_id"]].drop_duplicates().shape[0]),
        "prediction_coverage_by_model": prediction_coverage,
        "primary_period": f"{PRIMARY_FIRST}-{PRIMARY_LAST} complete seasons",
        "primary_team_game_rows": int(len(primary)),
        "primary_games": int(primary[["season", "game_id"]].drop_duplicates().shape[0]),
        "holdout_2027_partial_team_game_rows": int(len(holdout)),
        "holdout_2027_partial_games": int(holdout[["season", "game_id"]].drop_duplicates().shape[0]),
        "target": "Predict home and away team points independently. Game-total points are not a model target.",
        "success_bands": "Report absolute error <=5, <=10, <=15, <=20, >20 and >30 points per team; also both teams jointly within 10 and 15 points.",
        "walkforward_rule": "Each season is predicted only by models trained on earlier seasons. H2H features are shifted and use prior meetings only.",
        "market_or_odds_features_used": False,
        "models": {
            "pred_own_recent": "65% recent own scoring (40% last-5, 60% last-10) + 35% season scoring average.",
            "pred_attack_defense": "50% own recent/season attack estimate + 50% opponent recent/season points allowed.",
            "pred_home_away_split": "Home/away split scoring blend + opponent points allowed.",
            "pred_h2h_context": "Attack-defense estimate with 15% prior head-to-head scoring blend only after at least 3 prior meetings.",
            "pred_ml_direct": "Direct HistGradientBoosting squared-error regression trained on one row per team-game, with opponent defense and pregame context.",
            "pred_ml_absolute_error": "Same walk-forward features and estimator family, trained with absolute-error loss.",
            "pred_ml_poisson": "Same walk-forward features and estimator family, trained with Poisson deviance loss for nonnegative team points.",
            "pred_ml_residual_calibrated": "Direct prediction adjusted by a capped, shrinkage-weighted score-band residual mean learned only from earlier seasons out-of-fold predictions.",
            "pred_ml_quantile45": "Walk-forward HistGradientBoosting quantile regression at the 45th conditional percentile.",
            "pred_ml_quantile55": "Walk-forward HistGradientBoosting quantile regression at the 55th conditional percentile.",
            "pred_ml_quantile_blend": "Mean of the 45th and 55th conditional quantile predictions; tested as a robust central estimate.",
            "pred_ml_regime_mixture": "Walk-forward mixture of low (<90), normal (90-129), and high (>=130) team-score regimes; a pregame classifier estimates regime probabilities and regime-specific regressors estimate points.",
            "pred_ml_tail_risk_soft": "Direct ML prediction blended toward the pregame H2H/attack-defense fallback in proportion to a classifier trained only on prior-season out-of-fold errors >20 points.",
            "pred_ml_tail_risk_gate15": "Use H2H/attack-defense fallback only when the prior-season out-of-fold >20-point error-risk classifier predicts at least 15% risk; otherwise use direct ML.",
            "pred_ml_tail_risk_gate25": "Use H2H/attack-defense fallback only when the prior-season out-of-fold >20-point error-risk classifier predicts at least 25% risk; otherwise use direct ML."
        },
        "primary_results": primary_results,
        "comparison_rule": "All five models are compared on the exact same team-game rows with finite predictions from every model; missing predictions are excluded consistently and coverage is reported separately.",
        "holdout_2027_partial_results": holdout_results,
        "per_season_results": per_side,
        "ml_vs_best_simple": {
            "best_simple_selected_on_primary_mae": best_simple,
            "mae_delta_ml_minus_simple_points": float(observed_mae),
            "mae_delta_ci95_points": [float(np.percentile(deltas_mae, 2.5)), float(np.percentile(deltas_mae, 97.5))],
            "within_10_delta_ml_minus_simple_percentage_points": float(observed_hit),
            "within_10_delta_ci95_percentage_points": [float(np.percentile(deltas_hit, 2.5)), float(np.percentile(deltas_hit, 97.5))],
            "date_cluster_bootstrap_dates": int(len(dates)),
            "date_cluster_bootstrap_replicates": 3000
        },
        "tail_risk_classifier_diagnostics": tail_risk_diagnostics,
        "regime_mixture_vs_best_simple": {
            "best_simple_selected_on_primary_mae": best_simple,
            "mae_delta_mixture_minus_simple_points": float(mix_observed_mae),
            "mae_delta_ci95_points": [float(np.percentile(mix_deltas_mae, 2.5)), float(np.percentile(mix_deltas_mae, 97.5))],
            "within_10_delta_mixture_minus_simple_percentage_points": float(mix_observed_hit),
            "within_10_delta_ci95_percentage_points": [float(np.percentile(mix_deltas_hit, 2.5)), float(np.percentile(mix_deltas_hit, 97.5))],
            "date_cluster_bootstrap_dates": int(len(regime_dates)),
            "date_cluster_bootstrap_replicates": 3000
        },
        "season_training_log": season_log,
        "limitations": [
            "The 2018 season is warmup for machine learning and is excluded from the primary common-cohort comparison.",
            "2027 is a partial season and is reported separately, never pooled into the primary score.",
            "Historical confirmed starting lineups are not consistently available; player features are pregame rolling proxies.",
            "The regime-mixture candidate uses only prior-season labels to train the classifier and regime-specific regressors.",
            "Tail-risk classifier labels are generated only from earlier seasons' out-of-fold direct-model errors; no in-sample residuals or future results are used.",
            "This is an isolated research experiment; no app or production model is changed."
        ]
    }
    REPORT.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))


if __name__ == "__main__":
    main()

# Research workflow trigger: sequential feature ablation suite is appended in the workflow.

# Sequential feature ablation trigger after workflow update.
