#!/usr/bin/env python3
"""Walk-forward NBA opponent strength, defense and low-scoring context ablations."""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd
from pandas.api.types import is_numeric_dtype
from sklearn.metrics import mean_absolute_error, mean_squared_error
from run_opponent_strength_training import (
    DATA, ROOT, add_matchup_tiers, make_model, FIRST_TEST_SEASON,
    LAST_TEST_SEASON, MIN_TIER_TRAIN_GAMES, LABELS, META
)

OUT = ROOT / "nba_opponent_defense_low_scoring_predictions.csv"
REPORT = ROOT / "nba_opponent_defense_low_scoring_metrics.json"
TARGETS = {
    "home_points": "actual_home_points",
    "away_points": "actual_away_points",
    "total_points": "actual_total_points",
}
MIN_CONTEXT_GAMES = 500
FAMILIES = ("strength", "opponent_defense", "opponent_scoring")

def target_context_values(df: pd.DataFrame, target: str, family: str) -> pd.Series:
    """Rank opponent profiles against all teams playing that date, pregame-only."""
    work = df.copy()
    home_def = work["home_allowed_avg_10"].fillna(work["home_season_allowed_avg"])
    away_def = work["away_allowed_avg_10"].fillna(work["away_season_allowed_avg"])
    home_score = work["home_pts_avg_10"].fillna(work["home_season_pts_avg"])
    away_score = work["away_pts_avg_10"].fillna(work["away_season_pts_avg"])

    def paired_league_pct(home_values: pd.Series, away_values: pd.Series):
        dates = pd.concat([work["game_date"], work["game_date"]], ignore_index=True)
        vals = pd.concat([home_values.reset_index(drop=True),
                          away_values.reset_index(drop=True)], ignore_index=True)
        ranks = vals.groupby(dates).rank(pct=True, ascending=True)
        n = len(work)
        return (pd.Series(ranks.iloc[:n].to_numpy(), index=work.index),
                pd.Series(ranks.iloc[n:].to_numpy(), index=work.index))

    home_def_pct, away_def_pct = paired_league_pct(home_def, away_def)
    home_score_pct, away_score_pct = paired_league_pct(home_score, away_score)

    if target == "home_points":
        return away_def_pct if family == "opponent_defense" else away_score_pct
    if target == "away_points":
        return home_def_pct if family == "opponent_defense" else home_score_pct
    if family == "opponent_defense":
        return pd.concat([home_def_pct, away_def_pct], axis=1).mean(axis=1)
    return pd.concat([home_score_pct, away_score_pct], axis=1).mean(axis=1)

def assign_bins(train_values: pd.Series, values: pd.Series, family: str):
    # Same-date league percentiles remove era-level scoring drift. For team
    # totals, the context is the mean of two team percentiles, so its own
    # training distribution must define the quartile cutoffs rather than
    # reusing fixed 0.25/0.75 cutoffs on that averaged value.
    train_numeric = pd.to_numeric(train_values, errors="coerce")
    values_numeric = pd.to_numeric(values, errors="coerce")
    q25, q75 = train_numeric.quantile([0.25, 0.75]).tolist()
    if family == "opponent_defense":
        labels = np.select([values_numeric <= q25, values_numeric >= q75],
                           ["strong_defense", "weak_defense"], default="average_defense")
    else:
        labels = np.select([values_numeric <= q25, values_numeric >= q75],
                           ["low_scoring_opponent", "high_scoring_opponent"],
                           default="average_scoring_opponent")
    labels = pd.Series(labels, index=values.index, dtype="object")
    labels.loc[values_numeric.isna()] = "unknown_context"
    return labels, {
        "q25": float(q25), "q75": float(q75),
        "definition": "training-only quartiles of same-date league-relative context"
    }

