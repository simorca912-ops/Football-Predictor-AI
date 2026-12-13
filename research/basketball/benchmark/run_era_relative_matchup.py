#!/usr/bin/env python3
"""Era-relative NBA matchup specialists: expanding, trailing-3-season and trailing-5-season thresholds."""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from run_adaptive_ensemble import make_model, LABELS, META, SEED, LEARNERS

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
PRED = ROOT / "nba_era_relative_matchup_predictions.csv"
METRICS = ROOT / "nba_era_relative_matchup_metrics.json"
MIN_SEGMENT_TRAIN = 500
REPS = 5000
WINDOWS = {"expanding": None, "trailing_3_seasons": 3, "trailing_5_seasons": 5}

def numeric(frame, name):
    if name not in frame:
        return pd.Series(np.nan, index=frame.index, dtype=float)
    return pd.to_numeric(frame[name], errors="coerce")

def matchup_axes(frame):
    pace = (numeric(frame, "home_pace_avg_10") + numeric(frame, "away_pace_avg_10")) / 2
    home_net = numeric(frame, "home_ortg_avg_10") - numeric(frame, "home_drtg_avg_10")
    away_net = numeric(frame, "away_ortg_avg_10") - numeric(frame, "away_drtg_avg_10")
    return pace, (home_net - away_net).abs()

def threshold_reference(df, season, window):
    prior = df[df.season < season]
    seasons = sorted(prior.season.dropna().unique().tolist())
    if window is not None:
        seasons = seasons[-window:]
        prior = prior[prior.season.isin(seasons)]
    pace, gap = matchup_axes(prior)
    valid_pace = pace[np.isfinite(pace)]
    valid_gap = gap[np.isfinite(gap)]
    if len(valid_pace) < 300 or len(valid_gap) < 300:
        raise RuntimeError(f"Insufficient prior data for season={season}, window={window}")
    return {
        "pace_q33": float(valid_pace.quantile(1/3)),
        "pace_q67": float(valid_pace.quantile(2/3)),
        "strength_gap_median": float(valid_gap.median()),
        "reference_seasons": [int(x) for x in seasons],
        "reference_games": int(len(prior))
    }

def apply_labels(frame, thresholds):
    pace, gap = matchup_axes(frame)
    p = pace.to_numpy(float); g = gap.to_numpy(float)
    out = np.full(len(frame), "unknown", dtype=object)
    valid = np.isfinite(p) & np.isfinite(g)
    labels = np.where(p[valid] <= thresholds["pace_q33"], "slow",
             np.where(p[valid] >= thresholds["pace_q67"], "fast", "medium"))
    balance = np.where(g[valid] <= thresholds["strength_gap_median"], "balanced", "mismatch")
    out[valid] = np.char.add(np.char.add(labels.astype(str), "_"), balance.astype(str))
    return out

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
    diff = ea - eb
    dates = np.asarray([str(z[0]) for z in ix])
    unique = np.unique(dates)
    groups = {day: np.flatnonzero(dates == day) for day in unique}
    rng = np.random.default_rng(seed)
    boot = np.empty(reps)
    for k in range(reps):
        sampled = rng.choice(unique, size=len(unique), replace=True)
        ids = np.concatenate([groups[x] for x in sampled])
        boot[k] = diff[ids].mean()
    return {
        "candidate_minus_global_total_mae_points": float(diff.mean()),
        "ci95": [float(np.quantile(boot, .025)), float(np.quantile(boot, .975))],
        "games": int(len(ix)),
        "interpretation": "Negative favors era-relative specialist; interval must exclude zero to support a reliable gain."
    }

