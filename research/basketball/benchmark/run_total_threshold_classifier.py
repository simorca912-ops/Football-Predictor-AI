#!/usr/bin/env python3
"""Leakage-safe walk-forward NBA total thresholds and prediction intervals; research only."""
from __future__ import annotations
import hashlib, json, os
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, brier_score_loss,
    log_loss, precision_score, recall_score, f1_score, roc_auc_score, mean_absolute_error)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_strength_v2.parquet"
PRED=ROOT/"nba_total_threshold_classifier_predictions.csv"
INTERVALS=ROOT/"nba_total_prediction_intervals.csv"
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
THRESHOLDS=(200,205,210,220,250,260)

def prep(num,cat):
    numeric=Pipeline([("impute",SimpleImputer(strategy="median",add_indicator=True))])
    categorical=Pipeline([("impute",SimpleImputer(strategy="constant",fill_value="__MISSING__")),
        ("onehot",OneHotEncoder(handle_unknown="ignore",sparse_output=False))])
    return ColumnTransformer([("num",numeric,num),("cat",categorical,cat)],remainder="drop",sparse_threshold=0.0)

def classifier(num,cat):
    return Pipeline([("prep",prep(num,cat)),("model",HistGradientBoostingClassifier(
        max_iter=220,learning_rate=0.045,max_leaf_nodes=15,l2_regularization=4.0,
        min_samples_leaf=35,random_state=SEED))])

def regressor(num,cat,quantile):
    return Pipeline([("prep",prep(num,cat)),("model",HistGradientBoostingRegressor(
        loss="quantile",quantile=quantile,max_iter=220,learning_rate=0.045,
        max_leaf_nodes=15,l2_regularization=4.0,min_samples_leaf=35,random_state=SEED))])

def types(cols):
    cats=[c for c in cols if c in ("home_team_id","away_team_id","game_type",
      "home_top_scorer_injury_status","home_second_scorer_injury_status",
      "away_top_scorer_injury_status","away_second_scorer_injury_status")]
    return [c for c in cols if c not in cats],cats

def calibration_bins(y,p,bins=10):
    edges=np.linspace(0,1,bins+1); out=[]
    y=np.asarray(y,dtype=int); p=np.asarray(p,dtype=float)
    for i in range(bins):
        mask=(p>=edges[i]) & ((p<edges[i+1]) if i<bins-1 else (p<=edges[i+1]))
        if mask.any():
            out.append({"lower":float(edges[i]),"upper":float(edges[i+1]),
                "games":int(mask.sum()),"mean_probability_pct":float(p[mask].mean()*100),
                "actual_rate_pct":float(y[mask].mean()*100)})
    return out

