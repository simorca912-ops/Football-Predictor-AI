#!/usr/bin/env python3
"""Research-only threshold/weight ablation for NBA combined total >=225.

For each held-out season, the immediately preceding season is an internal
chronological validation fold. Threshold selection happens only there. Models
are then refit on all earlier seasons and evaluated once on the held-out season.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import (accuracy_score, balanced_accuracy_score, f1_score,
                             classification_report, confusion_matrix,
                             brier_score_loss, log_loss)
from sklearn.utils.class_weight import compute_sample_weight
from run_m4_bucket_classifier import build_model

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_binary_225_threshold_ablation_predictions.csv"
REPORT = ROOT / "nba_binary_225_threshold_ablation_report.json"
SEASONS = (2024,  2025, 2026)
MODELS = ("histgb", "extratrees", "randomforest", "xgboost", "catboost")
THRESHOLDS = np.round(np.arange(0.10, 0.901, 0.01), 2)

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

def fit(model, x, y, weighted):
    if weighted:
        w = compute_sample_weight(class_weight="balanced", y=y)
        model.fit(x, y, model__sample_weight=w)
    else:
        model.fit(x, y)
    return model

def metrics(y, p, threshold):
    pred = (p >= threshold).astype(int)
    rep = classification_report(y, pred, labels=[0,1],
        target_names=["UNDER_225","OVER_225"], output_dict=True, zero_division=0)
    return {
        "games": int(len(y)),
        "threshold": float(threshold),
        "accuracy_pct": float(accuracy_score(y,pred)*100),
        "balanced_accuracy_pct": float(balanced_accuracy_score(y,pred)*100),
        "macro_f1_pct": float(f1_score(y,pred,average="macro",zero_division=0)*100),
        "under_recall_pct": float(rep["UNDER_225"]["recall"]*100),
        "over_recall_pct": float(rep["OVER_225"]["recall"]*100),
        "under_f1_pct": float(rep["UNDER_225"]["f1-score"]*100),
        "over_f1_pct": float(rep["OVER_225"]["f1-score"]*100),
        "confusion_matrix_actual_rows_predicted_columns": confusion_matrix(y,pred,labels=[0,1]).tolist(),
        "brier": float(brier_score_loss(y,np.clip(p,1e-6,1-1e-6))),
        "log_loss": float(log_loss(y,np.clip(p,1e-6,1-1e-6),labels=[0,1])),
        "predicted_over_rate_pct": float(pred.mean()*100),
    }

def choose_threshold(y, p):
    # Optimize balanced accuracy on the prior season only; tie-break on macro-F1,
    # then closeness to 0.50 to avoid arbitrary extreme thresholds.
    candidates=[]
    for t in THRESHOLDS:
        m=metrics(y,p,float(t))
        candidates.append((m["balanced_accuracy_pct"],m["macro_f1_pct"],-abs(float(t)-0.5),float(t)))
    return max(candidates)[3]

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).copy()
    required={"season","game_id","actual_total_points"}
    if not required.issubset(df.columns): raise RuntimeError(f"Missing columns: {required-set(df.columns)}")
    df["season"]=df.season.astype(int)
    df["game_id"]=df.game_id.map(normalize_id)
    if df.duplicated(["season","game_id"]).any(): raise RuntimeError("Duplicate season/game key")
    yall=(pd.to_numeric(df.actual_total_points,errors="raise")>=225).astype(int)
    df["target"]=yall
    from run_adaptive_ensemble import LABELS as META_LABELS, META
    excluded=set(META_LABELS+META+["season","actual_total_points","target"])
    cols=[c for c in df.columns if c not in excluded and not c.startswith("actual_")]
    forbidden=[c for c in cols if any(k in c.lower() for k in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market features: {forbidden}")
    df=df.replace([np.inf,-np.inf],np.nan)
    rows=[]; fold_summary=[]
    for season in SEASONS:
        train_all=df[df.season<season].copy()
        test=df[df.season==season].copy()
        val_season=season-1
        fit_train=train_all[train_all.season<val_season].copy()
        val=train_all[train_all.season==val_season].copy()
        if len(test)!=1230 or len(val)<500 or len(fit_train)<1000:
            raise RuntimeError(f"Unexpected chronological fold sizes: season={season}, fit={len(fit_train)}, val={len(val)}, test={len(test)}")
        ytest=test.target.to_numpy(int); yval=val.target.to_numpy(int)
        fold={"test_season":season,"validation_season":val_season,"fit_games":len(fit_train),"validation_games":len(val),"test_games":len(test),"models":{}}
        for name in MODELS:
            for weighted in (False,True):
                tag=f"{name}_{'weighted' if weighted else 'unweighted'}"
                val_model=fit(make_model(name,cols),fit_train[cols],fit_train.target.to_numpy(int),weighted)
                classes=list(val_model.named_steps["model"].classes_)
                pv=val_model.predict_proba(val[cols])[:,classes.index(1)]
                threshold=choose_threshold(yval,pv)
                # Refit on every pre-test season; keep the threshold selected on prior-year validation.
                final_model=fit(make_model(name,cols),train_all[cols],train_all.target.to_numpy(int),weighted)
                c2=list(final_model.named_steps["model"].classes_)
                pt=final_model.predict_proba(test[cols])[:,c2.index(1)]
                result=metrics(ytest,pt,threshold)
                result.update({"model":name,"class_weighting":"balanced" if weighted else "none",
                               "threshold_selected_on_season":val_season,
                               "validation_balanced_accuracy_pct":metrics(yval,pv,threshold)["balanced_accuracy_pct"],
                               "validation_macro_f1_pct":metrics(yval,pv,threshold)["macro_f1_pct"]})
                fold["models"][tag]=result
                part=test[["season","game_id","game_date","target"]].copy()
                part["model_variant"]=tag; part["p_over"]=pt; part["threshold"]=threshold
                part["prediction"]=(pt>=threshold).astype(int)
                rows.append(part)
        fold_summary.append(fold)
    pred=pd.concat(rows,ignore_index=True)
    pred.to_csv(OUT,index=False)
    report={"status":"research_only_no_production_changes",
      "target":"UNDER_225 means combined game points <225; OVER_225 means >=225.",
      "games_per_test_season":1230,"total_test_games":3690,
      "protocol":"For each test season, train a validation model on seasons before the immediately preceding season; select threshold on that preceding season only using balanced accuracy, tie-break macro-F1 then closeness to 0.50; refit on all seasons before test; evaluate untouched test season. No target-season threshold tuning.",
      "feature_count":len(cols),"threshold_grid":[float(x) for x in THRESHOLDS],
      "results_by_test_season":fold_summary,
      "guardrails":["No odds, spreads, lines or implied probabilities as features.",
        "Validation threshold is selected strictly before the test season.",
        "M4/M9 and production files are not modified.",
        "No merge, activation or deployment."]}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()
