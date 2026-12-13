#!/usr/bin/env python3
"""Robust total-score objectives; walk-forward and research-only."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS
from run_matchup_intelligence import add_matchup_features, make_feature_cols

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PRED=ROOT/"nba_robust_loss_scale_predictions.csv"
METRICS=ROOT/"nba_robust_loss_scale_metrics.json"

OBJECTIVES={
 "histgb":{"rmse":{"model__loss":"squared_error"},"mae":{"model__loss":"absolute_error"}},
 "xgboost":{"rmse":{"model__objective":"reg:squarederror"},"pseudo_huber_centered":{"model__objective":"reg:pseudohubererror","model__base_score":220.0}},
 "catboost":{"rmse":{"model__loss_function":"RMSE"},"mae":{"model__loss_function":"MAE"},"huber_d15":{"model__loss_function":"Huber:delta=15.0"},"huber_d25":{"model__loss_function":"Huber:delta=25.0"},"huber_d40":{"model__loss_function":"Huber:delta=40.0"}},
}
def fit_model(learner,cols,x_train,y_train,x_pred,params=None):
 m=make_model(learner,cols,SEED)
 if params: m.set_params(**params)
 m.fit(x_train,y_train)
 pred=np.asarray(m.predict(x_pred),dtype=float).reshape(-1)
 if len(pred)!=len(x_pred):
  raise RuntimeError(f"Prediction length mismatch for {learner}: {len(pred)} != {len(x_pred)}")
 return pred

def metrics(part):
 e=np.abs(part.actual_total-part.pred_total)
 return {"games":int(len(part)),
  "home_mae":float(np.mean(np.abs(part.actual_home-part.pred_home))),
  "away_mae":float(np.mean(np.abs(part.actual_away-part.pred_away))),
  "total_mae":float(e.mean()),
  "total_within_4_pct":float(np.mean(e<=4)*100),
  "total_within_8_pct":float(np.mean(e<=8)*100),
  "total_within_12_pct":float(np.mean(e<=12)*100),
  "total_over_16_pct":float(np.mean(e>16)*100),
  "total_bias":float(np.mean(part.pred_total-part.actual_total)),
  "total_p90_abs_error":float(np.quantile(e,.90))}

def paired_band_boot(frame,candidate,baseline,reps=5000,seed=20261213):
 b=frame[frame.model==baseline].set_index(["game_date","game_id"])
 c=frame[frame.model==candidate].set_index(["game_date","game_id"])
 ix=b.index.intersection(c.index)
 if len(ix)!=len(b) or len(ix)!=len(c): raise RuntimeError("Unequal cohorts")
 eb=np.abs(b.loc[ix,"actual_total"].to_numpy()-b.loc[ix,"pred_total"].to_numpy())
 ec=np.abs(c.loc[ix,"actual_total"].to_numpy()-c.loc[ix,"pred_total"].to_numpy())
 d8=(ec<=8).astype(float)-(eb<=8).astype(float)
 d16=(ec>16).astype(float)-(eb>16).astype(float)
 dm=ec-eb
 dates=np.asarray([str(x[0]) for x in ix])
 unique=np.unique(dates); groups={dt:np.flatnonzero(dates==dt) for dt in unique}
 rng=np.random.default_rng(seed); boot=np.empty((reps,3))
 for k in range(reps):
  sampled=rng.choice(unique,size=len(unique),replace=True)
  ids=np.concatenate([groups[x] for x in sampled])
  boot[k]=[d8[ids].mean()*100,d16[ids].mean()*100,dm[ids].mean()]
 def ci(x): return [float(np.quantile(x,.025)),float(np.quantile(x,.975))]
 return {"candidate":candidate,"baseline":baseline,"games":len(ix),
  "within8_delta_percentage_points":float(d8.mean()*100),
  "within8_ci95":ci(boot[:,0]),
  "over16_delta_percentage_points":float(d16.mean()*100),
  "over16_ci95":ci(boot[:,1]),
  "mae_delta_points":float(dm.mean()),"mae_ci95":ci(boot[:,2])}

def main():
 df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
 required=set(LABELS+["season","game_id","game_date"])
 if required-set(df.columns): raise RuntimeError(f"Missing fields {sorted(required-set(df.columns))}")
 if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
 base_cols=make_feature_cols(df,False)
 df=add_matchup_features(df); aug_cols=make_feature_cols(df,True)
 for cols in (base_cols,aug_cols):
  bad=[c for c in cols if c.startswith("actual_") or any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
  if bad: raise RuntimeError(f"Forbidden/leaked columns: {bad}")
 df=df.replace([np.inf,-np.inf],np.nan)
 outputs=[]
 for season in range(2018,2027):
  train=df[df.season<season]; test=df[df.season==season]
  if len(train)<1500 or test.empty: continue
  xb,xtb=train[base_cols],test[base_cols]; xa,xta=train[aug_cols],test[aug_cols]
  ah=test.actual_home_points.to_numpy(float); aa=test.actual_away_points.to_numpy(float); at=test.actual_total_points.to_numpy(float)
  for learner in LEARNERS:
   dh=fit_model(learner,base_cols,xb,train.actual_home_points.to_numpy(float),xtb)
   da=fit_model(learner,base_cols,xb,train.actual_away_points.to_numpy(float),xtb)
   hp=fit_model(learner,aug_cols,xa,train.actual_home_possessions.to_numpy(float),xta)
   ap=fit_model(learner,aug_cols,xa,train.actual_away_possessions.to_numpy(float),xta)
   he=fit_model(learner,aug_cols,xa,(train.actual_home_points/train.actual_home_possessions).to_numpy(float),xta)
   ae=fit_model(learner,aug_cols,xa,(train.actual_away_points/train.actual_away_possessions).to_numpy(float),xta)
   side_h=.5*dh+.5*hp*he; side_a=.5*da+.5*ap*ae; side_total=side_h+side_a
   base_name=f"{learner}_side_sum_baseline"
   outputs.append(pd.DataFrame({"model":base_name,"learner":learner,"objective":"baseline",
    "season":int(season),"game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
    "actual_home":ah,"actual_away":aa,"actual_total":at,"pred_home":side_h,"pred_away":side_a,"pred_total":side_total}))
   for obj,params in OBJECTIVES[learner].items():
    pred_total=fit_model(learner,aug_cols,xa,train.actual_total_points.to_numpy(float),xta,params)
    adj=(pred_total-side_total)/2
    outputs.append(pd.DataFrame({"model":f"{learner}_{obj}_total_objective","learner":learner,"objective":obj,
     "season":int(season),"game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
     "actual_home":ah,"actual_away":aa,"actual_total":at,"pred_home":side_h+adj,"pred_away":side_a+adj,"pred_total":pred_total}))
 pred=pd.concat(outputs,ignore_index=True)
 eval_df=pred[pred.season.between(2019,2026)].copy()
 counts=eval_df.groupby(["season","game_id"]).model.nunique(); expected=eval_df.model.nunique()
 good=set(counts[counts==expected].index)
 eval_df=eval_df[[(int(s),str(g)) in good for s,g in zip(eval_df.season,eval_df.game_id)]]
 if eval_df.groupby("model").size().nunique()!=1: raise RuntimeError("Model cohorts differ")
 pred.to_csv(PRED,index=False)
 summaries={m:metrics(g) for m,g in eval_df.groupby("model")}
 hold=eval_df[eval_df.season==2026]
 hold_summaries={m:metrics(g) for m,g in hold.groupby("model")}
 comparisons=[]; hold_comparisons=[]
 for learner in LEARNERS:
  base=f"{learner}_side_sum_baseline"
  for candidate in sorted(x for x in eval_df.model.unique() if x.startswith(learner+"_") and x!=base):
   comparisons.append(paired_band_boot(eval_df,candidate,base))
   hold_comparisons.append(paired_band_boot(hold,candidate,base,seed=20261214))
 result={"protocol":"Expanding-window walk-forward, all games retained, same pregame feature sources and common cohort. Scale-controlled total-score objectives: RMSE, MAE, XGBoost pseudo-Huber with fixed target-scale base_score=220, CatBoost Huber delta=15/25/40.",
  "evaluation_games_per_model":int(eval_df.groupby("model").size().iloc[0]),
  "feature_count":len(aug_cols),"overall":summaries,"final_2026_holdout":hold_summaries,
  "paired_date_cluster_bootstrap_5000":comparisons,
  "holdout_paired_date_cluster_bootstrap_5000":hold_comparisons,
  "note":"Within8 and over16 are shares of all games, not betting success rates. Extreme predictions are intentionally not clipped. 2026 is reported separately as final temporal holdout. Research only; no production changes."}
 METRICS.write_text(json.dumps(result,indent=2))
 print(json.dumps({"status":"success","models":len(summaries),"games_per_model":result["evaluation_games_per_model"],"features":len(aug_cols)},indent=2))
if __name__=="__main__": main()
