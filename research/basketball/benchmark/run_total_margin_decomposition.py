#!/usr/bin/env python3
"""Leakage-safe NBA total + signed-margin decomposition experiment."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
OUT=ROOT/"nba_total_margin_decomposition_predictions.csv"
METRICS=ROOT/"nba_total_margin_decomposition_metrics.json"
LEARNERS=["histgb","xgboost","catboost"]
FIRST,LAST=2018,2026

def holm(pvals):
    p=np.asarray(pvals,float); order=np.argsort(p); out=np.empty(len(p)); running=0.
    for rank,i in enumerate(order):
        running=max(running,(len(p)-rank)*p[i]); out[i]=min(1.,running)
    return out.tolist()

def paired_cluster_bootstrap(frame, left, right, target, reps=5000):
    a=frame[frame.model==left].set_index(["game_date","game_id"])
    b=frame[frame.model==right].set_index(["game_date","game_id"])
    ix=a.index.intersection(b.index)
    if len(ix)!=len(a) or len(ix)!=len(b): raise RuntimeError("Unequal cohorts")
    actual=a.loc[ix][f"actual_{target}"].to_numpy(float)
    ea=np.abs(actual-a.loc[ix][f"pred_{target}"].to_numpy(float))
    eb=np.abs(actual-b.loc[ix][f"pred_{target}"].to_numpy(float))
    d=ea-eb
    dates=np.asarray([str(x[0]) for x in ix])
    unique=np.unique(dates)
    sums=np.array([d[dates==day].sum() for day in unique])
    counts=np.array([(dates==day).sum() for day in unique])
    rng=np.random.default_rng(SEED+len(target)+len(left))
    boots=np.empty(reps)
    for k in range(reps):
        ids=rng.integers(0,len(unique),len(unique))
        boots[k]=sums[ids].sum()/counts[ids].sum()
    p=(1+min(np.sum(boots<=0),np.sum(boots>=0)))/(reps+1)
    return {"left":left,"right":right,"target":target,"left_minus_right_mae":float(d.mean()),
            "ci95_low":float(np.quantile(boots,.025)),"ci95_high":float(np.quantile(boots,.975)),
            "p_raw":float(p)}

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    required=set(LABELS+["season","game_id","game_date"])
    if required-set(df.columns): raise RuntimeError(f"Missing fields: {sorted(required-set(df.columns))}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    feature_cols=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    if any(c.startswith("actual_") for c in feature_cols): raise RuntimeError("Outcome leakage")
    forbidden=[c for c in feature_cols if any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market features: {forbidden}")
    df=df.replace([np.inf,-np.inf],np.nan)
    rows=[]
    for season in range(FIRST,LAST+1):
        train=df[df.season<season]; test=df[df.season==season]
        if len(train)<1500 or test.empty: continue
        Xtr,Xte=train[feature_cols],test[feature_cols]
        yhome=train.actual_home_points.to_numpy(float)
        yaway=train.actual_away_points.to_numpy(float)
        ytotal=train.actual_total_points.to_numpy(float)
        ymargin=yhome-yaway
        home_eff=yhome/train.actual_home_possessions.to_numpy(float)
        away_eff=yaway/train.actual_away_possessions.to_numpy(float)
        for learner in LEARNERS:
            direct_h=make_model(learner,feature_cols,SEED)
            direct_a=make_model(learner,feature_cols,SEED)
            direct_h.fit(Xtr,yhome); direct_a.fit(Xtr,yaway)
            dh,da=direct_h.predict(Xte),direct_a.predict(Xte)
            # Existing strongest decomposition benchmark: independent possessions x efficiency,
            # combined 50/50 with direct team-score predictions.
            hp=make_model(learner,feature_cols,SEED); ap=make_model(learner,feature_cols,SEED)
            he=make_model(learner,feature_cols,SEED); ae=make_model(learner,feature_cols,SEED)
            hp.fit(Xtr,train.actual_home_possessions.to_numpy(float))
            ap.fit(Xtr,train.actual_away_possessions.to_numpy(float))
            he.fit(Xtr,home_eff); ae.fit(Xtr,away_eff)
            ih=hp.predict(Xte)*he.predict(Xte); ia=ap.predict(Xte)*ae.predict(Xte)
            # New objective: predict total and signed home-minus-away margin independently.
            tm=make_model(learner,feature_cols,SEED)
            mm=make_model(learner,feature_cols,SEED)
            tm.fit(Xtr,ytotal); mm.fit(Xtr,ymargin)
            t_hat=tm.predict(Xte); m_hat=mm.predict(Xte)
            th=(t_hat+m_hat)/2.; ta=(t_hat-m_hat)/2.
            actual_h=test.actual_home_points.to_numpy(float)
            actual_a=test.actual_away_points.to_numpy(float)
            actual_t=test.actual_total_points.to_numpy(float)
            game_ids=test.game_id.astype(str).to_numpy()
            dates=test.game_date.astype(str).to_numpy()
            models={
              f"{learner}_direct":(dh,da),
              f"{learner}_independent_static_blend":(.5*dh+.5*ih,.5*da+.5*ia),
              f"{learner}_total_margin":(th,ta)
            }
            for model,(ph,pa) in models.items():
                rows.append(pd.DataFrame({"model":model,"learner":learner,"season":season,
                    "game_id":game_ids,"game_date":dates,
                    "actual_home":actual_h,"actual_away":actual_a,"actual_total":actual_t,
                    "pred_home":ph,"pred_away":pa,"pred_total":ph+pa,
                    "pred_margin":ph-pa}))
    pred=pd.concat(rows,ignore_index=True)
    if pred.empty: raise RuntimeError("No OOS predictions")
    counts=pred.groupby(["season","game_id"]).model.nunique()
    expected=pred.model.nunique()
    valid=set(counts[counts==expected].index)
    pred=pred[[ (int(s),str(g)) in valid for s,g in zip(pred.season,pred.game_id)]].copy()
    if pred.groupby("model").size().nunique()!=1: raise RuntimeError("Unequal common cohort")
    pred.to_csv(OUT,index=False)
    summaries={}
    for model,g in pred.groupby("model"):
        summaries[model]={"games":int(len(g)),
          "home_mae":float(np.mean(np.abs(g.actual_home-g.pred_home))),
          "away_mae":float(np.mean(np.abs(g.actual_away-g.pred_away))),
          "total_mae":float(np.mean(np.abs(g.actual_total-g.pred_total))),
          "home_bias":float(np.mean(g.pred_home-g.actual_home)),
          "away_bias":float(np.mean(g.pred_away-g.actual_away)),
          "total_bias":float(np.mean(g.pred_total-g.actual_total)),
          "total_p90_abs_error":float(np.quantile(np.abs(g.actual_total-g.pred_total),.90))}
    comparisons=[]
    for learner in LEARNERS:
        comparisons.append(paired_cluster_bootstrap(pred,f"{learner}_total_margin",
            f"{learner}_independent_static_blend","total"))
        comparisons.append(paired_cluster_bootstrap(pred,f"{learner}_total_margin",
            f"{learner}_independent_static_blend","home"))
        comparisons.append(paired_cluster_bootstrap(pred,f"{learner}_total_margin",
            f"{learner}_independent_static_blend","away"))
    # Holm correction across the three learner-family comparisons, separately per target.
    for target in ("home","away","total"):
        ids=[i for i,x in enumerate(comparisons) if x["target"]==target]
        adj=holm([comparisons[i]["p_raw"] for i in ids])
        for i,p in zip(ids,adj): comparisons[i]["p_holm_across_learners"]=p
    result={"protocol":"strict expanding-window walk-forward; same feature matrix; no market features; 2027 excluded; margin=home-away; reconstructed scores=(total +/- margin)/2",
      "games_per_model":int(pred.groupby("model").size().iloc[0]),
      "seasons":sorted(int(x) for x in pred.season.unique()),
      "learners":LEARNERS,"feature_count":len(feature_cols),
      "summaries":summaries,"paired_date_cluster_bootstrap_5000":comparisons}
    METRICS.write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))

if __name__=="__main__": main()
