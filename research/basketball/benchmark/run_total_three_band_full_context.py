#!/usr/bin/env python3
"""Walk-forward 3-band NBA total classifier plus low/high tail detection. Research only."""
from __future__ import annotations
import hashlib, json, os
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, confusion_matrix,
    f1_score, precision_score, recall_score, log_loss, roc_auc_score, average_precision_score)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_ratings_v3.parquet"
PRED=ROOT/"nba_total_three_band_full_context_predictions.csv"
REPORT=ROOT/"nba_total_three_band_full_context_metrics.json"
SEED=20261213
TEST_SEASONS=(2023,2024,2025,2026)
LABELS=["actual_home_points","actual_away_points","actual_total_points",
 "actual_home_pace","actual_away_pace","actual_home_possessions","actual_away_possessions"]
META=["game_id","game_date","start_time","feature_cutoff_utc","season",
 "home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id",
 "home_team_history_latest_game_date","away_team_history_latest_game_date",
 "home_latest_player_history_date","away_latest_player_history_date",
 "home_top_scorer_injury_report_time","home_second_scorer_injury_report_time",
 "away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
FULL_CONTEXT_TOKENS=("league_rank_pregame","pregame_win_pct","pregame_point_diff_avg",
 "pregame_net_rating_10","league_strength_percentile","points_vs_strong","allowed_vs_strong",
 "points_vs_weak","allowed_vs_weak","prior_games_vs_strong","prior_games_vs_weak",
 "points_for_5","points_for_10","points_allowed_5","points_allowed_10",
 "points_for_season","points_allowed_season","max_points_season","min_points_season",
 "max_allowed_season","min_allowed_season","ortg_5","ortg_10","drtg_5","drtg_10",
 "pace_5","pace_10","ortg_season","drtg_season","pace_season",
 "offense_percentile","defense_percentile","pace_percentile","pts_vs_","allowed_vs_",
 "games_vs_","home_offense_vs_away_defense_gap","away_offense_vs_home_defense_gap",
 "expected_matchup_pace","pace_mismatch")
BANDS=("low","medium","high")
LOW_EXTREME=170
HIGH_EXTREME=250

def make_model(num,cat):
 numeric=Pipeline([("impute",SimpleImputer(strategy="median",add_indicator=True))])
 categorical=Pipeline([("impute",SimpleImputer(strategy="constant",fill_value="__MISSING__")),
  ("onehot",OneHotEncoder(handle_unknown="ignore",sparse_output=False))])
 prep=ColumnTransformer([("num",numeric,num),("cat",categorical,cat)],remainder="drop",sparse_threshold=0.0)
 return Pipeline([("prep",prep),("model",HistGradientBoostingClassifier(
  max_iter=240,learning_rate=0.04,max_leaf_nodes=15,l2_regularization=5.0,
  min_samples_leaf=40,random_state=SEED))])

def types(cols):
 cats=[c for c in cols if c in ("home_team_id","away_team_id","game_type",
  "home_top_scorer_injury_status","home_second_scorer_injury_status",
  "away_top_scorer_injury_status","away_second_scorer_injury_status")]
 return [c for c in cols if c not in cats],cats

LOW_BAND_MAX=int(os.environ.get("NBA_LOW_MAX","200"))
MEDIUM_BAND_MAX=int(os.environ.get("NBA_MEDIUM_MAX","225"))
if LOW_BAND_MAX >= MEDIUM_BAND_MAX: raise ValueError("NBA_LOW_MAX must be below NBA_MEDIUM_MAX")

def band(v):
 if v<=LOW_BAND_MAX: return "low"
 if v<=MEDIUM_BAND_MAX: return "medium"
 return "high"

def score_block(y,proba,classes):
 pred=np.asarray(classes)[np.argmax(proba,axis=1)]
 cm=confusion_matrix(y,pred,labels=list(classes))
 out={"games":int(len(y)),"accuracy_pct":float(accuracy_score(y,pred)*100),
  "balanced_accuracy_pct":float(balanced_accuracy_score(y,pred)*100),
  "macro_f1_pct":float(f1_score(y,pred,labels=list(classes),average="macro",zero_division=0)*100),
  "log_loss":float(log_loss(y,proba,labels=list(classes))),
  "multiclass_brier":float(np.mean(np.sum((proba-np.eye(len(classes))[pd.Categorical(y,categories=list(classes)).codes])**2,axis=1))),
  "confusion_matrix_actual_rows_predicted_columns":cm.tolist(),"class_metrics":{}}
 for i,c in enumerate(classes):
  yt=(np.asarray(y)==c).astype(int); yp=(pred==c).astype(int); p=proba[:,i]
  block={"actual_games":int(yt.sum()),"actual_share_pct":float(yt.mean()*100),
   "predicted_games":int(yp.sum()),"precision_pct":float(precision_score(yt,yp,zero_division=0)*100),
   "recall_pct":float(recall_score(yt,yp,zero_division=0)*100),
   "f1_pct":float(f1_score(yt,yp,zero_division=0)*100),
   "brier":float(np.mean((p-yt)**2))}
  if len(np.unique(yt))==2:
   block["roc_auc_pct"]=float(roc_auc_score(yt,p)*100)
   block["average_precision_pct"]=float(average_precision_score(yt,p)*100)
  out["class_metrics"][str(c)]=block
 return out

def tail_metrics(y,p):
 y=np.asarray(y,dtype=int); p=np.clip(np.asarray(p,dtype=float),1e-6,1-1e-6); pred=p>=0.5
 return {"games":int(len(y)),"actual_extreme_games":int(y.sum()),"actual_extreme_rate_pct":float(y.mean()*100),
  "predicted_extreme_games":int(pred.sum()),"accuracy_pct":float(accuracy_score(y,pred)*100),
  "balanced_accuracy_pct":float(balanced_accuracy_score(y,pred)*100),
  "precision_pct":float(precision_score(y,pred,zero_division=0)*100),
  "recall_pct":float(recall_score(y,pred,zero_division=0)*100),
  "f1_pct":float(f1_score(y,pred,zero_division=0)*100),
  "brier":float(np.mean((p-y)**2)),"log_loss":float(log_loss(y,p,labels=[0,1])),
  "roc_auc_pct":float(roc_auc_score(y,p)*100) if len(np.unique(y))==2 else None,
  "average_precision_pct":float(average_precision_score(y,p)*100) if y.sum() else None}

def main():
 if not DATA.exists(): raise FileNotFoundError(DATA)
 df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
 required=set(LABELS+["season","game_id","game_date"])
 missing=sorted(required-set(df.columns))
 if missing: raise RuntimeError(f"Missing required columns: {missing}")
 features=[c for c in df.columns if c not in set(LABELS+META)]
 full_context=[c for c in features if any(t in c for t in FULL_CONTEXT_TOKENS)]
 baseline=[c for c in features if c not in full_context]
 # Keep the baseline feature set intact and add only the newly engineered context columns.
 features=baseline+full_context
 df=df.replace([np.inf,-np.inf],np.nan)
 df["actual_total_points"]=pd.to_numeric(df.actual_total_points,errors="coerce")
 df=df.dropna(subset=["actual_total_points"]).copy()
 df["band"]=df.actual_total_points.map(band)
 rows=[]; summary={"generated_at":datetime.now(timezone.utc).isoformat(),
  "status":"research_only_full_team_context_walk_forward_three_band_and_extreme_detection",
  "code_commit":os.environ.get("GITHUB_SHA","local"),
  "dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),
  "test_seasons":list(TEST_SEASONS),"three_band_definition":{"low":f"total <= {LOW_BAND_MAX}","medium":f"{LOW_BAND_MAX+1} <= total <= {MEDIUM_BAND_MAX}","high":f"total >= {MEDIUM_BAND_MAX+1}"},
  "extreme_definitions":{"very_low":"total <= 170","very_high":"total >= 250"},
  "feature_counts":{"baseline":len(baseline),"full_team_context":len(features),"context_added":len(full_context)},
  "season_results":{},"pooled_oos":{},"market_or_odds_features_used":False,
  "production_changed":False,"input_dataset":"ratings_v3 with team scoring ranges, points allowed, opponent offense/defense tiers including middle, and pace/efficiency context","activation":"research only; no production or app changes",
  "leakage_policy":"Each test season is predicted using only strictly earlier seasons. Features exclude target-game and same-date outcomes."}
 for season in TEST_SEASONS:
  tr=df[df.season<season].copy(); te=df[df.season==season].copy()
  if len(tr)<1500 or te.empty: continue
  season_rows=[]
  for model_name,cols in (("baseline",baseline),("full_team_context",features)):
   num,cat=types(cols); model=make_model(num,cat)
   model.fit(tr[cols],tr.band)
   probs=model.predict_proba(te[cols]); classes=list(model.named_steps["model"].classes_)
   low_model=make_model(num,cat); low_y=(tr.actual_total_points.to_numpy(float)<=LOW_EXTREME).astype(int)
   high_model=make_model(num,cat); high_y=(tr.actual_total_points.to_numpy(float)>=HIGH_EXTREME).astype(int)
   if len(np.unique(low_y))<2 or len(np.unique(high_y))<2: raise RuntimeError("Extreme-tail training fold has only one class")
   low_model.fit(tr[cols],low_y); high_model.fit(tr[cols],high_y)
   low_class=list(low_model.named_steps["model"].classes_).index(1)
   high_class=list(high_model.named_steps["model"].classes_).index(1)
   p_very_low=low_model.predict_proba(te[cols])[:,low_class]
   p_very_high=high_model.predict_proba(te[cols])[:,high_class]
   # Align probabilities to a stable class order, even if a training fold lacks a class.
   aligned=np.zeros((len(te),len(BANDS)),dtype=float)
   for j,c in enumerate(classes):
    if c in BANDS: aligned[:,BANDS.index(c)]=probs[:,j]
   sums=aligned.sum(axis=1); aligned=np.divide(aligned,sums[:,None],out=np.full_like(aligned,1/3),where=sums[:,None]>0)
   part=pd.DataFrame({"model":model_name,"season":int(season),"game_id":te.game_id.astype(str).to_numpy(),
    "game_date":te.game_date.astype(str).to_numpy(),"actual_total_points":te.actual_total_points.to_numpy(float),
    "actual_band":te.band.to_numpy(),"p_low":aligned[:,0],"p_medium":aligned[:,1],"p_high":aligned[:,2],
    "p_very_low":p_very_low,"p_very_high":p_very_high})
   part["predicted_band"]=np.asarray(BANDS)[np.argmax(aligned,axis=1)]
   part["actual_very_low"]=(part.actual_total_points<=LOW_EXTREME).astype(int)
   part["actual_very_high"]=(part.actual_total_points>=HIGH_EXTREME).astype(int)
   rows.append(part); season_rows.append((model_name,part))
  summary["season_results"][str(season)]={}
  for model_name,part in season_rows:
   p=part[["p_low","p_medium","p_high"]].to_numpy()
   block=score_block(part.actual_band.to_numpy(),p,BANDS)
   low=tail_metrics(part.actual_very_low.to_numpy(),part.p_very_low.to_numpy())
   high=tail_metrics(part.actual_very_high.to_numpy(),part.p_very_high.to_numpy())
   # High/low extreme recall among games actually beyond stricter cutoffs, independent of broad band.
   low_mask=part.actual_total_points<=LOW_EXTREME; high_mask=part.actual_total_points>=HIGH_EXTREME
   block["very_low_detection"]={"threshold":LOW_EXTREME,"extreme_games":int(low_mask.sum()),
    "detected_as_low_pct":float((part.loc[low_mask,"predicted_band"]=="low").mean()*100) if low_mask.any() else None}
   block["very_high_detection"]={"threshold":HIGH_EXTREME,"extreme_games":int(high_mask.sum()),
    "detected_as_high_pct":float((part.loc[high_mask,"predicted_band"]=="high").mean()*100) if high_mask.any() else None}
   block["very_low_probability_metrics"]=low; block["very_high_probability_metrics"]=high
   summary["season_results"][str(season)][model_name]=block
 pred=pd.concat(rows,ignore_index=True) if rows else pd.DataFrame()
 if pred.empty: raise RuntimeError("No out-of-sample predictions generated")
 pred.to_csv(PRED,index=False)
 for model_name,part in pred.groupby("model"):
  p=part[["p_low","p_medium","p_high"]].to_numpy()
  block=score_block(part.actual_band.to_numpy(),p,BANDS)
  low=tail_metrics(part.actual_very_low.to_numpy(),part.p_very_low.to_numpy())
  high=tail_metrics(part.actual_very_high.to_numpy(),part.p_very_high.to_numpy())
  low_mask=part.actual_total_points<=LOW_EXTREME; high_mask=part.actual_total_points>=HIGH_EXTREME
  block["very_low_detection"]={"threshold":LOW_EXTREME,"extreme_games":int(low_mask.sum()),
   "detected_as_low_pct":float((part.loc[low_mask,"predicted_band"]=="low").mean()*100) if low_mask.any() else None}
  block["very_high_detection"]={"threshold":HIGH_EXTREME,"extreme_games":int(high_mask.sum()),
   "detected_as_high_pct":float((part.loc[high_mask,"predicted_band"]=="high").mean()*100) if high_mask.any() else None}
  block["very_low_probability_metrics"]=low; block["very_high_probability_metrics"]=high
  summary["pooled_oos"][model_name]=block
 summary["oos_games_per_model"]={m:int(len(g)) for m,g in pred.groupby("model")}
 summary["oos_actual_band_counts"]={str(k):int(v) for k,v in pred[pred.model=="baseline"].actual_band.value_counts().items()}
 summary["extreme_sample_counts"]={"very_low_le_170":int((pred[pred.model=="baseline"].actual_total_points<=LOW_EXTREME).sum()),
  "very_high_ge_250":int((pred[pred.model=="baseline"].actual_total_points>=HIGH_EXTREME).sum())}
 REPORT.write_text(json.dumps(summary,indent=2),encoding="utf-8"); print(json.dumps(summary,indent=2))

if __name__=="__main__": main()
