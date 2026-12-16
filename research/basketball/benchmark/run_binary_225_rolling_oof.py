#!/usr/bin/env python3
"""Multi-season rolling-OOF threshold selection for NBA combined total >=225.

For every held-out test season, construct validation probabilities for several
prior seasons. Each validation season is predicted by a model trained strictly
on earlier seasons. Select one threshold from pooled OOF validation predictions,
then refit on all pre-test games and evaluate the untouched test season.
Research only; no production imports are modified.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, f1_score,
    classification_report, confusion_matrix, brier_score_loss, log_loss)
from run_m4_bucket_classifier import build_model

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_binary_225_rolling_oof_predictions.csv"
REPORT = ROOT / "nba_binary_225_rolling_oof_report.json"
TEST_SEASONS = (2024, 2025, 2026)
OOF_START_SEASON = 2021
MODELS = ("histgb", "extratrees", "randomforest", "xgboost", "catboost")
THRESHOLDS = np.round(np.arange(0.10, 0.901, 0.01), 2)
N_BINS = 10

def normalize_id(v):
    if pd.isna(v): return None
    s = str(v).strip()
    if s.endswith(".0") and s[:-2].isdigit(): s = s[:-2]
    return s.zfill(10) if s.isdigit() else s

def make_model(name, cols):
    model = build_model(name, cols)
    est = model.named_steps["model"]
    if name == "xgboost": est.set_params(objective="binary:logistic", eval_metric="logloss")
    if name == "catboost": est.set_params(loss_function="Logloss")
    return model

def fit_model(name, cols, train):
    model = make_model(name, cols)
    model.fit(train[cols], train.target.to_numpy(int))
    return model

def prob_over(model, x):
    classes = list(model.named_steps["model"].classes_)
    return model.predict_proba(x)[:, classes.index(1)]

def ece_table(y, p):
    edges = np.linspace(0.0, 1.0, N_BINS + 1)
    rows=[]; ece=0.0
    for i in range(N_BINS):
        mask=(p >= edges[i]) & ((p < edges[i+1]) if i < N_BINS-1 else (p <= edges[i+1]))
        if not mask.any(): continue
        conf=float(p[mask].mean()); rate=float(y[mask].mean()); n=int(mask.sum())
        ece += n/len(y)*abs(conf-rate)
        rows.append({"bin":i+1,"n":n,"mean_probability_pct":conf*100,"observed_over_rate_pct":rate*100})
    return float(ece*100), rows

def metrics(y, p, threshold):
    p=np.clip(np.asarray(p,float),1e-6,1-1e-6)
    pred=(p>=threshold).astype(int)
    rep=classification_report(y,pred,labels=[0,1],target_names=["UNDER_225","OVER_225"],output_dict=True,zero_division=0)
    ece,bins=ece_table(np.asarray(y,int),p)
    return {
      "games":int(len(y)),"threshold":float(threshold),
      "accuracy_pct":float(accuracy_score(y,pred)*100),
      "balanced_accuracy_pct":float(balanced_accuracy_score(y,pred)*100),
      "macro_f1_pct":float(f1_score(y,pred,average="macro",zero_division=0)*100),
      "under_precision_pct":float(rep["UNDER_225"]["precision"]*100),
      "under_recall_pct":float(rep["UNDER_225"]["recall"]*100),
      "under_f1_pct":float(rep["UNDER_225"]["f1-score"]*100),
      "over_precision_pct":float(rep["OVER_225"]["precision"]*100),
      "over_recall_pct":float(rep["OVER_225"]["recall"]*100),
      "over_f1_pct":float(rep["OVER_225"]["f1-score"]*100),
      "confusion_matrix_actual_rows_predicted_columns":confusion_matrix(y,pred,labels=[0,1]).tolist(),
      "brier":float(brier_score_loss(y,p)),
      "log_loss":float(log_loss(y,p,labels=[0,1])),
      "ece_pct":ece,"reliability_bins":bins,
      "predicted_over_rate_pct":float(pred.mean()*100),
      "actual_over_rate_pct":float(np.mean(y)*100)
    }

def choose_threshold(y,p):
    scored=[]
    for t in THRESHOLDS:
        m=metrics(y,p,float(t))
        scored.append((m["balanced_accuracy_pct"],m["macro_f1_pct"],-abs(float(t)-0.5),float(t)))
    return max(scored)[3]

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).copy()
    required={"season","game_id","actual_total_points"}
    if not required.issubset(df.columns): raise RuntimeError(f"Missing columns: {required-set(df.columns)}")
    df["season"]=df.season.astype(int)
    df["game_id"]=df.game_id.map(normalize_id)
    if df.duplicated(["season","game_id"]).any(): raise RuntimeError("Duplicate season/game key")
    df["target"]=(pd.to_numeric(df.actual_total_points,errors="raise")>=225).astype(int)
    from run_adaptive_ensemble import LABELS as META_LABELS, META
    excluded=set(META_LABELS+META+["season","actual_total_points","target"])
    cols=[c for c in df.columns if c not in excluded and not c.startswith("actual_")]
    forbidden=[c for c in cols if any(k in c.lower() for k in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market features: {forbidden}")
    df=df.replace([np.inf,-np.inf],np.nan)
    all_rows=[]; folds=[]
    for test_season in TEST_SEASONS:
        pretest=df[df.season<test_season].copy()
        test=df[df.season==test_season].copy()
        oof_seasons=list(range(OOF_START_SEASON,test_season))
        if len(test)!=1230: raise RuntimeError(f"Expected 1230 test games in {test_season}, got {len(test)}")
        fold={"test_season":test_season,"oof_seasons":oof_seasons,"oof_validation_game_counts":{str(s):int((df.season==s).sum()) for s in oof_seasons},"test_games":len(test),"models":{}}
        for name in MODELS:
            oof_parts=[]
            for val_season in oof_seasons:
                train=df[df.season<val_season]
                val=df[df.season==val_season]
                # 2021 is the shortened 2020-21 NBA season (1,080 games), not a data-loss defect.
                # Accept complete shortened seasons while rejecting clearly incomplete validation folds.
                if len(train)<10000 or len(val)<1000:
                    raise RuntimeError(f"Invalid OOF fold {name}/{val_season}: train={len(train)}, val={len(val)}")
                model=fit_model(name,cols,train)
                pv=prob_over(model,val[cols])
                part=val[["season","game_id","game_date","target"]].copy()
                part["p_over"]=pv
                oof_parts.append(part)
            oof=pd.concat(oof_parts,ignore_index=True).sort_values(["season","game_date","game_id"])
            if oof.duplicated(["season","game_id"]).any(): raise RuntimeError("Duplicate OOF game keys")
            threshold=choose_threshold(oof.target.to_numpy(int),oof.p_over.to_numpy(float))
            oof_metrics=metrics(oof.target.to_numpy(int),oof.p_over.to_numpy(float),threshold)
            final_model=fit_model(name,cols,pretest)
            pt=prob_over(final_model,test[cols])
            test_metrics=metrics(test.target.to_numpy(int),pt,threshold)
            test_metrics.update({"model":name,"threshold_selected_from_oof_seasons":oof_seasons,
              "oof_games":len(oof),"oof_threshold_metrics":oof_metrics})
            fold["models"][name]=test_metrics
            part=test[["season","game_id","game_date","target"]].copy()
            part["model_variant"]=name
            part["p_over"]=pt
            part["threshold"]=threshold
            part["prediction"]=(pt>=threshold).astype(int)
            all_rows.append(part)
        folds.append(fold)
    predictions=pd.concat(all_rows,ignore_index=True)
    predictions.to_csv(OUT,index=False)
    pooled={}
    for name in MODELS:
        sub=predictions[predictions.model_variant==name].sort_values(["season","game_date","game_id"])
        pooled[name]=metrics(sub.target.to_numpy(int),sub.p_over.to_numpy(float),float(sub.threshold.iloc[0])) if sub.threshold.nunique()==1 else {
          "note":"threshold varies by test season; see per-season results",
          "games":len(sub),
          "season_thresholds":{str(s):float(g.threshold.iloc[0]) for s,g in sub.groupby("season")},
          "accuracy_pct":float(np.mean(sub.target.to_numpy(int)==sub.prediction.to_numpy(int))*100),
          "balanced_accuracy_by_season_pct":{str(s):float(fold["models"][name]["balanced_accuracy_pct"]) for s,fold in zip(TEST_SEASONS,folds)}
        }
    report={"status":"research_only_no_production_changes",
      "target":"UNDER_225 means combined game points <225; OVER_225 means >=225; exactly 225 is OVER.",
      "test_seasons":list(TEST_SEASONS),"games_per_test_season":1230,"total_test_games":len(predictions)//len(MODELS),
      "feature_count":len(cols),"oof_start_season":OOF_START_SEASON,
      "protocol":"For each test season and model, generate rolling OOF probabilities for every season from 2021 to test_season-1 (including the shortened 1,080-game 2020-21 season). Each OOF model is trained only on seasons earlier than its validation season. Select one threshold from the pooled OOF predictions by balanced accuracy, tie-break macro-F1 then closeness to 0.50. Refit on all pre-test seasons and evaluate untouched test season.",
      "threshold_grid":[float(x) for x in THRESHOLDS],"results_by_test_season":folds,
      "guardrails":["No odds, spreads, lines or implied probabilities as features.",
        "No target-season data used for threshold selection or model fitting.",
        "M4/M9 and production/M0 files are not modified.",
        "No merge, activation or deployment."]}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()
