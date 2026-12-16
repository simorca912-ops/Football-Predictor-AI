#!/usr/bin/env python3
"""Research-only NBA opponent-strength training: stronger / similar / weaker."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
from sklearn.metrics import mean_absolute_error, mean_squared_error
from pandas.api.types import is_numeric_dtype

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_opponent_strength_training_predictions.csv"
REPORT = ROOT / "nba_opponent_strength_training_metrics.json"
FIRST_TEST_SEASON = 2018
LAST_TEST_SEASON = 2027
# Composite relative strength uses pregame standings percentile and scoring percentile.
# A 0.10 gap separates materially different levels; inside that band is similar level.
STRENGTH_GAP = 0.10
MIN_TIER_TRAIN_GAMES = 300
LABELS = {"actual_home_points", "actual_away_points", "actual_total_points"}
META = {
    "game_id", "game_date", "start_time", "feature_cutoff_utc",
    "home_team_history_latest_game_date", "away_team_history_latest_game_date",
    "home_latest_player_history_date", "away_latest_player_history_date",
    "home_top_scorer_injury_report_time", "home_second_scorer_injury_report_time",
    "away_top_scorer_injury_report_time", "away_second_scorer_injury_report_time",
}

def build_prior_standings(df: pd.DataFrame) -> pd.DataFrame:
    """Compute season-to-date records strictly before each game date."""
    home = pd.DataFrame({
        "season": df.season, "game_date": pd.to_datetime(df.game_date),
        "team_id": df.home_team_id, "pts_for": df.actual_home_points,
        "pts_against": df.actual_away_points,
    })
    away = pd.DataFrame({
        "season": df.season, "game_date": pd.to_datetime(df.game_date),
        "team_id": df.away_team_id, "pts_for": df.actual_away_points,
        "pts_against": df.actual_home_points,
    })
    tg = pd.concat([home, away], ignore_index=True)
    tg["win"] = (tg.pts_for > tg.pts_against).astype(float)
    daily = (tg.groupby(["season", "team_id", "game_date"], as_index=False)
               .agg(games=("win", "size"), wins=("win", "sum"),
                    points=("pts_for", "sum"), point_diff=("pts_for", lambda x: 0.0)))
    # Recompute daily point differential from both sides without using target-date games.
    tg["diff"] = tg.pts_for - tg.pts_against
    diff = tg.groupby(["season", "team_id", "game_date"], as_index=False)["diff"].sum()
    daily = daily.drop(columns=["point_diff"]).merge(diff, on=["season", "team_id", "game_date"])
    daily = daily.sort_values(["season", "team_id", "game_date"])
    daily["prior_games"] = daily.groupby(["season", "team_id"]).games.cumsum() - daily.games
    daily["prior_wins"] = daily.groupby(["season", "team_id"]).wins.cumsum() - daily.wins
    daily["prior_points"] = daily.groupby(["season", "team_id"]).points.cumsum() - daily.points
    daily["prior_diff"] = daily.groupby(["season", "team_id"])["diff"].cumsum() - daily["diff"]
    daily["prior_win_pct"] = daily.prior_wins / daily.prior_games.replace(0, np.nan)
    daily["prior_scoring_avg"] = daily.prior_points / daily.prior_games.replace(0, np.nan)
    daily["prior_point_diff_avg"] = daily.prior_diff / daily.prior_games.replace(0, np.nan)

    # Every team receives a snapshot for every date in that season. The values
    # are read from its latest game-date strictly earlier than the target date.
    snapshots = []
    for season, season_df in df.groupby("season"):
        dates = pd.to_datetime(season_df.game_date).drop_duplicates().sort_values()
        team_ids = pd.unique(pd.concat([season_df.home_team_id, season_df.away_team_id]))
        season_daily = daily[daily.season == season]
        for date in dates:
            prior = season_daily[season_daily.game_date < date].sort_values("game_date")
            latest = prior.groupby("team_id", as_index=False).tail(1).copy()
            latest["snapshot_date"] = date
            latest["standings_rank"] = latest.sort_values(
                ["prior_win_pct", "prior_point_diff_avg", "prior_scoring_avg"],
                ascending=[False, False, False]
            ).reset_index(drop=True).index + 1
            # Rank is assigned below using a stable per-date sort.
            latest = latest.sort_values(
                ["prior_win_pct", "prior_point_diff_avg", "prior_scoring_avg"],
                ascending=[False, False, False]
            )
            latest["standings_rank"] = np.arange(1, len(latest) + 1)
            snapshots.append(latest[["season", "snapshot_date", "team_id",
                "prior_games", "prior_win_pct", "prior_scoring_avg",
                "prior_point_diff_avg", "standings_rank"]])
    snap = pd.concat(snapshots, ignore_index=True)
    return snap

def add_matchup_tiers(df: pd.DataFrame) -> pd.DataFrame:
    snap = build_prior_standings(df)
    out = df.copy()
    out["game_date"] = pd.to_datetime(out.game_date)
    for side in ("home", "away"):
        join = snap.rename(columns={
            "snapshot_date":"game_date", "team_id":f"{side}_team_id",
            "prior_games":f"{side}_prior_games",
            "prior_win_pct":f"{side}_prior_win_pct",
            "prior_scoring_avg":f"{side}_prior_scoring_avg",
            "prior_point_diff_avg":f"{side}_prior_point_diff_avg",
            "standings_rank":f"{side}_standings_rank",
        })
        cols = ["season", "game_date", f"{side}_team_id", f"{side}_prior_games",
                f"{side}_prior_win_pct", f"{side}_prior_scoring_avg",
                f"{side}_prior_point_diff_avg", f"{side}_standings_rank"]
        out = out.merge(join[cols], on=["season","game_date",f"{side}_team_id"], how="left")
    # Use pregame rolling/season scoring average as the offense measure, while
    # standings are independently computed from prior results only.
    out["home_offense"] = out["home_pts_avg_10"].fillna(out["home_season_pts_avg"])
    out["away_offense"] = out["away_pts_avg_10"].fillna(out["away_season_pts_avg"])
    out["home_strength"] = (
        out.groupby(["season","game_date"])["home_standings_rank"].rank(pct=True, ascending=False) * 0.5
        + out.groupby(["season","game_date"])["home_offense"].rank(pct=True) * 0.5
    )
    # Cross-team percentile ranks must be calculated from one row per team/date.
    long = pd.concat([
        out[["season","game_date","home_team_id","home_standings_rank","home_offense"]].rename(
            columns={"home_team_id":"team_id","home_standings_rank":"rank","home_offense":"offense"}),
        out[["season","game_date","away_team_id","away_standings_rank","away_offense"]].rename(
            columns={"away_team_id":"team_id","away_standings_rank":"rank","away_offense":"offense"})
    ], ignore_index=True).drop_duplicates(["season","game_date","team_id"])
    long["rank_strength"] = long.groupby(["season","game_date"])["rank"].rank(pct=True, ascending=False)
    long["offense_strength"] = long.groupby(["season","game_date"])["offense"].rank(pct=True)
    long["strength"] = (long.rank_strength + long.offense_strength) / 2
    hs = long.rename(columns={"team_id":"home_team_id","strength":"home_strength"})[
        ["season","game_date","home_team_id","home_strength"]]
    aw = long.rename(columns={"team_id":"away_team_id","strength":"away_strength"})[
        ["season","game_date","away_team_id","away_strength"]]
    out = out.drop(columns=["home_strength"]).merge(hs,on=["season","game_date","home_team_id"],how="left")
    out = out.merge(aw,on=["season","game_date","away_team_id"],how="left")
    # Positive gap: home stronger; negative gap: away stronger.
    out["strength_gap"] = out.home_strength - out.away_strength
    out["home_context"] = np.select(
        [out.strength_gap >= STRENGTH_GAP, out.strength_gap <= -STRENGTH_GAP],
        ["home_stronger", "home_weaker"], default="similar_level")
    out["matchup_tier"] = np.select(
        [out.home_context == "home_stronger", out.home_context == "home_weaker"],
        ["home_stronger_than_away", "away_stronger_than_home"],
        default="similar_level")
    return out

def make_model(num_cols, cat_cols, seed):
    prep = ColumnTransformer([
        ("num", SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True), num_cols),
        ("cat", Pipeline([("impute", SimpleImputer(strategy="constant", fill_value="__MISSING__")),
                          ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False))]), cat_cols)
    ], remainder="drop", sparse_threshold=0.0)
    return Pipeline([("prep", prep), ("model", HistGradientBoostingRegressor(
        max_iter=220, learning_rate=0.045, max_leaf_nodes=15,
        l2_regularization=4.0, min_samples_leaf=35, random_state=20261216))])

def main():
    df = pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    df = df.replace([np.inf,-np.inf],np.nan)
    df = add_matchup_tiers(df)
    base_features = [c for c in df.columns if c not in LABELS | META | {
        "season","game_date","matchup_tier","home_context","home_strength","away_strength",
        "strength_gap","home_offense","away_offense"}]
    # Keep categorical identifiers and pregame numeric variables; remove targets and postgame metadata.
    # Infer categorical columns from schema: archived injury statuses include strings such as "Out".
    # Keep all-null numeric columns stable across temporal folds.
    cat_cols = [c for c in base_features if not is_numeric_dtype(df[c].dtype)]
    num_cols = [c for c in base_features if is_numeric_dtype(df[c].dtype)]
    rows, tier_counts = [], {}
    for season in range(FIRST_TEST_SEASON,LAST_TEST_SEASON+1):
        train = df[df.season < season]
        test = df[df.season == season]
        if len(train) < 1500 or test.empty:
            continue
        pooled = make_model(num_cols,cat_cols,20261216)
        pooled.fit(train[base_features],train.actual_total_points)
        pooled_pred = pooled.predict(test[base_features])
        tier_models = {}
        for tier in sorted(df.matchup_tier.unique()):
            subset = train[train.matchup_tier == tier]
            if len(subset) >= MIN_TIER_TRAIN_GAMES:
                model = make_model(num_cols,cat_cols,20261216)
                model.fit(subset[base_features],subset.actual_total_points)
                tier_models[tier] = model
        for idx, (_, row) in enumerate(test.iterrows()):
            tier = row.matchup_tier
            model = tier_models.get(tier)
            pred = float(model.predict(test.iloc[[idx]][base_features])[0]) if model else float(pooled_pred[idx])
            rows.append({
                "season":int(season),"game_id":str(row.game_id),"game_date":str(row.game_date.date()),
                "matchup_tier":tier,"strength_gap":float(row.strength_gap),
                "home_standings_rank":None if pd.isna(row.home_standings_rank) else int(row.home_standings_rank),
                "away_standings_rank":None if pd.isna(row.away_standings_rank) else int(row.away_standings_rank),
                "home_prior_scoring_avg":None if pd.isna(row.home_offense) else float(row.home_offense),
                "away_prior_scoring_avg":None if pd.isna(row.away_offense) else float(row.away_offense),
                "actual_total_points":float(row.actual_total_points),
                "pred_tier_model_total":pred,"pred_pooled_model_total":float(pooled_pred[idx]),
                "tier_model_used":bool(model is not None)
            })
        tier_counts[str(season)] = {
            "train_games":int(len(train)),"test_games":int(len(test)),
            "tier_train_counts":{t:int((train.matchup_tier==t).sum()) for t in sorted(df.matchup_tier.unique())},
            "tier_models_trained":sorted(tier_models)
        }
    pred = pd.DataFrame(rows)
    if pred.empty:
        raise RuntimeError("No out-of-sample predictions generated.")
    pred.to_csv(OUT,index=False)
    metrics = {}
    for tier, group in pred.groupby("matchup_tier"):
        metrics[tier] = {
            "games":int(len(group)),
            "tier_model_mae":round(float(mean_absolute_error(group.actual_total_points,group.pred_tier_model_total)),4),
            "pooled_model_mae":round(float(mean_absolute_error(group.actual_total_points,group.pred_pooled_model_total)),4),
            "tier_model_rmse":round(float(mean_squared_error(group.actual_total_points,group.pred_tier_model_total)**0.5),4),
            "pooled_model_rmse":round(float(mean_squared_error(group.actual_total_points,group.pred_pooled_model_total)**0.5),4),
            "tier_model_used_pct":round(float(group.tier_model_used.mean()*100),2),
            "mean_actual_total":round(float(group.actual_total_points.mean()),2),
            "mean_predicted_total":round(float(group.pred_tier_model_total.mean()),2),
            "mean_error":round(float((group.pred_tier_model_total-group.actual_total_points).mean()),2)
        }
    report = {
        "generated_at":datetime.now(timezone.utc).isoformat(),
        "status":"research_only_walk_forward_opponent_strength_training",
        "rows":int(len(df)),"oos_predictions":int(len(pred)),
        "first_test_season":FIRST_TEST_SEASON,"last_test_season":LAST_TEST_SEASON,
        "strength_definition":"50% prior-season-to-date standings percentile (wins%, point differential tiebreak) + 50% pregame scoring-average percentile.",
        "tier_threshold":STRENGTH_GAP,
        "tiers":["home_stronger_than_away","similar_level","away_stronger_than_home"],
        "tier_minimum_training_games":MIN_TIER_TRAIN_GAMES,
        "market_or_odds_features_used":False,
        "temporal_rule":"Standings use only completed games strictly before target game date; all same-date outcomes excluded. Model training uses prior seasons only.",
        "season_training":tier_counts,"metrics_by_tier":metrics,
        "limitations":["This is an opponent-strength training stage, not the later OVER/UNDER classifier test.",
          "No model is promoted or activated; all results are research-only.",
          "Standings are regular-season season-to-date ranks; scoring strength uses pregame rolling 10-game average with season fallback."]
    }
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__ == "__main__":
    main()
