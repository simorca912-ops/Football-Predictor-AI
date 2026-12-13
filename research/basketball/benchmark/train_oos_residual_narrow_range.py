#!/usr/bin/env python3
"""Walk-forward residual learning for a fixed 10-point NBA total range.

Training labels are residuals from prior-season out-of-sample baseline
predictions only. Test-season features are pregame-only. No market data.
"""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor, ExtraTreesRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PREDS=ROOT/"nba_pace_efficiency_predictions.csv"
OUT=ROOT/"nba_residual_narrow_range_predictions.csv"
REPORT=ROOT/"nba_residual_narrow_range_metrics.json"
LABELS=["actual_home_points","actual_away_points","actual_total_points","actual_home_pace","actual_away_pace","actual_home_possessions","actual_away_possessions"]
META=["game_id","game_date","start_time","feature_cutoff_utc","home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id","home_team_history_latest_game_date","away_team_history_latest_game_date","home_latest_player_history_date","away_latest_player_history_date","home_top_scorer_injury_report_time","home_second_scorer_injury_report_time","away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
HALF=5.0

def pipe(cols,kind,seed):
    cats=[c for c in cols if c in ("home_team_id","away_team_id","game_type","home_top_scorer_injury_status","home_second_scorer_injury_status","away_top_scorer_injury_status","away_second_scorer_injury_status")]
    nums=[c for c in cols if c not in cats]
    prep=ColumnTransformer([
      ("num",SimpleImputer(strategy="median",add_indicator=True),nums),
      ("cat",Pipeline([("imp",SimpleImputer(strategy="constant",fill_value="__MISSING__")),("oh",OneHotEncoder(handle_unknown="ignore",sparse_output=False))]),cats)
    ],remainder="drop",sparse_threshold=0.0)
    if kind=="hgb_absolute":
      model=HistGradientBoostingRegressor(loss="absolute_error",max_iter=180,learning_rate=.035,max_leaf_nodes=9,l2_regularization=8,min_samples_leaf=55,random_state=seed)
    elif kind=="hgb_squared":
      model=HistGradientBoostingRegressor(max_iter=180,learning_rate=.035,max_leaf_nodes=9,l2_regularization=8,min_samples_leaf=55,random_state=seed)
    elif kind=="extra_trees":
      model=ExtraTreesRegressor(n_estimators=180,min_samples_leaf=12,max_features=.8,n_jobs=-1,random_state=seed)
    else:
      model=RandomForestRegressor(n_estimators=180,min_samples_leaf=15,max_features=.8,n_jobs=-1,random_state=seed)
    return Pipeline([("prep",prep),("model",model)])

def metric(y,c):
    e=y-c
    return {"games":int(len(y)),"mae_points":float(np.mean(np.abs(e))),"within_10_point_range_pct":100*float(np.mean(np.abs(e)<=HALF)),"within_8_points_pct":100*float(np.mean(np.abs(e)<=4)),"within_12_points_pct":100*float(np.mean(np.abs(e)<=6)),"outside_10_point_range_pct":100*float(np.mean(np.abs(e)>HALF)),"bias_actual_minus_pred":float(np.mean(e))}

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    pred=pd.read_csv(PREDS)
    base=pred[pred.model.eq("oos_blend_full") & pred.common_cohort.astype(bool)].copy()
    base["game_id"]=base.game_id.astype(str).str.replace(r"\\.0$","",regex=True).str.zfill(10)
    df["game_id"]=df.game_id.astype(str).str.replace(r"\\.0$","",regex=True).str.zfill(10)
    base["game_date"]=pd.to_datetime(base.game_date,utc=True).dt.strftime("%Y-%m-%d")
    df["game_date"]=pd.to_datetime(df.game_date,utc=True).dt.strftime("%Y-%m-%d")
    cols=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    # Guard against forbidden market columns, including synonyms.
    forbidden=[c for c in cols if any(t in c.lower() for t in ("odds","implied","bookmaker","sportsbook","spread","total_line","moneyline","market"))]
    if forbidden: raise RuntimeError(f"Forbidden features: {forbidden}")
    merged=base.merge(df[["season","game_id","game_date"]+cols],on=["season","game_id","game_date"],how="inner",validate="one_to_one")
    if len(merged)!=len(base): raise RuntimeError("Feature/prediction join lost or duplicated rows")
    merged=merged[merged.season.between(2018,2027)].copy()
    if merged.duplicated(["season","game_id"]).any(): raise RuntimeError("Duplicate game key")
    merged["residual"]=merged.actual_total_points-merged.pred_total_points
    models=["hgb_absolute","hgb_squared","extra_trees","random_forest"]
    rows=[]
    for season in range(2018,2028):
      train=merged[merged.season<season]
      test=merged[merged.season==season]
      if test.empty: continue
      for kind in models:
        if len(train)<300:
          correction=np.zeros(len(test))
        else:
          m=pipe(cols,kind,20261213)
          m.fit(train[cols],train.residual)
          correction=m.predict(test[cols])
        for ix,(_,r) in enumerate(test.iterrows()):
          rows.append({"season":int(season),"game_id":r.game_id,"game_date":r.game_date,
            "model":kind,"actual_total_points":float(r.actual_total_points),
            "baseline_center":float(r.pred_total_points),
            "predicted_residual_correction":float(correction[ix]),
            "corrected_center":float(r.pred_total_points+correction[ix])})
    out=pd.DataFrame(rows)
    out.to_csv(OUT,index=False)
    report={"status":"research_only_prior_oos_residual_learning","generated_at":datetime.now(timezone.utc).isoformat(),"games":int(out.game_id.nunique()),"rows":int(len(out)),"range_width_points":10,"primary_seasons":"2018-2026 complete seasons","separate_latest_holdout":"2027 partial season, excluded from primary aggregate","training_rule":"For each test season, train only on residuals from earlier seasons' OOS baseline predictions; all features are pregame-only.","market_features_used":False,"all_games":{},"per_season":{}}
    base_unique=merged[merged.season.between(2018,2026)][["season","game_id","game_date","actual_total_points","pred_total_points"]].drop_duplicates()
    report["all_games"]["baseline"]=metric(base_unique.actual_total_points.to_numpy(),base_unique.pred_total_points.to_numpy())
    for kind,part in out.groupby("model"):
      primary=part[part.season.between(2018,2026)]
      report["all_games"][kind]=metric(primary.actual_total_points.to_numpy(),primary.corrected_center.to_numpy())
      report["per_season"][kind]={}
      for s,q in part.groupby("season"):
        report["per_season"][kind][str(int(s))]=metric(q.actual_total_points.to_numpy(),q.corrected_center.to_numpy())
      holdout=part[part.season.eq(2027)]
      if len(holdout): report.setdefault("holdout_2027_partial",{})[kind]=metric(holdout.actual_total_points.to_numpy(),holdout.corrected_center.to_numpy())
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()

# Research workflow trigger revision: residual model benchmark only.
