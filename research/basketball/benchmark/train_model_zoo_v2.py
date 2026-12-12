# Corrected-data V2 execution: this trainer is intentionally identical to the first-pass V2 model zoo.
#!/usr/bin/env python3
"""Expanding-window score-model zoo; every candidate gets the same pregame rows/features."""
from __future__ import annotations

import json
import hashlib
import os
import warnings
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import ExtraTreesRegressor, GradientBoostingRegressor, HistGradientBoostingRegressor, RandomForestRegressor, AdaBoostRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import ElasticNet, Lasso, LinearRegression, PoissonRegressor, Ridge, TweedieRegressor
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.dummy import DummyRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

warnings.filterwarnings("ignore", category=UserWarning)
ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED_OUT = ROOT / "nba_model_zoo_walkforward_predictions.csv"
METRICS_OUT = ROOT / "nba_model_zoo_metrics_v2.json"
CHECKPOINT_DIR = ROOT / "nba_model_zoo_v2_checkpoints"
FIRST_TEST_SEASON = 2018
LAST_TEST_SEASON = 2027
SEED = 20261212


def candidate_factories():
    from xgboost import XGBRegressor
    from lightgbm import LGBMRegressor
    from catboost import CatBoostRegressor

    return {
        "A_recent_form_ridge": lambda: Ridge(alpha=12.0),
        "B_pace_efficiency_histgb": lambda: HistGradientBoostingRegressor(
            max_iter=240, learning_rate=0.045, max_leaf_nodes=15, l2_regularization=4.0,
            min_samples_leaf=35, random_state=SEED
        ),
        "C_opponent_adjusted_extra_trees": lambda: ExtraTreesRegressor(
            n_estimators=260, min_samples_leaf=5, max_features=0.85,
            n_jobs=2, random_state=SEED
        ),
        "G04_gradient_boosting_score": lambda: GradientBoostingRegressor(
            n_estimators=300, learning_rate=0.04, max_depth=4,
            subsample=0.8, min_samples_leaf=10, loss="huber", random_state=SEED
        ),
        "ordinary_least_squares": lambda: LinearRegression(),
        "league_mean_dummy": lambda: DummyRegressor(strategy="mean"),
        "lasso_regression": lambda: Lasso(alpha=0.02, max_iter=4000),
        "elastic_net": lambda: ElasticNet(alpha=0.02, l1_ratio=0.15, max_iter=4000),
        "poisson_glm": lambda: PoissonRegressor(alpha=1.0, max_iter=500),
        "tweedie_regression": lambda: TweedieRegressor(power=1.5, alpha=1.0, max_iter=500),
        "random_forest": lambda: RandomForestRegressor(
            n_estimators=260, min_samples_leaf=5, max_features=0.85,
            n_jobs=2, random_state=SEED
        ),
        "adaboost": lambda: AdaBoostRegressor(n_estimators=180, learning_rate=0.04, random_state=SEED),
        "mlp_neural_network": lambda: MLPRegressor(
            hidden_layer_sizes=(64, 32), alpha=0.02, learning_rate_init=0.001,
            max_iter=180, early_stopping=False,
            n_iter_no_change=12, random_state=SEED
        ),
        "xgboost": lambda: XGBRegressor(
            n_estimators=300, max_depth=4, learning_rate=0.035,
            subsample=0.82, colsample_bytree=0.82, reg_lambda=5.0,
            objective="reg:squarederror", n_jobs=2, random_state=SEED,
            verbosity=0
        ),
        "lightgbm": lambda: LGBMRegressor(
            n_estimators=300, learning_rate=0.035, num_leaves=15,
            max_depth=-1, min_child_samples=35, subsample=0.82,
            colsample_bytree=0.82, reg_lambda=5.0, verbosity=-1,
            n_jobs=2, random_state=SEED
        ),
        "catboost": lambda: CatBoostRegressor(
            iterations=300, depth=6, learning_rate=0.035,
            loss_function="RMSE", l2_leaf_reg=5.0, verbose=False,
            thread_count=2, random_seed=SEED
        ),
    }


