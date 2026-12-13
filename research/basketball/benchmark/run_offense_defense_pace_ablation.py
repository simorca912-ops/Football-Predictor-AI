#!/usr/bin/env python3
"""Paired walk-forward ablation for independent offense, defense and pace ratings."""
from __future__ import annotations
import hashlib,json,os
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
import pandas as pd
from run_pace_efficiency_ablation import make_pipe,feature_types

ROOT=Path("research/basketball/results")
BASE=ROOT/"nba_score_features_strength_v2.parquet"
DATA=ROOT/"nba_score_features_ratings_v3.parquet"
PRED=ROOT/"nba_offense_defense_pace_predictions.csv"
REPORT=ROOT/"nba_offense_defense_pace_metrics.json"
LABELS=["actual_home_points","actual_away_points","actual_total_points","actual_home_pace","actual_away_pace","actual_home_possessions","actual_away_possessions"]
META=["game_id","game_date","start_time","feature_cutoff_utc","season","home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id","home_team_history_latest_game_date","away_team_history_latest_game_date","home_latest_player_history_date","away_latest_player_history_date","home_top_scorer_injury_report_time","home_second_scorer_injury_report_time","away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
NEW=("home_ortg_5","home_ortg_10","home_drtg_5","home_drtg_10","home_pace_5","home_pace_10","home_offense_percentile","home_defense_percentile","home_pace_percentile","away_ortg_5","away_ortg_10","away_drtg_5","away_drtg_10","away_pace_5","away_pace_10","away_offense_percentile","away_defense_percentile","away_pace_percentile","vs_strong_off_10","vs_weak_off_10","vs_strong_def_10","vs_weak_def_10","offense_vs_away_defense_gap","offense_vs_home_defense_gap","expected_matchup_pace","pace_mismatch")
SEED=20261213
BOOT=5000

def metrics(df):
 out={}
 for name,g in df.groupby("model"):
  he=np.abs(g.actual_home_points-g.pred_home_points); ae=np.abs(g.actual_away_points-g.pred_away_points); te=np.abs(g.actual_total_points-g.pred_total_points)
  out[name]={"games":int(len(g)),"team_mae":float(np.mean(np.r_[he,ae])),"home_mae":float(he.mean()),"away_mae":float(ae.mean()),"total_mae":float(te.mean()),"team_within_10_pct":float(np.mean(np.r_[he<=10,ae<=10])*100),"both_teams_within_10_pct":float(((he<=10)&(ae<=10)).mean()*100),"total_within_10_pct":float((te<=10).mean()*100),"total_within_15_pct":float((te<=15).mean()*100)}
 return out

def bootstrap(df):
 w=df.pivot(index=["game_date","game_id"],columns="model",values=["actual_home_points","actual_away_points","actual_total_points","pred_home_points","pred_away_points","pred_total_points"])
 b,e="baseline_strength_features","independent_ratings_features"
 def errs(m):
  return (np.abs(w[("actual_home_points",m)]-w[("pred_home_points",m)]).to_numpy(),np.abs(w[("actual_away_points",m)]-w[("pred_away_points",m)]).to_numpy(),np.abs(w[("actual_total_points",m)]-w[("pred_total_points",m)]).to_numpy())
 hb,ab,tb=errs(b); he,ae,te=errs(e)
 bothb=((hb<=10)&(ab<=10)).astype(float); bothe=((he<=10)&(ae<=10)).astype(float)
 totb=(tb<=10).astype(float); tote=(te<=10).astype(float)
 dates=np.asarray(w.index.get_level_values("game_date").astype(str)); groups=[np.flatnonzero(dates==d) for d in np.unique(dates)]
 rng=np.random.default_rng(SEED); draws=np.empty((BOOT,4))
 for i in range(BOOT):
  ix=np.concatenate([groups[j] for j in rng.integers(0,len(groups),len(groups))])
  draws[i]=[np.mean(bothe[ix]-bothb[ix])*100,np.mean(tote[ix]-totb[ix])*100,np.mean(np.r_[he[ix],ae[ix]]-np.r_[hb[ix],ab[ix]]),np.mean(te[ix]-tb[ix])]
 point=[np.mean(bothe-bothb)*100,np.mean(tote-totb)*100,np.mean(np.r_[he,ae]-np.r_[hb,ab]),np.mean(te-tb)]
 names=["both_teams_within_10_percentage_points","total_within_10_percentage_points","team_mae_change_points","total_mae_change_points"]
 return {"method":"paired game-date cluster bootstrap","replicates":BOOT,"unique_game_dates":len(groups),"comparisons":{n:{"enhanced_minus_baseline":float(v),"ci95":[float(np.quantile(draws[:,k],.025)),float(np.quantile(draws[:,k],.975))]} for k,(n,v) in enumerate(zip(names,point))}}

def main():
 if not BASE.exists() or not DATA.exists(): raise FileNotFoundError("Required v2/v3 feature datasets missing")
 base=pd.read_parquet(BASE).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
 df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
 if len(base)!=len(df) or not base.game_id.astype(str).equals(df.game_id.astype(str)): raise RuntimeError("v2/v3 row alignment failed")
 base_cols=[c for c in base.columns if c not in set(LABELS+META)]
 all_cols=[c for c in df.columns if c not in set(LABELS+META)]
 if not any(c in df.columns for c in NEW): raise RuntimeError("New ratings features missing")
 base=df[["season","game_id","game_date"]+base_cols].copy()
 df=df.replace([np.inf,-np.inf],np.nan); base=base.replace([np.inf,-np.inf],np.nan)
 rows=[]
 for season in range(2018,2028):
  tr=df.season<season; te=df.season==season
  if tr.sum()<1500 or not te.any(): continue
  train_base=base.loc[tr]; test_base=base.loc[te]; train=df.loc[tr]; test=df.loc[te]
  for name,cols,src_tr,src_te in [("baseline_strength_features",base_cols,train_base,test_base),("independent_ratings_features",all_cols,train,test)]:
   num,cat=feature_types(cols); preds={}
   for target,side in [("actual_home_points","home"),("actual_away_points","away")]:
    model=make_pipe(num,cat,SEED); model.fit(src_tr[cols],train[target]); preds[side]=model.predict(src_te[cols])
   rows.append(pd.DataFrame({"model":name,"season":int(season),"game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),"actual_home_points":test.actual_home_points.to_numpy(float),"actual_away_points":test.actual_away_points.to_numpy(float),"actual_total_points":test.actual_total_points.to_numpy(float),"pred_home_points":preds["home"],"pred_away_points":preds["away"],"pred_total_points":preds["home"]+preds["away"]}))
 pred=pd.concat(rows,ignore_index=True); complete=pred[pred.season.between(2018,2026)].copy()
 if complete.groupby("model").size().nunique()!=1: raise RuntimeError("Models not evaluated on identical OOS sample")
 pred.to_csv(PRED,index=False)
 report={"generated_at":datetime.now(timezone.utc).isoformat(),"status":"research_only_independent_offense_defense_pace_ablation","code_commit":os.environ.get("GITHUB_SHA","local"),"dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),"period":"2018-2026 complete seasons; 2027 partial separately","games_per_model":int(complete.groupby("model").size().iloc[0]),"baseline_feature_count":len(base_cols),"enhanced_feature_count":len(all_cols),"added_feature_count":len(all_cols)-len(base_cols),"metrics":metrics(complete),"paired_inference":bootstrap(complete),"market_or_odds_features_used":False,"production_changed":False,"activation":"research only; no automatic activation","leakage_policy":"Season walk-forward; all team ratings, percentiles, and opponent quartiles use games completed strictly before target date."}
 report["partial_2027_games"]={m:int(len(g)) for m,g in pred[pred.season==2027].groupby("model")}
 REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8"); print(json.dumps(report,indent=2))
if __name__=="__main__": main()
