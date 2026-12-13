#!/usr/bin/env python3
"""Walk-forward residual-density classifier optimized for a fixed 10-point band.

For each test season, the classifier is trained only on earlier seasons'
out-of-sample residuals. It estimates a conditional residual distribution and
chooses the correction maximizing estimated probability mass in a 10-point
window. Pregame features only; market-derived columns are rejected.
"""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PREDS=ROOT/"nba_pace_efficiency_predictions.csv"
OUT=ROOT/"nba_density_classifier_predictions.csv"
REPORT=ROOT/"nba_density_classifier_metrics.json"
LABELS=["actual_home_points","actual_away_points","actual_total_points","actual_home_pace","actual_away_pace","actual_home_possessions","actual_away_possessions"]
META=["game_id","game_date","start_time","feature_cutoff_utc","home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id","home_team_history_latest_game_date","away_team_history_latest_game_date","home_latest_player_history_date","away_latest_player_history_date","home_top_scorer_injury_report_time","home_second_scorer_injury_report_time","away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
EDGES=np.arange(-60.0,62.5,2.5) # 48 interior bins plus two tails
CENTERS=(EDGES[:-1]+EDGES[1:])/2
N_CLASSES=len(CENTERS)+2
HALF=5.0

def residual_class(v):
    if v<EDGES[0]: return 0
    if v>=EDGES[-1]: return N_CLASSES-1
    return int(np.searchsorted(EDGES,v,side="right"))

def pipe(cols):
    cats=[c for c in cols if c in ("home_team_id","away_team_id","game_type","home_top_scorer_injury_status","home_second_scorer_injury_status","away_top_scorer_injury_status","away_second_scorer_injury_status")]
    nums=[c for c in cols if c not in cats]
    prep=ColumnTransformer([
      ("num",SimpleImputer(strategy="median",add_indicator=True),nums),
      ("cat",Pipeline([("imp",SimpleImputer(strategy="constant",fill_value="__MISSING__")),("oh",OneHotEncoder(handle_unknown="ignore",sparse_output=False))]),cats)
    ],remainder="drop",sparse_threshold=0.0)
    model=HistGradientBoostingClassifier(max_iter=150,learning_rate=.04,max_leaf_nodes=15,l2_regularization=10,min_samples_leaf=65,early_stopping=False,random_state=20261213)
    return Pipeline([("prep",prep),("model",model)])

def correction_from_probs(probs):
    # Include the two tail classes as point masses at the nearest edge.
    centers=np.concatenate(([-62.5],CENTERS,[62.5]))
    choices=np.arange(-25.0,25.0001,2.5)
    scores=[]
    for c in choices:
        lo,hi=c-HALF,c+HALF
        overlap=np.maximum(0.0,np.minimum(hi,centers+1.25)-np.maximum(lo,centers-1.25))/2.5
        overlap[0]=1.0 if lo<=-60 else max(0.0,min(1.0,(hi+60)/2.5))
        overlap[-1]=1.0 if hi>=60 else max(0.0,min(1.0,(60-lo)/2.5))
        scores.append(probs@overlap)
    scores=np.asarray(scores)
    return choices[np.argmax(scores,axis=0)], np.max(scores,axis=0)

def metric(y,c):
    e=y-c
    return {"games":int(len(y)),"mae_points":float(np.mean(np.abs(e))),"within_10_point_range_pct":100*float(np.mean(np.abs(e)<=HALF)),"within_8_points_pct":100*float(np.mean(np.abs(e)<=4)),"within_12_points_pct":100*float(np.mean(np.abs(e)<=6)),"outside_10_point_range_pct":100*float(np.mean(np.abs(e)>HALF)),"bias_actual_minus_pred":float(np.mean(e))}

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    pred=pd.read_csv(PREDS)
    base=pred[pred.model.eq("oos_blend_full") & pred.common_cohort.astype(bool)].copy()
    base["game_id"]=base.game_id.astype(str).str.replace(".0","",regex=False).str.zfill(10)
    df["game_id"]=df.game_id.astype(str).str.replace(".0","",regex=False).str.zfill(10)
    base["game_date"]=pd.to_datetime(base.game_date,utc=True).dt.strftime("%Y-%m-%d")
    df["game_date"]=pd.to_datetime(df.game_date,utc=True).dt.strftime("%Y-%m-%d")
    cols=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    forbidden=[c for c in cols if any(t in c.lower() for t in ("odds","implied","bookmaker","sportsbook","spread","total_line","moneyline","market"))]
    if forbidden: raise RuntimeError(f"Forbidden features: {forbidden}")
    merged=base.merge(df[["season","game_id","game_date"]+cols],on=["season","game_id","game_date"],how="inner",validate="one_to_one")
    if len(merged)!=len(base): raise RuntimeError(f"Feature/prediction join lost rows: {len(merged)} vs {len(base)}")
    merged=merged[merged.season.between(2018,2027)].copy()
    merged["residual"]=merged.actual_total_points-merged.pred_total_points
    merged["residual_class"]=merged.residual.map(residual_class).astype(int)
    rows=[]
    for season in range(2018,2028):
        train=merged[merged.season<season]
        test=merged[merged.season==season]
        if test.empty: continue
        if len(train)<300:
            correction=np.zeros(len(test)); maxprob=np.full(len(test),np.nan)
        else:
            m=pipe(cols)
            m.fit(train[cols],train.residual_class)
            raw=m.predict_proba(test[cols])
            probs=np.zeros((len(test),N_CLASSES))
            probs[:,m.named_steps["model"].classes_.astype(int)]=raw
            correction,maxprob=correction_from_probs(probs)
        for i,(_,r) in enumerate(test.iterrows()):
            rows.append({"season":int(season),"game_id":r.game_id,"game_date":r.game_date,"actual_total_points":float(r.actual_total_points),"baseline_center":float(r.pred_total_points),"predicted_residual_correction":float(correction[i]),"corrected_center":float(r.pred_total_points+correction[i]),"estimated_best_window_probability":None if not np.isfinite(maxprob[i]) else float(maxprob[i])})
    out=pd.DataFrame(rows); out.to_csv(OUT,index=False)
    report={"status":"research_only_conditional_residual_density","generated_at":datetime.now(timezone.utc).isoformat(),"games":int(out.game_id.nunique()),"rows":int(len(out)),"range_width_points":10,"primary_period":"2018-2026 complete seasons","separate_holdout":"2027 partial season, excluded from primary aggregate","training_rule":"For each test season, fit residual classes only on earlier seasons' OOS baseline residuals; select correction maximizing estimated probability in a 10-point window.","market_features_used":False,"all_games":{},"per_season":{},"holdout_2027_partial":{}}
    primary=out[out.season.between(2018,2026)]
    report["all_games"]["baseline"]=metric(primary.actual_total_points.to_numpy(),primary.baseline_center.to_numpy())
    report["all_games"]["density_classifier"]=metric(primary.actual_total_points.to_numpy(),primary.corrected_center.to_numpy())
    for s,q in out.groupby("season"):
        report["per_season"][str(int(s))]={"baseline":metric(q.actual_total_points.to_numpy(),q.baseline_center.to_numpy()),"density_classifier":metric(q.actual_total_points.to_numpy(),q.corrected_center.to_numpy())}
    hold=out[out.season.eq(2027)]
    if len(hold):
        report["holdout_2027_partial"]={"baseline":metric(hold.actual_total_points.to_numpy(),hold.baseline_center.to_numpy()),"density_classifier":metric(hold.actual_total_points.to_numpy(),hold.corrected_center.to_numpy())}
    # Paired date-cluster bootstrap on primary games.
    rng=np.random.default_rng(20261213); dates=primary.game_date.unique(); n=len(dates)
    b=[]; h=primary.copy(); h["base_hit"]=(h.actual_total_points-h.baseline_center).abs()<=5; h["new_hit"]=(h.actual_total_points-h.corrected_center).abs()<=5
    grouped=h.groupby("game_date")[["base_hit","new_hit"]].agg(["sum","count"])
    for _ in range(5000):
        sampled=rng.integers(0,n,n); g=grouped.iloc[sampled]
        base_rate=g[("base_hit","sum")].sum()/g[("base_hit","count")].sum()
        new_rate=g[("new_hit","sum")].sum()/g[("new_hit","count")].sum()
        b.append((new_rate-base_rate)*100)
    report["paired_date_cluster_bootstrap"]={"dates":int(n),"replicates":5000,"hit_rate_delta_percentage_points":float(report["all_games"]["density_classifier"]["within_10_point_range_pct"]-report["all_games"]["baseline"]["within_10_point_range_pct"]),"ci95_percentage_points":[float(np.percentile(b,2.5)),float(np.percentile(b,97.5))],"probability_delta_positive":float(np.mean(np.asarray(b)>0))}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__": main()
