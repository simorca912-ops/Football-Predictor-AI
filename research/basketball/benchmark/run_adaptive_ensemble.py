#!/usr/bin/env python3
"""Leakage-safe NBA comparison: HistGB, XGBoost, CatBoost; direct vs pace-efficiency; static vs adaptive blend."""
from __future__ import annotations
import hashlib, json, os
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED = ROOT / "nba_adaptive_ensemble_predictions.csv"
METRICS = ROOT / "nba_adaptive_ensemble_metrics.json"
INFERENCE = ROOT / "nba_adaptive_ensemble_inference.json"
SEED = 20261212
FIRST_TEST_SEASON, LAST_TEST_SEASON = 2018, 2027
LABELS = ["actual_home_points", "actual_away_points", "actual_total_points",
          "actual_home_possessions", "actual_away_possessions",
          "actual_home_pace", "actual_away_pace"]
META = ["game_id","game_date","start_time","feature_cutoff_utc",
        "home_top_scorer_id","home_second_scorer_id","away_top_scorer_id","away_second_scorer_id",
        "home_team_history_latest_game_date","away_team_history_latest_game_date",
        "home_latest_player_history_date","away_latest_player_history_date",
        "home_top_scorer_injury_report_time","home_second_scorer_injury_report_time",
        "away_top_scorer_injury_report_time","away_second_scorer_injury_report_time"]
CAT_HINTS = {"home_team_id","away_team_id","game_type",
 "home_top_scorer_injury_status","home_second_scorer_injury_status",
 "away_top_scorer_injury_status","away_second_scorer_injury_status"}
LEARNERS = ["histgb","xgboost","catboost"]
TARGETS = ["home","away","total"]

def make_preprocessor(cols):
    cats=[c for c in cols if c in CAT_HINTS]
    nums=[c for c in cols if c not in cats]
    numeric=Pipeline([("impute",SimpleImputer(strategy="median",add_indicator=True))])
    categorical=Pipeline([("impute",SimpleImputer(strategy="constant",fill_value="__MISSING__")),
                          ("onehot",OneHotEncoder(handle_unknown="ignore",sparse_output=False))])
    return ColumnTransformer([("num",numeric,nums),("cat",categorical,cats)],
                             remainder="drop",sparse_threshold=0.0)

def make_model(name, cols, seed):
    prep=make_preprocessor(cols)
    if name=="histgb":
        est=HistGradientBoostingRegressor(max_iter=350,learning_rate=0.04,
            max_leaf_nodes=15,l2_regularization=4.0,min_samples_leaf=35,random_state=seed)
    elif name=="xgboost":
        from xgboost import XGBRegressor
        est=XGBRegressor(n_estimators=350,max_depth=4,learning_rate=0.04,
            subsample=0.85,colsample_bytree=0.85,min_child_weight=8,
            reg_lambda=5.0,objective="reg:squarederror",random_state=seed,
            n_jobs=2,tree_method="hist")
    elif name=="catboost":
        from catboost import CatBoostRegressor
        est=CatBoostRegressor(iterations=350,depth=5,learning_rate=0.04,
            l2_leaf_reg=5.0,loss_function="RMSE",random_seed=seed,
            verbose=False,thread_count=2,allow_writing_files=False)
    else: raise ValueError(name)
    return Pipeline([("prep",prep),("model",est)])

def best_direct_weight(history, actual_col, direct_col, decomp_col):
    if len(history)<300: return 0.5
    a=np.asarray([r[actual_col] for r in history],float)
    d=np.asarray([r[direct_col] for r in history],float)
    p=np.asarray([r[decomp_col] for r in history],float)
    weights=np.linspace(0,1,101)
    loss=[np.mean(np.abs(a-(w*d+(1-w)*p))) for w in weights]
    return float(weights[int(np.argmin(loss))])

def holm(pvals):
    p=np.asarray(pvals,float); n=len(p); order=np.argsort(p); adj=np.empty(n); running=0.0
    for rank,idx in enumerate(order):
        running=max(running,(n-rank)*p[idx]); adj[idx]=min(1.0,running)
    return adj.tolist()

