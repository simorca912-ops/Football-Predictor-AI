#!/usr/bin/env python3
"""NBA matchup-intelligence feature ablation; expanding-window, pregame-only."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED = ROOT / "nba_matchup_intelligence_predictions.csv"
METRICS = ROOT / "nba_matchup_intelligence_metrics.json"
FIRST, LAST = 2018, 2026
TARGETS = ("home", "away", "total")

def add_matchup_features(frame):
    x = frame.copy()
    def col(name):
        return pd.to_numeric(x[name], errors="coerce") if name in x else pd.Series(np.nan, index=x.index)
    # Offense against the specific opposing defense.
    for side, opp in (("home", "away"), ("away", "home")):
        x[f"{side}_score_allowed_gap_10"] = col(f"{side}_pts_avg_10") - col(f"{opp}_allowed_avg_10")
        x[f"{side}_score_allowed_gap_season"] = col(f"{side}_season_pts_avg") - col(f"{opp}_season_allowed_avg")
        x[f"{side}_ortg_drtg_gap"] = col(f"{side}_ortg_avg_10") - col(f"{opp}_drtg_avg_10")
        x[f"{side}_venue_score_allowed_gap"] = col(f"{side}_{'home' if side == 'home' else 'away'}_pts_avg_10") - col(f"{opp}_{'away' if side == 'home' else 'home'}_allowed_avg_10")
        x[f"{side}_recent_vs_season_form"] = col(f"{side}_pts_avg_5") - col(f"{side}_season_pts_avg")
        x[f"{side}_recent_defense_vs_season"] = col(f"{side}_allowed_avg_10") - col(f"{side}_season_allowed_avg")
        x[f"{side}_rest_load"] = col(f"{side}_rest_days") - 0.5 * col(f"{side}_games_last_4d") - 0.25 * col(f"{side}_games_last_7d")
        x[f"{side}_top_two_expected_points"] = col(f"{side}_top_scorer_pts_pg") + col(f"{side}_second_scorer_pts_pg")
        x[f"{side}_top_two_expected_minutes"] = col(f"{side}_top_scorer_expected_minutes") + col(f"{side}_second_scorer_expected_minutes")
        x[f"{side}_top_two_usage"] = col(f"{side}_top_scorer_usage") + col(f"{side}_second_scorer_usage")
        x[f"{side}_injury_load"] = col(f"{side}_top_two_injury_report_count")
    x["matchup_attack_defense_home"] = x["home_ortg_drtg_gap"]
    x["matchup_attack_defense_away"] = x["away_ortg_drtg_gap"]
    x["matchup_score_gap_diff"] = x["home_score_allowed_gap_10"] - x["away_score_allowed_gap_10"]
    x["matchup_venue_gap_diff"] = x["home_venue_score_allowed_gap"] - x["away_venue_score_allowed_gap"]
    x["expected_shared_pace_10"] = (col("home_pace_avg_10") + col("away_pace_avg_10")) / 2
    x["expected_shared_pace_season"] = (col("home_season_pace_avg") + col("away_season_pace_avg")) / 2
    x["pace_gap_10"] = col("home_pace_avg_10") - col("away_pace_avg_10")
    x["rest_gap"] = col("home_rest_days") - col("away_rest_days")
    x["schedule_load_gap"] = x["home_rest_load"] - x["away_rest_load"]
    x["top_scorer_points_gap"] = col("home_top_scorer_pts_pg") - col("away_top_scorer_pts_pg")
    x["top_two_usage_gap"] = x["home_top_two_usage"] - x["away_top_two_usage"]
    x["injury_load_gap"] = x["home_injury_load"] - x["away_injury_load"]
    x["top_two_minutes_gap"] = x["home_top_two_expected_minutes"] - x["away_top_two_expected_minutes"]
    x["neutral_site_numeric"] = col("neutral_site").astype(float)
    return x

def make_feature_cols(df, augmented):
    excluded = set(LABELS + META + ["season"])
    cols = [c for c in df.columns if c not in excluded and not c.startswith("actual_")]
    if not augmented:
        return cols
    # Explicit engineered matchup columns only; no labels/meta.
    engineered = [c for c in df.columns if c not in cols and c not in excluded
                  and not c.startswith("actual_")]
    return cols + engineered

def paired_boot(frame, left, right, target, reps=5000):
    a = frame[frame.model == left].set_index(["game_date", "game_id"])
    b = frame[frame.model == right].set_index(["game_date", "game_id"])
    ix = a.index.intersection(b.index)
    if len(ix) != len(a) or len(ix) != len(b):
        raise RuntimeError("Paired cohorts differ")
    actual = a.loc[ix][f"actual_{target}"].to_numpy(float)
    d = np.abs(actual-a.loc[ix][f"pred_{target}"].to_numpy(float)) - np.abs(actual-b.loc[ix][f"pred_{target}"].to_numpy(float))
    dates = np.asarray([str(z[0]) for z in ix]); unique = np.unique(dates)
    sums = np.array([d[dates == day].sum() for day in unique])
    counts = np.array([(dates == day).sum() for day in unique])
    rng = np.random.default_rng(SEED + len(left) + len(target))
    boot = np.empty(reps)
    for k in range(reps):
        j = rng.integers(0, len(unique), len(unique))
        boot[k] = sums[j].sum()/counts[j].sum()
    centered = boot - d.mean()
    p = min(1.0, 2.0*(1+min(np.sum(centered <= -abs(d.mean())), np.sum(centered >= abs(d.mean()))))/(reps+1))
    return {"candidate": left, "baseline": right, "target": target,
            "candidate_minus_baseline_mae": float(d.mean()),
            "ci95_low": float(np.quantile(boot,.025)), "ci95_high": float(np.quantile(boot,.975)),
            "p_raw_two_sided": float(p)}

def holm(values):
    p=np.asarray(values,float); order=np.argsort(p); out=np.empty(len(p)); run=0.
    for rank,i in enumerate(order):
        run=max(run,(len(p)-rank)*p[i]); out[i]=min(1.,run)
    return out.tolist()

def summary(frame):
    result={}
    for model,g in frame.groupby("model"):
        e=g.pred_total.to_numpy(float)-g.actual_total.to_numpy(float); ae=np.abs(e)
        n=len(g)
        result[model]={"games":n,"home_mae":float(np.mean(np.abs(g.pred_home-g.actual_home))),
          "away_mae":float(np.mean(np.abs(g.pred_away-g.actual_away))),
          "total_mae":float(ae.mean()),"total_bias":float(e.mean()),
          "total_over_pct":float(np.mean(e>0)*100),"total_under_pct":float(np.mean(e<0)*100),
          "total_error_buckets_pct":{
            "0_to_4":float(np.mean(ae<=4)*100),
            "over_4_to_8":float(np.mean((ae>4)&(ae<=8))*100),
            "over_8_to_12":float(np.mean((ae>8)&(ae<=12))*100),
            "over_12_to_16":float(np.mean((ae>12)&(ae<=16))*100),
            "over_16":float(np.mean(ae>16)*100)},
          "total_within_8_pct":float(np.mean(ae<=8)*100),
          "total_within_12_pct":float(np.mean(ae<=12)*100),
          "total_p90_abs_error":float(np.quantile(ae,.9))}
    return result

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
    outputs=[]
    for season in range(FIRST,LAST+1):
        train=df[df.season<season]; test=df[df.season==season]
        if len(train)<1500 or test.empty: continue
        Xtr_base,Xte_base=train[base_cols],test[base_cols]
        Xtr_aug,Xte_aug=train[aug_cols],test[aug_cols]
        actual_h=test.actual_home_points.to_numpy(float); actual_a=test.actual_away_points.to_numpy(float)
        actual_t=test.actual_total_points.to_numpy(float)
        # Transparent hand-built opponent-adjusted baseline, no fitted current-season labels.
        def num(part,c): return pd.to_numeric(part[c],errors="coerce").to_numpy(float)
        def fallback(a,b): return np.where(np.isfinite(a),a,b)
        home_attack=fallback(num(test,"home_pts_avg_10"),num(test,"home_season_pts_avg"))
        away_attack=fallback(num(test,"away_pts_avg_10"),num(test,"away_season_pts_avg"))
        home_allowed=fallback(num(test,"home_allowed_avg_10"),num(test,"home_season_allowed_avg"))
        away_allowed=fallback(num(test,"away_allowed_avg_10"),num(test,"away_season_allowed_avg"))
        formula_h=.5*home_attack+.5*away_allowed
        formula_a=.5*away_attack+.5*home_allowed
        outputs.append(pd.DataFrame({"model":"simple_attack_defense_mean","learner":"formula","season":int(season),
          "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
          "actual_home":actual_h,"actual_away":actual_a,"actual_total":actual_t,
          "pred_home":formula_h,"pred_away":formula_a,"pred_total":formula_h+formula_a}))
        for learner in LEARNERS:
            # Existing feature-set direct model is the matched comparator.
            direct_base={}
            for side,label in (("home","actual_home_points"),("away","actual_away_points")):
                m=make_model(learner,base_cols,SEED); m.fit(Xtr_base,train[label].to_numpy(float))
                direct_base[side]=m.predict(Xte_base)
            # Matchup-enriched direct model.
            direct_aug={}
            for side,label in (("home","actual_home_points"),("away","actual_away_points")):
                m=make_model(learner,aug_cols,SEED); m.fit(Xtr_aug,train[label].to_numpy(float))
                direct_aug[side]=m.predict(Xte_aug)
            # Independent pace × efficiency with the engineered matchup features.
            hp=make_model(learner,aug_cols,SEED); ap=make_model(learner,aug_cols,SEED)
            he=make_model(learner,aug_cols,SEED); ae=make_model(learner,aug_cols,SEED)
            hp.fit(Xtr_aug,train.actual_home_possessions.to_numpy(float))
            ap.fit(Xtr_aug,train.actual_away_possessions.to_numpy(float))
            he.fit(Xtr_aug,(train.actual_home_points/train.actual_home_possessions).to_numpy(float))
            ae.fit(Xtr_aug,(train.actual_away_points/train.actual_away_possessions).to_numpy(float))
            decomp={"home":hp.predict(Xte_aug)*he.predict(Xte_aug),
                    "away":ap.predict(Xte_aug)*ae.predict(Xte_aug)}
            variants={
              f"{learner}_full_direct":direct_base,
              f"{learner}_matchup_direct":direct_aug,
              f"{learner}_matchup_pace_efficiency":decomp,
              f"{learner}_matchup_static_blend":{s:.5*direct_aug[s]+.5*decomp[s] for s in ("home","away")}
            }
            for name,pair in variants.items():
                outputs.append(pd.DataFrame({"model":name,"learner":learner,"season":int(season),
                  "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
                  "actual_home":actual_h,"actual_away":actual_a,"actual_total":actual_t,
                  "pred_home":pair["home"],"pred_away":pair["away"],"pred_total":pair["home"]+pair["away"]}))
    pred=pd.concat(outputs,ignore_index=True)
    # Keep only the common complete cohort for every model and season.
    nmodels=pred.model.nunique()
    counts=pred.groupby(["season","game_id"]).model.nunique()
    valid=set(counts[counts==nmodels].index)
    pred=pred[[(int(s),str(g)) in valid for s,g in zip(pred.season,pred.game_id)]].copy()
    if pred.groupby("model").size().nunique()!=1: raise RuntimeError("Unequal model cohorts")
    pred.to_csv(PRED,index=False)
    eval_all=pred[pred.season.between(2019,2026)]
    hold=pred[pred.season==2026]
    comparisons=[]
    for learner in LEARNERS:
        for candidate in (f"{learner}_matchup_direct",f"{learner}_matchup_static_blend"):
            for target in TARGETS:
                comparisons.append(paired_boot(eval_all,candidate,f"{learner}_full_direct",target))
    for target in TARGETS:
        ix=[i for i,c in enumerate(comparisons) if c["target"]==target]
        adj=holm([comparisons[i]["p_raw_two_sided"] for i in ix])
        for i,p in zip(ix,adj): comparisons[i]["p_holm_within_target"]=p
    holdout=[]
    for learner in LEARNERS:
        for candidate in (f"{learner}_matchup_direct",f"{learner}_matchup_static_blend"):
            for target in TARGETS:
                holdout.append(paired_boot(hold,candidate,f"{learner}_full_direct",target))
    for target in TARGETS:
        ix=[i for i,c in enumerate(holdout) if c["target"]==target]
        adj=holm([holdout[i]["p_raw_two_sided"] for i in ix])
        for i,p in zip(ix,adj): holdout[i]["p_holm_within_target"]=p
    result={"protocol":"Expanding-window walk-forward; all engineered matchup variables derived from strictly pregame features; same-date outcomes excluded; no odds/market fields; common cohorts.",
      "comparison_seasons":[2019,2020,2021,2022,2023,2024,2025,2026],
      "games_per_model":int(eval_all.groupby("model").size().iloc[0]),
      "base_feature_count":len(base_cols),"matchup_feature_count":len(aug_cols),
      "models":summary(eval_all),"final_2026_holdout":summary(hold),
      "paired_date_cluster_bootstrap_5000":comparisons,"holdout_paired_date_cluster_bootstrap_5000":holdout,
      "note":"Percentages in total_error_buckets_pct are error-band shares, not accuracy. Simple attack-defense mean is a transparent baseline."}
    METRICS.write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2))

if __name__=="__main__": main()
