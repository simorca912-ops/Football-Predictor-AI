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
    if family == "strength":
        return df["matchup_tier"].astype(str)
    if target == "home_points":
        opponent = "away"
        defense = df[f"{opponent}_allowed_avg_10"].fillna(df[f"{opponent}_season_allowed_avg"])
        scoring = df[f"{opponent}_pts_avg_10"].fillna(df[f"{opponent}_season_pts_avg"])
    elif target == "away_points":
        opponent = "home"
        defense = df[f"{opponent}_allowed_avg_10"].fillna(df[f"{opponent}_season_allowed_avg"])
        scoring = df[f"{opponent}_pts_avg_10"].fillna(df[f"{opponent}_season_pts_avg"])
    else:
        defense = pd.concat([
            df["home_allowed_avg_10"].fillna(df["home_season_allowed_avg"]),
            df["away_allowed_avg_10"].fillna(df["away_season_allowed_avg"])
        ], axis=1).mean(axis=1)
        scoring = pd.concat([
            df["home_pts_avg_10"].fillna(df["home_season_pts_avg"]),
            df["away_pts_avg_10"].fillna(df["away_season_pts_avg"])
        ], axis=1).mean(axis=1)
    return defense if family == "opponent_defense" else scoring

def assign_bins(train_values: pd.Series, values: pd.Series, family: str):
    train_values = pd.to_numeric(train_values, errors="coerce")
    values = pd.to_numeric(values, errors="coerce")
    q1, q3 = train_values.quantile([0.25, 0.75]).tolist()
    if family == "opponent_defense":
        # Allowed points lower = stronger defense.
        labels = np.select([values <= q1, values >= q3],
                           ["strong_defense", "weak_defense"], default="average_defense")
    else:
        labels = np.select([values <= q1, values >= q3],
                           ["low_scoring_opponent", "high_scoring_opponent"],
                           default="average_scoring_opponent")
    labels[pd.isna(values)] = "unknown_context"
    return pd.Series(labels, index=values.index), {"q25": float(q1), "q75": float(q3)}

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
        for target_key, label in TARGETS.items():
            pooled = make_model(num_cols, cat_cols, 20261216)
            pooled.fit(train[features], train[label])
            pooled_pred = pooled.predict(test[features])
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
                    cuts["definition"] = (
                        "opponent points allowed; lower means stronger defense"
                        if family == "opponent_defense" else
                        "opponent pregame scoring average"
                    )
                threshold_log[f"{season}_{target_key}_{family}"] = cuts
                models = {}
                for context in sorted(train_context.unique()):
                    subset_mask = train_context == context
                    if int(subset_mask.sum()) >= MIN_CONTEXT_GAMES:
                        model = make_model(num_cols, cat_cols, 20261216)
                        model.fit(train.loc[subset_mask, features], train.loc[subset_mask, label])
                        models[context] = model
                for pos, (idx, row) in enumerate(test.iterrows()):
                    context = str(test_context.loc[idx])
                    model = models.get(context)
                    context_pred = float(model.predict(test.loc[[idx], features])[0]) if model else float(pooled_pred[pos])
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
