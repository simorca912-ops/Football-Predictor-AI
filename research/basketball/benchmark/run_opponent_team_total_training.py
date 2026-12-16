#!/usr/bin/env python3
"""Walk-forward opponent-context regressors for home, away and total points."""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, mean_squared_error
from pandas.api.types import is_numeric_dtype
from run_opponent_strength_training import (
    DATA, ROOT, add_matchup_tiers, make_model, FIRST_TEST_SEASON,
    LAST_TEST_SEASON, MIN_TIER_TRAIN_GAMES, LABELS, META
)

OUT = ROOT / "nba_opponent_team_total_predictions.csv"
REPORT = ROOT / "nba_opponent_team_total_metrics.json"
TARGETS = {
    "home_points": "actual_home_points",
    "away_points": "actual_away_points",
    "total_points": "actual_total_points",
}
EXCLUDED = {"matchup_tier","home_context","home_strength","away_strength",
            "strength_gap","home_offense","away_offense"}

def main():
    df = pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    df = add_matchup_tiers(df.replace([np.inf,-np.inf],np.nan))
    features = [c for c in df.columns if c not in LABELS | META | EXCLUDED | {"season","game_date"}]
    cat_cols = [c for c in features if not is_numeric_dtype(df[c].dtype)]
    num_cols = [c for c in features if is_numeric_dtype(df[c].dtype)]
    output = []
    season_meta = {}
    for season in range(FIRST_TEST_SEASON,LAST_TEST_SEASON+1):
        train, test = df[df.season < season], df[df.season == season]
        if len(train) < 1500 or test.empty:
            continue
        pooled_models, tier_models = {}, {}
        for key, target in TARGETS.items():
            pooled = make_model(num_cols,cat_cols,20261216)
            pooled.fit(train[features],train[target])
            pooled_models[key] = pooled
            tier_models[key] = {}
            for tier in sorted(df.matchup_tier.unique()):
                subset = train[train.matchup_tier == tier]
                if len(subset) >= MIN_TIER_TRAIN_GAMES:
                    model = make_model(num_cols,cat_cols,20261216)
                    model.fit(subset[features],subset[target])
                    tier_models[key][tier] = model
        for _, row in test.iterrows():
            rec = {"season":int(season),"game_id":str(row.game_id),
                   "game_date":str(pd.Timestamp(row.game_date).date()),
                   "matchup_tier":row.matchup_tier}
            one = test.loc[[row.name],features]
            for key,target in TARGETS.items():
                model = tier_models[key].get(row.matchup_tier)
                rec[f"actual_{key}"] = float(row[target])
                rec[f"pred_context_{key}"] = float(model.predict(one)[0]) if model else float(pooled_models[key].predict(one)[0])
                rec[f"pred_pooled_{key}"] = float(pooled_models[key].predict(one)[0])
                rec[f"context_model_used_{key}"] = bool(model is not None)
            output.append(rec)
        season_meta[str(season)] = {
            "train_games":int(len(train)),"test_games":int(len(test)),
            "tier_training_counts":{t:int((train.matchup_tier==t).sum()) for t in sorted(df.matchup_tier.unique())}
        }
    pred = pd.DataFrame(output)
    if pred.empty:
        raise RuntimeError("No out-of-sample predictions generated")
    pred.to_csv(OUT,index=False)
    metrics = {}
    for tier, group in pred.groupby("matchup_tier"):
        metrics[tier] = {"games":int(len(group)),"targets":{}}
        for key in TARGETS:
            actual = group[f"actual_{key}"]
            context = group[f"pred_context_{key}"]
            pooled = group[f"pred_pooled_{key}"]
            metrics[tier]["targets"][key] = {
                "context_mae":round(float(mean_absolute_error(actual,context)),4),
                "pooled_mae":round(float(mean_absolute_error(actual,pooled)),4),
                "context_rmse":round(float(mean_squared_error(actual,context)**0.5),4),
                "pooled_rmse":round(float(mean_squared_error(actual,pooled)**0.5),4),
                "context_bias":round(float((context-actual).mean()),4),
                "pooled_bias":round(float((pooled-actual).mean()),4),
                "context_model_used_pct":round(float(group[f"context_model_used_{key}"].mean()*100),2)
            }
    report = {
        "generated_at":datetime.now(timezone.utc).isoformat(),
        "status":"research_only_walk_forward_three_target_opponent_context",
        "data_rows":int(len(df)),"oos_predictions":int(len(pred)),
        "test_seasons":[int(x) for x in sorted(pred.season.unique())],
        "targets":list(TARGETS),
        "context_definition":"Same pregame opponent strength tiers as the first-stage report; no odds or market inputs.",
        "temporal_rule":"Train only on seasons earlier than the held-out season; team context uses prior completed games only.",
        "season_training":season_meta,"metrics_by_tier":metrics,
        "limitations":["Research only; not production and not the final OVER/UNDER classifier.",
                       "Compare context-specific models against pooled models on identical held-out games."]
    }
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__ == "__main__":
    main()
