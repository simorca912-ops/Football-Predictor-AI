#!/usr/bin/env python3
"""Research-only nested calibration test for M9 specialist arbitration.

For each test season: fit probability calibrators on t-2, select thresholds on
t-1, and evaluate once on t. This prevents using the threshold-selection fold
to fit the calibrator. M4/M8 source predictions remain untouched.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, balanced_accuracy_score, classification_report, confusion_matrix, f1_score, log_loss
from sklearn.metrics import brier_score_loss

ROOT = Path("research/basketball/results")
M4_PATH = ROOT / "nba_m4_bucket_classifier_predictions.csv"
M8_PATH = ROOT / "nba_m8_m0_guided_specialist_predictions.csv"
PRED_PATH = ROOT / "nba_m9_calibrated_arbitration_predictions.csv"
REPORT_PATH = ROOT / "nba_m9_calibrated_arbitration_report.json"
CLASSES = ["low_under_200", "medium_200_224", "high_225_plus"]
EXPECTED_CLASSIFIERS = {"histgb", "extratrees", "randomforest", "xgboost", "catboost"}
EXPECTED_SEASONS = {2022, 2023, 2024, 2025, 2026}
GRID = np.round(np.arange(0.10, 0.901, 0.02), 2)
# Coarse sensitivity grid: 9x9 choices instead of the primary 41x41 search.
GRID_COARSE = np.round(np.arange(0.10, 0.901, 0.10), 2)

def normalize_ids(s):
    return s.astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(8)

def metrics(y, pred):
    rep = classification_report(y, pred, labels=CLASSES, output_dict=True, zero_division=0)
    cm = confusion_matrix(y, pred, labels=CLASSES)
    return {
        "games": int(len(y)),
        "accuracy_pct": float(accuracy_score(y, pred) * 100),
        "balanced_accuracy_pct": float(balanced_accuracy_score(y, pred) * 100),
        "macro_f1_pct": float(f1_score(y, pred, labels=CLASSES, average="macro", zero_division=0) * 100),
        "per_class": {c: {"precision_pct": rep[c]["precision"]*100,
                          "recall_pct": rep[c]["recall"]*100,
                          "f1_pct": rep[c]["f1-score"]*100,
                          "support": int(rep[c]["support"])} for c in CLASSES},
        "confusion_matrix": cm.tolist()
    }

def paired_swap_permutation_pvalue(y, candidate, reference, metric_name,
                                     n_perm=2000, seed=20261216):
    """Two-sided paired swap randomization test for a metric difference."""
    y=np.asarray(y); candidate=np.asarray(candidate); reference=np.asarray(reference)
    def score(a,b):
        if metric_name=="accuracy":
            return accuracy_score(y,a)-accuracy_score(y,b)
        if metric_name=="balanced_accuracy":
            return balanced_accuracy_score(y,a)-balanced_accuracy_score(y,b)
        if metric_name=="macro_f1":
            return (f1_score(y,a,labels=CLASSES,average="macro",zero_division=0)-
                    f1_score(y,b,labels=CLASSES,average="macro",zero_division=0))
        raise ValueError(metric_name)
    observed=score(candidate,reference)
    rng=np.random.default_rng(seed)
    extreme=0
    for _ in range(n_perm):
        swap=rng.random(len(y))<0.5
        left=np.where(swap,reference,candidate)
        right=np.where(swap,candidate,reference)
        extreme += abs(score(left,right)) >= abs(observed)-1e-15
    return float((extreme+1)/(n_perm+1))


def paired_loss_swap_pvalue(actual, target_class, raw_prob, calibrated_prob,
                            loss_name, n_perm=2000, seed=20261216):
    """Two-sided paired swap randomization test for one-vs-rest loss differences."""
    actual=np.asarray(actual)
    raw_prob=np.asarray(raw_prob,float)
    calibrated_prob=np.asarray(calibrated_prob,float)
    target=(actual==target_class).astype(int)
    def loss(p):
        if loss_name=="brier":
            return brier_score_loss(target,p)
        if loss_name=="log_loss":
            return log_loss(target,p,labels=[0,1])
        raise ValueError(loss_name)
    observed=loss(calibrated_prob)-loss(raw_prob)
    rng=np.random.default_rng(seed)
    extreme=0
    for _ in range(n_perm):
        swap=rng.random(len(target))<0.5
        left=np.where(swap,raw_prob,calibrated_prob)
        right=np.where(swap,calibrated_prob,raw_prob)
        delta=loss(left)-loss(right)
        extreme += abs(delta) >= abs(observed)-1e-15
    return float((extreme+1)/(n_perm+1))


def holm_adjust(p_values):
    """Holm-Bonferroni adjusted p-values, preserving input order."""
    p=np.asarray(p_values,float)
    if np.any(~np.isfinite(p)) or np.any((p<0)|(p>1)):
        raise ValueError("Holm correction requires finite p-values in [0,1]")
    order=np.argsort(p)
    adjusted=np.empty(len(p),float)
    running=0.0
    m=len(p)
    for rank,index in enumerate(order):
        running=max(running,(m-rank)*p[index])
        adjusted[index]=min(1.0,running)
    return adjusted.tolist()


def paired_stratified_bootstrap(y, candidate, reference, n_boot=2000, seed=20261216):
    """Paired class-stratified bootstrap CIs for candidate-minus-reference metrics."""
    y=np.asarray(y)
    candidate=np.asarray(candidate)
    reference=np.asarray(reference)
    if not (len(y)==len(candidate)==len(reference)):
        raise ValueError("Bootstrap inputs must have identical lengths")
    indices_by_class=[np.flatnonzero(y==label) for label in CLASSES]
    if any(len(idx)==0 for idx in indices_by_class):
        raise RuntimeError("Cannot stratify bootstrap: a class is absent from the test fold")
    rng=np.random.default_rng(seed)
    samples={"accuracy":[],"balanced_accuracy":[],"macro_f1":[]}
    for _ in range(n_boot):
        sampled=np.concatenate([
            rng.choice(idx,size=len(idx),replace=True) for idx in indices_by_class
        ])
        yy=y[sampled]; cp=candidate[sampled]; rp=reference[sampled]
        samples["accuracy"].append(accuracy_score(yy,cp)-accuracy_score(yy,rp))
        samples["balanced_accuracy"].append(
            balanced_accuracy_score(yy,cp)-balanced_accuracy_score(yy,rp)
        )
        samples["macro_f1"].append(
            f1_score(yy,cp,labels=CLASSES,average="macro",zero_division=0)-
            f1_score(yy,rp,labels=CLASSES,average="macro",zero_division=0)
        )
    point_estimates={
        "accuracy":accuracy_score(y,candidate)-accuracy_score(y,reference),
        "balanced_accuracy":balanced_accuracy_score(y,candidate)-balanced_accuracy_score(y,reference),
        "macro_f1":f1_score(y,candidate,labels=CLASSES,average="macro",zero_division=0)-
                   f1_score(y,reference,labels=CLASSES,average="macro",zero_division=0)
    }
    return {
        name:{
            "delta_candidate_minus_reference_pct_points":float(point_estimates[name]*100),
            "bootstrap_mean_delta_pct_points":float(np.mean(values)*100),
            "ci_95_low_pct_points":float(np.quantile(values,0.025)*100),
            "ci_95_high_pct_points":float(np.quantile(values,0.975)*100),
            "bootstrap_replicates":n_boot,
            "sampling":"paired, stratified by actual class",
            "paired_swap_permutation_p_value":paired_swap_permutation_pvalue(
                y,candidate,reference,name,n_perm=2000,
                seed=seed+{"accuracy":1,"balanced_accuracy":2,"macro_f1":3}[name]
            )
        } for name,values in samples.items()
    }

def paired_one_vs_rest_bootstrap(actual, target_class, raw_prob, calibrated_prob,
                                 n_boot=2000, seed=20261216):
    """Paired game-level bootstrap for one-vs-rest Brier and log-loss differences."""
    actual=np.asarray(actual)
    raw_prob=np.asarray(raw_prob,float)
    calibrated_prob=np.asarray(calibrated_prob,float)
    if not (len(actual)==len(raw_prob)==len(calibrated_prob)):
        raise ValueError("Probability bootstrap inputs must have identical lengths")
    indices_by_class=[np.flatnonzero(actual==label) for label in CLASSES]
    if any(len(idx)==0 for idx in indices_by_class):
        raise RuntimeError("Cannot stratify probability bootstrap: a class is absent")
    rng=np.random.default_rng(seed)
    target=(actual==target_class).astype(int)
    brier_delta=[]
    logloss_delta=[]
    for _ in range(n_boot):
        sampled=np.concatenate([rng.choice(idx,size=len(idx),replace=True)
                                for idx in indices_by_class])
        yy=target[sampled]
        raw=raw_prob[sampled]
        cal=calibrated_prob[sampled]
        brier_delta.append(brier_score_loss(yy,cal)-brier_score_loss(yy,raw))
        logloss_delta.append(
            log_loss(yy,cal,labels=[0,1])-log_loss(yy,raw,labels=[0,1])
        )
    observed_brier_delta=brier_score_loss(target,calibrated_prob)-brier_score_loss(target,raw_prob)
    observed_logloss_delta=log_loss(target,calibrated_prob,labels=[0,1])-log_loss(target,raw_prob,labels=[0,1])
    return {
        "brier_delta_calibrated_minus_raw":{
            "observed_delta":float(observed_brier_delta),
            "bootstrap_mean_delta":float(np.mean(brier_delta)),
            "ci_95_low":float(np.quantile(brier_delta,0.025)),
            "ci_95_high":float(np.quantile(brier_delta,0.975))
        },
        "log_loss_delta_calibrated_minus_raw":{
            "observed_delta":float(observed_logloss_delta),
            "bootstrap_mean_delta":float(np.mean(logloss_delta)),
            "ci_95_low":float(np.quantile(logloss_delta,0.025)),
            "ci_95_high":float(np.quantile(logloss_delta,0.975))
        },
        "bootstrap_replicates":n_boot,
        "paired_swap_permutation_p_values":{
            "brier":paired_loss_swap_pvalue(actual,target_class,raw_prob,calibrated_prob,
                "brier",n_perm=2000,seed=seed+11),
            "log_loss":paired_loss_swap_pvalue(actual,target_class,raw_prob,calibrated_prob,
                "log_loss",n_perm=2000,seed=seed+12)
        },
        "sampling":"paired, stratified by actual class"
    }


def fit_calibrator(method, x, y):
    x=np.asarray(x,float); y=np.asarray(y,int)
    if len(np.unique(y)) != 2 or y.sum() < 30 or (len(y)-y.sum()) < 30:
        raise RuntimeError(
            f"Insufficient positive/negative calibration support: "
            f"positives={int(y.sum())}, negatives={int(len(y)-y.sum())}, "
            "minimum_required=30_each"
        )
    if method == "isotonic":
        model=IsotonicRegression(out_of_bounds="clip")
        model.fit(x,y)
        return lambda z: np.clip(model.predict(np.asarray(z,float)),1e-6,1-1e-6)
    if method == "platt":
        eps=1e-6
        z=np.log(np.clip(x,eps,1-eps)/(1-np.clip(x,eps,1-eps))).reshape(-1,1)
        model=LogisticRegression(C=1.0, solver="lbfgs")
        model.fit(z,y)
        def predict(zv):
            v=np.asarray(zv,float)
            l=np.log(np.clip(v,eps,1-eps)/(1-np.clip(v,eps,1-eps))).reshape(-1,1)
            return np.clip(model.predict_proba(l)[:,1],eps,1-eps)
        return predict
    raise ValueError(method)

def calibrate_frame(frame, method, fit_season):
    out=frame.copy()
    calibrators={}
    for c, raw_col in [("low_under_200","p_low"),("medium_200_224","p_medium"),("high_225_plus","p_high")]:
        fit=frame[frame.season==fit_season]
        y=(fit.actual_bucket==c).astype(int).to_numpy()
        fn=fit_calibrator(method,fit[raw_col].to_numpy(float),y)
        calibrators[c]=fn
        calibrated_values=np.asarray(fn(frame[raw_col].to_numpy(float)),dtype=float)
        if not np.isfinite(calibrated_values).all() or not np.logical_and(
            calibrated_values>=0,calibrated_values<=1
        ).all():
            raise RuntimeError(f"{method} produced invalid calibrated probabilities for {c}")
        out[f"cal_{raw_col}"]=calibrated_values
    return out, calibrators

def arbitrate(f, low_t, med_t, high_t=0.50, calibrated=False):
    suffix="cal_" if calibrated else ""
    score=np.column_stack([
        f[f"{suffix}p_low"].to_numpy(float)/low_t,
        f[f"{suffix}p_medium"].to_numpy(float)/med_t,
        f[f"{suffix}p_high"].to_numpy(float)/high_t])
    pred=np.asarray(CLASSES,dtype=object)[score.argmax(axis=1)]
    if not calibrated:
        fallback=f["m4_prediction"].to_numpy()
    else:
        # Keep M4's original class as fallback to preserve the existing M9 guardrail.
        fallback=f["m4_prediction"].to_numpy()
    pred[score.max(axis=1)<1.0]=fallback[score.max(axis=1)<1.0]
    return pred

def select_thresholds(frame, calibrated, grid=GRID):
    y=frame.actual_bucket.to_numpy()
    best=(-1.0,float("inf"),0.5,0.5)
    for lt in grid:
        for mt in grid:
            p=arbitrate(frame,float(lt),float(mt),calibrated=calibrated)
            score=float(f1_score(y,p,labels=CLASSES,average="macro",zero_division=0))
            distance=abs(float(lt)-.5)+abs(float(mt)-.5)
            if score>best[0]+1e-12 or (abs(score-best[0])<=1e-12 and distance<best[1]):
                best=(score,distance,float(lt),float(mt))
    return best[2],best[3],best[0]

def threshold_surface_diagnostics(frame, calibrated, grid=GRID, near_optimal_gap=0.0025):
    """Describe threshold plateaus and near-optimal threshold stability on t-1."""
    y=frame.actual_bucket.to_numpy()
    rows=[]
    for lt in grid:
        for mt in grid:
            pred=arbitrate(frame,float(lt),float(mt),calibrated=calibrated)
            score=float(f1_score(y,pred,labels=CLASSES,average="macro",zero_division=0))
            rows.append((float(lt),float(mt),score))
    best=max(row[2] for row in rows)
    plateau=[row for row in rows if abs(row[2]-best)<=1e-12]
    near=[row for row in rows if row[2]>=best-near_optimal_gap-1e-12]
    return {
        "grid_combinations":len(rows),
        "best_macro_f1":best,
        "exact_best_combination_count":len(plateau),
        "near_optimal_gap_macro_f1":near_optimal_gap,
        "near_optimal_combination_count":len(near),
        "near_optimal_low_threshold_range":[min(r[0] for r in near),max(r[0] for r in near)],
        "near_optimal_medium_threshold_range":[min(r[1] for r in near),max(r[1] for r in near)],
        "selection_rule":"maximize macro-F1; ties choose the smallest Manhattan distance to (0.50, 0.50); remaining ties follow ascending grid order"
    }

def main():
    m4=pd.read_csv(M4_PATH); m8=pd.read_csv(M8_PATH)
    m4=m4[(m4.classifier=="xgboost") & m4.season.between(2022,2026)].copy()
    low=m8[m8.specialist_class=="low_under_200"].copy()
    med=m8[m8.specialist_class=="medium_200_224"].copy()
    for f in (m4,low,med):
        f["season"]=f.season.astype(int); f["game_id"]=normalize_ids(f.game_id)
    if m4.duplicated(["season","game_id"]).any(): raise RuntimeError("Duplicate M4 keys")
    if set(m4.season.unique()) != EXPECTED_SEASONS: raise RuntimeError(f"Unexpected M4 seasons: {sorted(m4.season.unique())}")
    season_sizes=m4.groupby("season").size().to_dict()
    if any(season_sizes.get(season) != 1230 for season in EXPECTED_SEASONS): raise RuntimeError(f"Unexpected M4 season sizes: {season_sizes}")
    valid_labels=set(CLASSES)
    if not set(m4.actual_bucket.unique()).issubset(valid_labels): raise RuntimeError("M4 contains unknown actual_bucket labels")
    if not set(m4.predicted_bucket.unique()).issubset(valid_labels): raise RuntimeError("M4 contains unknown predicted_bucket labels")
    for f,label in ((low,"LOW"),(med,"MEDIUM")):
        if f.duplicated(["classifier","season","game_id"]).any(): raise RuntimeError(f"Duplicate M8 {label} keys")
        # Validate every raw specialist output before averaging; an invalid
        # classifier probability must not be hidden by the five-model mean.
        f["probability"]=pd.to_numeric(f["probability"],errors="coerce")
        if not np.isfinite(f["probability"]).all() or not f["probability"].between(0,1).all():
            raise RuntimeError(f"M8 {label} contains non-finite or out-of-range raw probabilities")
        per_game_labels=f.groupby(["season","game_id"])["actual_bucket"].nunique()
        if not (per_game_labels==1).all():
            raise RuntimeError(f"M8 {label} classifiers disagree on actual labels within a game")
        found=set(f.classifier.unique())
        if found != EXPECTED_CLASSIFIERS: raise RuntimeError(f"M8 {label} classifier set mismatch: expected={sorted(EXPECTED_CLASSIFIERS)} found={sorted(found)}")
        if not set(f.actual_bucket.unique()).issubset(valid_labels): raise RuntimeError(f"M8 {label} contains unknown actual_bucket labels")
        per_game=f.groupby(["season","game_id"])["classifier"].agg(lambda values: set(values))
        if not per_game.map(lambda ids: ids == EXPECTED_CLASSIFIERS).all(): raise RuntimeError(f"M8 {label} does not contain the exact five expected classifiers for every game")
    low=low.groupby(["season","game_id"]).agg(p_low=("probability","mean"),actual_low=("actual_bucket","first"),n=("classifier","nunique")).reset_index()
    med=med.groupby(["season","game_id"]).agg(p_medium=("probability","mean"),actual_medium=("actual_bucket","first"),n=("classifier","nunique")).reset_index()
    if not (low.n==5).all() or not (med.n==5).all(): raise RuntimeError("Expected all five M8 classifiers")
    if low.duplicated(["season","game_id"]).any() or med.duplicated(["season","game_id"]).any(): raise RuntimeError("Duplicate aggregated M8 season/game_id keys")
    # Reject both missing and extra specialist rows; inner joins can silently
    # discard M8-only keys even when the final joined row count looks correct.
    m4_keys=set(map(tuple,m4[["season","game_id"]].itertuples(index=False,name=None)))
    low_keys=set(map(tuple,low[["season","game_id"]].itertuples(index=False,name=None)))
    med_keys=set(map(tuple,med[["season","game_id"]].itertuples(index=False,name=None)))
    if m4_keys != low_keys: raise RuntimeError("M8 LOW game-key coverage differs from M4 source cohort")
    if m4_keys != med_keys: raise RuntimeError("M8 MEDIUM game-key coverage differs from M4 source cohort")
    m4=m4[["season","game_id","actual_bucket","predicted_bucket","prob_high_225_plus"]]
    joined=m4.merge(low,on=["season","game_id"],validate="one_to_one").merge(med,on=["season","game_id"],validate="one_to_one")
    if len(joined)!=6150: raise RuntimeError(f"Expected 6150 paired games, got {len(joined)}")
    if not (joined.actual_bucket==joined.actual_low).all() or not (joined.actual_bucket==joined.actual_medium).all():
        raise RuntimeError("Actual labels differ across source models")
    joined=joined.rename(columns={"predicted_bucket":"m4_prediction","prob_high_225_plus":"p_high"})
    if not set(joined.actual_bucket.unique()).issubset(set(CLASSES)): raise RuntimeError("Joined source data contains labels outside the three declared buckets")
    if not set(joined.m4_prediction.unique()).issubset(set(CLASSES)): raise RuntimeError("M4 fallback predictions contain labels outside the three declared buckets")
    for c in ["p_low","p_medium","p_high"]:
        if not np.isfinite(joined[c]).all() or not joined[c].between(0,1).all(): raise RuntimeError(f"Invalid {c}")
    outputs=[]; folds=[]
    for test_season in (2024,2025,2026):
        fit_season=test_season-2
        threshold_season=test_season-1
        fit=joined[joined.season==fit_season].copy()
        threshold=joined[joined.season==threshold_season].copy()
        test=joined[joined.season==test_season].copy()
        if any(len(frame)!=1230 for frame in (fit,threshold,test)): raise RuntimeError(f"Unexpected temporal fold sizes: fit={len(fit)} threshold={len(threshold)} test={len(test)}")
        # Controlled raw comparator: same t-1 threshold-selection fold as calibrated variants.
        base_lt,base_mt,_=select_thresholds(threshold,False)
        base_pred=arbitrate(test,base_lt,base_mt,calibrated=False)
        # Historical M9 reference: reproduce its original two-prior-season threshold protocol.
        original_calibration=joined[joined.season.isin([fit_season,threshold_season])].copy()
        original_lt,original_mt,_=select_thresholds(original_calibration,False)
        original_pred=arbitrate(test,original_lt,original_mt,calibrated=False)
        for method in ("isotonic","platt"):
            # Fit calibration only on t-2. Select thresholds only on t-1.
            calibrated_all,_=calibrate_frame(joined,method,fit_season)
            threshold_cal=calibrated_all[calibrated_all.season==threshold_season].copy()
            test_cal=calibrated_all[calibrated_all.season==test_season].copy()
            lt,mt,cal_f1=select_thresholds(threshold_cal,True)
            pred=arbitrate(test_cal,lt,mt,calibrated=True)
            # Sensitivity check: select on the identical t-1 fold using a much
            # coarser grid, then evaluate on the same untouched t test season.
            coarse_lt,coarse_mt,coarse_f1=select_thresholds(
                threshold_cal,True,grid=GRID_COARSE
            )
            coarse_pred=arbitrate(test_cal,coarse_lt,coarse_mt,calibrated=True)
            fine_surface=threshold_surface_diagnostics(threshold_cal,True,grid=GRID)
            coarse_surface=threshold_surface_diagnostics(threshold_cal,True,grid=GRID_COARSE)
            test_cal["method"]=method
            test_cal["prediction"]=pred
            test_cal["base_m9_prediction"]=base_pred
            test_cal["original_m9_two_season_prediction"]=original_pred
            test_cal["baseline_low_threshold"]=base_lt
            test_cal["baseline_medium_threshold"]=base_mt
            test_cal["original_m9_low_threshold"]=original_lt
            test_cal["original_m9_medium_threshold"]=original_mt
            test_cal["calibrated_low_threshold"]=lt
            test_cal["calibrated_medium_threshold"]=mt
            test_cal["calibration_fit_season"]=fit_season
            test_cal["threshold_selection_season"]=threshold_season
            outputs.append(test_cal)
            # One-vs-rest probability quality for the three calibrated specialists.
            prob_metrics={}
            for c,raw_col,cal_col in zip(
                CLASSES,["p_low","p_medium","p_high"],
                ["cal_p_low","cal_p_medium","cal_p_high"]
            ):
                yy=(test_cal.actual_bucket==c).astype(int).to_numpy()
                raw_pp=test_cal[raw_col].to_numpy(float)
                cal_pp=test_cal[cal_col].to_numpy(float)
                prob_metrics[c]={
                    "raw":{
                        "brier":float(brier_score_loss(yy,raw_pp)),
                        "log_loss":float(log_loss(yy,raw_pp,labels=[0,1]))
                    },
                    "calibrated":{
                        "brier":float(brier_score_loss(yy,cal_pp)),
                        "log_loss":float(log_loss(yy,cal_pp,labels=[0,1]))
                    },
                    "delta_calibrated_minus_raw":{
                        "brier":float(brier_score_loss(yy,cal_pp)-brier_score_loss(yy,raw_pp)),
                        "log_loss":float(log_loss(yy,cal_pp,labels=[0,1])-log_loss(yy,raw_pp,labels=[0,1]))
                    },
                    "paired_bootstrap":paired_one_vs_rest_bootstrap(
                        test_cal.actual_bucket.to_numpy(),c,raw_pp,cal_pp,
                        seed=20261216+test_season+CLASSES.index(c)*100+(0 if method=="isotonic" else 1000)
                    )
                }
            folds.append({"test_season":test_season,"method":method,
                "calibrator_fit_season":fit_season,"threshold_selection_season":threshold_season,
                "test_games":len(test_cal),"baseline_m9_same_threshold_fold":metrics(test_cal.actual_bucket.to_numpy(),base_pred),
                "original_m9_two_prior_seasons":metrics(test_cal.actual_bucket.to_numpy(),original_pred),
                "calibrated_m9":metrics(test_cal.actual_bucket.to_numpy(),pred),
                "coarse_grid_sensitivity":{
                    "grid_points_per_threshold":int(len(GRID_COARSE)),
                    "threshold_combinations":int(len(GRID_COARSE)**2),
                    "thresholds":{"low":coarse_lt,"medium":coarse_mt,"high":0.50},
                    "threshold_surface_diagnostics":coarse_surface,
                    "threshold_season_macro_f1_pct":coarse_f1*100,
                    "heldout_metrics":metrics(test_cal.actual_bucket.to_numpy(),coarse_pred),
                    "difference_vs_fine_grid_macro_f1_percentage_points":float(
                        (f1_score(test_cal.actual_bucket.to_numpy(),coarse_pred,labels=CLASSES,average="macro",zero_division=0)-
                         f1_score(test_cal.actual_bucket.to_numpy(),pred,labels=CLASSES,average="macro",zero_division=0))*100
                    )
                },
                "paired_bootstrap_vs_same_fold_raw_m9":paired_stratified_bootstrap(
                    test_cal.actual_bucket.to_numpy(),pred,base_pred,
                    seed=20261216+test_season+(0 if method=="isotonic" else 100)
                ),
                "specialist_probability_metrics":prob_metrics,
                "thresholds":{"low":lt,"medium":mt,"high":0.50},
                "fine_grid_threshold_surface_diagnostics":fine_surface,
                "raw_comparator_thresholds":{"low":base_lt,"medium":base_mt,"high":0.50},
                "original_m9_two_season_thresholds":{"low":original_lt,"medium":original_mt,"high":0.50},
                "original_m9_calibration_seasons":[fit_season,threshold_season],
                "threshold_season_macro_f1_pct":cal_f1*100})
    pred=pd.concat(outputs,ignore_index=True)
    pred.to_csv(PRED_PATH,index=False)
    summary={}
    for method,g in pred.groupby("method"):
        summary[method]={"calibrated_m9":metrics(g.actual_bucket.to_numpy(),g.prediction.to_numpy()),
                         "baseline_m9_same_threshold_fold":metrics(g.actual_bucket.to_numpy(),g.base_m9_prediction.to_numpy()),
                         "original_m9_two_prior_seasons":metrics(g.actual_bucket.to_numpy(),g.original_m9_two_season_prediction.to_numpy())}
    threshold_stability={}
    for method,g in pred.groupby("method"):
        threshold_stability[method]={}
        for key in ("calibrated_low_threshold","calibrated_medium_threshold"):
            vals=g.groupby("season")[key].first().to_numpy(float)
            threshold_stability[method][key]={
                "values_by_test_season":{int(k):float(v) for k,v in g.groupby("season")[key].first().items()},
                "min":float(vals.min()),"max":float(vals.max()),
                "range":float(vals.max()-vals.min()),
                "std":float(vals.std(ddof=0))
            }
    # Fail closed if any expected method/season comparison is missing.
    expected_fold_keys={(method,season) for method in ("isotonic","platt")
                        for season in (2024,2025,2026)}
    observed_fold_keys={(fold["method"],fold["test_season"]) for fold in folds}
    if observed_fold_keys != expected_fold_keys or len(folds) != len(expected_fold_keys):
        raise RuntimeError(
            f"Incomplete calibration folds: expected={sorted(expected_fold_keys)} "
            f"observed={sorted(observed_fold_keys)}"
        )
    # Holm family: all classification and one-vs-rest probability comparisons
    # across both calibrators and all three held-out seasons (54 tests total).
    holm_items=[]
    for fold in folds:
        prefix=f"{fold['method']}:season={fold['test_season']}"
        for metric_name,metric_result in fold["paired_bootstrap_vs_same_fold_raw_m9"].items():
            holm_items.append((f"{prefix}:classification:{metric_name}",
                metric_result["paired_swap_permutation_p_value"],metric_result))
        for class_name,class_result in fold["specialist_probability_metrics"].items():
            for loss_name,p_value in class_result["paired_bootstrap"]["paired_swap_permutation_p_values"].items():
                holm_items.append((f"{prefix}:{class_name}:{loss_name}",p_value,
                    class_result["paired_bootstrap"]["paired_swap_permutation_p_values"]))
    expected_holm_tests=2*3*(3+3*2)
    labels=[item[0] for item in holm_items]
    if len(holm_items) != expected_holm_tests or len(set(labels)) != expected_holm_tests:
        raise RuntimeError(
            f"Incomplete/duplicate Holm family: expected={expected_holm_tests} "
            f"found={len(holm_items)} unique_labels={len(set(labels))}"
        )
    adjusted=holm_adjust([item[1] for item in holm_items])
    for (label,p_value,target),q_value in zip(holm_items,adjusted):
        target.setdefault("holm_adjusted_p_values",{})[label]=float(q_value)
    report={"status":"research_only_no_production_changes",
        "protocol":"For each test season, fit calibrators on t-2, select calibrated thresholds on t-1, and test on t. Report both a controlled raw M9 comparator tuned on t-1 and the historical raw M9 protocol tuned on t-2 plus t-1. Compare isotonic and Platt one-vs-rest calibration on identical held-out games.",
        "seasons":[2024,2025,2026],"paired_games_per_method":int(pred.groupby("method").size().iloc[0]),
        "methods":summary,"folds":folds,"threshold_stability":threshold_stability,
        "probability_interpretation":"LOW, MEDIUM, and HIGH specialist probabilities are calibrated one-vs-rest scores; they are independent and are not normalized to sum to 1. Do not interpret them as a coherent multiclass probability distribution.",
        "multiple_testing":{"method":"Holm-Bonferroni","alpha":0.05,"family_size":len(holm_items),"family":"all classification and one-vs-rest probability tests across both calibrators and all held-out seasons"},
        "guardrails":["M4 and M8 source outputs are read-only","No odds or market features",
        "No target-season fitting or threshold selection","No changes to production or M0",
        "All three methods use identical held-out games","No claim of 98% without independent evidence"]}
    REPORT_PATH.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))

if __name__=="__main__":
    main()
