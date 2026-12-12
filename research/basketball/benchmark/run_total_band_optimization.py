#!/usr/bin/env python3
"""Walk-forward direct-total and band-aware blend experiment. Research only."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS
from run_matchup_intelligence import add_matchup_features, make_feature_cols, paired_boot, holm, summary

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PRED=ROOT/"nba_total_band_optimization_predictions.csv"
METRICS=ROOT/"nba_total_band_optimization_metrics.json"
FIRST,LAST=2018,2026

def choose_weight(history):
    """Select direct-total weight using prior OOS games only.
    Primary constraint: do not worsen either <=8 share or >16 share vs side-sum baseline.
    Among feasible weights maximize (within8 - over16), tie-break by MAE.
    If none feasible, maximize the same pre-registered utility.
    """
    if len(history)<300: return 0.0, "side_sum_fallback"
    a=np.asarray([r["actual"] for r in history],float)
    s=np.asarray([r["side_sum"] for r in history],float)
    t=np.asarray([r["direct_total"] for r in history],float)
    base=np.abs(a-s); rows=[]
    for w in np.linspace(0,1,21):
        e=np.abs(a-(w*t+(1-w)*s))
        within=float(np.mean(e<=8)*100)
        over=float(np.mean(e>16)*100)
        mae=float(e.mean())
        rows.append((w,within,over,mae,within-over))
    b_with=float(np.mean(base<=8)*100); b_over=float(np.mean(base>16)*100)
    feasible=[r for r in rows if r[1]>=b_with-1e-12 and r[2]<=b_over+1e-12]
    pool=feasible if feasible else rows
    best=sorted(pool,key=lambda r:(-r[4],r[3],r[0]))[0]
    return float(best[0]), ("pareto_nonworse" if feasible else "utility_fallback")

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    required=set(LABELS+["season","game_id","game_date"])
    if required-set(df.columns): raise RuntimeError(f"Missing fields: {sorted(required-set(df.columns))}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    base_cols=make_feature_cols(df,False)
    df=add_matchup_features(df)
    aug_cols=make_feature_cols(df,True)
    for cols in (base_cols,aug_cols):
        bad=[c for c in cols if c.startswith("actual_") or any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
        if bad: raise RuntimeError(f"Forbidden/leaked columns: {bad}")
    df=df.replace([np.inf,-np.inf],np.nan)
    rows=[]; history={m:[] for m in LEARNERS}; weight_log=[]
    for season in range(FIRST,LAST+1):
        train=df[df.season<season]; test=df[df.season==season]
        if len(train)<1500 or test.empty: continue
        xb,xtb=train[base_cols],test[base_cols]
        xa,xta=train[aug_cols],test[aug_cols]
        actual_h=test.actual_home_points.to_numpy(float)
        actual_a=test.actual_away_points.to_numpy(float)
        actual_t=test.actual_total_points.to_numpy(float)
        for learner in LEARNERS:
            direct={}
            for side,label in (("home","actual_home_points"),("away","actual_away_points")):
                m=make_model(learner,base_cols,SEED); m.fit(xb,train[label].to_numpy(float))
                direct[side]=m.predict(xtb)
            # Independent possessions x efficiency, with matchup features.
            hp=make_model(learner,aug_cols,SEED); ap=make_model(learner,aug_cols,SEED)
            he=make_model(learner,aug_cols,SEED); ae=make_model(learner,aug_cols,SEED)
            hp.fit(xa,train.actual_home_possessions.to_numpy(float))
            ap.fit(xa,train.actual_away_possessions.to_numpy(float))
            he.fit(xa,(train.actual_home_points/train.actual_home_possessions).to_numpy(float))
            ae.fit(xa,(train.actual_away_points/train.actual_away_possessions).to_numpy(float))
            decomp_h=hp.predict(xta)*he.predict(xta)
            decomp_a=ap.predict(xta)*ae.predict(xta)
            side_h=.5*direct["home"]+.5*decomp_h
            side_a=.5*direct["away"]+.5*decomp_a
            side_sum=side_h+side_a
            # New independent total target: trained only on prior seasons.
            mt=make_model(learner,aug_cols,SEED)
            mt.fit(xa,train.actual_total_points.to_numpy(float))
            direct_total=mt.predict(xta)
            w,policy=choose_weight(history[learner])
            blended_total=(1-w)*side_sum+w*direct_total
            # Reconcile team projections to the chosen total, preserving predicted margin.
            correction=(blended_total-side_sum)/2
            out_h=side_h+correction; out_a=side_a+correction
            for model,pred_h,pred_a,pred_t in (
                (f"{learner}_side_sum_baseline",side_h,side_a,side_sum),
                (f"{learner}_direct_total",side_h+((direct_total-side_sum)/2),side_a+((direct_total-side_sum)/2),direct_total),
                (f"{learner}_band_aware_total_blend",out_h,out_a,blended_total)):
                rows.append(pd.DataFrame({"model":model,"learner":learner,"season":int(season),
                    "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
                    "actual_home":actual_h,"actual_away":actual_a,"actual_total":actual_t,
                    "pred_home":pred_h,"pred_away":pred_a,"pred_total":pred_t}))
            weight_log.append({"season":int(season),"learner":learner,"prior_oos_games":len(history[learner]),
                               "direct_total_weight":w,"selection_policy":policy})
            # Append current season only after all predictions and weight selection.
            history[learner].extend([{"actual":float(a),"side_sum":float(s),"direct_total":float(t)}
                for a,s,t in zip(actual_t,side_sum,direct_total)])
    pred=pd.concat(rows,ignore_index=True)
    counts=pred.groupby(["season","game_id"]).model.nunique()
    expected=pred.model.nunique(); good=set(counts[counts==expected].index)
    pred=pred[[(int(s),str(g)) in good for s,g in zip(pred.season,pred.game_id)]].copy()
    if pred.groupby("model").size().nunique()!=1: raise RuntimeError("Unequal model cohorts")
    pred.to_csv(PRED,index=False)
    all_eval=pred[pred.season.between(2019,2026)]
    hold=pred[pred.season==2026]
    models=summary(all_eval); hold_models=summary(hold)
    comps=[]
    for learner in LEARNERS:
        for candidate in (f"{learner}_direct_total",f"{learner}_band_aware_total_blend"):
            for target in ("home","away","total"):
                comps.append(paired_boot(all_eval,candidate,f"{learner}_side_sum_baseline",target))
    for target in ("home","away","total"):
        ix=[i for i,c in enumerate(comps) if c["target"]==target]
        adj=holm([comps[i]["p_raw_two_sided"] for i in ix])
        for i,p in zip(ix,adj): comps[i]["p_holm_within_target"]=p
    hold_comps=[]
    for learner in LEARNERS:
        for candidate in (f"{learner}_direct_total",f"{learner}_band_aware_total_blend"):
            for target in ("home","away","total"):
                hold_comps.append(paired_boot(hold,candidate,f"{learner}_side_sum_baseline",target))
    for target in ("home","away","total"):
        ix=[i for i,c in enumerate(hold_comps) if c["target"]==target]
        adj=holm([hold_comps[i]["p_raw_two_sided"] for i in ix])
        for i,p in zip(ix,adj): hold_comps[i]["p_holm_within_target"]=p
    result={"protocol":"Expanding-window walk-forward; direct total model and prior-OOS band-aware blend; all games retained; strictly pregame features; no odds/market fields.",
      "games_per_model":int(all_eval.groupby("model").size().iloc[0]),
      "feature_count":len(aug_cols),"models":models,"final_2026_holdout":hold_models,
      "paired_date_cluster_bootstrap_5000":comps,"holdout_paired_date_cluster_bootstrap_5000":hold_comps,
      "weight_selection_by_season":weight_log,
      "selection_rule":"From prior OOS seasons only; prefer weights whose <=8 share is not worse and >16 share is not worse than side-sum baseline; maximize within8 minus over16, tie-break by MAE. If none, maximize that utility. 0 direct-total weight until 300 prior OOS games.",
      "note":"All error-band shares use every game in the common cohort. They are not betting hit rates or conventional accuracy."}
    METRICS.write_text(json.dumps(result,indent=2))
    print(json.dumps({"status":"success","games_per_model":result["games_per_model"],
      "feature_count":len(aug_cols),"models":len(models),"holdout_games":int(hold.groupby("model").size().iloc[0])},indent=2))

if __name__=="__main__": main()