def main():
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    df = add_matchup_tiers(df.replace([np.inf, -np.inf], np.nan))
    excluded = LABELS | META | {
        "season", "game_date", "matchup_tier", "home_context", "home_strength",
        "away_strength", "strength_gap", "home_offense", "away_offense"
    }
    features = [c for c in df.columns if c not in excluded]
    cat_cols = [c for c in features if not is_numeric_dtype(df[c].dtype)]
    num_cols = [c for c in features if is_numeric_dtype(df[c].dtype)]
    output, season_meta = [], {}
    threshold_log = {}
    for season in range(FIRST_TEST_SEASON, LAST_TEST_SEASON + 1):
        train, test = df[df.season < season].copy(), df[df.season == season].copy()
        if len(train) < 1500 or test.empty:
            continue
        season_meta[str(season)] = {"train_games": int(len(train)), "test_games": int(len(test))}
        # Do not feed columns that are entirely missing in this training fold.
        # In particular, archived injury statuses are sparse in early seasons;
        # a status absent from training cannot be learned by the model.
        season_features = [c for c in features if train[c].notna().any()]
        season_cat_cols = [c for c in season_features if not is_numeric_dtype(train[c].dtype)]
        season_num_cols = [c for c in season_features if is_numeric_dtype(train[c].dtype)]
        season_meta[str(season)]["features_used"] = len(season_features)
        season_meta[str(season)]["all_missing_features_dropped"] = len(features) - len(season_features)
        for target_key, label in TARGETS.items():
            pooled = make_model(season_num_cols, season_cat_cols, 20261216)
            pooled.fit(train[season_features], train[label])
            pooled_pred = pooled.predict(test[season_features])
            for family in FAMILIES:
                train_values = target_context_values(train, target_key, family)
                test_values = target_context_values(test, target_key, family)
                if family == "strength":
                    train_context = train_values.astype(str)
                    test_context = test_values.astype(str)
                    cuts = {"definition": "prior standings/scoring composite; +/-0.10 gap"}
                else:
                    train_context, cuts = assign_bins(train_values, train_values, family)
                    test_context, _ = assign_bins(train_values, test_values, family)
                threshold_log[f"{season}_{target_key}_{family}"] = cuts
                models = {}
                for context in sorted(str(x) for x in train_context.dropna().unique()):
                    subset_mask = train_context.astype(str) == context
                    if int(subset_mask.sum()) >= MIN_CONTEXT_GAMES:
                        model = make_model(season_num_cols, season_cat_cols, 20261216)
                        model.fit(train.loc[subset_mask, season_features], train.loc[subset_mask, label])
                        models[context] = model
                for pos, (idx, row) in enumerate(test.iterrows()):
                    context = str(test_context.loc[idx])
                    model = models.get(context)
                    context_pred = float(model.predict(test.loc[[idx], season_features])[0]) if model else float(pooled_pred[pos])
                    output.append({
                        "season": int(season), "game_id": str(row.game_id),
                        "game_date": str(pd.Timestamp(row.game_date).date()),
                        "target": target_key, "family": family, "context": context,
                        "actual": float(row[label]), "pred_context": context_pred,
                        "pred_pooled": float(pooled_pred[pos]),
                        "context_model_used": bool(model is not None)
                    })
    pred = pd.DataFrame(output)
    if pred.empty:
        raise RuntimeError("No out-of-sample predictions generated")
    pred.to_csv(OUT, index=False)
    metrics = {}
    for (target, family, context), group in pred.groupby(["target", "family", "context"]):
        key = f"{target}|{family}|{context}"
        metrics[key] = {
            "games": int(len(group)),
            "context_mae": round(float(mean_absolute_error(group.actual, group.pred_context)), 4),
            "pooled_mae": round(float(mean_absolute_error(group.actual, group.pred_pooled)), 4),
            "context_rmse": round(float(mean_squared_error(group.actual, group.pred_context) ** 0.5), 4),
            "pooled_rmse": round(float(mean_squared_error(group.actual, group.pred_pooled) ** 0.5), 4),
            "context_bias": round(float((group.pred_context - group.actual).mean()), 4),
            "pooled_bias": round(float((group.pred_pooled - group.actual).mean()), 4),
            "context_model_used_pct": round(float(group.context_model_used.mean() * 100), 2),
        }
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "research_only_walk_forward_opponent_defense_scoring_contexts",
        "data_rows": int(len(df)), "oos_prediction_rows": int(len(pred)),
        "unique_games": int(pred.game_id.nunique()),
        "test_seasons": sorted(int(x) for x in pred.season.unique()),
        "targets": list(TARGETS), "context_families": list(FAMILIES),
        "minimum_context_training_games": MIN_CONTEXT_GAMES,
        "thresholds_by_season_target_family": threshold_log,
        "temporal_rule": "Models train only on earlier seasons; defense/scoring cutoffs are estimated from training seasons only; all inputs are pregame-only.",
        "market_or_odds_features_used": False,
        "metrics": metrics,
        "limitations": [
            "Research only; not production and not the final OVER/UNDER classifier.",
            "Context bins are training-season quartiles and may shift across seasons.",
            "Context-specific models must beat pooled models consistently before being considered."
        ]
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    main()
