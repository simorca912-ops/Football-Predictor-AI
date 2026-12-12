#!/usr/bin/env python3
"""Walk-forward comparison of direct scoring vs pace x efficiency and player-data ablations."""
from __future__ import annotations
import hashlib, json, os
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_pace_efficiency_predictions.csv"
META = ROOT / "nba_pace_efficiency_metrics.json"
SEED = 20261212
FIRST_TEST_SEASON, LAST_TEST_SEASON = 2018, 2027
LABELS = ["actual_home_points", "actual_away_points", "actual_total_points",
          "actual_home_pace", "actual_away_pace",
          "actual_home_possessions", "actual_away_possessions"]
META_COLS = ["game_id", "game_date", "start_time", "feature_cutoff_utc",
             "home_top_scorer_id", "home_second_scorer_id", "away_top_scorer_id",
             "away_second_scorer_id", "home_team_history_latest_game_date",
             "away_team_history_latest_game_date", "home_latest_player_history_date",
             "away_latest_player_history_date", "home_top_scorer_injury_report_time",
             "home_second_scorer_injury_report_time", "away_top_scorer_injury_report_time",
             "away_second_scorer_injury_report_time"]

def make_pipe(num_cols, cat_cols, seed):
    numeric = Pipeline([("impute", SimpleImputer(strategy="median", add_indicator=True))])
    categorical = Pipeline([("impute", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
                            ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False))])
    prep = ColumnTransformer([("num", numeric, num_cols), ("cat", categorical, cat_cols)],
                             remainder="drop", sparse_threshold=0.0)
    model = HistGradientBoostingRegressor(max_iter=240, learning_rate=0.045,
        max_leaf_nodes=15, l2_regularization=4.0, min_samples_leaf=35,
        random_state=seed)
    return Pipeline([("prep", prep), ("model", model)])

def feature_groups(df):
    all_cols = [c for c in df.columns if c not in set(LABELS + META_COLS)]
    player_tokens = ("top_scorer", "second_scorer", "top_two", "identified_top_two_count")
    injury_tokens = ("injury_status", "injury_report_present", "injury_report_count")
    report_tokens = ("injury_report_present", "injury_report_count")
    team_only = [c for c in all_cols if not any(t in c for t in player_tokens)]
    players_no_injury = [c for c in all_cols if not any(t in c for t in injury_tokens)]
    players_status_only = [c for c in all_cols if not any(t in c for t in report_tokens)]
    return {"team_only": team_only, "players_no_injury": players_no_injury,
            "players_status_only": players_status_only, "players_plus_injury": all_cols}

def feature_types(cols):
    categorical = [c for c in cols if c in ("home_team_id", "away_team_id", "game_type",
        "home_top_scorer_injury_status", "home_second_scorer_injury_status",
        "away_top_scorer_injury_status", "away_second_scorer_injury_status")]
    return [c for c in cols if c not in categorical], categorical

def choose_weight(history, actual_col, direct_col, decomp_col):
    if len(history) < 300:
        return 0.5
    actual = np.asarray([r[actual_col] for r in history], dtype=float)
    d = np.asarray([r[direct_col] for r in history], dtype=float)
    p = np.asarray([r[decomp_col] for r in history], dtype=float)
    weights = np.linspace(0.0, 1.0, 101)
    losses = [np.mean(np.abs(actual - (w*d + (1-w)*p))) for w in weights]
    return float(weights[int(np.argmin(losses))])

