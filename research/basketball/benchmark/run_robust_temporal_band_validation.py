#!/usr/bin/env python3
"""Forward-chaining temporal validation for NBA Low/Medium/High classification."""
from __future__ import annotations
import hashlib,json,os
from datetime import datetime,timezone
from pathlib import Path
import numpy as np,pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import accuracy_score,balanced_accuracy_score,confusion_matrix,f1_score,precision_recall_fscore_support
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder
from sklearn.utils.class_weight import compute_sample_weight
ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_strength_v2.parquet"; BASE=ROOT/"nba_four_model_holdout_predictions.csv"
PRED=ROOT/"nba_robust_temporal_band_predictions.csv"; REPORT=ROOT/"nba_robust_temporal_band_metrics.json"
SEED=20261214; BANDS=["Low","Medium","High"]
LABELS=["actual_home_points","actual_away_points","actual_total_points","actual_home_pace","actual_away_pace","actual_home_possessions","actual_away_possessions"]
META=["game_id","game_date","start_time","feature_cutoff_utc","home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id","home_team_history_latest_game_date","away_team_history_latest_game_date","home_latest_player_history_date","away_latest_player_history_date","home_top_scorer_injury_report_time","home_second_scorer_injury_report_time","away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
TOKENS=("league_rank_pregame","pregame_win_pct","pregame_point_diff_avg","pregame_net_rating_10","league_strength_percentile","points_vs_strong","allowed_vs_strong","points_vs_weak","allowed_vs_weak","prior_games_vs_strong","prior_games_vs_weak")
FORBIDDEN=("odds","spread","implied","bookmaker","moneyline","market_line")
POWERS=[0.0,0.5,0.75,1.0,1.25,1.5,1.75]
def band(x): return "Low" if x<=200 else ("Medium" if x<=225 else "High")
def make_model(nums,cats):
    num=Pipeline([("impute",SimpleImputer(strategy="median",add_indicator=True))])
    cat=Pipeline([("impute",SimpleImputer(strategy="constant",fill_value="__MISSING__")),("onehot",OneHotEncoder(handle_unknown="ignore",sparse_output=False))])
    prep=ColumnTransformer([("num",num,nums),("cat",cat,cats)],remainder="drop",sparse_threshold=0.0)
    clf=HistGradientBoostingClassifier(max_iter=240,learning_rate=0.045,max_leaf_nodes=15,l2_regularization=4.0,min_samples_leaf=35,random_state=SEED)
    return Pipeline([("prep",prep),("model",clf)])
def metrics(y,p):
    pr,re,f1,sup=precision_recall_fscore_support(y,p,labels=BANDS,zero_division=0)
    return {"games":int(len(y)),"accuracy_pct":float(accuracy_score(y,p)*100),"balanced_accuracy_pct":float(balanced_accuracy_score(y,p)*100),"macro_f1_pct":float(f1_score(y,p,labels=BANDS,average="macro",zero_division=0)*100),"class_metrics":{b:{"support":int(sup[i]),"precision_pct":float(pr[i]*100),"recall_pct":float(re[i]*100),"f1_pct":float(f1[i]*100)} for i,b in enumerate(BANDS)},"confusion_matrix_actual_rows_predicted_columns":confusion_matrix(y,p,labels=BANDS).tolist(),"predicted_class_counts":{b:int((pd.Series(p)==b).sum()) for b in BANDS}}
def norm_ids(values):
    numeric=pd.to_numeric(values,errors="coerce"); out=[]
    for raw,num in zip(values,numeric):
        out.append(str(int(num)) if pd.notna(num) and float(num).is_integer() else str(raw).strip())
    return pd.Series(out,index=getattr(values,"index",None))
def main():
    for p in (DATA,BASE):
        if not p.exists(): raise FileNotFoundError(p)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    missing=sorted(set(LABELS+["season","game_id","game_date"])-set(df.columns))
    if missing: raise RuntimeError(f"Missing columns: {missing}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    train=df[df.season.between(2020,2024)].copy().replace([np.inf,-np.inf],np.nan)
    test=df[df.season.between(2025,2026)].copy().replace([np.inf,-np.inf],np.nan)
    features=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    forbidden=[c for c in features if any(t in c.lower() for t in FORBIDDEN)]
    if forbidden: raise RuntimeError(f"Forbidden market features: {forbidden}")
    strength=[c for c in features if any(t in c for t in TOKENS)]
    if not strength: raise RuntimeError("Strength features absent")
    for name,cohort in (("train",train),("holdout",test)):
        dates=pd.to_datetime(cohort.game_date)
        for col in ("home_team_history_latest_game_date","away_team_history_latest_game_date","home_latest_player_history_date","away_latest_player_history_date"):
            if col in cohort:
                hist=pd.to_datetime(cohort[col],errors="coerce")
                if (hist.notna()&(hist>=dates)).any(): raise RuntimeError(f"Leakage in {name}: {col}")
    cats=[c for c in features if c in ("home_team_id","away_team_id","game_type","home_top_scorer_injury_status","home_second_scorer_injury_status","away_top_scorer_injury_status","away_second_scorer_injury_status")]
    nums=[c for c in features if c not in cats]
    folds=[]
    for train_end,val_season in [(2021,2022),(2022,2023),(2023,2024)]:
        fit=train[train.season<=train_end]; val=train[train.season==val_season]
        if len(fit)==0 or len(val)==0: raise RuntimeError(f"Empty fold train through {train_end}, validation {val_season}")
        yf=fit.actual_total_points.map(band).to_numpy(); yv=val.actual_total_points.map(band).to_numpy()
        if set(yf)!=set(BANDS) or set(yv)!=set(BANDS): raise RuntimeError(f"Missing class in fold {train_end}->{val_season}")
        folds.append((train_end,val_season,fit,val,yf,yv))
    tuning=[]
    for power in POWERS:
        fold_results=[]
        for train_end,val_season,fit,val,yf,yv in folds:
            counts=pd.Series(yf).value_counts()
            weights={b:(len(yf)/(len(BANDS)*counts[b]))**power for b in BANDS}
            model=make_model(nums,cats); model.fit(fit[features],yf,model__sample_weight=compute_sample_weight(class_weight=weights,y=yf))
            fold_results.append({"train_through_season":train_end,"validation_season":val_season,"metrics":metrics(yv,model.predict(val[features]))})
        tuning.append({"inverse_frequency_power":power,"mean_balanced_accuracy_pct":float(np.mean([x["metrics"]["balanced_accuracy_pct"] for x in fold_results])),"mean_macro_f1_pct":float(np.mean([x["metrics"]["macro_f1_pct"] for x in fold_results])),"worst_fold_balanced_accuracy_pct":float(np.min([x["metrics"]["balanced_accuracy_pct"] for x in fold_results])),"mean_low_recall_pct":float(np.mean([x["metrics"]["class_metrics"]["Low"]["recall_pct"] for x in fold_results])),"folds":fold_results})
    selected=max(tuning,key=lambda x:(x["mean_balanced_accuracy_pct"],x["mean_macro_f1_pct"],x["worst_fold_balanced_accuracy_pct"]))
    power=selected["inverse_frequency_power"]; yall=train.actual_total_points.map(band).to_numpy()
    counts=pd.Series(yall).value_counts(); weights={b:(len(yall)/(len(BANDS)*counts[b]))**power for b in BANDS}
    final=make_model(nums,cats); final.fit(train[features],yall,model__sample_weight=compute_sample_weight(class_weight=weights,y=yall))
    ytest=test.actual_total_points.map(band).to_numpy(); pred=final.predict(test[features])
    baseline=pd.read_csv(BASE); baseline=baseline[baseline.model=="M1_baseline_direct"].copy(); baseline["game_id"]=norm_ids(baseline.game_id)
    out=pd.DataFrame({"game_id":norm_ids(test.game_id).to_numpy(),"season":test.season.astype(int).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),"actual_total_points":test.actual_total_points.to_numpy(float),"actual_band":ytest,"robust_classifier_predicted_band":pred})
    if out.game_id.duplicated().any() or baseline.game_id.duplicated().any() or set(out.game_id)!=set(baseline.game_id): raise RuntimeError("Holdout cohort mismatch or duplicate game IDs")
    out=out.merge(baseline[["game_id","predicted_band"]].rename(columns={"predicted_band":"m1_regression_band"}),on="game_id",how="left",validate="one_to_one"); out.to_csv(PRED,index=False)
    report={"generated_at":datetime.now(timezone.utc).isoformat(),"status":"research_only_robust_temporal_validation_2020_24_unseen_test_2025_26","code_commit":os.environ.get("GITHUB_SHA","local"),"dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),"cohort_games":{"training_2020_2024":int(len(train)),"untouched_holdout_2025_2026":int(len(test))},"class_definition":{"Low":"<=200","Medium":"201-225","High":">=226"},"holdout_class_support":{b:int((pd.Series(ytest)==b).sum()) for b in BANDS},"feature_count":len(features),"strength_matchup_feature_count":len(strength),"validation_protocol":"Forward-chaining folds: train through 2021 validate 2022; through 2022 validate 2023; through 2023 validate 2024. Select inverse-frequency power by mean balanced accuracy, then mean Macro-F1, then worst-fold balanced accuracy. Refit 2020-2024; score 2025-2026 once.","weight_search":tuning,"selected_inverse_frequency_power":power,"selected_class_weights":weights,"holdout_metrics":{"robust_temporal_classifier":metrics(ytest,pred),"M1_regression_to_band_baseline":metrics(out.actual_band.to_numpy(),out.m1_regression_band.to_numpy())},"market_or_odds_features_used":False,"production_changed":False,"activation":"No automatic activation; research only."}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8"); print(json.dumps(report,indent=2))
if __name__=="__main__": main()
