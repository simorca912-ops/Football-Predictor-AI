#!/usr/bin/env python3
"""Leakage-safe OOS-gated residual correction for NBA score forecasts."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from run_adaptive_ensemble import make_model, make_preprocessor, LABELS, META, SEED

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PRED=ROOT/"nba_residual_gated_predictions.csv"
METRICS=ROOT/"nba_residual_gated_metrics.json"
LEARNERS=["histgb","xgboost","catboost"]
FIRST,LAST=2018,2026
MIN_META_GAMES=500
MIN_GATE_GAMES=500
GRID=np.round(np.linspace(0,1,21),2)

def make_residual_model(kind,cols,seed):
    prep=make_preprocessor(cols)
    if kind=="ridge": est=Ridge(alpha=50.0)
    elif kind=="histgb":
        est=HistGradientBoostingRegressor(max_iter=120,learning_rate=0.025,
            max_leaf_nodes=7,l2_regularization=10.0,min_samples_leaf=60,
            random_state=seed)
    else: raise ValueError(kind)
    return Pipeline([("prep",prep),("model",est)])

def choose_scale(history,target):
    """Choose shrinkage using only prior-season OOS correction predictions."""
    if len(history)<MIN_GATE_GAMES: return 0.0, None
    residual=history[f"residual_{target}"].to_numpy(float)
    correction=history[f"correction_{target}"].to_numpy(float)
    base=float(np.mean(np.abs(residual)))
    scores=[float(np.mean(np.abs(residual-s*correction))) for s in GRID]
    j=int(np.argmin(scores)); gain=base-scores[j]
    # Do not activate tiny/noisy historical gains.
    if j==0 or gain<0.01: return 0.0, {"prior_games":len(history),"best_scale":float(GRID[j]),"historical_gain":gain,"activated":False}
    return float(GRID[j]), {"prior_games":len(history),"best_scale":float(GRID[j]),"historical_gain":gain,"activated":True}

def paired_boot(frame,left,right,target,reps=5000):
    a=frame[frame.model==left].set_index(["game_date","game_id"])
    b=frame[frame.model==right].set_index(["game_date","game_id"])
    ix=a.index.intersection(b.index)
    if len(ix)!=len(a) or len(ix)!=len(b): raise RuntimeError("Unequal paired cohorts")
    actual=a.loc[ix][f"actual_{target}"].to_numpy(float)
    d=np.abs(actual-a.loc[ix][f"pred_{target}"].to_numpy(float))-np.abs(actual-b.loc[ix][f"pred_{target}"].to_numpy(float))
    dates=np.asarray([str(x[0]) for x in ix]); unique=np.unique(dates)
    sums=np.array([d[dates==day].sum() for day in unique]); counts=np.array([(dates==day).sum() for day in unique])
    rng=np.random.default_rng(SEED+len(left)+len(target)); boots=np.empty(reps)
    for k in range(reps):
        ixr=rng.integers(0,len(unique),len(unique)); boots[k]=sums[ixr].sum()/counts[ixr].sum()
    # Two-sided centered paired-cluster bootstrap test; percentile CI remains uncentered.
    centered=boots-d.mean()
    p=min(1.0,2.0*(1+min(np.sum(centered<=-abs(d.mean())),np.sum(centered>=abs(d.mean()))))/(reps+1))
    return {"candidate":left,"baseline":right,"target":target,
      "candidate_minus_baseline_mae":float(d.mean()),
      "ci95_low":float(np.quantile(boots,.025)),"ci95_high":float(np.quantile(boots,.975)),"p_raw":float(p)}

def holm(pvals):
    p=np.asarray(pvals,float); order=np.argsort(p); out=np.empty(len(p)); run=0.
    for rank,i in enumerate(order):
        run=max(run,(len(p)-rank)*p[i]); out[i]=min(1.,run)
    return out.tolist()

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    required=set(LABELS+["season","game_id","game_date","actual_home_possessions","actual_away_possessions"])
    if required-set(df.columns): raise RuntimeError(f"Missing columns: {sorted(required-set(df.columns))}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    feature_cols=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    if any(c.startswith("actual_") for c in feature_cols): raise RuntimeError("Outcome leakage in features")
    forbidden=[c for c in feature_cols if any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market features: {forbidden}")
    df=df.replace([np.inf,-np.inf],np.nan)
    meta_cols=feature_cols+["base_home_pred","base_away_pred","base_total_pred"]
    residual_history={x:[] for x in LEARNERS}
    gate_history={(x,k,t):[] for x in LEARNERS for k in ("ridge","histgb") for t in ("home","away")}
    gate_log=[]; output=[]
    for season in range(FIRST,LAST+1):
        train=df[df.season<season]; test=df[df.season==season]
        if len(train)<1500 or test.empty: continue
        Xtr,Xte=train[feature_cols],test[feature_cols]
        yh=train.actual_home_points.to_numpy(float); ya=train.actual_away_points.to_numpy(float)
        he=yh/train.actual_home_possessions.to_numpy(float); ae=ya/train.actual_away_possessions.to_numpy(float)
        actual_h=test.actual_home_points.to_numpy(float); actual_a=test.actual_away_points.to_numpy(float); actual_t=test.actual_total_points.to_numpy(float)
        for learner in LEARNERS:
            dhm=make_model(learner,feature_cols,SEED); dam=make_model(learner,feature_cols,SEED)
            dhm.fit(Xtr,yh); dam.fit(Xtr,ya); dh,da=dhm.predict(Xte),dam.predict(Xte)
            hpm=make_model(learner,feature_cols,SEED); apm=make_model(learner,feature_cols,SEED)
            hem=make_model(learner,feature_cols,SEED); aem=make_model(learner,feature_cols,SEED)
            hpm.fit(Xtr,train.actual_home_possessions.to_numpy(float)); apm.fit(Xtr,train.actual_away_possessions.to_numpy(float))
            hem.fit(Xtr,he); aem.fit(Xtr,ae)
            base_h=.5*dh+.5*hpm.predict(Xte)*hem.predict(Xte)
            base_a=.5*da+.5*apm.predict(Xte)*aem.predict(Xte)
            base_t=base_h+base_a
            mt=Xte.copy(); mt["base_home_pred"]=base_h; mt["base_away_pred"]=base_a; mt["base_total_pred"]=base_t
            variants={"base":(base_h,base_a)}
            prior=pd.concat(residual_history[learner],ignore_index=True) if residual_history[learner] else pd.DataFrame()
            current_corrections={}
            if len(prior)>=MIN_META_GAMES:
                for kind in ("ridge","histgb"):
                    corr={}
                    for target in ("home","away"):
                        mm=make_residual_model(kind,meta_cols,SEED+season)
                        mm.fit(prior[meta_cols],prior[f"residual_{target}"].to_numpy(float))
                        corr[target]=mm.predict(mt[meta_cols])
                    variants[f"{kind}_raw"]=(base_h+corr["home"],base_a+corr["away"])
                    scales={}; diagnostics={}
                    for target in ("home","away"):
                        gh=pd.concat(gate_history[(learner,kind,target)],ignore_index=True) if gate_history[(learner,kind,target)] else pd.DataFrame()
                        scale,diag=choose_scale(gh,target) if len(gh) else (0.0,None)
                        scales[target]=scale
                        diagnostics[target]=diag
                    variants[f"{kind}_gated"]=(base_h+scales["home"]*corr["home"],base_a+scales["away"]*corr["away"])
                    current_corrections[kind]=corr
                    gate_log.append({"learner":learner,"season":int(season),"method":kind,"home_scale":scales["home"],"away_scale":scales["away"],"home_gate":diagnostics["home"],"away_gate":diagnostics["away"]})
            else:
                variants["ridge_raw"]=(base_h.copy(),base_a.copy()); variants["histgb_raw"]=(base_h.copy(),base_a.copy())
                variants["ridge_gated"]=(base_h.copy(),base_a.copy()); variants["histgb_gated"]=(base_h.copy(),base_a.copy())
            for label,(ph,pa) in variants.items():
                output.append(pd.DataFrame({"model":f"{learner}_{label}","learner":learner,"season":int(season),
                  "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
                  "actual_home":actual_h,"actual_away":actual_a,"actual_total":actual_t,
                  "pred_home":ph,"pred_away":pa,"pred_total":ph+pa}))
            # Store only after all predictions for this season are made. These correction predictions were generated without this season's labels.
            hist=mt.copy(); hist["residual_home"]=actual_h-base_h; hist["residual_away"]=actual_a-base_a
            hist["season"]=int(season)
            residual_history[learner].append(hist[meta_cols+["residual_home","residual_away","season"]])
            for kind,corr in current_corrections.items():
                for target in ("home","away"):
                    gh=mt[meta_cols].copy(); gh[f"residual_{target}"]= (actual_h-base_h) if target=="home" else (actual_a-base_a)
                    gh[f"correction_{target}"]=corr[target]; gh["season"]=int(season)
                    gate_history[(learner,kind,target)].append(gh[[f"residual_{target}",f"correction_{target}","season"]])
    pred=pd.concat(output,ignore_index=True)
    counts=pred.groupby(["season","game_id"]).model.nunique(); expected=pred.model.nunique()
    valid=set(counts[counts==expected].index)
    pred=pred[[(int(s),str(g)) in valid for s,g in zip(pred.season,pred.game_id)]].copy()
    if pred.groupby("model").size().nunique()!=1: raise RuntimeError("Model cohorts differ")
    pred.to_csv(PRED,index=False)
    ev=pred[pred.season.between(2019,2026)].copy(); hold=pred[pred.season==2026]
    def summarize(frame):
        out={}
        for model,g in frame.groupby("model"):
            out[model]={"games":int(len(g)),"home_mae":float(np.mean(np.abs(g.actual_home-g.pred_home))),
              "away_mae":float(np.mean(np.abs(g.actual_away-g.pred_away))),"total_mae":float(np.mean(np.abs(g.actual_total-g.pred_total))),
              "total_bias":float(np.mean(g.pred_total-g.actual_total))}
        return out
    comparisons=[]
    for learner in LEARNERS:
        for kind in ("ridge","histgb"):
            for variant in ("raw","gated"):
                for target in ("home","away","total"):
                    comparisons.append(paired_boot(ev,f"{learner}_{kind}_{variant}",f"{learner}_base",target))
    for target in ("home","away","total"):
        ids=[i for i,x in enumerate(comparisons) if x["target"]==target]
        adj=holm([comparisons[i]["p_raw"] for i in ids])
        for i,p in zip(ids,adj): comparisons[i]["p_holm_across_12_candidates"]=p
    holdout_comparisons=[]
    for learner in LEARNERS:
        for method in ("ridge_gated","histgb_gated"):
            for target in ("home","away","total"):
                holdout_comparisons.append(paired_boot(hold,f"{learner}_{method}",f"{learner}_base",target))
    for target in ("home","away","total"):
        ids=[i for i,x in enumerate(holdout_comparisons) if x["target"]==target]
        adj=holm([holdout_comparisons[i]["p_raw"] for i in ids])
        for i,p in zip(ids,adj): holdout_comparisons[i]["p_holm_across_12_candidates"]=p
    result={"protocol":"expanding-window walk-forward; meta residual learner trained on prior OOS base residuals; gate scale selected only from prior-season OOS correction predictions; same-date outcomes excluded; no odds or market inputs",
      "comparison_seasons":[2019,2020,2021,2022,2023,2024,2025,2026],"games_per_model":int(ev.groupby("model").size().iloc[0]),
      "feature_count":len(feature_cols),"minimum_prior_meta_games":MIN_META_GAMES,"minimum_prior_gate_games":MIN_GATE_GAMES,
      "gate_grid":GRID.tolist(),"gate_activation_min_historical_mae_gain_points":0.01,
      "walkforward_summaries":summarize(ev),"final_2026_holdout":summarize(hold),
      "paired_date_cluster_bootstrap_5000":comparisons,
      "final_2026_paired_date_cluster_bootstrap_5000":holdout_comparisons,"gate_decisions":gate_log}
    METRICS.write_text(json.dumps(result,indent=2)); print(json.dumps(result,indent=2))

if __name__=="__main__": main()