def make_pipeline(factory, numeric_cols, categorical_cols):
    numeric = Pipeline([
        ("imputer", SimpleImputer(strategy="median", add_indicator=True)),
        ("scale", StandardScaler()),
    ])
    categorical = Pipeline([
        ("imputer", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
        ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
    ])
    pre = ColumnTransformer([
        ("numeric", numeric, numeric_cols),
        ("categorical", categorical, categorical_cols),
    ], remainder="drop", sparse_threshold=0.0)
    return Pipeline([("preprocess", pre), ("model", factory())])


def bootstrap_mae_ci(actual, predicted, seed, reps=1200):
    rng = np.random.default_rng(seed)
    actual = np.asarray(actual, dtype=float)
    predicted = np.asarray(predicted, dtype=float)
    n = len(actual)
    values = np.empty(reps, dtype=float)
    for i in range(reps):
        idx = rng.integers(0, n, n)
        values[i] = np.mean(np.abs(actual[idx] - predicted[idx]))
    return [float(np.quantile(values, 0.025)), float(np.quantile(values, 0.975))]


def summarize(actual, predicted):
    actual = np.asarray(actual, dtype=float)
    predicted = np.asarray(predicted, dtype=float)
    return {
        "mae": float(mean_absolute_error(actual, predicted)),
        "rmse": float(np.sqrt(mean_squared_error(actual, predicted))),
        "bias_pred_minus_actual": float(np.mean(predicted - actual)),
        "r2": float(r2_score(actual, predicted)),
    }


def interval_summary(part, lower_col, upper_col, actual_col):
    rows = part.dropna(subset=[lower_col, upper_col])
    if rows.empty:
        return {"coverage": None, "mean_width": None, "median_width": None, "games": 0}
    widths = rows[upper_col].to_numpy(dtype=float) - rows[lower_col].to_numpy(dtype=float)
    covered = ((rows[actual_col] >= rows[lower_col]) & (rows[actual_col] <= rows[upper_col])).to_numpy()
    return {"coverage": float(np.mean(covered)), "mean_width": float(np.mean(widths)),
            "median_width": float(np.median(widths)), "games": int(len(rows))}

def paired_mae_bootstrap(left, right, actual_col, pred_col, seed, reps=250):
    merged = left[["season", "game_id", actual_col, pred_col]].merge(
        right[["season", "game_id", actual_col, pred_col]], on=["season", "game_id"],
        suffixes=("_left", "_right"), validate="one_to_one")
    if len(merged) < 2:
        return {"games": int(len(merged)), "difference_left_minus_right": None, "ci95": None, "probability_left_better": None}
    actual = merged[actual_col + "_left"].to_numpy(dtype=float)
    le = np.abs(actual - merged[pred_col + "_left"].to_numpy(dtype=float))
    re = np.abs(actual - merged[pred_col + "_right"].to_numpy(dtype=float))
    diffs = le - re
    rng = np.random.default_rng(seed)
    boot = np.empty(reps, dtype=float)
    n = len(diffs)
    for start in range(0, reps, 25):
        count = min(25, reps - start)
        idx = rng.integers(0, n, size=(count, n))
        boot[start:start + count] = diffs[idx].mean(axis=1)
    return {"games": int(n), "difference_left_minus_right": float(diffs.mean()),
            "ci95": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))],
            "probability_left_better": float(np.mean(boot < 0))}

