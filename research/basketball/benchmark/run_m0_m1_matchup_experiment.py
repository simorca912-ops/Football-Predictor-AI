#!/usr/bin/env python3
"""M0 baseline vs M1 matchup-interaction features; strictly pregame walk-forward."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.compose import ColumnTransformer
from sklearn.preprocessing import OneHotEncoder
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PRED=ROOT/"nba_m0_m1_matchup_predictions.csv"
REPORT=ROOT/"nba_m0_m1_matchup_report.json"
BUCKETS=["low_under_200","medium_200_224","high_225_plus"]

def add_asof_standings(df):
    """Season standings snapshot strictly before each game date; same-day games excluded."""
    out=df.copy()
    fields=["home_rank_asof","away_rank_asof","home_win_pct_asof","away_win_pct_asof",
            "home_games_played_asof","away_games_played_asof","home_point_diff_pg_asof","away_point_diff_pg_asof"]
    for c in fields: out[c]=np.nan
    for season, sidx in out.groupby("season").groups.items():
        season_rows=out.loc[sidx].sort_values(["game_date","game_id"])
        teams=sorted(set(season_rows.home_team_id.astype(str))|set(season_rows.away_team_id.astype(str)))
        stats={t:{"w":0,"l":0,"pf":0.0,"pa":0.0,"gp":0} for t in teams}
        for day, day_rows in season_rows.groupby("game_date",sort=True):
            table=[]
            for team,v in stats.items():
                pct=v["w"]/v["gp"] if v["gp"] else 0.0
                diff=(v["pf"]-v["pa"])/v["gp"] if v["gp"] else 0.0
                table.append((team,pct,diff,v["gp"]))
            table.sort(key=lambda z:(-z[1],-z[2],z[0]))
            ranks={t:i+1 for i,(t,_,__,___) in enumerate(table)}
            for ix,row in day_rows.iterrows():
                h=str(row.home_team_id); a=str(row.away_team_id)
                for prefix,team in (("home",h),("away",a)):
                    v=stats[team]
                    out.at[ix,f"{prefix}_rank_asof"]=ranks[team]
                    out.at[ix,f"{prefix}_win_pct_asof"]=v["w"]/v["gp"] if v["gp"] else np.nan
                    out.at[ix,f"{prefix}_games_played_asof"]=v["gp"]
                    out.at[ix,f"{prefix}_point_diff_pg_asof"]=(v["pf"]-v["pa"])/v["gp"] if v["gp"] else np.nan
            # Update standings only after every game on this date has received its snapshot.
            for _,row in day_rows.iterrows():
                h=str(row.home_team_id); a=str(row.away_team_id)
                hp=float(row.actual_home_points); ap=float(row.actual_away_points)
                stats[h]["gp"]+=1; stats[a]["gp"]+=1
                stats[h]["pf"]+=hp; stats[h]["pa"]+=ap
                stats[a]["pf"]+=ap; stats[a]["pa"]+=hp
                if hp>ap: stats[h]["w"]+=1; stats[a]["l"]+=1
                elif ap>hp: stats[a]["w"]+=1; stats[h]["l"]+=1
    return out

def add_matchup_interactions(df):
    x=df.copy()
    pairs=[
      ("pts_avg_10","home_pts_avg_10","away_pts_avg_10"),
      ("allowed_avg_10","home_allowed_avg_10","away_allowed_avg_10"),
      ("ortg_avg_10","home_ortg_avg_10","away_ortg_avg_10"),
      ("drtg_avg_10","home_drtg_avg_10","away_drtg_avg_10"),
      ("pace_avg_10","home_pace_avg_10","away_pace_avg_10"),
      ("net_avg_10","home_net_avg_10","away_net_avg_10"),
      ("season_pts","home_season_pts_avg","away_season_pts_avg"),
      ("season_allowed","home_season_allowed_avg","away_season_allowed_avg"),
      ("season_pace","home_season_pace_avg","away_season_pace_avg"),
      ("season_ortg","home_season_ortg_avg","away_season_ortg_avg"),
      ("season_drtg","home_season_drtg_avg","away_season_drtg_avg")]
    for name,hc,ac in pairs:
      if hc in x and ac in x:
        h=pd.to_numeric(x[hc],errors="coerce"); a=pd.to_numeric(x[ac],errors="coerce")
        x[f"matchup_{name}_sum"]=h+a
        x[f"matchup_{name}_gap"]=h-a
        x[f"matchup_{name}_abs_gap"]=(h-a).abs()
    # Attack vs opposing defense and defense vs opposing attack.
    for tag,attack,opp_def in [
      ("home_attack_vs_away_def","home_ortg_avg_10","away_drtg_avg_10"),
      ("away_attack_vs_home_def","away_ortg_avg_10","home_drtg_avg_10"),
      ("home_season_attack_vs_away_def","home_season_ortg_avg","away_season_drtg_avg"),
      ("away_season_attack_vs_home_def","away_season_ortg_avg","home_season_drtg_avg")]:
      if attack in x and opp_def in x:
        x[tag]=pd.to_numeric(x[attack],errors="coerce")-pd.to_numeric(x[opp_def],errors="coerce")
    # Relative standings, matchup imbalance, and pace/strength interactions.
    x["rank_gap_asof"]=x.home_rank_asof-x.away_rank_asof
    x["win_pct_gap_asof"]=x.home_win_pct_asof-x.away_win_pct_asof
    x["standing_strength_gap_asof"]=x.home_point_diff_pg_asof-x.away_point_diff_pg_asof
    x["combined_win_pct_asof"]=x.home_win_pct_asof+x.away_win_pct_asof
    x["rank_gap_x_pace"]=x.rank_gap_asof*((x.home_pace_avg_10+x.away_pace_avg_10)/2)
    x["attack_defense_balance"]=(
      (x.home_ortg_avg_10-x.away_drtg_avg_10)+
      (x.away_ortg_avg_10-x.home_drtg_avg_10))/2
    x["expected_pace_gap"]=x.home_pace_avg_10-x.away_pace_avg_10
    x["home_rest_gap"]=x.home_rest_days-x.away_rest_days
    x["home_form_attack_vs_away_def"]=x.home_pts_avg_10-x.away_allowed_avg_10
    x["away_form_attack_vs_home_def"]=x.away_pts_avg_10-x.home_allowed_avg_10
    return x

def bucket(v):
    return "low_under_200" if v<200 else ("medium_200_224" if v<225 else "high_225_plus")

def summarize(g):
    err=np.abs(g.pred_total-g.actual_total)
    actual=g.actual_total.map(bucket); predicted=g.pred_total.map(bucket)
    matrix={a:{p:int(((actual==a)&(predicted==p)).sum()) for p in BUCKETS} for a in BUCKETS}
    per={}
    for b in BUCKETS:
      z=g[actual==b]
      per[b]={"games":int(len(z)),"total_mae":float(np.mean(np.abs(z.pred_total-z.actual_total))) if len(z) else None,
              "bucket_accuracy_pct":float(np.mean(z.pred_total.map(bucket)==b)*100) if len(z) else None,
              "home_mae":float(np.mean(np.abs(z.pred_home-z.actual_home))) if len(z) else None,
              "away_mae":float(np.mean(np.abs(z.pred_away-z.actual_away))) if len(z) else None}
    return {"games":int(len(g)),"total_mae":float(err.mean()),"total_rmse":float(np.sqrt(np.mean((g.pred_total-g.actual_total)**2))),
      "within_5_pct":float(np.mean(err<=5)*100),"within_10_pct":float(np.mean(err<=10)*100),
      "bucket_accuracy_pct":float(np.mean(actual.to_numpy()==predicted.to_numpy())*100),
      "home_mae":float(np.mean(np.abs(g.pred_home-g.actual_home))),
      "away_mae":float(np.mean(np.abs(g.pred_away-g.actual_away))),
      "actual_bucket_metrics":per,"confusion_matrix_actual_rows_predicted_columns":matrix}

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    required=set(LABELS+["season","game_id","game_date","home_team_id","away_team_id"])
    missing=sorted(required-set(df.columns))
    if missing: raise RuntimeError(f"Missing fields: {missing}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    base=[c for c in df.columns if c not in set(LABELS+META+["season"]) and not c.startswith("actual_")]
    forbidden=[c for c in base if any(k in c.lower() for k in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    if forbidden: raise RuntimeError(f"Market leakage: {forbidden}")
    # M1 adds date-as-of standings and matchup interactions; no outcome column is allowed.
    enriched=add_matchup_interactions(add_asof_standings(df))
    extra=[c for c in enriched.columns if c not in df.columns and not c.startswith("actual_")]
    m1=base+extra
    if set(m1)&set(c for c in enriched.columns if c.startswith("actual_")): raise RuntimeError("Target leakage")
    enriched=enriched.replace([np.inf,-np.inf],np.nan)
    rows=[]; folds=[]
    for season in range(2018,2027):
      train=enriched[enriched.season<season]; test=enriched[enriched.season==season]
      if len(train)<1500 or test.empty: continue
      fold={"season":int(season),"train_games":len(train),"test_games":len(test),"learners":{}}
      for learner in LEARNERS:
        for engine,cols in (("M0_original",base),("M1_matchup_enhanced",m1)):
          preds={}
          for side,label in (("home","actual_home_points"),("away","actual_away_points")):
            model=make_model(learner,cols,SEED)
            model.fit(train[cols],train[label].astype(float))
            preds[side]=np.asarray(model.predict(test[cols]),float)
          part=pd.DataFrame({"model":engine,"learner":learner,"season":int(season),
             "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
             "actual_home":test.actual_home_points.to_numpy(float),"actual_away":test.actual_away_points.to_numpy(float),
             "actual_total":test.actual_total_points.to_numpy(float),"pred_home":preds["home"],"pred_away":preds["away"],
             "pred_total":preds["home"]+preds["away"]})
          rows.append(part)
        fold["learners"][learner]={"M0_features":len(base),"M1_features":len(m1),"added_features":len(extra)}
      folds.append(fold)
    pred=pd.concat(rows,ignore_index=True)
    eval_df=pred[pred.season.between(2019,2026)].copy()
    if eval_df.groupby("model").size().nunique()!=1: raise RuntimeError("Unequal evaluation cohorts")
    pred.to_csv(PRED,index=False)
    hold=eval_df[eval_df.season==2026]
    overall={f"{model}/{learner}":summarize(g) for (model,learner),g in eval_df.groupby(["model","learner"])}
    holdout={f"{model}/{learner}":summarize(g) for (model,learner),g in hold.groupby(["model","learner"])}
    by_season={f"{model}/{learner}":{str(int(s)):summarize(z) for s,z in g.groupby("season")} for (model,learner),g in eval_df.groupby(["model","learner"])}
    report={"status":"research_only_no_production_changes","protocol":"Expanding-window walk-forward by season; M0 and M1 use identical train/test games, targets and learner families. Standings are snapshots before each game date; same-day outcomes are excluded. Actual total bands are evaluation labels only; models predict continuous home and away points.",
      "dataset_rows":int(len(df)),"evaluation_games_per_model":int(eval_df.groupby(["model","learner"]).size().iloc[0]),
      "holdout_2026_games_per_model":int(hold.groupby(["model","learner"]).size().iloc[0]),
      "M0_feature_count":len(base),"M1_feature_count":len(m1),"added_M1_features":extra,
      "bucket_definitions":{"low_under_200":"actual or predicted total <200","medium_200_224":"200 <= total <225","high_225_plus":"total >=225"},
      "overall":overall,"holdout_2026":holdout,"by_season":by_season,"folds":folds,
      "guardrails":["No odds or market lines.","No realized game pace or target total in features.","Standings computed only from earlier dates within the same season; all games on a date share the pre-date snapshot.","Production app and football Poisson files untouched."]}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps({"status":report["status"],"games_per_model":report["evaluation_games_per_model"],
      "holdout_2026":report["holdout_2026_games_per_model"],"M0_features":len(base),"M1_features":len(m1),
      "report":str(REPORT),"predictions":str(PRED)},indent=2))

if __name__=="__main__": main()