def cluster_inference(frame):
    models=sorted(frame.model.unique())
    rng=np.random.default_rng(SEED)
    comparisons=[]
    for target in TARGETS:
        actual=f"actual_{target}_points"; pred=f"pred_{target}_points"
        for i,left in enumerate(models):
            for right in models[i+1:]:
                l=frame[frame.model==left].set_index(["game_date","game_id"])
                r=frame[frame.model==right].set_index(["game_date","game_id"])
                ix=l.index.intersection(r.index)
                if len(ix)!=len(l) or len(ix)!=len(r): raise RuntimeError("Model cohort mismatch")
                eleft=np.abs(l.loc[ix,actual].to_numpy()-l.loc[ix,pred].to_numpy())
                eright=np.abs(r.loc[ix,actual].to_numpy()-r.loc[ix,pred].to_numpy())
                diff=eleft-eright
                bydate=pd.DataFrame({"d":diff,"date":[str(x[0]) for x in ix]}).groupby("date").d.sum()
                counts=pd.DataFrame({"date":[str(x[0]) for x in ix]}).groupby("date").size()
                dvals=bydate.to_numpy(); cvals=counts.to_numpy()
                boot=np.empty(5000)
                for b in range(5000):
                    sample=rng.integers(0,len(dvals),len(dvals))
                    boot[b]=dvals[sample].sum()/cvals[sample].sum()
                point=float(diff.mean())
                p=float((1+min(np.sum(boot<=0),np.sum(boot>=0)))/(5001))
                comparisons.append({"target":target,"left":left,"right":right,
                    "left_minus_right_mae":point,
                    "ci95_low":float(np.quantile(boot,.025)),
                    "ci95_high":float(np.quantile(boot,.975)),"p_raw":p})
    for target in TARGETS:
        ix=[i for i,x in enumerate(comparisons) if x["target"]==target]
        adjusted=holm([comparisons[i]["p_raw"] for i in ix])
        for i,p in zip(ix,adjusted): comparisons[i]["p_holm_within_target"]=p
    return {"method":"paired date-cluster bootstrap, 5000 resamples; Holm correction across all model pairs within each target",
            "unique_game_dates":int(frame.game_date.astype(str).nunique()),"comparisons":comparisons}

