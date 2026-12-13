#!/usr/bin/env python3
"""Leakage-safe NBA direct-total head versus sum-of-team-points benchmark."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED = ROOT / "nba_direct_total_predictions.csv"
REPORT = ROOT / "nba_direct_total_metrics.json"
WEIGHTS = np.round(np.arange(0.0, 1.0001, 0.01), 2)
BOOT_REPS = 20000

def metrics(g):
    err = np.abs(g.pred_total - g.actual_total).to_numpy(float)
    return {
        "games": int(len(g)),
        "total_mae_points": float(err.mean()),
        "within_4_pct": float(np.mean(err <= 4) * 100),
        "within_8_pct": float(np.mean(err <= 8) * 100),
        "within_12_pct": float(np.mean(err <= 12) * 100),
        "over_16_pct": float(np.mean(err > 16) * 100),
        "error_buckets_pct": {
            "0_to_4": float(np.mean(err <= 4) * 100),
            "over_4_to_8": float(np.mean((err > 4) & (err <= 8)) * 100),
            "over_8_to_12": float(np.mean((err > 8) & (err <= 12)) * 100),
            "over_12_to_16": float(np.mean((err > 12) & (err <= 16)) * 100),
            "over_16": float(np.mean(err > 16) * 100)
        }
    }

def paired_boot(candidate, baseline, reps=BOOT_REPS, seed=SEED):
    a = candidate.set_index(["game_date", "game_id"]).sort_index()
    b = baseline.set_index(["game_date", "game_id"]).sort_index()
    ix = a.index.intersection(b.index)
    if len(ix) != len(a) or len(ix) != len(b):
        raise RuntimeError("Paired model cohorts differ")
    diff = (
        np.abs(a.loc[ix, "pred_total"].to_numpy(float) - a.loc[ix, "actual_total"].to_numpy(float))
        - np.abs(b.loc[ix, "pred_total"].to_numpy(float) - b.loc[ix, "actual_total"].to_numpy(float))
    )
    dates = np.asarray([str(x[0]) for x in ix])
    unique = np.unique(dates)
    groups = {day: np.flatnonzero(dates == day) for day in unique}
    rng = np.random.default_rng(seed)
    boot = np.empty(reps)
    for i in range(reps):
        sampled = rng.choice(unique, size=len(unique), replace=True)
        ids = np.concatenate([groups[d] for d in sampled])
        boot[i] = diff[ids].mean()
    # Two-sided bootstrap sign probability, reported descriptively alongside CI.
    p = min(1.0, 2.0 * min(float(np.mean(boot <= 0)), float(np.mean(boot >= 0))))
    return {
        "candidate_minus_sum_total_mae_points": float(diff.mean()),
        "ci95_date_cluster": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))],
        "two_sided_bootstrap_sign_probability": p,
        "games": int(len(ix)),
        "date_clusters": int(len(unique)),
        "interpretation": "Negative favors candidate; CI must exclude zero for a reliable improvement."
    }

def holm(pvalues):
    order = np.argsort(pvalues)
    out = np.empty(len(pvalues))
    running = 0.0
    for rank, idx in enumerate(order):
        running = max(running, min(1.0, (len(pvalues)-rank)*pvalues[idx]))
        out[idx] = running
    return out.tolist()

def main():
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    required = set(LABELS + ["season", "game_id", "game_date"])
    missing = sorted(required - set(df.columns))
    if missing:
        raise RuntimeError(f"Missing required columns: {missing}")
    if df.game_id.astype(str).duplicated().any():
        raise RuntimeError("Duplicate game IDs")
    feature_cols = [c for c in df.columns if c not in set(LABELS + META + ["season"]) and not c.startswith("actual_")]
    forbidden = [c for c in feature_cols if any(t in c.lower() for t in ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker"))]
    if forbidden:
        raise RuntimeError(f"Forbidden market columns: {forbidden}")
    df = df.replace([np.inf, -np.inf], np.nan)
    predictions, decisions = [], []
    seasons = sorted(int(x) for x in df.season.dropna().unique() if 2018 <= int(x) <= 2026)
    history = {learner: [] for learner in LEARNERS}
    for season in seasons:
        train, test = df[df.season < season], df[df.season == season]
        if len(train) < 1500 or test.empty:
            continue
        Xtr, Xte = train[feature_cols], test[feature_cols]
        for learner in LEARNERS:
            fitted = {}
            for side, target in (("home", "actual_home_points"), ("away", "actual_away_points"), ("direct_total", "actual_total_points")):
                model = make_model(learner, feature_cols, SEED)
                model.fit(Xtr, train[target].to_numpy(float))
                fitted[side] = np.asarray(model.predict(Xte), dtype=float)
            sum_total = fitted["home"] + fitted["away"]
            hist = pd.DataFrame(history[learner])
            if len(hist) < 300:
                alpha = 0.0
            else:
                actual = hist.actual_total.to_numpy(float)
                direct = hist.pred_direct_total.to_numpy(float)
                summed = hist.pred_sum_total.to_numpy(float)
                losses = [np.mean(np.abs(actual - (w*direct + (1-w)*summed))) for w in WEIGHTS]
                alpha = float(WEIGHTS[int(np.argmin(losses))])
            blend_total = alpha*fitted["direct_total"] + (1-alpha)*sum_total
            base = {
                "learner": learner, "season": season,
                "game_id": test.game_id.astype(str).to_numpy(),
                "game_date": test.game_date.astype(str).to_numpy(),
                "actual_home": test.actual_home_points.to_numpy(float),
                "actual_away": test.actual_away_points.to_numpy(float),
                "actual_total": test.actual_total_points.to_numpy(float)
            }
            for name, total in (("sum_of_team_heads", sum_total), ("direct_total_head", fitted["direct_total"]), ("walkforward_total_blend", blend_total)):
                predictions.append(pd.DataFrame({
                    **base, "model": f"{learner}_{name}", "pred_total": total,
                    "pred_home": fitted["home"], "pred_away": fitted["away"],
                    "direct_total_weight": alpha if name == "walkforward_total_blend" else (1.0 if name == "direct_total_head" else 0.0)
                }))
            history[learner].extend({
                "actual_total": float(test.actual_total_points.iloc[i]),
                "pred_direct_total": float(fitted["direct_total"][i]),
                "pred_sum_total": float(sum_total[i])
            } for i in range(len(test)))
            decisions.append({
                "learner": learner, "test_season": season,
                "prior_oos_games_for_weight_selection": int(len(hist)),
                "direct_total_weight": alpha,
                "sum_of_team_heads_weight": 1-alpha
            })
    pred = pd.concat(predictions, ignore_index=True)
    eval_df = pred[pred.season.between(2019, 2026)].copy()
    counts = eval_df.groupby(["season", "game_id"]).model.nunique()
    expected = int(eval_df.model.nunique())
    valid = set(counts[counts == expected].index)
    eval_df = eval_df[[(int(s), str(g)) in valid for s, g in zip(eval_df.season, eval_df.game_id)]].copy()
    if eval_df.groupby("model").size().nunique() != 1:
        raise RuntimeError("Unequal common evaluation cohorts")
    pred.to_csv(PRED, index=False)
    overall = {m: metrics(g) for m, g in eval_df.groupby("model")}
    hold = eval_df[eval_df.season == 2026]
    hold_metrics = {m: metrics(g) for m, g in hold.groupby("model")}
    overall_boot, hold_boot = {}, {}
    pvals, keys = [], []
    for learner in LEARNERS:
        base = eval_df[eval_df.model == f"{learner}_sum_of_team_heads"]
        for candidate_name in ("direct_total_head", "walkforward_total_blend"):
            candidate = eval_df[eval_df.model == f"{learner}_{candidate_name}"]
            key = f"{learner}_{candidate_name}"
            overall_boot[key] = paired_boot(candidate, base, seed=SEED+len(key))
            hc = hold[hold.model == key]
            hb = hold[hold.model == f"{learner}_sum_of_team_heads"]
            hold_boot[key] = paired_boot(hc, hb, seed=SEED+100+len(key))
            if candidate_name == "walkforward_total_blend":
                keys.append(key)
                pvals.append(hold_boot[key]["two_sided_bootstrap_sign_probability"])
    for key, adjusted in zip(keys, holm(pvals)):
        hold_boot[key]["holm_adjusted_p"] = float(adjusted)
    report = {
        "protocol": "Expanding walk-forward by season. Train separate home-points, away-points and direct-total regressors. The total blend weight is selected from prior seasons' out-of-fold predictions only, then frozen for the next season. No holdout tuning.",
        "evaluation_games_per_model": int(eval_df.groupby("model").size().iloc[0]),
        "independent_2026_holdout_games_per_model": int(hold.groupby("model").size().iloc[0]),
        "feature_count": len(feature_cols), "learners": list(LEARNERS),
        "overall_metrics": overall, "holdout_2026_metrics": hold_metrics,
        "overall_paired_date_cluster_bootstrap_20000": overall_boot,
        "holdout_paired_date_cluster_bootstrap_20000": hold_boot,
        "season_weight_decisions": decisions,
        "notes": [
            "All games retained; same feature set and expanding folds across all heads.",
            "Direct total head predicts actual_total_points directly; it is not computed from team scores.",
            "Team home/away predictions remain independent and unchanged across total-head variants.",
            "No odds, spreads, totals lines, moneyline, or market-derived features.",
            "Research-only. No production app or football Poisson files changed."
        ]
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status":"success","evaluation_games_per_model":report["evaluation_games_per_model"],
        "holdout_games_per_model":report["independent_2026_holdout_games_per_model"],
        "overall":overall,"holdout_2026":hold_metrics,"holdout_bootstrap":hold_boot}, indent=2))

if __name__ == "__main__":
    main()