def main():
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    required = set(LABELS + ["season", "game_id", "game_date"])
    missing = sorted(required - set(df.columns))
    if missing: raise RuntimeError(f"Missing required columns: {missing}")
    if df.game_id.astype(str).duplicated().any(): raise RuntimeError("Duplicate game IDs")
    feature_cols = [c for c in df.columns if c not in set(LABELS + META + ["season"]) and not c.startswith("actual_")]
    forbidden = [c for c in feature_cols if any(t in c.lower() for t in ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker"))]
    if forbidden: raise RuntimeError(f"Forbidden market columns: {forbidden}")
    df = df.replace([np.inf, -np.inf], np.nan)
    seasons = sorted(int(x) for x in df.season.dropna().unique() if 2018 <= int(x) <= 2026)
    outputs, fold_notes = [], []
    for season in seasons:
        train = df[df.season < season].copy()
        test = df[df.season == season].copy()
        if len(train) < 1500 or test.empty: continue
        Xtr, Xte = train[feature_cols], test[feature_cols]
        actual_h = test.actual_home_points.to_numpy(float)
        actual_a = test.actual_away_points.to_numpy(float)
        actual_t = test.actual_total_points.to_numpy(float)
        fold = {"season": season, "train_games": len(train), "test_games": len(test), "windows": {}}
        # Historical training labels are generated using only information preceding each historical season.
        train_labels_by_window = {}
        test_labels_by_window = {}
        for window_name, window in WINDOWS.items():
            test_thresholds = threshold_reference(df, season, window)
            test_labels_by_window[window_name] = apply_labels(test, test_thresholds)
            historical_labels = np.full(len(train), "unknown", dtype=object)
            train_positions = {idx: pos for pos, idx in enumerate(train.index)}
            season_counts = {}
            for hist_season in sorted(int(x) for x in train.season.unique()):
                hist = train[train.season == hist_season]
                try:
                    hist_thresholds = threshold_reference(df, hist_season, window)
                except RuntimeError:
                    continue
                labels = apply_labels(hist, hist_thresholds)
                positions = np.asarray([train_positions[i] for i in hist.index], dtype=int)
                historical_labels[positions] = labels
                season_counts[str(hist_season)] = {
                    "reference_seasons": hist_thresholds["reference_seasons"],
                    "counts": pd.Series(labels).value_counts().to_dict()
                }
            train_labels_by_window[window_name] = historical_labels
            fold["windows"][window_name] = {
                "test_thresholds": test_thresholds,
                "test_segment_counts": pd.Series(test_labels_by_window[window_name]).value_counts().to_dict(),
                "historical_label_seasons": len(season_counts)
            }
        for learner in LEARNERS:
            global_pair = {}
            for side, label_col in (("home", "actual_home_points"), ("away", "actual_away_points")):
                model = make_model(learner, feature_cols, SEED)
                model.fit(Xtr, train[label_col].to_numpy(float))
                global_pair[side] = np.asarray(model.predict(Xte), dtype=float)
            global_name = f"{learner}_global"
            outputs.append(pd.DataFrame({
                "model": global_name, "learner": learner, "window": "global",
                "season": season, "game_id": test.game_id.astype(str).to_numpy(),
                "game_date": test.game_date.astype(str).to_numpy(),
                "segment": "all", "actual_home": actual_h, "actual_away": actual_a,
                "actual_total": actual_t, "pred_home": global_pair["home"],
                "pred_away": global_pair["away"], "pred_total": global_pair["home"] + global_pair["away"]
            }))
            for window_name in WINDOWS:
                train_segments = train_labels_by_window[window_name]
                test_segments = test_labels_by_window[window_name]
                specialist_pair = {side: np.full(len(test), np.nan) for side in ("home", "away")}
                segment_counts = pd.Series(train_segments).value_counts().to_dict()
                fallback = []
                for segment in sorted(set(test_segments) - {"unknown"}):
                    tr_mask = train_segments == segment
                    te_mask = test_segments == segment
                    n = int(tr_mask.sum())
                    if n < MIN_SEGMENT_TRAIN:
                        fallback.append(segment)
                        for side in ("home", "away"):
                            specialist_pair[side][te_mask] = global_pair[side][te_mask]
                        continue
                    for side, label_col in (("home", "actual_home_points"), ("away", "actual_away_points")):
                        model = make_model(learner, feature_cols, SEED)
                        model.fit(train.loc[tr_mask, feature_cols], train.loc[tr_mask, label_col].to_numpy(float))
                        specialist_pair[side][te_mask] = np.asarray(model.predict(test.loc[te_mask, feature_cols]), dtype=float)
                unknown = test_segments == "unknown"
                for side in ("home", "away"):
                    specialist_pair[side][unknown] = global_pair[side][unknown]
                name = f"{learner}_{window_name}_specialist"
                outputs.append(pd.DataFrame({
                    "model": name, "learner": learner, "window": window_name,
                    "season": season, "game_id": test.game_id.astype(str).to_numpy(),
                    "game_date": test.game_date.astype(str).to_numpy(),
                    "segment": test_segments, "actual_home": actual_h, "actual_away": actual_a,
                    "actual_total": actual_t, "pred_home": specialist_pair["home"],
                    "pred_away": specialist_pair["away"], "pred_total": specialist_pair["home"] + specialist_pair["away"]
                }))
                fold["windows"][window_name].setdefault("learners", {})[learner] = {
                    "train_segment_counts": {k: int(v) for k, v in segment_counts.items()},
                    "fallback_segments": fallback
                }
        fold_notes.append(fold)
    pred = pd.concat(outputs, ignore_index=True)
    eval_df = pred[pred.season.between(2019, 2026)].copy()
    counts = eval_df.groupby(["season", "game_id"]).model.nunique()
    expected = int(eval_df.model.nunique())
    valid = set(counts[counts == expected].index)
    eval_df = eval_df[[(int(s), str(g)) in valid for s, g in zip(eval_df.season, eval_df.game_id)]].copy()
    if eval_df.groupby("model").size().nunique() != 1: raise RuntimeError("Unequal common evaluation cohorts")
    eval_df.to_csv(PRED, index=False)
    hold = eval_df[eval_df.season == 2026].copy()
    overall = {name: metrics(group) for name, group in eval_df.groupby("model")}
    holdout = {name: metrics(group) for name, group in hold.groupby("model")}
    by_segment = {name: {seg: metrics(g) for seg, g in part.groupby("segment")}
                  for name, part in eval_df[eval_df.segment != "all"].groupby("model")}
    comparisons, hold_comparisons = {}, {}
    for learner in LEARNERS:
        base = f"{learner}_global"
        for window_name in WINDOWS:
            candidate = f"{learner}_{window_name}_specialist"
            comparisons[candidate] = paired_boot(eval_df, candidate, base, seed=20261213 + len(candidate))
            hold_comparisons[candidate] = paired_boot(hold, candidate, base, seed=20261214 + len(candidate))
    result = {
        "protocol": "Expanding-window walk-forward. Three segmentation policies compared: all prior seasons, trailing 3 completed seasons, trailing 5 completed seasons. Every historical game's segment label is computed using only seasons preceding that game's own season; test labels use only prior seasons. Six pace×strength groups. Specialists fall back to global predictions when segment training count <500. All test games retained.",
        "evaluation_games_per_model": int(eval_df.groupby("model").size().iloc[0]),
        "holdout_2026_games_per_model": int(hold.groupby("model").size().iloc[0]),
        "feature_count": len(feature_cols),
        "windows": list(WINDOWS),
        "minimum_segment_training_games": MIN_SEGMENT_TRAIN,
        "overall": overall, "final_2026_holdout": holdout,
        "by_segment_2019_2026": by_segment,
        "paired_date_cluster_bootstrap_5000": comparisons,
        "holdout_paired_date_cluster_bootstrap_5000": hold_comparisons,
        "fold_notes": fold_notes,
        "notes": ["No odds, spreads, totals lines, moneyline, or market-derived data are used.",
                  "Percentages are total-score error-band shares, not win rates.",
                  "Research-only. No production model, app screen, or football Poisson file is changed."]
    }
    METRICS.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps({"status":"success","models":len(overall),
        "games_per_model":result["evaluation_games_per_model"],
        "holdout_games":result["holdout_2026_games_per_model"],
        "features":len(feature_cols),"windows":list(WINDOWS)}, indent=2))

if __name__ == "__main__":
    main()
