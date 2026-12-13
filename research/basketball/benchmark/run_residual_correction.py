#!/usr/bin/env python3
"""Walk-forward residual correction trained only on prior-season OOF NBA predictions."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
BASE_PRED = ROOT / "nba_direct_total_predictions.csv"
PRED_OUT = ROOT / "nba_residual_correction_predictions.csv"
REPORT_OUT = ROOT / "nba_residual_correction_metrics.json"
BOOT_REPS = 20000
BASELINES = ["catboost_sum_of_team_heads", "catboost_walkforward_total_blend"]

def score(g, pred_col):
    e = np.abs(g[pred_col].to_numpy(float) - g.actual_total.to_numpy(float))
    return {
        "games": int(len(g)),
        "mae_points": float(e.mean()),
        "within_4_pct": float(np.mean(e <= 4) * 100),
        "within_8_pct": float(np.mean(e <= 8) * 100),
        "within_12_pct": float(np.mean(e <= 12) * 100),
        "over_16_pct": float(np.mean(e > 16) * 100),
        "signed_bias_points": float(np.mean(g[pred_col].to_numpy(float) - g.actual_total.to_numpy(float)))
    }

def paired_boot(candidate, baseline, reps=BOOT_REPS, seed=SEED):
    a = candidate.set_index(["game_date", "game_id"]).sort_index()
    b = baseline.set_index(["game_date", "game_id"]).sort_index()
    ix = a.index.intersection(b.index)
    if len(ix) != len(a) or len(ix) != len(b):
        raise RuntimeError("Paired cohorts differ")
    d = (np.abs(a.loc[ix, "pred_corrected"].to_numpy(float) - a.loc[ix, "actual_total"].to_numpy(float))
         - np.abs(b.loc[ix, "pred_baseline"].to_numpy(float) - b.loc[ix, "actual_total"].to_numpy(float)))
    dates = np.asarray([str(x[0]) for x in ix])
    unique = np.unique(dates)
    groups = {day: np.flatnonzero(dates == day) for day in unique}
    rng = np.random.default_rng(seed)
    boot = np.empty(reps)
    for i in range(reps):
        sampled = rng.choice(unique, size=len(unique), replace=True)
        ids = np.concatenate([groups[x] for x in sampled])
        boot[i] = d[ids].mean()
    return {
        "corrected_minus_baseline_mae_points": float(d.mean()),
        "ci95_date_cluster": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))],
        "games": int(len(ix)), "date_clusters": int(len(unique)),
        "interpretation": "Negative favors correction; interval excluding zero is required for evidence of improvement."
    }

def main():
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    base = pd.read_csv(BASE_PRED, dtype={"game_id": str})
    required = set(LABELS + ["season", "game_id", "game_date"])
    if required - set(df.columns):
        raise RuntimeError(f"Missing source columns: {sorted(required-set(df.columns))}")
    if df.game_id.astype(str).duplicated().any():
        raise RuntimeError("Duplicate source game IDs")
    feature_cols = [c for c in df.columns if c not in set(LABELS + META + ["season"]) and not c.startswith("actual_")]
    forbidden = [c for c in feature_cols if any(t in c.lower() for t in ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker"))]
    if forbidden:
        raise RuntimeError(f"Forbidden market features: {forbidden}")
    features = df[["game_id", "season", "game_date"] + feature_cols].copy()
    features["game_id"] = features.game_id.astype(str)
    features["game_date"] = features.game_date.astype(str)
    if features.game_id.duplicated().any():
        raise RuntimeError("Feature join key is not unique")
    outputs, season_log = [], []
    for baseline_name in BASELINES:
        bp = base[base.model == baseline_name].copy()
        if bp.empty:
            raise RuntimeError(f"Missing baseline predictions: {baseline_name}")
        bp["game_id"] = bp.game_id.astype(str)
        bp = bp.merge(features, on=["game_id", "season", "game_date"], how="left", validate="one_to_one")
        if bp[feature_cols].isna().all(axis=1).any():
            raise RuntimeError("Feature join failed for one or more baseline rows")
        model_features = feature_cols + ["pred_total", "pred_home", "pred_away"]
        for season in sorted(int(x) for x in bp.season.unique() if 2019 <= int(x) <= 2026):
            train = bp[bp.season < season].copy()
            test = bp[bp.season == season].copy()
            if len(train) < 1000 or test.empty:
                continue
            train = train.replace([np.inf, -np.inf], np.nan)
            test = test.replace([np.inf, -np.inf], np.nan)
            residual = train.actual_total.to_numpy(float) - train.pred_total.to_numpy(float)
            corrector = make_model("catboost", model_features, SEED + season)
            corrector.fit(train[model_features], residual)
            residual_hat = corrector.predict(test[model_features]).astype(float)
            part = test[["game_id", "game_date", "season", "actual_total", "pred_total"]].copy()
            part["baseline"] = baseline_name
            part["pred_baseline"] = test.pred_total.to_numpy(float)
            part["predicted_residual"] = residual_hat
            part["pred_corrected"] = part.pred_baseline + residual_hat
            part["prior_oof_training_games"] = len(train)
            outputs.append(part)
            season_log.append({
                "baseline": baseline_name, "test_season": season,
                "prior_oof_training_games": len(train),
                "test_games": len(test),
                "mean_predicted_residual": float(np.mean(residual_hat))
            })
    pred = pd.concat(outputs, ignore_index=True)
    pred.to_csv(PRED_OUT, index=False)
    report = {"protocol": "For each test season, fit a residual model only on earlier seasons' out-of-fold base predictions. Residual learner receives pregame features and baseline predicted home, away and total scores. No current-season outcomes used for correction training or tuning.",
        "base_models": BASELINES,
        "residual_learner": "CatBoostRegressor via existing research pipeline",
        "evaluation_games_per_baseline": int(pred[pred.season.between(2019, 2026)].groupby("baseline").size().min()),
        "independent_2026_holdout_games_per_baseline": int(pred[pred.season == 2026].groupby("baseline").size().min()),
        "overall": {}, "holdout_2026": {}, "bootstrap_overall": {}, "bootstrap_holdout_2026": {},
        "season_training_log": season_log,
        "notes": ["All available games retained.", "No odds, spreads, totals lines, moneyline or market-derived features.",
                  "The residual learner is trained on prior-season OOF predictions, not in-sample predictions.",
                  "No shrinkage or correction strength is tuned on the test season.",
                  "Research-only. No production app or football Poisson files changed."]}
    evalp = pred[pred.season.between(2019, 2026)].copy()
    hold = pred[pred.season == 2026].copy()
    for name, g in evalp.groupby("baseline"):
        report["overall"][name] = {
            "baseline": score(g, "pred_baseline"),
            "corrected": score(g, "pred_corrected")
        }
        report["bootstrap_overall"][name] = paired_boot(g, g, seed=SEED + len(name))
    for name, g in hold.groupby("baseline"):
        report["holdout_2026"][name] = {
            "baseline": score(g, "pred_baseline"),
            "corrected": score(g, "pred_corrected")
        }
        report["bootstrap_holdout_2026"][name] = paired_boot(g, g, seed=SEED + 100 + len(name))
    # Paired bootstrap above compares separate prediction columns within each same frame.
    REPORT_OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": "success", "overall": report["overall"],
        "holdout_2026": report["holdout_2026"],
        "bootstrap_overall": report["bootstrap_overall"],
        "bootstrap_holdout_2026": report["bootstrap_holdout_2026"]}, indent=2))

if __name__ == "__main__":
    main()
