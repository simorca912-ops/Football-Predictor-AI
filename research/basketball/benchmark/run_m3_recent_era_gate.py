#!/usr/bin/env python3
"""M3: recent-era, class-balanced bucket gate and recent-era score experts."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.pipeline import Pipeline
from sklearn.utils.class_weight import compute_sample_weight
from run_adaptive_ensemble import make_model, make_preprocessor, LABELS, META, SEED, LEARNERS
from run_m0_m1_matchup_experiment import add_asof_standings, add_matchup_interactions, bucket, summarize

ROOT=Path("research/basketball/results")
DATA=ROOT/"nba_score_features_v1.parquet"
PRED=ROOT/"nba_m3_recent_era_predictions.csv"
REPORT=ROOT/"nba_m3_recent_era_report.json"
BUCKETS=["low_under_200","medium_200_224","high_225_plus"]
WINDOW_SEASONS=5

def main():
    df=pd.read_parquet(DATA).sort_values(["season","game_date","game_id"]).reset_index(drop=True)
    base=[c for c in df.columns if c not in set(LABELS+META+["season"]) and not c.startswith("actual_")]
    enriched=add_matchup_interactions(add_asof_standings(df)).replace([np.inf,-np.inf],np.nan)
    cols=base+[c for c in enriched.columns if c not in df.columns and not c.startswith("actual_") and c != "target_bucket"]
    forbidden=[c for c in cols if any(k in c.lower() for k in ("odds","spread","over_under","moneyline","implied_prob","bookmaker"))]
    leaked=[c for c in cols if c.startswith("actual_") or c == "target_bucket"]
    if forbidden or leaked: raise RuntimeError(f"Feature guard failed: market={forbidden}, outcome={leaked}")
    enriched["target_bucket"]=enriched.actual_total_points.map(bucket)
    outputs=[]; folds=[]
    for season in range(2018,2027):
        test=enriched[enriched.season==season].copy()
        train=enriched[(enriched.season<season)&(enriched.season>=season-WINDOW_SEASONS)].copy()
        if len(train)<1000 or test.empty: continue
        y=train.target_bucket
        counts={b:int((y==b).sum()) for b in BUCKETS}
        if min(counts.values())<80: raise RuntimeError(f"Insufficient recent-window bucket data in {season}: {counts}")
        gate=Pipeline([("prep",make_preprocessor(cols)),
          ("model",HistGradientBoostingClassifier(max_iter=300,learning_rate=0.035,
             max_leaf_nodes=15,l2_regularization=5.0,min_samples_leaf=25,random_state=SEED))])
        weights=compute_sample_weight(class_weight="balanced",y=y)
        gate.fit(train[cols],y,model__sample_weight=weights)
        chosen=gate.predict(test[cols])
        part=pd.DataFrame({"season":test.season.astype(int).to_numpy(),
          "game_id":test.game_id.astype(str).to_numpy(),"game_date":test.game_date.astype(str).to_numpy(),
          "actual_home":test.actual_home_points.to_numpy(float),"actual_away":test.actual_away_points.to_numpy(float),
          "actual_total":test.actual_total_points.to_numpy(float),"actual_bucket":test.target_bucket.to_numpy(),
          "predicted_bucket":chosen})
        for learner in LEARNERS:
            ph=np.full(len(test),np.nan); pa=np.full(len(test),np.nan)
            for b in BUCKETS:
                subset=train[train.target_bucket==b]
                mask=chosen==b
                if not mask.any(): continue
                target_rows=test.loc[mask]
                for label,out in (("actual_home_points",ph),("actual_away_points",pa)):
                    model=make_model(learner,cols,SEED)
                    model.fit(subset[cols],subset[label].astype(float))
                    out[np.flatnonzero(mask)]=model.predict(target_rows[cols])
            part[f"{learner}_pred_home"]=ph
            part[f"{learner}_pred_away"]=pa
            part[f"{learner}_pred_total"]=ph+pa
        outputs.append(part)
        folds.append({"season":int(season),"train_window_start":int(season-WINDOW_SEASONS),
          "train_window_end":int(season-1),"train_games":len(train),"test_games":len(test),
          "gate_train_bucket_counts":counts,
          "gate_predicted_bucket_counts":{b:int((chosen==b).sum()) for b in BUCKETS}})
    pred=pd.concat(outputs,ignore_index=True)
    pred.to_csv(PRED,index=False)
    eval_df=pred[pred.season.between(2019,2026)]
    hold=eval_df[eval_df.season==2026]
    reports={}
    for learner in LEARNERS:
        g=eval_df.copy()
        g["pred_home"]=g[f"{learner}_pred_home"]; g["pred_away"]=g[f"{learner}_pred_away"]; g["pred_total"]=g[f"{learner}_pred_total"]
        actual=g.actual_bucket; predicted=g.predicted_bucket
        reports[learner]={"score_metrics":summarize(g),
          "gate_accuracy_pct":float(np.mean(actual==predicted)*100),
          "gate_confusion_matrix":{a:{p:int(((actual==a)&(predicted==p)).sum()) for p in BUCKETS} for a in BUCKETS}}
    hold_reports={}
    for learner in LEARNERS:
        g=hold.copy()
        g["pred_home"]=g[f"{learner}_pred_home"]; g["pred_away"]=g[f"{learner}_pred_away"]; g["pred_total"]=g[f"{learner}_pred_total"]
        hold_reports[learner]={"score_metrics":summarize(g),
          "gate_accuracy_pct":float(np.mean(g.actual_bucket==g.predicted_bucket)*100)}
    report={"status":"research_only_no_production_changes",
      "protocol":"Expanding evaluation by season; for each fold, gate and bucket experts train only on the latest five completed seasons. Gate uses balanced sample weights; predicted gate class selects expert. Actual bucket is evaluation-only.",
      "dataset_rows":int(len(df)),"evaluation_games":int(len(eval_df)),"holdout_2026_games":int(len(hold)),
      "feature_count":len(cols),"rolling_window_seasons":WINDOW_SEASONS,
      "bucket_definitions":{"low_under_200":"<200","medium_200_224":"200-224","high_225_plus":">=225"},
      "overall":reports,"holdout_2026":hold_reports,"folds":folds,
      "guardrails":["No odds or market lines.","No realized game pace or total in features.","Standings are strictly pre-date; same-day outcomes excluded.","All training labels come from prior seasons only.","M0/M1/M2 and production remain unchanged."]}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps({"status":report["status"],"evaluation_games":len(eval_df),"holdout_2026":len(hold),
      "report":str(REPORT),"predictions":str(PRED)},indent=2))
if __name__=="__main__": main()
