#!/usr/bin/env python3
"""Paired walk-forward ablation: existing NBA model features vs standings/opponent-tier additions."""
from __future__ import annotations

import hashlib
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

from run_pace_efficiency_ablation import make_pipe, feature_types

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_strength_v2.parquet"
PRED = ROOT / "nba_strength_matchup_predictions.csv"
REPORT = ROOT / "nba_strength_matchup_metrics.json"
SEED = 20261213
BOOTSTRAP_REPS = 5000
FIRST_TEST_SEASON, LAST_TEST_SEASON = 2018, 2027
LABELS = ["actual_home_points", "actual_away_points", "actual_total_points",
          "actual_home_pace", "actual_away_pace",
          "actual_home_possessions", "actual_away_possessions"]
META = ["game_id", "game_date", "start_time", "feature_cutoff_utc",
        "home_top_scorer_id", "home_second_scorer_id", "away_top_scorer_id",
        "away_second_scorer_id", "home_team_history_latest_game_date",
        "away_team_history_latest_game_date", "home_latest_player_history_date",
        "away_latest_player_history_date", "home_top_scorer_injury_report_time",
        "home_second_scorer_injury_report_time", "away_top_scorer_injury_report_time",
        "away_second_scorer_injury_report_time"]
STRENGTH_TOKENS = ("league_rank_pregame", "pregame_win_pct",
    "pregame_point_diff_avg", "pregame_net_rating_10",
    "league_strength_percentile", "points_vs_strong", "allowed_vs_strong",
    "points_vs_weak", "allowed_vs_weak", "prior_games_vs_strong",
    "prior_games_vs_weak")


def summarize(frame: pd.DataFrame) -> dict:
    result = {}
    for model, part in frame.groupby("model"):
        home_err = np.abs(part.actual_home_points-part.pred_home_points)
        away_err = np.abs(part.actual_away_points-part.pred_away_points)
        total_err = np.abs(part.actual_total_points-part.pred_total_points)
        result[model] = {
            "games": int(len(part)),
            "team_mae": float(np.mean(np.r_[home_err.to_numpy(), away_err.to_numpy()])),
            "home_mae": float(home_err.mean()),
            "away_mae": float(away_err.mean()),
            "total_mae": float(total_err.mean()),
            "team_within_10_pct": float(np.mean(np.r_[home_err.to_numpy()<=10, away_err.to_numpy()<=10])*100),
            "both_teams_within_10_pct": float(((home_err<=10)&(away_err<=10)).mean()*100),
            "total_within_10_pct": float((total_err<=10).mean()*100),
            "both_teams_within_15_pct": float(((home_err<=15)&(away_err<=15)).mean()*100)
        }
    return result


def paired_bootstrap(frame: pd.DataFrame) -> dict:
    wide = frame.pivot(index=["game_date","game_id"], columns="model",
        values=["actual_home_points","actual_away_points","actual_total_points",
                "pred_home_points","pred_away_points","pred_total_points"])
    base, enhanced = "baseline_existing_features", "strength_matchup_features"
    he0 = np.abs(wide[("actual_home_points",base)]-wide[("pred_home_points",base)]).to_numpy()
    ae0 = np.abs(wide[("actual_away_points",base)]-wide[("pred_away_points",base)]).to_numpy()
    he1 = np.abs(wide[("actual_home_points",enhanced)]-wide[("pred_home_points",enhanced)]).to_numpy()
    ae1 = np.abs(wide[("actual_away_points",enhanced)]-wide[("pred_away_points",enhanced)]).to_numpy()
    te0 = np.abs(wide[("actual_total_points",base)]-wide[("pred_total_points",base)]).to_numpy()
    te1 = np.abs(wide[("actual_total_points",enhanced)]-wide[("pred_total_points",enhanced)]).to_numpy()
    both0 = ((he0<=10)&(ae0<=10)).astype(float)
    both1 = ((he1<=10)&(ae1<=10)).astype(float)
    total0 = (te0<=10).astype(float)
    total1 = (te1<=10).astype(float)
    dates = np.asarray(wide.index.get_level_values("game_date").astype(str))
    unique = np.unique(dates)
    groups = [np.flatnonzero(dates==d) for d in unique]
    rng = np.random.default_rng(SEED)
    draws = np.empty((BOOTSTRAP_REPS,4),float)
    for b in range(BOOTSTRAP_REPS):
        chosen = rng.integers(0,len(groups),len(groups))
        ix = np.concatenate([groups[i] for i in chosen])
        draws[b] = [np.mean(both1[ix]-both0[ix])*100,
                    np.mean(total1[ix]-total0[ix])*100,
                    np.mean((np.r_[he1[ix],ae1[ix]]-np.r_[he0[ix],ae0[ix]])),
                    np.mean(te1[ix]-te0[ix])]
    point = [np.mean(both1-both0)*100, np.mean(total1-total0)*100,
             np.mean(np.r_[he1,ae1]-np.r_[he0,ae0]), np.mean(te1-te0)]
    names = ["both_teams_within_10_percentage_points",
             "total_within_10_percentage_points",
             "team_mae_points_change", "total_mae_points_change"]
    return {"method":"paired game-date cluster bootstrap", "replicates":BOOTSTRAP_REPS,
        "unique_game_dates":int(len(unique)),
        "positive_change_is_better_for_first_two_metrics":True,
        "comparisons":{n:{"enhanced_minus_baseline":float(v),
            "ci95":[float(np.quantile(draws[:,i],.025)),float(np.quantile(draws[:,i],.975))]}
            for i,(n,v) in enumerate(zip(names,point))}}


