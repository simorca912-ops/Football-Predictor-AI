#!/usr/bin/env python3
"""Walk-forward shrinkage selection for NBA residual corrections using prior OOF residual predictions."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
BASE_PRED = ROOT / "nba_direct_total_predictions.csv"
PRED_OUT = ROOT / "nba_residual_shrinkage_predictions.csv"
REPORT_OUT = ROOT / "nba_residual_shrinkage_metrics.json"
BOOT_REPS = 20000
BASELINES = ["catboost_sum_of_team_heads", "catboost_walkforward_total_blend"]
ALPHAS = np.round(np.arange(0, 1.0001, .05), 2)

def metrics(g, col):
    e = np.abs(g[col].to_numpy(float) - g.actual_total.to_numpy(float))
    return {
        "games": int(len(g)), "mae_points": float(e.mean()),
        "within_4_pct": float(np.mean(e <= 4) * 100),
        "within_8_pct": float(np.mean(e <= 8) * 100),
        "within_12_pct": float(np.mean(e <= 12) * 100),
        "over_16_pct": float(np.mean(e > 16) * 100),
        "signed_bias_points": float(np.mean(g[col].to_numpy(float) - g.actual_total.to_numpy(float)))
    }

def paired_boot(g, reps=BOOT_REPS, seed=SEED):
    d = (np.abs(g.pred_shrunk.to_numpy(float)-g.actual_total.to_numpy(float))
         - np.abs(g.pred_baseline.to_numpy(float)-g.actual_total.to_numpy(float)))
    dates = g.game_date.astype(str).to_numpy()
    unique = np.unique(dates)
    groups = {day: np.flatnonzero(dates == day) for day in unique}
    rng = np.random.default_rng(seed)
    boot = np.empty(reps)
    for i in range(reps):
        sampled = rng.choice(unique, size=len(unique), replace=True)
        ix = np.concatenate([groups[x] for x in sampled])
        boot[i] = d[ix].mean()
    return {
        "shrunk_minus_baseline_mae_points": float(d.mean()),
        "ci95_date_cluster": [float(np.quantile(boot,.025)),float(np.quantile(boot,.975))],
        "games": int(len(g)), "date_clusters": int(len(unique)),
        "interpretation": "Negative favors shrinkage; interval excluding zero required for reliable gain."
    }

def main():
    df = pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    base = pd.read_csv(BASE_PRED, dtype={"game_id":str})
    required = set(LABELS+["season","game_id","game_date"])
    if required-set(df.columns):
        raise RuntimeError(f"Missing source columns: {sorted(required-set(df.columns))}")
    if df.game_id.astype(str).duplicated().any():
        raise RuntimeError("Duplicate source game IDs")
    feature_cols = [c for c in df.columns if c not in set(LABELS+META+["season"]) and not c.startswith("actual_")]
    forbidden = [c for c in feature_cols if any(t in c.lower() for t in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden:
        raise RuntimeError(f"Forbidden market features: {forbidden}")
    features = df[["game_id","season","game_date"]+feature_cols].copy()
    features["game_id"] = features.game_id.astype(str)
    features["game_date"] = features.game_date.astype(str)
    outputs, logs = [], []
    for baseline_name in BASELINES:
        bp = base[base.model==baseline_name].copy()
        bp["game_id"] = bp.game_id.astype(str)
        bp["game_date"] = bp.game_date.astype(str)
        bp = bp.merge(features,on=["game_id","season","game_date"],how="left",validate="one_to_one")
        if bp[feature_cols].isna().all(axis=1).any():
            raise RuntimeError("Feature join failed")
        model_features = feature_cols+["pred_total","pred_home","pred_away"]
        oof_residual_history = []
        for season in sorted(int(x) for x in bp.season.unique() if 2019<=int(x)<=2026):
            train=bp[bp.season<season].copy()
            test=bp[bp.season==season].copy()
            if len(train)<1000 or test.empty:
                continue
            train=train.replace([np.inf,-np.inf],np.nan)
            test=test.replace([np.inf,-np.inf],np.nan)
            residual=train.actual_total.to_numpy(float)-train.pred_total.to_numpy(float)
            corrector=make_model("catboost",model_features,SEED+season)
            corrector.fit(train[model_features],residual)
            residual_hat=corrector.predict(test[model_features]).astype(float)
            # Choose shrinkage only from prior seasons' out-of-fold residual forecasts.
            if len(oof_residual_history)<300:
                alpha=0.0
            else:
                hist=pd.DataFrame(oof_residual_history)
                actual_err=hist.actual_residual.to_numpy(float)
                predicted_err=hist.predicted_residual.to_numpy(float)
                losses=[np.mean(np.abs(hist.baseline_total.to_numpy(float)+a*predicted_err-
                                      (hist.baseline_total.to_numpy(float)+actual_err))) for a in ALPHAS]
                alpha=float(ALPHAS[int(np.argmin(losses))])
            part=test[["game_id","game_date","season","actual_total","pred_total"]].copy()
            part["baseline"]=baseline_name
            part["pred_baseline"]=test.pred_total.to_numpy(float)
            part["predicted_residual"]=residual_hat
            part["shrinkage_alpha"]=alpha
            part["pred_shrunk"]=part.pred_baseline+alpha*residual_hat
            part["prior_oof_training_games"]=len(train)
            outputs.append(part)
            oof_residual_history.extend({
                "baseline_total":float(test.pred_total.iloc[i]),
                "actual_residual":float(test.actual_total.iloc[i]-test.pred_total.iloc[i]),
                "predicted_residual":float(residual_hat[i])
            } for i in range(len(test)))
            logs.append({"baseline":baseline_name,"test_season":season,
                "prior_oof_games_for_alpha":int(len(oof_residual_history)-len(test)),
                "selected_alpha":alpha,"test_games":int(len(test))})
    pred=pd.concat(outputs,ignore_index=True)
    pred.to_csv(PRED_OUT,index=False)
    ev=pred[pred.season.between(2019,2026)].copy()
    hold=pred[pred.season==2026].copy()
    report={
        "protocol":"Residual model is trained on prior-season base OOF predictions. Shrinkage alpha is selected only from prior-season OOF residual forecasts and frozen for the next season. Alpha=0 is the unmodified baseline.",
        "alpha_grid":ALPHAS.tolist(),"base_models":BASELINES,
        "evaluation_games_per_baseline":int(ev.groupby("baseline").size().min()),
        "independent_2026_holdout_games_per_baseline":int(hold.groupby("baseline").size().min()),
        "overall":{},"holdout_2026":{},"bootstrap_overall":{},"bootstrap_holdout_2026":{},
        "season_alpha_log":logs,
        "notes":["All games retained.","No odds, spreads, totals lines, moneyline or market-derived features.",
            "No current-season labels used to select alpha.","Research only; no production or football Poisson files changed."]}
    for name,g in ev.groupby("baseline"):
        report["overall"][name]={"baseline":metrics(g,"pred_baseline"),"shrunk":metrics(g,"pred_shrunk")}
        report["bootstrap_overall"][name]=paired_boot(g,seed=SEED+len(name))
    for name,g in hold.groupby("baseline"):
        report["holdout_2026"][name]={"baseline":metrics(g,"pred_baseline"),"shrunk":metrics(g,"pred_shrunk")}
        report["bootstrap_holdout_2026"][name]=paired_boot(g,seed=SEED+100+len(name))
    REPORT_OUT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps({"status":"success","overall":report["overall"],
        "holdout_2026":report["holdout_2026"],
        "bootstrap_overall":report["bootstrap_overall"],
        "bootstrap_holdout_2026":report["bootstrap_holdout_2026"],
        "season_alpha_log":logs},indent=2))

if __name__=="__main__": main()
