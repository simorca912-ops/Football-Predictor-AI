#!/usr/bin/env python3
"""NBA pregame matchup classification and within-segment specialist benchmark."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED = ROOT / "nba_matchup_classification_predictions.csv"
METRICS = ROOT / "nba_matchup_classification_metrics.json"
MIN_SEGMENT_TRAIN = 500
REPS = 5000

def numeric(frame, name):
    if name not in frame:
        return pd.Series(np.nan, index=frame.index, dtype=float)
    return pd.to_numeric(frame[name], errors="coerce")

def matchup_axes(frame):
    pace = (numeric(frame, "home_pace_avg_10") + numeric(frame, "away_pace_avg_10")) / 2
    home_net = numeric(frame, "home_ortg_avg_10") - numeric(frame, "home_drtg_avg_10")
    away_net = numeric(frame, "away_ortg_avg_10") - numeric(frame, "away_drtg_avg_10")
    mismatch = (home_net - away_net).abs()
    return pace, mismatch

def fit_segment_labels(train, test):
    train_pace, train_gap = matchup_axes(train)
    test_pace, test_gap = matchup_axes(test)
    # NBA pace has a long-term upward trend. Use only the latest three
    # completed seasons in the training window to define the current pace
    # regimes, otherwise old low-pace seasons can push the lower tertile
    # below every modern test game and silently erase the "slow" class.
    recent_seasons = sorted(pd.to_numeric(train["season"], errors="coerce").dropna().unique())[-3:]
    reference_mask = train["season"].isin(recent_seasons).to_numpy()
    pace_reference = train_pace.to_numpy(float)[reference_mask]
    gap_reference = train_gap.to_numpy(float)[reference_mask]
    p1, p2 = np.nanquantile(pace_reference, [1/3, 2/3])
    gmid = float(np.nanmedian(gap_reference))
    def label(pace, gap):
        pace_band = np.where(pace <= p1, "slow", np.where(pace >= p2, "fast", "medium"))
        balance = np.where(gap <= gmid, "balanced", "mismatch")
        out = np.char.add(np.char.add(pace_band.astype(str), "_"), balance.astype(str))
        invalid = ~np.isfinite(np.asarray(pace, float)) | ~np.isfinite(np.asarray(gap, float))
        out[invalid] = "unknown"
        return out
    return label(train_pace.to_numpy(float), train_gap.to_numpy(float)), label(test_pace.to_numpy(float), test_gap.to_numpy(float)), {
        "pace_q33": float(p1), "pace_q67": float(p2), "strength_gap_median": gmid, "pace_reference_seasons": [int(x) for x in recent_seasons]
    }

def metrics(g):
    eh = np.abs(g.pred_home - g.actual_home)
    ea = np.abs(g.pred_away - g.actual_away)
    et = np.abs(g.pred_total - g.actual_total)
    return {
        "games": int(len(g)),
        "home_mae_points": float(eh.mean()),
        "away_mae_points": float(ea.mean()),
        "total_mae_points": float(et.mean()),
        "total_within_4_pct": float(np.mean(et <= 4) * 100),
        "total_within_8_pct": float(np.mean(et <= 8) * 100),
        "total_within_12_pct": float(np.mean(et <= 12) * 100),
        "total_over_16_pct": float(np.mean(et > 16) * 100),
        "total_error_buckets_pct": {
            "0_to_4": float(np.mean(et <= 4) * 100),
            "over_4_to_8": float(np.mean((et > 4) & (et <= 8)) * 100),
            "over_8_to_12": float(np.mean((et > 8) & (et <= 12)) * 100),
            "over_12_to_16": float(np.mean((et > 12) & (et <= 16)) * 100),
            "over_16": float(np.mean(et > 16) * 100)
        }
    }

def paired_boot(frame, candidate, baseline, reps=REPS, seed=20261213):
    a = frame[frame.model == candidate].set_index(["game_date", "game_id"])
    b = frame[frame.model == baseline].set_index(["game_date", "game_id"])
    ix = a.index.intersection(b.index)
    if len(ix) != len(a) or len(ix) != len(b):
        raise RuntimeError("Paired model cohorts differ")
    ea = np.abs(a.loc[ix, "pred_total"].to_numpy(float) - a.loc[ix, "actual_total"].to_numpy(float))
    eb = np.abs(b.loc[ix, "pred_total"].to_numpy(float) - b.loc[ix, "actual_total"].to_numpy(float))
    d = ea - eb
    dates = np.asarray([str(z[0]) for z in ix])
    unique = np.unique(dates)
    groups = {day: np.flatnonzero(dates == day) for day in unique}
    rng = np.random.default_rng(seed)
    boot = np.empty(reps)
    for k in range(reps):
        sampled = rng.choice(unique, size=len(unique), replace=True)
        ids = np.concatenate([groups[x] for x in sampled])
        boot[k] = d[ids].mean()
    return {
        "candidate_minus_baseline_total_mae_points": float(d.mean()),
        "ci95": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))],
        "games": int(len(ix)),
        "interpretation": "Negative favors specialist; interval crossing zero is inconclusive."
    }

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
    outputs = []
    fold_notes = []
    for season in range(2018, 2027):
        train = df[df.season < season].copy()
        test = df[df.season == season].copy()
        if len(train) < 1500 or test.empty:
            continue
        train_labels, test_labels, thresholds = fit_segment_labels(train, test)
        train["_segment"] = train_labels
        test["_segment"] = test_labels
        Xtr, Xte = train[feature_cols], test[feature_cols]
        actual_h = test.actual_home_points.to_numpy(float)
        actual_a = test.actual_away_points.to_numpy(float)
        actual_t = test.actual_total_points.to_numpy(float)
        fold_note = {"season": int(season), "train_games": int(len(train)), "test_games": int(len(test)),
                     "thresholds_from_prior_three_seasons_only": thresholds, "pace_reference_seasons": thresholds["pace_reference_seasons"], "segment_counts_test": test._segment.value_counts().to_dict(),
                     "learners": {}}
        for learner in LEARNERS:
            global_predictions = {}
            for side, label_col in (("home", "actual_home_points"), ("away", "actual_away_points")):
                model = make_model(learner, feature_cols, SEED)
                model.fit(Xtr, train[label_col].to_numpy(float))
                global_predictions[side] = np.asarray(model.predict(Xte), dtype=float)
            specialist_predictions = {side: np.full(len(test), np.nan) for side in ("home", "away")}
            segment_train_counts = train._segment.value_counts().to_dict()
            for segment in sorted(set(test._segment) - {"unknown"}):
                tr_mask = train._segment.to_numpy() == segment
                te_mask = test._segment.to_numpy() == segment
                n_segment = int(tr_mask.sum())
                if n_segment < MIN_SEGMENT_TRAIN:
                    for side in ("home", "away"):
                        specialist_predictions[side][te_mask] = global_predictions[side][te_mask]
                    continue
                for side, label_col in (("home", "actual_home_points"), ("away", "actual_away_points")):
                    model = make_model(learner, feature_cols, SEED)
                    model.fit(train.loc[tr_mask, feature_cols], train.loc[tr_mask, label_col].to_numpy(float))
                    specialist_predictions[side][te_mask] = np.asarray(model.predict(test.loc[te_mask, feature_cols]), dtype=float)
            unknown = test._segment.to_numpy() == "unknown"
            for side in ("home", "away"):
                specialist_predictions[side][unknown] = global_predictions[side][unknown]
            for model_name, pair in (
                (f"{learner}_global", global_predictions),
                (f"{learner}_segment_specialist", specialist_predictions)
            ):
                outputs.append(pd.DataFrame({
                    "model": model_name, "learner": learner, "season": int(season),
                    "game_id": test.game_id.astype(str).to_numpy(), "game_date": test.game_date.astype(str).to_numpy(),
                    "segment": test._segment.to_numpy(), "actual_home": actual_h, "actual_away": actual_a,
                    "actual_total": actual_t, "pred_home": pair["home"], "pred_away": pair["away"],
                    "pred_total": pair["home"] + pair["away"]
                }))
            fold_note["learners"][learner] = {
                "segment_training_counts": {k: int(v) for k, v in segment_train_counts.items()},
                "fallback_segments_below_minimum": sorted(k for k in set(test._segment) - {"unknown"} if segment_train_counts.get(k, 0) < MIN_SEGMENT_TRAIN)
            }
        fold_notes.append(fold_note)
    pred = pd.concat(outputs, ignore_index=True)
    eval_df = pred[pred.season.between(2019, 2026)].copy()
    model_counts = eval_df.groupby(["season", "game_id"]).model.nunique()
    expected = int(eval_df.model.nunique())
    valid = set(model_counts[model_counts == expected].index)
    eval_df = eval_df[[(int(s), str(g)) in valid for s, g in zip(eval_df.season, eval_df.game_id)]].copy()
    if eval_df.groupby("model").size().nunique() != 1:
        raise RuntimeError("Unequal common evaluation cohorts")
    pred.to_csv(PRED, index=False)
    hold = eval_df[eval_df.season == 2026].copy()
    overall = {name: metrics(group) for name, group in eval_df.groupby("model")}
    holdout = {name: metrics(group) for name, group in hold.groupby("model")}
    by_segment = {}
    for (model, segment), group in eval_df.groupby(["model", "segment"]):
        by_segment.setdefault(model, {})[segment] = metrics(group)
    comparisons = {}
    holdout_comparisons = {}
    for learner in LEARNERS:
        base, candidate = f"{learner}_global", f"{learner}_segment_specialist"
        comparisons[learner] = paired_boot(eval_df, candidate, base, seed=20261213 + len(learner))
        holdout_comparisons[learner] = paired_boot(hold, candidate, base, seed=20261214 + len(learner))
    result = {
        "protocol": "Expanding-window walk-forward. Six primary segments are formed from pregame expected pace tertiles crossed with pregame absolute net-rating-gap median. Thresholds are calculated only from the latest three completed prior seasons to adapt to league pace drift. Specialists train only on prior matches in their segment; segments with fewer than 500 training games fall back to the global model. All test matches remain included.",
        "evaluation_games_per_model": int(eval_df.groupby("model").size().iloc[0]),
        "holdout_2026_games_per_model": int(hold.groupby("model").size().iloc[0]),
        "feature_count": len(feature_cols),
        "minimum_segment_training_games": MIN_SEGMENT_TRAIN,
        "overall": overall,
        "final_2026_holdout": holdout,
        "by_segment_2019_2026": by_segment,
        "paired_date_cluster_bootstrap_5000": comparisons,
        "holdout_paired_date_cluster_bootstrap_5000": holdout_comparisons,
        "fold_notes": fold_notes,
        "notes": [
            "Segment labels use only rolling pregame pace and rolling net-rating gap, with cutoffs fitted on prior seasons.",
            "No odds, spreads, totals lines, moneyline, or market-derived data are used.",
            "Percentages are error-band shares, not win rates or betting success.",
            "This is research-only and does not modify or activate any production model."
        ]
    }
    METRICS.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({"status": "success", "models": len(overall), "games_per_model": result["evaluation_games_per_model"],
                      "holdout_games": result["holdout_2026_games_per_model"], "segments": sorted(eval_df.segment.unique().tolist()),
                      "features": len(feature_cols)}, indent=2))

if __name__ == "__main__":
    main()