def metric_block(y,p):
    y=np.asarray(y,dtype=int); p=np.clip(np.asarray(p,dtype=float),1e-6,1-1e-6)
    pred=(p>=0.5).astype(int)
    out={"games":int(len(y)),"actual_over_rate_pct":float(y.mean()*100),
      "predicted_over_rate_pct":float(pred.mean()*100),
      "accuracy_pct":float(accuracy_score(y,pred)*100),
      "balanced_accuracy_pct":float(balanced_accuracy_score(y,pred)*100),
      "precision_pct":float(precision_score(y,pred,zero_division=0)*100),
      "recall_pct":float(recall_score(y,pred,zero_division=0)*100),
      "f1_pct":float(f1_score(y,pred,zero_division=0)*100),
      "brier":float(brier_score_loss(y,p)),
      "log_loss":float(log_loss(y,p,labels=[0,1])),
      "auc":float(roc_auc_score(y,p)) if len(np.unique(y))==2 else None,
      "calibration_bins":calibration_bins(y,p)}
    for cut in (0.60,0.70,0.80):
        mask=p>=cut
        out[f"over_picks_at_least_{int(cut*100)}pct"]={"games":int(mask.sum()),
          "share_of_games_pct":float(mask.mean()*100),
          "observed_success_pct":float(y[mask].mean()*100) if mask.any() else None}
        mask=(1-p)>=cut
        out[f"under_picks_at_least_{int(cut*100)}pct"]={"games":int(mask.sum()),
          "share_of_games_pct":float(mask.mean()*100),
          "observed_success_pct":float((1-y[mask]).mean()*100) if mask.any() else None}
    return out

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    missing=sorted(set(LABELS+["season","game_id","game_date"])-set(df.columns))
    if missing: raise RuntimeError(f"Missing columns: {missing}")
    features=[c for c in df.columns if c not in set(LABELS+META)]
    strength=[c for c in features if any(t in c for t in STRENGTH_TOKENS)]
    baseline=[c for c in features if c not in strength]
    if not strength: raise RuntimeError("No pregame strength features found")
    df=df.replace([np.inf,-np.inf],np.nan)
    rows=[]; interval_rows=[]
    for season in range(FIRST_TEST_SEASON,LAST_TEST_SEASON+1):
        train,test=df[df.season<season],df[df.season==season]
        if len(train)<1500 or test.empty: continue
        for feature_name,cols in (("baseline",baseline),("strength_enhanced",features)):
            num,cat=types(cols); xtr,xte=train[cols],test[cols]
            for threshold in THRESHOLDS:
                ytr=(train.actual_total_points.to_numpy(float)>threshold).astype(int)
                yte=(test.actual_total_points.to_numpy(float)>threshold).astype(int)
                if len(np.unique(ytr))<2: continue
                model=classifier(num,cat); model.fit(xtr,ytr)
                prob=model.predict_proba(xte)[:,1]
                rows.append(pd.DataFrame({"model":feature_name,"threshold":threshold,"season":int(season),
                    "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
                    "actual_total_points":test.actual_total_points.to_numpy(float),
                    "actual_over":yte,"prob_over":prob}))
            # Quantile total-points interval: train strictly on earlier seasons.
            qpred={}
            for q in (0.10,0.50,0.90):
                qmodel=regressor(num,cat,q); qmodel.fit(xtr,train.actual_total_points)
                qpred[q]=qmodel.predict(xte)
            lo=np.minimum(qpred[0.10],qpred[0.90]); hi=np.maximum(qpred[0.10],qpred[0.90])
            interval_rows.append(pd.DataFrame({"model":feature_name,"season":int(season),
                "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
                "actual_total_points":test.actual_total_points.to_numpy(float),
                "q10":lo,"q50":qpred[0.50],"q90":hi,"interval_width":hi-lo,
                "covered_80":((test.actual_total_points.to_numpy(float)>=lo)&(test.actual_total_points.to_numpy(float)<=hi)).astype(int)}))
    if not rows: raise RuntimeError("No threshold predictions produced")
    pred=pd.concat(rows,ignore_index=True)
    pred.to_csv(PRED,index=False)
    intervals=pd.concat(interval_rows,ignore_index=True)
    intervals.to_csv(INTERVALS,index=False)
    complete=pred[pred.season.between(2018,2026)]
    complete_intervals=intervals[intervals.season.between(2018,2026)]
    report={"generated_at":datetime.now(timezone.utc).isoformat(),
      "status":"research_only_walkforward_total_threshold_and_quantile_intervals",
      "code_commit":os.environ.get("GITHUB_SHA","local"),
      "dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),
      "period":"2018-2026 complete seasons; 2027 partial reported separately",
      "thresholds":list(THRESHOLDS),
      "threshold_definition":"Over means actual total strictly greater than threshold. Under is the complement. No sportsbook line or odds data is used.",
      "feature_counts":{"baseline":len(baseline),"strength_enhanced":len(features),"strength_added":len(strength)},
      "metrics":{},"prediction_intervals":{},
      "market_or_odds_features_used":False,"production_changed":False,
      "activation":"No automatic activation; research only.",
      "limitations":["Probability quality must be judged by Brier, log loss and calibration, not accuracy alone.",
        "A high-confidence pick is not a guarantee; report its sample size and observed success rate.",
        "Quantile intervals are empirical predictive ranges and can miss actual totals."]}
    for (model,threshold),part in complete.groupby(["model","threshold"]):
        report["metrics"][f"{model}_over_{threshold}"]=metric_block(part.actual_over,part.prob_over)
    for model,part in complete_intervals.groupby("model"):
        err=np.abs(part.actual_total_points-part.q50)
        report["prediction_intervals"][model]={"games":int(len(part)),
          "median_prediction_mae":float(err.mean()),
          "q10_q90_empirical_coverage_pct":float(part.covered_80.mean()*100),
          "mean_interval_width":float(part.interval_width.mean()),
          "within_10_points_pct":float((err<=10).mean()*100),
          "within_15_points_pct":float((err<=15).mean()*100)}
    partial=pred[pred.season==2027]
    report["partial_2027_games"]={f"{m}_over_{t}":int(len(g)) for (m,t),g in partial.groupby(["model","threshold"])}
    report["partial_2027_interval_games"]={m:int(len(g)) for m,g in intervals[intervals.season==2027].groupby("model")}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()
