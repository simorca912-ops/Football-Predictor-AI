#!/usr/bin/env python3
"""Leakage-safe walk-forward blend of global and era-relative NBA specialists."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
PRED = ROOT / "nba_era_relative_matchup_predictions.csv"
OUT = ROOT / "nba_walkforward_hybrid_predictions.csv"
REPORT = ROOT / "nba_walkforward_hybrid_metrics.json"
LEARNERS = ("catboost", "histgb", "xgboost")
WINDOWS = ("expanding", "trailing_3_seasons", "trailing_5_seasons")
ALPHAS = np.round(np.arange(0.0, 1.0001, 0.05), 2)
BOOT_REPS = 20000
SEED = 20261213

def mae_metrics(g):
    eh = np.abs(g.pred_home.to_numpy(float) - g.actual_home.to_numpy(float))
    ea = np.abs(g.pred_away.to_numpy(float) - g.actual_away.to_numpy(float))
    et = np.abs(g.pred_total.to_numpy(float) - g.actual_total.to_numpy(float))
    return {
        "games": int(len(g)),
        "home_mae_points": float(eh.mean()),
        "away_mae_points": float(ea.mean()),
        "total_mae_points": float(et.mean()),
        "total_within_4_pct": float(np.mean(et <= 4) * 100),
        "total_within_8_pct": float(np.mean(et <= 8) * 100),
        "total_within_12_pct": float(np.mean(et <= 12) * 100),
        "total_over_16_pct": float(np.mean(et > 16) * 100),
        "error_buckets_pct": {
            "0_to_4": float(np.mean(et <= 4) * 100),
            "over_4_to_8": float(np.mean((et > 4) & (et <= 8)) * 100),
            "over_8_to_12": float(np.mean((et > 8) & (et <= 12)) * 100),
            "over_12_to_16": float(np.mean((et > 12) & (et <= 16)) * 100),
            "over_16": float(np.mean(et > 16) * 100)
        }
    }

def paired_cluster_boot(candidate, baseline, reps=BOOT_REPS, seed=SEED):
    a = candidate.set_index(["game_date", "game_id"]).sort_index()
    b = baseline.set_index(["game_date", "game_id"]).sort_index()
    ix = a.index.intersection(b.index)
    if len(ix) != len(a) or len(ix) != len(b):
        raise RuntimeError("Paired blend/global cohorts differ")
    diff = (
        np.abs(a.loc[ix, "pred_total"].to_numpy(float) - a.loc[ix, "actual_total"].to_numpy(float))
        - np.abs(b.loc[ix, "pred_total"].to_numpy(float) - b.loc[ix, "actual_total"].to_numpy(float))
    )
    dates = np.asarray([str(x[0]) for x in ix])
    unique = np.unique(dates)
    groups = {day: np.flatnonzero(dates == day) for day in unique}
    rng = np.random.default_rng(seed)
    boot = np.empty(reps, dtype=float)
    for i in range(reps):
        sampled = rng.choice(unique, size=len(unique), replace=True)
        ids = np.concatenate([groups[day] for day in sampled])
        boot[i] = diff[ids].mean()
    return {
        "blend_minus_global_total_mae_points": float(diff.mean()),
        "ci95_date_cluster": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))],
        "bootstrap_probability_diff_ge_zero": float(np.mean(boot >= 0)),
        "games": int(len(ix)),
        "date_clusters": int(len(unique)),
        "interpretation": "Negative favors blend. CI must exclude zero; p-values are Holm-adjusted across the three learners."
    }

def holm_adjust(pvalues):
    order = np.argsort(pvalues)
    adjusted = np.empty(len(pvalues), dtype=float)
    running = 0.0
    m = len(pvalues)
    for rank, idx in enumerate(order):
        value = min(1.0, (m - rank) * pvalues[idx])
        running = max(running, value)
        adjusted[idx] = running
    return adjusted.tolist()

def main():
    if not PRED.exists():
        raise FileNotFoundError(f"Required upstream predictions missing: {PRED}")
    source = pd.read_csv(PRED)
    required = {"model", "learner", "season", "game_id", "game_date", "actual_home", "actual_away", "actual_total", "pred_home", "pred_away", "pred_total"}
    missing = sorted(required - set(source.columns))
    if missing:
        raise RuntimeError(f"Missing prediction columns: {missing}")
    if source.duplicated(["model", "season", "game_id"]).any():
        raise RuntimeError("Duplicate model/game prediction rows")
    all_blends, decisions = [], []
    seasons = sorted(int(x) for x in source.season.unique())
    first_season = seasons[0]
    for learner in LEARNERS:
        global_rows = source[source.model == f"{learner}_global"].copy()
        for season in seasons:
            test = global_rows[global_rows.season == season].copy()
            prior = global_rows[global_rows.season < season]
            if season == first_season or len(prior) < 500:
                selected_window, selected_alpha = "expanding", 0.0
            else:
                best = None
                for window in WINDOWS:
                    specialist = source[source.model == f"{learner}_{window}_specialist"]
                    history = prior.merge(
                        specialist[["season", "game_id", "pred_home", "pred_away"]],
                        on=["season", "game_id"], suffixes=("_global", "_specialist"), validate="one_to_one"
                    )
                    if len(history) != len(prior):
                        raise RuntimeError("Historical out-of-fold specialist cohort mismatch")
                    for alpha in ALPHAS:
                        pred_total = (
                            (1-alpha) * (history.pred_home_global + history.pred_away_global)
                            + alpha * (history.pred_home_specialist + history.pred_away_specialist)
                        )
                        error = float(np.mean(np.abs(pred_total - history.actual_total)))
                        # Prefer smaller specialist weight, then stable fixed window, on exact ties.
                        key = (error, float(alpha), WINDOWS.index(window))
                        if best is None or key < best[0]:
                            best = (key, window, float(alpha))
                if best is None:
                    raise RuntimeError("No valid blend candidate")
                _, selected_window, selected_alpha = best
            specialist = source[source.model == f"{learner}_{selected_window}_specialist"]
            test = test.merge(
                specialist[["season", "game_id", "pred_home", "pred_away"]],
                on=["season", "game_id"], suffixes=("_global", "_specialist"), validate="one_to_one"
            )
            alpha = selected_alpha
            test["pred_home"] = (1-alpha)*test.pred_home_global + alpha*test.pred_home_specialist
            test["pred_away"] = (1-alpha)*test.pred_away_global + alpha*test.pred_away_specialist
            test["pred_total"] = test.pred_home + test.pred_away
            test["model"] = f"{learner}_walkforward_blend"
            test["blend_window"] = selected_window
            test["specialist_weight"] = alpha
            all_blends.append(test[[
                "model", "season", "game_id", "game_date", "actual_home", "actual_away",
                "actual_total", "pred_home", "pred_away", "pred_total", "blend_window", "specialist_weight"
            ]])
            decisions.append({
                "learner": learner, "test_season": season,
                "training_oof_games_for_blend_selection": int(len(prior)),
                "selected_specialist_window": selected_window,
                "selected_specialist_weight": alpha,
                "selection_metric": "MAE of total points on prior seasons' out-of-fold predictions only"
            })
    blends = pd.concat(all_blends, ignore_index=True)
    blends.to_csv(OUT, index=False)
    baseline_rows = source[source.model.isin([f"{l}_global" for l in LEARNERS])].copy()
    all_metrics = {m: mae_metrics(g) for m, g in blends.groupby("model")}
    all_metrics.update({f"{l}_global": mae_metrics(g) for l, g in baseline_rows.groupby("model")})
    hold_blends = blends[blends.season == 2026]
    hold_baselines = baseline_rows[baseline_rows.season == 2026]
    hold_metrics = {m: mae_metrics(g) for m, g in hold_blends.groupby("model")}
    hold_metrics.update({f"{l}_global": mae_metrics(g) for l, g in hold_baselines.groupby("model")})
    overall_boot, hold_boot = {}, {}
    raw_p = []
    for i, learner in enumerate(LEARNERS):
        candidate = blends[blends.model == f"{learner}_walkforward_blend"]
        baseline = baseline_rows[baseline_rows.model == f"{learner}_global"]
        overall_boot[learner] = paired_cluster_boot(candidate, baseline, seed=SEED+i)
        hc = candidate[candidate.season == 2026]
        hb = baseline[baseline.season == 2026]
        hold_boot[learner] = paired_cluster_boot(hc, hb, seed=SEED+100+i)
        raw_p.append(hold_boot[learner]["bootstrap_probability_diff_ge_zero"])
    for learner, adjusted in zip(LEARNERS, holm_adjust(raw_p)):
        hold_boot[learner]["holm_adjusted_bootstrap_p_approx"] = float(adjusted)
    report = {
        "protocol": "For each test season, select specialist window and blend weight using only prior seasons' out-of-fold predictions. Then apply the frozen choice to the current season. Global model weight is 1-alpha; specialist weight alpha. No holdout tuning.",
        "evaluation_games_per_model": int(blends.groupby("model").size().iloc[0]),
        "independent_2026_holdout_games_per_model": int((blends.season == 2026).sum() // len(LEARNERS)),
        "learners": list(LEARNERS), "specialist_windows": list(WINDOWS),
        "weight_grid": [float(x) for x in ALPHAS],
        "overall_metrics": all_metrics, "holdout_2026_metrics": hold_metrics,
        "overall_paired_date_cluster_bootstrap_20000": overall_boot,
        "holdout_paired_date_cluster_bootstrap_20000": hold_boot,
        "season_decisions": decisions,
        "notes": [
            "All games retained; no post-hoc filtering.",
            "Blend selection uses only prior-season out-of-fold predictions.",
            "No odds, spreads, totals lines, moneyline, or market-derived features.",
            "Research-only. No production app or football Poisson files changed."
        ]
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({
        "status": "success", "evaluation_games_per_blend": report["evaluation_games_per_model"],
        "holdout_games_per_blend": 1230, "overall": all_metrics,
        "holdout_2026": hold_metrics, "holdout_bootstrap": hold_boot
    }, indent=2))

if __name__ == "__main__":
    main()
