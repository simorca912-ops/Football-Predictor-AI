#!/usr/bin/env python3
"""Walk-forward total-points threshold classifiers; research only, no market-line inputs."""
from __future__ import annotations
import json, os
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, brier_score_loss,
    log_loss, precision_score, recall_score, roc_auc_score, f1_score)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_strength_v2.parquet"
PRED=ROOT/"nba_total_threshold_classifier_predictions.csv"
REPORT=ROOT/"nba_total_threshold_classifier_metrics.json"
SEED=20261213
FIRST_TEST_SEASON,LAST_TEST_SEASON=2018,2027
LABELS=["actual_home_points","actual_away_points","actual_total_points",
        "actual_home_pace","actual_away_pace","actual_home_possessions","actual_away_possessions"]
META=["game_id","game_date","start_time","feature_cutoff_utc","season",
      "home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id",
      "home_team_history_latest_game_date","away_team_history_latest_game_date",
      "home_latest_player_history_date","away_latest_player_history_date",
      "home_top_scorer_injury_report_time","home_second_scorer_injury_report_time",
      "away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
STRENGTH_TOKENS=("league_rank_pregame","pregame_win_pct","pregame_point_diff_avg",
 "pregame_net_rating_10","league_strength_percentile","points_vs_strong","allowed_vs_strong",
 "points_vs_weak","allowed_vs_weak","prior_games_vs_strong","prior_games_vs_weak")
THRESHOLDS=(210,220,250,260)

def make_classifier(num,cat):
    numeric=Pipeline([("impute",SimpleImputer(strategy="median",add_indicator=True))])
    categorical=Pipeline([("impute",SimpleImputer(strategy="constant",fill_value="__MISSING__")),
        ("onehot",OneHotEncoder(handle_unknown="ignore",sparse_output=False))])
    prep=ColumnTransformer([("num",numeric,num),("cat",categorical,cat)],remainder="drop",sparse_threshold=0.0)
    model=HistGradientBoostingClassifier(max_iter=220,learning_rate=0.045,max_leaf_nodes=15,
        l2_regularization=4.0,min_samples_leaf=35,random_state=SEED)
    return Pipeline([("prep",prep),("model",model)])

def types(cols):
    cats=[c for c in cols if c in ("home_team_id","away_team_id","game_type",
      "home_top_scorer_injury_status","home_second_scorer_injury_status",
      "away_top_scorer_injury_status","away_second_scorer_injury_status")]
    return [c for c in cols if c not in cats],cats

def metrics(y,p):
    y=np.asarray(y,dtype=int); p=np.clip(np.asarray(p,dtype=float),1e-6,1-1e-6); pred=(p>=0.5).astype(int)
    out={"games":int(len(y)),"positive_rate_pct":float(y.mean()*100),
      "predicted_positive_rate_pct":float(pred.mean()*100),
      "accuracy_pct":float(accuracy_score(y,pred)*100),
      "balanced_accuracy_pct":float(balanced_accuracy_score(y,pred)*100),
      "precision_pct":float(precision_score(y,pred,zero_division=0)*100),
      "recall_pct":float(recall_score(y,pred,zero_division=0)*100),
      "f1_pct":float(f1_score(y,pred,zero_division=0)*100),
      "brier":float(brier_score_loss(y,p))}
    out["log_loss"]=float(log_loss(y,p,labels=[0,1]))
    out["auc"]=float(roc_auc_score(y,p)) if len(np.unique(y))==2 else None
    return out

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    missing=sorted(set(LABELS+["season","game_id","game_date"])-set(df.columns))
    if missing: raise RuntimeError(f"Missing columns: {missing}")
    all_features=[c for c in df.columns if c not in set(LABELS+META)]
    strength=[c for c in all_features if any(t in c for t in STRENGTH_TOKENS)]
    baseline=[c for c in all_features if c not in strength]
    if not strength: raise RuntimeError("No strength features found")
    df=df.replace([np.inf,-np.inf],np.nan)
    rows=[]
    for season in range(FIRST_TEST_SEASON,LAST_TEST_SEASON+1):
      train,test=df[df.season<season],df[df.season==season]
      if len(train)<1500 or test.empty: continue
      for feature_name,cols in (("baseline",baseline),("strength_enhanced",all_features)):
        num,cat=types(cols); xtr,xte=train[cols],test[cols]
        for threshold in THRESHOLDS:
          ytr=(train.actual_total_points.to_numpy(float)>threshold).astype(int)
          yte=(test.actual_total_points.to_numpy(float)>threshold).astype(int)
          if len(np.unique(ytr))<2: continue
          model=make_classifier(num,cat); model.fit(xtr,ytr)
          prob=model.predict_proba(xte)[:,1]
          rows.append(pd.DataFrame({"model":feature_name,"threshold":threshold,"season":int(season),
             "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
             "actual_over":yte,"prob_over":prob}))
    pred=pd.concat(rows,ignore_index=True)
    pred.to_csv(PRED,index=False)
    complete=pred[pred.season.between(2018,2026)]
    report={"generated_at":datetime.now(timezone.utc).isoformat(),
      "status":"research_only_walkforward_total_threshold_classification",
      "code_commit":os.environ.get("GITHUB_SHA","local"),
      "period":"2018-2026 complete seasons; 2027 partial separate",
      "threshold_definition":"Over means actual game total strictly greater than threshold; probabilities are model outputs, not sportsbook lines.",
      "feature_counts":{"baseline":len(baseline),"strength_enhanced":len(all_features),"strength_added":len(strength)},
      "metrics":{},"market_or_odds_features_used":False,"production_changed":False,
      "activation":"No automatic activation; research only."}
    for (model,threshold),part in complete.groupby(["model","threshold"]):
      report["metrics"][f"{model}_over_{threshold}"]=metrics(part.actual_over,part.prob_over)
    partial=pred[pred.season==2027]
    report["partial_2027_games"]={f"{m}_over_{t}":int(len(g)) for (m,t),g in partial.groupby(["model","threshold"])}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()