def main():
    if not DATA.exists():
        raise FileNotFoundError(DATA)
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    required = set(LABELS + ["season", "game_id", "game_date"])
    missing = sorted(required - set(df.columns))
    if missing: raise RuntimeError(f"Missing pace-efficiency fields: {missing}")
    if ((df.actual_home_possessions <= 0) | (df.actual_away_possessions <= 0)).any():
        raise RuntimeError("Non-positive possession label found.")
    df = df.replace([np.inf, -np.inf], np.nan)
    groups = feature_groups(df)
    histories = {k: [] for k in ("direct_full", "decomp_full")}
    rows, season_notes = [], []
    for season in range(FIRST_TEST_SEASON, LAST_TEST_SEASON + 1):
        train, test = df[df.season < season], df[df.season == season]
        if len(train) < 1500 or test.empty: continue
        season_predictions = {}
        for group_name, cols in groups.items():
            num_cols, cat_cols = feature_types(cols)
            X_train, X_test = train[cols], test[cols]
            prefix = {"team_only":"team_only", "players_no_injury":"players", "players_status_only":"status", "players_plus_injury":"full"}[group_name]
            # Direct architecture: fit home and away score targets independently.
            direct = {}
            for target, out_name in (("actual_home_points","home"),("actual_away_points","away")):
                pipe = make_pipe(num_cols, cat_cols, SEED)
                pipe.fit(X_train, train[target])
                direct[out_name] = pipe.predict(X_test)
            direct_id = "direct_" + prefix
            # Decomposed architecture: predict shared possessions and each side's points/possession.
            train_pace = (train.actual_home_possessions.to_numpy(float) + train.actual_away_possessions.to_numpy(float))/2
            home_eff = train.actual_home_points.to_numpy(float) / train.actual_home_possessions.to_numpy(float)
            away_eff = train.actual_away_points.to_numpy(float) / train.actual_away_possessions.to_numpy(float)
            pace_pipe = make_pipe(num_cols, cat_cols, SEED)
            home_eff_pipe = make_pipe(num_cols, cat_cols, SEED)
            away_eff_pipe = make_pipe(num_cols, cat_cols, SEED)
            pace_pipe.fit(X_train, train_pace)
            home_eff_pipe.fit(X_train, home_eff)
            away_eff_pipe.fit(X_train, away_eff)
            pace_hat = pace_pipe.predict(X_test)
            decomp = {
                "home": pace_hat * home_eff_pipe.predict(X_test),
                "away": pace_hat * away_eff_pipe.predict(X_test)
            }
            decomp_id = "decomp_" + prefix
            for model_id, pred in ((direct_id,direct),(decomp_id,decomp)):
                part = pd.DataFrame({
                    "model": model_id, "season": int(season), "game_id": test.game_id.astype(str).to_numpy(),
                    "game_date": test.game_date.astype(str).to_numpy(),
                    "actual_home_points": test.actual_home_points.to_numpy(float),
                    "actual_away_points": test.actual_away_points.to_numpy(float),
                    "actual_total_points": test.actual_total_points.to_numpy(float),
                    "pred_home_points": pred["home"], "pred_away_points": pred["away"],
                    "pred_total_points": pred["home"] + pred["away"], "common_cohort": True
                })
                rows.extend(part.to_dict("records"))
                if prefix == "full":
                    season_predictions[model_id] = part
        # The ensemble weight is fitted only on prior-season OOS predictions.
        direct_id, decomp_id = "direct_full", "decomp_full"
        w_home = choose_weight(histories[direct_id], "actual_home_points", "pred_home_points", "decomp_home")
        w_away = choose_weight(histories[direct_id], "actual_away_points", "pred_away_points", "decomp_away")
        d, p = season_predictions[direct_id], season_predictions[decomp_id]
        ens = d.copy()
        ens["model"] = "oos_blend_full"
        ens["pred_home_points"] = w_home*d.pred_home_points.to_numpy() + (1-w_home)*p.pred_home_points.to_numpy()
        ens["pred_away_points"] = w_away*d.pred_away_points.to_numpy() + (1-w_away)*p.pred_away_points.to_numpy()
        ens["pred_total_points"] = ens.pred_home_points + ens.pred_away_points
        rows.extend(ens.to_dict("records"))
        for idx in range(len(d)):
            histories[direct_id].append({
                "actual_home_points": float(d.actual_home_points.iloc[idx]),
                "pred_home_points": float(d.pred_home_points.iloc[idx]),
                "decomp_home": float(p.pred_home_points.iloc[idx]),
                "actual_away_points": float(d.actual_away_points.iloc[idx]),
                "pred_away_points": float(d.pred_away_points.iloc[idx]),
                "decomp_away": float(p.pred_away_points.iloc[idx]),
            })
        season_notes.append({"season": int(season), "games": int(len(test)),
            "prior_oos_games_for_blend": int(len(histories[direct_id])-len(test)),
            "home_direct_weight": w_home, "away_direct_weight": w_away})
    pred = pd.DataFrame(rows)
    if pred.empty: raise RuntimeError("No walk-forward predictions produced.")
    # Enforce identical model/game cohort before exporting.
    counts = pred.groupby(["season","game_id"]).model.nunique()
    n_models = int(pred.model.nunique())
    keys = set(counts[counts == n_models].index)
    pred["common_cohort"] = [(int(s),str(g)) in keys for s,g in zip(pred.season,pred.game_id)]
    pred = pred[pred.common_cohort].copy()
    pred.to_csv(OUT,index=False)
    meta = {"generated_at":datetime.now(timezone.utc).isoformat(),
        "status":"research_only_walkforward_architecture_and_player_ablation",
        "dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),
        "code_commit":os.environ.get("GITHUB_SHA","local"), "data_rows":int(len(df)),
        "models":sorted(pred.model.unique().tolist()), "feature_sets":{k:len(v) for k,v in groups.items()},
        "common_games_all_models":int(pred[["season","game_id"]].drop_duplicates().shape[0]),
        "market_or_odds_features_used":False,
        "pace_efficiency_definition":"mean home/away actual possessions predicted from pregame features, multiplied by separately predicted points per possession; target labels are excluded from all features.",
        "blend_policy":"home/away weights selected on prior-season out-of-sample predictions only; 50/50 before 300 prior OOS games.",
        "season_blend_notes":season_notes,
        "limitations":["HistGradientBoosting is held fixed across architectures to isolate decomposition effect.",
          "Player role features are pregame rolling proxies; historical confirmed lineups are unavailable.",
          "Injury status remains unknown when no archived report exists.",
          "This is a research comparison, not a production selection."]}
    META.write_text(json.dumps(meta,indent=2),encoding="utf-8")
    print(json.dumps(meta,indent=2))

if __name__ == "__main__":
    main()
