#!/usr/bin/env python3
"""M5: independent pregame total-bucket classifiers; retain M0 score regression untouched."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, ExtraTreesClassifier, RandomForestClassifier
from sklearn.pipeline import Pipeline
from sklearn.utils.class_weight import compute_sample_weight
from sklearn.metrics import accuracy_score, balanced_accuracy_score, f1_score, confusion_matrix
from run_adaptive_ensemble import make_preprocessor, LABELS, META, SEED, CAT_HINTS

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
BASELINE=ROOT/"nba_m0_m1_matchup_predictions.csv"
PRED=ROOT/"nba_m5_recent_window_predictions.csv"
REPORT=ROOT/"nba_m5_recent_window_report.json"
BUCKETS=["low_under_200","medium_200_224","high_225_plus"]

def bucket(v):
    if v < 200: return BUCKETS[0]
    if v < 225: return BUCKETS[1]
    return BUCKETS[2]

def build_model(name, cols):
    prep=make_preprocessor(cols)
    if name=="histgb":
        est=HistGradientBoostingClassifier(max_iter=350,learning_rate=0.04,max_leaf_nodes=15,
            l2_regularization=4.0,min_samples_leaf=35,random_state=SEED)
    elif name=="extratrees":
        est=ExtraTreesClassifier(n_estimators=500,min_samples_leaf=8,max_features=0.8,
            class_weight=None,n_jobs=2,random_state=SEED)
    elif name=="randomforest":
        est=RandomForestClassifier(n_estimators=400,min_samples_leaf=10,max_features=0.8,
            class_weight=None,n_jobs=2,random_state=SEED)
    elif name=="xgboost":
        from xgboost import XGBClassifier
        est=XGBClassifier(n_estimators=350,max_depth=4,learning_rate=0.04,subsample=0.85,
            colsample_bytree=0.85,min_child_weight=8,reg_lambda=5.0,objective="multi:softprob",
            eval_metric="mlogloss",random_state=SEED,n_jobs=2,tree_method="hist")
    elif name=="catboost":
        from catboost import CatBoostClassifier
        est=CatBoostClassifier(iterations=350,depth=5,learning_rate=0.04,l2_leaf_reg=5.0,
            loss_function="MultiClass",random_seed=SEED,verbose=False,thread_count=2,
            allow_writing_files=False)
    else: raise ValueError(name)
    return Pipeline([("prep",prep),("model",est)])

def summarize(y,pred,proba):
    cm=confusion_matrix(y,pred,labels=BUCKETS)
    confidence=proba.max(axis=1)
    out={"games":int(len(y)),"accuracy_pct":float(accuracy_score(y,pred)*100),
      "balanced_accuracy_pct":float(balanced_accuracy_score(y,pred)*100),
      "macro_f1_pct":float(f1_score(y,pred,labels=BUCKETS,average="macro",zero_division=0)*100),
      "per_class_recall_pct":{b:float(cm[i,i]/max(1,cm[i].sum())*100) for i,b in enumerate(BUCKETS)},
      "confusion_matrix_actual_rows_predicted_columns":{a:{p:int(cm[i,j]) for j,p in enumerate(BUCKETS)} for i,a in enumerate(BUCKETS)},
      "selective_by_confidence":{}}
    for threshold in [0.45,0.50,0.55,0.60,0.65,0.70]:
        mask=confidence>=threshold
        out["selective_by_confidence"][str(threshold)]={"coverage_pct":float(mask.mean()*100),
          "accuracy_pct":float(accuracy_score(np.asarray(y)[mask],np.asarray(pred)[mask])*100) if mask.any() else None,
          "games":int(mask.sum())}
    return out

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    base=[c for c in df.columns if c not in set(LABELS+META+["season"]) and not c.startswith("actual_")]
    forbidden=[c for c in base if any(k in c.lower() for k in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    leaked=[c for c in base if c.startswith("actual_")]
    if forbidden or leaked: raise RuntimeError(f"Feature guard failed: market={forbidden}, outcome={leaked}")
    df=df.replace([np.inf,-np.inf],np.nan)
    df["actual_bucket"]=df.actual_total_points.map(bucket)
    baseline=pd.read_csv(BASELINE)
    # Select the exact M0 original CatBoost regressor row, using the two actual export columns.
    baseline=baseline[(baseline.model=="M0_original") & (baseline.learner=="catboost") & baseline.season.between(2019,2026)].copy()
    # NBA game IDs are 10-digit identifiers. Parquet may infer them as integers
    # (dropping leading zeroes), while the CSV export preserves zero-padded strings.
    def normalize_game_id(value):
        if pd.isna(value): return None
        raw=str(value).strip()
        if raw.endswith(".0") and raw[:-2].isdigit(): raw=raw[:-2]
        if raw.isdigit(): return raw.zfill(10)
        return raw
    baseline["game_id"]=baseline.game_id.map(normalize_game_id)
    baseline["season"]=baseline.season.astype(int)
    if baseline.duplicated(["season","game_id"]).any():
        raise RuntimeError("M0 baseline has duplicate season/game_id rows")
    if baseline.empty:
        raise RuntimeError("M0 original CatBoost baseline selection returned zero rows")
    # Canonical labels are joined by both season and game_id, then checked against the
    # actual_total saved with each M0 prediction to detect wrong keys or label drift.
    actual_labels=df[["game_id","season","actual_total_points","actual_bucket"]].copy()
    actual_labels["game_id"]=actual_labels.game_id.map(normalize_game_id)
    actual_labels["season"]=actual_labels.season.astype(int)
    if actual_labels.duplicated(["season","game_id"]).any():
        raise RuntimeError("Canonical dataset has duplicate season/game_id rows")
    baseline=baseline.merge(actual_labels,on=["game_id","season"],how="left",validate="one_to_one",indicator=True)
    if not (baseline["_merge"]=="both").all():
        missing=int((baseline["_merge"]!="both").sum())
        raise RuntimeError(f"M0 baseline rows missing canonical labels: {missing}")
    if not np.allclose(baseline.actual_total.to_numpy(float),baseline.actual_total_points.to_numpy(float),rtol=0,atol=1e-8):
        raise RuntimeError("M0 exported actual_total does not match canonical actual_total_points")
    baseline["m0_bucket"]=baseline.pred_total.map(bucket)
    baseline=baseline[["game_id","season","actual_bucket","m0_bucket"]].copy()
    outputs=[]; folds=[]
    for season in range(2018,2027):
        # Recent five completed seasons only, always strictly before the test season.
        train=df[(df.season<season)&(df.season>=season-5)].copy()
        test=df[df.season==season].copy()
        if len(train)<1500 or test.empty: continue
        y=train.actual_bucket.astype(str)
        label_to_int={b:i for i,b in enumerate(BUCKETS)}
        y_encoded=y.map(label_to_int).astype(int)
        w=compute_sample_weight(class_weight="balanced",y=y_encoded)
        for name in ["histgb","extratrees","randomforest","xgboost","catboost"]:
            model=build_model(name,base)
            model.fit(train[base],y_encoded,model__sample_weight=w)
            probs=model.predict_proba(test[base])
            classes=list(model.named_steps["model"].classes_)
            ordered=np.column_stack([probs[:,classes.index(label_to_int[b])] for b in BUCKETS])
            pred=np.asarray(BUCKETS,dtype=object)[ordered.argmax(axis=1)]
            part=pd.DataFrame({"season":test.season.astype(int).to_numpy(),"game_id":test.game_id.astype(str).to_numpy(),
              "game_date":test.game_date.astype(str).to_numpy(),"actual_bucket":test.actual_bucket.to_numpy(),
              "predicted_bucket":pred,"confidence":ordered.max(axis=1)})
            for i,b in enumerate(BUCKETS): part[f"prob_{b}"]=ordered[:,i]
            part["classifier"]=name
            outputs.append(part)
            folds.append({"season":int(season),"classifier":name,"train_games":int(len(train)),
              "test_games":int(len(test)),"train_bucket_counts":{b:int((y_encoded==label_to_int[b]).sum()) for b in BUCKETS}})
    pred=pd.concat(outputs,ignore_index=True)
    pred.to_csv(PRED,index=False)
    eval_df=pred[pred.season.between(2019,2026)]
    hold=eval_df[eval_df.season==2026]
    reports={}
    for name,g in eval_df.groupby("classifier"):
        reports[name]={"overall":summarize(g.actual_bucket.to_numpy(),g.predicted_bucket.to_numpy(),
          g[[f"prob_{b}" for b in BUCKETS]].to_numpy()),
          "holdout_2026":summarize(hold[hold.classifier==name].actual_bucket.to_numpy(),
            hold[hold.classifier==name].predicted_bucket.to_numpy(),
            hold[hold.classifier==name][[f"prob_{b}" for b in BUCKETS]].to_numpy())}
    # Strict paired comparison: M0 and every M5 classifier must cover the exact same
    # evaluation game keys. Fail closed rather than silently compare partial populations.
    reference=eval_df[eval_df.classifier=="histgb"][["season","game_id","actual_bucket"]].drop_duplicates()
    if reference.duplicated(["season","game_id"]).any():
        raise RuntimeError("M5 reference game set contains duplicate keys")
    ref_keys=set(zip(reference.season.astype(int),reference.game_id.astype(str)))
    m0_keys=set(zip(baseline.season.astype(int),baseline.game_id.astype(str)))
    if ref_keys != m0_keys:
        raise RuntimeError(f"Unpaired M0/M5 game sets: M5={len(ref_keys)} M0={len(m0_keys)} missing_M0={len(ref_keys-m0_keys)} extra_M0={len(m0_keys-ref_keys)}")
    m0=reference.merge(baseline,on=["season","game_id"],how="inner",validate="one_to_one",suffixes=("_m4","_m0"))
    if len(m0)!=len(reference) or not (m0.actual_bucket_m4==m0.actual_bucket_m0).all():
        raise RuntimeError("M0/M5 paired game labels mismatch")
    m0_overall={"games":int(len(m0)),"accuracy_pct":float((m0.actual_bucket_m0==m0.m0_bucket).mean()*100),
      "per_class_recall_pct":{b:float(((m0.actual_bucket_m0==b)&(m0.m0_bucket==b)).sum()/max(1,(m0.actual_bucket_m0==b).sum())*100) for b in BUCKETS}}
    mh=m0[m0.season==2026]
    m0_hold={"games":int(len(mh)),"accuracy_pct":float((mh.actual_bucket_m0==mh.m0_bucket).mean()*100),
      "per_class_recall_pct":{b:float(((mh.actual_bucket_m0==b)&(mh.m0_bucket==b)).sum()/max(1,(mh.actual_bucket_m0==b).sum())*100) for b in BUCKETS}}
    report={"status":"research_only_no_production_changes",
      "protocol":"M5 independent pregame classifier trained on the five most recent completed seasons only (rolling window); balanced sample weights; M0 baseline is exact original/catboost regression output paired on identical season/game_id keys; exported actual totals are verified against canonical labels; it predicts score bucket but does not alter M0 home/away/total score predictions.",
      "dataset_rows":int(len(df)),"evaluation_games":int(eval_df[eval_df.classifier=="histgb"].shape[0]),
      "holdout_2026_games":int(len(hold[hold.classifier=="histgb"])),"feature_count":len(base),
      "bucket_definitions":{"low_under_200":"<200","medium_200_224":"200-224","high_225_plus":">=225"},
      "M0_original_catboost_bucket_baseline":{"overall":m0_overall,"holdout_2026":m0_hold},
      "classifiers":reports,"folds":folds,"paired_baseline_audit":{"m0_model":"M0_original","m0_learner":"catboost","paired_games":int(len(m0)),"holdout_2026_paired_games":int(len(mh)),"exact_game_key_match":True,"canonical_actual_total_verified":True},
      "guardrails":["No odds or market features.","No actual outcomes or realized pace in features.","Chronological rolling five-season training window only.","Classifier is auxiliary and never changes M0 score regression.","No production changes.","Training window is limited to seasons [test_season-5, test_season-1]."]}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps({"status":report["status"],"evaluation_games":report["evaluation_games"],
      "holdout_2026_games":report["holdout_2026_games"],"classifiers":list(reports)},indent=2))
if __name__=="__main__": main()