def main() -> None:
    if not DATA.exists():
        raise FileNotFoundError(DATA)
    df = pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    missing = sorted(set(LABELS+["season","game_id","game_date"])-set(df.columns))
    if missing:
        raise RuntimeError(f"Missing required columns: {missing}")
    if df.game_id.astype(str).duplicated().any():
        raise RuntimeError("Duplicate game IDs")
    all_features = [c for c in df.columns if c not in set(LABELS+META+["season"])]
    strength_features = [c for c in all_features if any(t in c for t in STRENGTH_TOKENS)]
    if not strength_features:
        raise RuntimeError("No standings/opponent-strength features found")
    baseline_features = [c for c in all_features if c not in strength_features]
    feature_sets = {"baseline_existing_features":baseline_features,
                    "strength_matchup_features":all_features}
    df = df.replace([np.inf,-np.inf],np.nan)
    rows=[]
    for season in range(FIRST_TEST_SEASON,LAST_TEST_SEASON+1):
        train,test=df[df.season<season],df[df.season==season]
        if len(train)<1500 or test.empty:
            continue
        for model_name,cols in feature_sets.items():
            num,cat=feature_types(cols)
            xtr,xte=train[cols],test[cols]
            direct={}
            for target,side in (("actual_home_points","home"),("actual_away_points","away")):
                m=make_pipe(num,cat,SEED)
                m.fit(xtr,train[target])
                direct[side]=m.predict(xte)
            train_pos=(train.actual_home_possessions.to_numpy(float)+train.actual_away_possessions.to_numpy(float))/2
            home_eff=train.actual_home_points.to_numpy(float)/train.actual_home_possessions.to_numpy(float)
            away_eff=train.actual_away_points.to_numpy(float)/train.actual_away_possessions.to_numpy(float)
            pace=make_pipe(num,cat,SEED); he=make_pipe(num,cat,SEED); ae=make_pipe(num,cat,SEED)
            pace.fit(xtr,train_pos); he.fit(xtr,home_eff); ae.fit(xtr,away_eff)
            pace_hat=pace.predict(xte)
            decomposed={"home":pace_hat*he.predict(xte),"away":pace_hat*ae.predict(xte)}
            predictions=direct if False else {"direct":direct,"decomposed":decomposed}
            for arch,pair in predictions.items():
                rows.append(pd.DataFrame({
                    "model":model_name if arch=="direct" else model_name+"_decomposed",
                    "season":int(season),"game_id":test.game_id.astype(str).to_numpy(),
                    "game_date":test.game_date.astype(str).to_numpy(),
                    "actual_home_points":test.actual_home_points.to_numpy(float),
                    "actual_away_points":test.actual_away_points.to_numpy(float),
                    "actual_total_points":test.actual_total_points.to_numpy(float),
                    "pred_home_points":pair["home"],"pred_away_points":pair["away"],
                    "pred_total_points":pair["home"]+pair["away"]}))
    pred=pd.concat(rows,ignore_index=True)
    # Primary paired comparison is the direct architecture; decomposed outputs are diagnostics.
    counts=pred.groupby(["season","game_id"]).model.nunique()
    expected=int(pred.model.nunique())
    common=set(counts[counts==expected].index)
    pred=pred[[(int(s),str(g)) in common for s,g in zip(pred.season,pred.game_id)]].copy()
    pred.to_csv(PRED,index=False)
    complete=pred[pred.season.between(2018,2026)].copy()
    direct=complete[~complete.model.str.endswith("_decomposed")].copy()
    if direct.model.nunique()!=2:
        raise RuntimeError("Expected two direct models on an identical OOS cohort")
    report={"generated_at":datetime.now(timezone.utc).isoformat(),
        "status":"research_only_paired_walkforward_strength_feature_ablation",
        "code_commit":os.environ.get("GITHUB_SHA","local"),
        "dataset_sha256":hashlib.sha256(DATA.read_bytes()).hexdigest(),
        "period":"2018-2026 complete seasons; 2027 partial reported separately",
        "games_per_direct_model":int(direct.groupby("model").size().iloc[0]),
        "feature_count_baseline":len(baseline_features),
        "feature_count_enhanced":len(all_features),
        "new_strength_feature_count":len(strength_features),
        "new_strength_features":strength_features,
        "direct_model_metrics":summarize(direct),
        "direct_paired_inference":paired_bootstrap(direct),
        "decomposed_model_metrics":summarize(complete[complete.model.str.endswith("_decomposed")]),
        "market_or_odds_features_used":False,
        "leakage_policy":"Chronological season walk-forward; all standings and opponent tiers are computed strictly before target game date; no same-date outcomes.",
        "activation":"No automatic activation; research only."}
    partial=pred[pred.season==2027]
    report["partial_2027_games_per_model"]={m:int(len(g)) for m,g in partial.groupby("model")}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))


if __name__=="__main__":
    main()