def main():
    if not DATA.exists():
        raise FileNotFoundError(f"Feature dataset missing: {DATA}")
    df = pd.read_parquet(DATA)
    CHECKPOINT_DIR.mkdir(parents=True, exist_ok=True)
    dataset_sha256 = hashlib.sha256(DATA.read_bytes()).hexdigest()
    df = df.sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    df = df.replace([np.inf, -np.inf], np.nan)

    labels = ["actual_home_points", "actual_away_points", "actual_total_points"]
    excluded = set(labels + [
        "game_id", "game_date", "start_time", "feature_cutoff_utc",
        "home_top_scorer_id", "home_second_scorer_id",
        "away_top_scorer_id", "away_second_scorer_id",
        "home_team_history_latest_game_date", "away_team_history_latest_game_date",
        "home_latest_player_history_date", "away_latest_player_history_date",
        "home_top_scorer_injury_report_time", "home_second_scorer_injury_report_time",
        "away_top_scorer_injury_report_time", "away_second_scorer_injury_report_time",
    ])
    feature_cols = [c for c in df.columns if c not in excluded]
    categorical_cols = [
        c for c in feature_cols
        if c in ("home_team_id", "away_team_id", "game_type",
                 "home_top_scorer_injury_status", "home_second_scorer_injury_status",
                 "away_top_scorer_injury_status", "away_second_scorer_injury_status")
    ]
    numeric_cols = [c for c in feature_cols if c not in categorical_cols]
    factories = candidate_factories()
    prediction_rows = []
    failures = []

    for model_id, factory in factories.items():
        model_history = []
        for season in range(FIRST_TEST_SEASON, LAST_TEST_SEASON + 1):
            checkpoint = CHECKPOINT_DIR / (model_id + "__" + str(season) + ".csv")
            if checkpoint.exists():
                cached = pd.read_csv(checkpoint)
                required = {"model", "season", "game_id", "pred_home_points", "pred_away_points", "actual_home_points", "actual_away_points", "actual_total_points", "dataset_sha256"}
                if (not required.issubset(cached.columns) or not cached["model"].eq(model_id).all()
                        or not cached["season"].eq(season).all()
                        or not cached["dataset_sha256"].eq(dataset_sha256).all()):
                    raise RuntimeError("Invalid checkpoint identity/schema: " + str(checkpoint))
                model_history.extend(cached.to_dict("records"))
                continue
            train = df[df["season"] < season]
            test = df[df["season"] == season]
            if len(train) < 1500 or len(test) == 0:
                continue
            X_train, X_test = train[feature_cols], test[feature_cols]
            predictions = {}
            try:
                for target in ("actual_home_points", "actual_away_points"):
                    pipe = make_pipeline(factory, numeric_cols, categorical_cols)
                    pipe.fit(X_train, train[target])
                    predictions[target] = pipe.predict(X_test)
            except Exception as exc:
                failures.append({"model": model_id, "season": int(season), "error": repr(exc)[:1200]})
                break

            home_pred = predictions["actual_home_points"]
            away_pred = predictions["actual_away_points"]
            total_pred = home_pred + away_pred
            prior_home_resid = [r["actual_home_points"] - r["pred_home_points"] for r in model_history]
            prior_away_resid = [r["actual_away_points"] - r["pred_away_points"] for r in model_history]
            prior_total_resid = [r["actual_total_points"] - r["pred_total_points"] for r in model_history]
            hq = np.quantile(prior_home_resid, [0.05, 0.95]) if len(prior_home_resid) >= 300 else [np.nan, np.nan]
            aq = np.quantile(prior_away_resid, [0.05, 0.95]) if len(prior_away_resid) >= 300 else [np.nan, np.nan]
            tq = np.quantile(prior_total_resid, [0.05, 0.95]) if len(prior_total_resid) >= 300 else [np.nan, np.nan]

            fold_rows = []
            for i, (_, row) in enumerate(test.iterrows()):
                item = {
                    "model": model_id, "season": int(season), "game_id": row["game_id"],
                    "game_date": str(row["game_date"]),
                    "actual_home_points": float(row["actual_home_points"]),
                    "actual_away_points": float(row["actual_away_points"]),
                    "actual_total_points": float(row["actual_total_points"]),
                    "pred_home_points": float(home_pred[i]),
                    "pred_away_points": float(away_pred[i]),
                    "pred_total_points": float(total_pred[i]),
                    "home_lower90": float(home_pred[i] + hq[0]) if np.isfinite(hq[0]) else None,
                    "home_upper90": float(home_pred[i] + hq[1]) if np.isfinite(hq[1]) else None,
                    "away_lower90": float(away_pred[i] + aq[0]) if np.isfinite(aq[0]) else None,
                    "away_upper90": float(away_pred[i] + aq[1]) if np.isfinite(aq[1]) else None,
                    "total_lower90": float(total_pred[i] + tq[0]) if np.isfinite(tq[0]) else None,
                    "total_upper90": float(total_pred[i] + tq[1]) if np.isfinite(tq[1]) else None,
                    "prior_oos_calibration_games": int(len(prior_total_resid)),
                }
                fold_rows.append(item)
            for checkpoint_row in fold_rows:
                checkpoint_row["dataset_sha256"] = dataset_sha256
            checkpoint_tmp = checkpoint.with_suffix(".csv.tmp")
            pd.DataFrame(fold_rows).to_csv(checkpoint_tmp, index=False)
            os.replace(checkpoint_tmp, checkpoint)
            model_history.extend(fold_rows)
        prediction_rows.extend(model_history)

    if not prediction_rows:
        raise RuntimeError(f"No model produced walk-forward predictions. Failures: {failures}")
    pred = pd.DataFrame(prediction_rows)
    # The final comparison cohort is the exact intersection of games predicted
    # by every non-failed candidate. This prevents models being compared on
    # different seasons or subsets.
    failed_model_ids = {item["model"] for item in failures}
    successful_models = sorted(m for m in pred["model"].unique().tolist() if m not in failed_model_ids)
    pred = pred[pred["model"].isin(successful_models)].copy()
    common = pred.groupby(["season", "game_id"])["model"].nunique()
    common_keys = set(common[common == len(successful_models)].index.tolist())
    pred["common_cohort"] = [
        (int(s), str(g)) in common_keys for s, g in zip(pred["season"], pred["game_id"])
    ]
    paired = pred[pred["common_cohort"]].copy()
    if paired.empty:
        raise RuntimeError("No shared game cohort across all successful models.")

    metrics = []
    for model_id in successful_models:
        part = paired[paired["model"] == model_id].sort_values(["season", "game_date", "game_id"])
        home = summarize(part.actual_home_points, part.pred_home_points)
        away = summarize(part.actual_away_points, part.pred_away_points)
        total = summarize(part.actual_total_points, part.pred_total_points)
        total["mae_95pct_bootstrap_ci"] = bootstrap_mae_ci(
            part.actual_total_points, part.pred_total_points, SEED + len(metrics)
        )
        hi = interval_summary(part, "home_lower90", "home_upper90", "actual_home_points")
        ai = interval_summary(part, "away_lower90", "away_upper90", "actual_away_points")
        ti = interval_summary(part, "total_lower90", "total_upper90", "actual_total_points")
        season_metrics = []
        for season, season_part in part.groupby("season"):
            season_metrics.append({
                "season": int(season), "partial_season": bool(int(season) == 2027),
                "games": int(len(season_part)),
                "home_points": summarize(season_part.actual_home_points, season_part.pred_home_points),
                "away_points": summarize(season_part.actual_away_points, season_part.pred_away_points),
                "total_points": summarize(season_part.actual_total_points, season_part.pred_total_points),
            })
        metrics.append({
            "model": model_id, "games": int(len(part)),
            "seasons": sorted(int(x) for x in part.season.unique()),
            "home_points": home, "away_points": away, "total_points": total,
            "home_interval_90": hi, "away_interval_90": ai, "total_interval_90": ti,
            "total_interval_90_coverage": ti["coverage"], "interval_games": ti["games"],
            "per_season": season_metrics,
        })

    metrics.sort(key=lambda x: x["total_points"]["mae"])
    paired_comparisons = []
    frames = {m: paired[paired["model"] == m].sort_values(["season", "game_date", "game_id"])
              for m in successful_models}
    for i, left_id in enumerate(successful_models):
        for j, right_id in enumerate(successful_models[i + 1:], start=i + 1):
            lf, rf = frames[left_id], frames[right_id]
            seed = SEED + i * 10000 + j * 10
            paired_comparisons.append({
                "left_model": left_id, "right_model": right_id,
                "home_mae": paired_mae_bootstrap(lf, rf, "actual_home_points", "pred_home_points", seed),
                "away_mae": paired_mae_bootstrap(lf, rf, "actual_away_points", "pred_away_points", seed + 1),
                "total_mae": paired_mae_bootstrap(lf, rf, "actual_total_points", "pred_total_points", seed + 2),
            })

    result = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "paired_model_comparisons": paired_comparisons,
        "dataset_sha256": dataset_sha256,
        "code_commit": os.environ.get("GITHUB_SHA", "local"),
        "checkpoint_count": len(list(CHECKPOINT_DIR.glob("*.csv"))),
        "status": "initial_walkforward_model_zoo_research_only",
        "data_rows": int(len(df)),
        "feature_count": int(len(feature_cols)),
        "numeric_feature_count": int(len(numeric_cols)),
        "categorical_feature_count": int(len(categorical_cols)),
        "test_seasons": list(range(FIRST_TEST_SEASON, LAST_TEST_SEASON + 1)),
        "successful_models": successful_models,
        "failed_models": failures,
        "common_paired_games": int(paired[["season", "game_id"]].drop_duplicates().shape[0]),
        "same_features_and_games_for_all_successful_models": True,
        "market_or_odds_features_used": False,
        "uncertainty_method": "90% empirical residual interval from prior walk-forward seasons only; unavailable until at least 300 prior out-of-sample games.",
        "primary_sort": "total-points MAE; team-points MAE/RMSE/bias and interval coverage are co-reported.",
        "metrics": metrics,
        "limitations": [
            "Fixed hyperparameters in this first pass; no per-model tuning yet.",
            "Player role features are pregame rolling proxies; historical confirmed starting lineups are not available across the full period.",
            "Injury status is unknown when no archived report exists; no status is imputed as Available.",
            "Travel distance and time-zone features are not included because verified venue coordinates are not yet available.",
            "This is a research screening run, not evidence of a production winner."
        ]
    }
    pred.to_csv(ROOT / "nba_model_zoo_walkforward_predictions_v2.csv", index=False)
    METRICS_OUT.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