def main():
    if not DATA.exists(): raise FileNotFoundError(DATA)
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    required=set(LABELS+["season","game_id","game_date"])
    missing=sorted(required-set(df.columns))
    if missing: raise RuntimeError(f"Missing required fields: {missing}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs in dataset")
    if ((df.actual_home_possessions<=0)|(df.actual_away_possessions<=0)).any():
        raise RuntimeError("Non-positive possessions")
    feature_cols=[c for c in df.columns if c not in set(LABELS+META+["season"])]
    if not feature_cols: raise RuntimeError("No pregame feature columns")
    outcome_columns = [c for c in df.columns if c.startswith("actual_")]
    leaked_outcomes = sorted(set(feature_cols).intersection(outcome_columns))
    if leaked_outcomes:
        raise RuntimeError(f"Outcome leakage in model features: {leaked_outcomes}")
    forbidden=[c for c in feature_cols if any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market features detected: {forbidden}")
    df=df.replace([np.inf,-np.inf],np.nan)
    history={learner:[] for learner in LEARNERS}
    rows=[]; season_notes=[]
    for season in range(FIRST_TEST_SEASON,LAST_TEST_SEASON+1):
        train=df[df.season<season]; test=df[df.season==season]
        if len(train)<1500 or test.empty: continue
        Xtr=train[feature_cols]; Xte=test[feature_cols]
        actual_targets={"home":test.actual_home_points.to_numpy(float),
                        "away":test.actual_away_points.to_numpy(float)}
        season_note={"season":int(season),"games":int(len(test)),"learners":{}}
        for learner in LEARNERS:
            direct={}
            for side,label in (("home","actual_home_points"),("away","actual_away_points")):
                m=make_model(learner,feature_cols,SEED)
                m.fit(Xtr,train[label].to_numpy(float)); direct[side]=m.predict(Xte)
            pace_target=(train.actual_home_possessions.to_numpy(float)+train.actual_away_possessions.to_numpy(float))/2
            home_eff=train.actual_home_points.to_numpy(float)/train.actual_home_possessions.to_numpy(float)
            away_eff=train.actual_away_points.to_numpy(float)/train.actual_away_possessions.to_numpy(float)
            pace_m=make_model(learner,feature_cols,SEED)
            home_m=make_model(learner,feature_cols,SEED)
            away_m=make_model(learner,feature_cols,SEED)
            pace_m.fit(Xtr,pace_target); home_m.fit(Xtr,home_eff); away_m.fit(Xtr,away_eff)
            pace_hat=pace_m.predict(Xte)
            decomp={"home":pace_hat*home_m.predict(Xte),"away":pace_hat*away_m.predict(Xte)}
            hist=history[learner]; weights={}
            for side in ("home","away"):
                weights[side]=best_direct_weight(hist,f"actual_{side}_points",
                    f"direct_{side}",f"decomp_{side}")
            predictions={
                f"{learner}_direct":direct,
                f"{learner}_pace_efficiency":decomp,
                f"{learner}_static_blend":{s:.5*direct[s]+.5*decomp[s] for s in ("home","away")},
                f"{learner}_adaptive_blend":{s:weights[s]*direct[s]+(1-weights[s])*decomp[s] for s in ("home","away")}
            }
            for model_id,pair in predictions.items():
                part=pd.DataFrame({"model":model_id,"learner":learner,"season":int(season),
                    "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
                    "actual_home_points":actual_targets["home"],"actual_away_points":actual_targets["away"],
                    "actual_total_points":test.actual_total_points.to_numpy(float),
                    "pred_home_points":pair["home"],"pred_away_points":pair["away"],
                    "pred_total_points":pair["home"]+pair["away"]})
                rows.extend(part.to_dict("records"))
            for j in range(len(test)):
                hist.append({"actual_home_points":float(actual_targets["home"][j]),
                    "actual_away_points":float(actual_targets["away"][j]),
                    "direct_home":float(direct["home"][j]),"decomp_home":float(decomp["home"][j]),
                    "direct_away":float(direct["away"][j]),"decomp_away":float(decomp["away"][j])})
            season_note["learners"][learner]={"prior_oos_games":len(hist)-len(test),
                "adaptive_direct_weight_home":weights["home"],
                "adaptive_direct_weight_away":weights["away"]}
        season_notes.append(season_note)
    pred=pd.DataFrame(rows)
    if pred.empty: raise RuntimeError("No OOS predictions generated")
    counts=pred.groupby(["season","game_id"]).model.nunique()
    expected=int(pred.model.nunique()); good=set(counts[counts==expected].index)
    pred=pred[[(int(s),str(g)) in good for s,g in zip(pred.season,pred.game_id)]].copy()
    if pred.groupby("model").size().nunique()!=1: raise RuntimeError("Unequal common model cohorts")
    pred.to_csv(PRED,index=False)
    complete=pred[pred.season.between(2018,2026)].copy()
    summaries={}
    for model,part in complete.groupby("model"):
        summaries[model]={"games":int(len(part)),
            "home_mae":float(np.mean(np.abs(part.actual_home_points-part.pred_home_points))),
            "away_mae":float(np.mean(np.abs(part.actual_away_points-part.pred_away_points))),
            "total_mae":float(np.mean(np.abs(part.actual_total_points-part.pred_total_points)))}
    season_metrics={}
    for (model,season),part in complete.groupby(["model","season"]):
        season_metrics.setdefault(model,{})[str(int(season))]={
            "home_mae":float(np.mean(np.abs(part.actual_home_points-part.pred_home_points))),
            "away_mae":float(np.mean(np.abs(part.actual_away_points-part.pred_away_points))),
            "total_mae":float(np.mean(np.abs(part.actual_total_points-part.pred_total_points)))}
    meta={"generated_at":datetime.now(timezone.utc).isoformat(),
        "status":"research_only_walkforward_learner_architecture_adaptive_blend",
        "dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),
        "code_commit":os.environ.get("GITHUB_SHA","local"),"data_rows":int(len(df)),
        "feature_count":len(feature_cols),"excluded_outcome_columns":sorted(outcome_columns),
        "models":summaries,"season_metrics":season_metrics,
        "common_games_per_model":int(complete.groupby("model").size().min()),
        "complete_season_period":"2018-2026","partial_season_2027_separate":True,
        "training_budget":"350 boosting iterations/trees per fitted component; same feature matrix, folds, targets and 3 learner families. Family-specific regularization/depth retained.",
        "adaptive_blend_policy":"For each learner, choose direct-vs-pace-efficiency weight on 0.01 grid by MAE from prior seasons' out-of-sample predictions only; 50/50 until at least 300 prior OOS games.",
        "market_or_odds_features_used":False,
        "pace_efficiency_definition":"predict mean possessions and each side's points per possession independently; multiply to produce side scores.",
        "season_blend_notes":season_notes,
        "limitations":["Different learner families have different inductive biases; equal iteration count is not identical effective capacity.",
            "Player role and injury inputs remain dependent on historical source coverage.",
            "This is a research-only experiment; no production app or football Poisson files are changed."]}
    METRICS.write_text(json.dumps(meta,indent=2),encoding="utf-8")
    inference=cluster_inference(complete)
    INFERENCE.write_text(json.dumps(inference,indent=2),encoding="utf-8")
    print(json.dumps({"status":meta["status"],"models":len(summaries),
        "common_games_per_model":meta["common_games_per_model"],
        "feature_count":len(feature_cols),"outputs":[str(PRED),str(METRICS),str(INFERENCE)]},indent=2))

if __name__=="__main__": main()
