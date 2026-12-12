#!/usr/bin/env python3
"""Strictly walk-forward second-stage residual learning for NBA score forecasts."""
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
PRED=ROOT/"nba_residual_learning_predictions.csv"
METRICS=ROOT/"nba_residual_learning_metrics.json"
LEARNERS=["histgb","xgboost","catboost"]
FIRST,LAST=2018,2026
MIN_META_GAMES=500
TARGETS=("home","away","total")

def make_residual_model(kind,cols,seed):
    prep=make_preprocessor(cols)
    if kind=="ridge":
        est=Ridge(alpha=50.0)
    elif kind=="histgb":
        est=HistGradientBoostingRegressor(max_iter=120,learning_rate=0.025,
            max_leaf_nodes=7,l2_regularization=10.0,min_samples_leaf=60,
            random_state=seed)
    else:
        raise ValueError(kind)
    return Pipeline([("prep",prep),("model",est)])

def holm(pvals):
    p=np.asarray(pvals,float); order=np.argsort(p); out=np.empty(len(p)); running=0.
    for rank,i in enumerate(order):
        running=max(running,(len(p)-rank)*p[i]); out[i]=min(1.,running)
    return out.tolist()

def paired_cluster_bootstrap(frame,left,right,target,reps=5000):
    a=frame[frame.model==left].set_index(["game_date","game_id"])
    b=frame[frame.model==right].set_index(["game_date","game_id"])
    ix=a.index.intersection(b.index)
    if len(ix)!=len(a) or len(ix)!=len(b): raise RuntimeError("Unequal paired cohorts")
    actual=a.loc[ix][f"actual_{target}"].to_numpy(float)
    ea=np.abs(actual-a.loc[ix][f"pred_{target}"].to_numpy(float))
    eb=np.abs(actual-b.loc[ix][f"pred_{target}"].to_numpy(float))
    d=ea-eb
    dates=np.asarray([str(x[0]) for x in ix]); unique=np.unique(dates)
    sums=np.array([d[dates==day].sum() for day in unique])
    counts=np.array([(dates==day).sum() for day in unique])
    rng=np.random.default_rng(SEED+len(left)+len(target))
    boots=np.empty(reps)
    for k in range(reps):
        ixr=rng.integers(0,len(unique),len(unique))
        boots[k]=sums[ixr].sum()/counts[ixr].sum()
    p=(1+min(np.sum(boots<=0),np.sum(boots>=0)))/(reps+1)
    return {"candidate":left,"baseline":right,"target":target,
      "candidate_minus_baseline_mae":float(d.mean()),
      "ci95_low":float(np.quantile(boots,.025)),
      "ci95_high":float(np.quantile(boots,.975)),"p_raw":float(p)}

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    required=set(LABELS+["season","game_id","game_date"])
    if required-set(df.columns): raise RuntimeError(f"Missing columns: {sorted(required-set(df.columns))}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    feature_cols=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    if any(c.startswith("actual_") for c in feature_cols): raise RuntimeError("Outcome leakage in features")
    forbidden=[c for c in feature_cols if any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market features: {forbidden}")
    df=df.replace([np.inf,-np.inf],np.nan)
    meta_cols=feature_cols+["base_home_pred","base_away_pred","base_total_pred"]
    oos_history={learner:[] for learner in LEARNERS}
    output=[]
    for season in range(FIRST,LAST+1):
        train=df[df.season<season]; test=df[df.season==season]
        if len(train)<1500 or test.empty: continue
        Xtr,Xte=train[feature_cols],test[feature_cols]
        yh=train.actual_home_points.to_numpy(float); ya=train.actual_away_points.to_numpy(float)
        home_eff=yh/train.actual_home_possessions.to_numpy(float)
        away_eff=ya/train.actual_away_possessions.to_numpy(float)
        actual_h=test.actual_home_points.to_numpy(float)
        actual_a=test.actual_away_points.to_numpy(float)
        actual_t=test.actual_total_points.to_numpy(float)
        for learner in LEARNERS:
            dhm=make_model(learner,feature_cols,SEED)
            dam=make_model(learner,feature_cols,SEED)
            dhm.fit(Xtr,yh); dam.fit(Xtr,ya)
            dh,da=dhm.predict(Xte),dam.predict(Xte)
            hpm=make_model(learner,feature_cols,SEED)
            apm=make_model(learner,feature_cols,SEED)
            hem=make_model(learner,feature_cols,SEED)
            aem=make_model(learner,feature_cols,SEED)
            hpm.fit(Xtr,train.actual_home_possessions.to_numpy(float))
            apm.fit(Xtr,train.actual_away_possessions.to_numpy(float))
            hem.fit(Xtr,home_eff); aem.fit(Xtr,away_eff)
            ih=hpm.predict(Xte)*hem.predict(Xte)
            ia=apm.predict(Xte)*aem.predict(Xte)
            base_h=.5*dh+.5*ih
            base_a=.5*da+.5*ia
            base_t=base_h+base_a
            meta_test=Xte.copy()
            meta_test["base_home_pred"]=base_h
            meta_test["base_away_pred"]=base_a
            meta_test["base_total_pred"]=base_t
            variants={"base":(base_h,base_a)}
            prior=pd.concat(oos_history[learner],ignore_index=True) if oos_history[learner] else pd.DataFrame()
            if len(prior)>=MIN_META_GAMES:
                Xm=prior[meta_cols]
                for kind in ("ridge","histgb"):
                    corrections={}
                    for target in TARGETS:
                        resid=prior[f"residual_{target}"].to_numpy(float)
                        mm=make_residual_model(kind,meta_cols,SEED+season)
                        mm.fit(Xm,resid)
                        corrections[target]=mm.predict(meta_test[meta_cols])
                    variants[kind]=(base_h+corrections["home"],base_a+corrections["away"])
            else:
                variants["ridge"]=(base_h.copy(),base_a.copy())
                variants["histgb"]=(base_h.copy(),base_a.copy())
            for kind,(ph,pa) in variants.items():
                output.append(pd.DataFrame({
                  "model":f"{learner}_{kind}","learner":learner,"season":int(season),
                  "game_id":test.game_id.astype(str).to_numpy(),
                  "game_date":test.game_date.astype(str).to_numpy(),
                  "actual_home":actual_h,"actual_away":actual_a,"actual_total":actual_t,
                  "pred_home":ph,"pred_away":pa,"pred_total":ph+pa}))
            # Add this season to the meta-training pool only after all predictions are made.
            hist=meta_test.copy()
            hist["residual_home"]=actual_h-base_h
            hist["residual_away"]=actual_a-base_a
            hist["residual_total"]=actual_t-base_t
            hist["season"]=int(season)
            oos_history[learner].append(hist[meta_cols+["residual_home","residual_away","residual_total","season"]])
    pred=pd.concat(output,ignore_index=True)
    counts=pred.groupby(["season","game_id"]).model.nunique()
    expected=pred.model.nunique()
    valid=set(counts[counts==expected].index)
    pred=pred[[(int(s),str(g)) in valid for s,g in zip(pred.season,pred.game_id)]].copy()
    if pred.groupby("model").size().nunique()!=1: raise RuntimeError("Model cohorts differ")
    pred.to_csv(PRED,index=False)
    # 2019-2026 is the fair residual-layer comparison: 2018 has no prior OOS meta history.
    eval_all=pred[pred.season.between(2019,2026)].copy()
    summaries={}
    for model,g in eval_all.groupby("model"):
        summaries[model]={"games":int(len(g)),
          "home_mae":float(np.mean(np.abs(g.actual_home-g.pred_home))),
          "away_mae":float(np.mean(np.abs(g.actual_away-g.pred_away))),
          "total_mae":float(np.mean(np.abs(g.actual_total-g.pred_total))),
          "total_bias":float(np.mean(g.pred_total-g.actual_total)),
          "total_p90_abs_error":float(np.quantile(np.abs(g.actual_total-g.pred_total),.90))}
    hold=pred[pred.season==2026]
    holdout={}
    for model,g in hold.groupby("model"):
        holdout[model]={"games":int(len(g)),
          "home_mae":float(np.mean(np.abs(g.actual_home-g.pred_home))),
          "away_mae":float(np.mean(np.abs(g.actual_away-g.pred_away))),
          "total_mae":float(np.mean(np.abs(g.actual_total-g.pred_total)))}
    comparisons=[]
    for learner in LEARNERS:
        for kind in ("ridge","histgb"):
            for target in TARGETS:
                comparisons.append(paired_cluster_bootstrap(eval_all,
                  f"{learner}_{kind}",f"{learner}_base",target))
    for target in TARGETS:
        ids=[i for i,x in enumerate(comparisons) if x["target"]==target]
        adj=holm([comparisons[i]["p_raw"] for i in ids])
        for i,p in zip(ids,adj): comparisons[i]["p_holm_across_6_candidates"]=p
    result={"protocol":"expanding-window walk-forward; residual models train only on prior seasons' OOS base predictions; same-date outcomes excluded; 2027 excluded; no market inputs",
      "comparison_seasons":[2019,2020,2021,2022,2023,2024,2025,2026],
      "games_per_model":int(eval_all.groupby("model").size().iloc[0]),
      "feature_count":len(feature_cols),"minimum_prior_oos_games_for_meta":MIN_META_GAMES,
      "base":"50/50 direct score and independent possessions x efficiency blend",
      "residual_models":{"ridge":"Ridge alpha=50","histgb":"120 iterations, 7 leaves, L2=10, min_samples_leaf=60"},
      "walkforward_summaries":summaries,"final_2026_holdout":holdout,
      "paired_date_cluster_bootstrap_5000":comparisons}
    METRICS.write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))

if __name__=="__main__": main()
