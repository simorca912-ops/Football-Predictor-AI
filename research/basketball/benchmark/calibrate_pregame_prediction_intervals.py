#!/usr/bin/env python3
"""Leakage-safe, expanding-window residual intervals from prior OOS predictions."""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
PRED = ROOT / "nba_pace_efficiency_predictions.csv"
OUT_CSV = ROOT / "nba_pace_efficiency_intervals.csv"
OUT_JSON = ROOT / "nba_pace_efficiency_interval_metrics.json"
TARGETS = {
    "home": ("actual_home_points", "pred_home_points"),
    "away": ("actual_away_points", "pred_away_points"),
    "total": ("actual_total_points", "pred_total_points"),
}
ALPHA = 0.10
FIRST_EVAL_SEASON = 2019

def main():
    if not PRED.exists():
        raise FileNotFoundError(PRED)
    df = pd.read_csv(PRED)
    required = {"model","season","game_id","game_date","common_cohort"} | {
        c for pair in TARGETS.values() for c in pair
    }
    missing = sorted(required - set(df.columns))
    if missing:
        raise RuntimeError(f"Missing interval fields: {missing}")
    df = df[df.common_cohort.astype(bool)].copy()
    rows = []
    for model, model_df in df.groupby("model"):
        model_df = model_df.sort_values(["season","game_date","game_id"])
        for season in sorted(model_df.season.unique()):
            if int(season) < FIRST_EVAL_SEASON:
                continue
            prior = model_df[model_df.season < season]
            current = model_df[model_df.season == season]
            if len(prior) < 500 or current.empty:
                continue
            for target, (actual_col, pred_col) in TARGETS.items():
                residuals = (prior[actual_col] - prior[pred_col]).to_numpy(float)
                # Finite-sample conformal-style empirical quantiles, learned only from prior OOS residuals.
                lower_q = float(np.quantile(residuals, ALPHA/2, method="higher"))
                upper_q = float(np.quantile(residuals, 1-ALPHA/2, method="higher"))
                actual = current[actual_col].to_numpy(float)
                pred = current[pred_col].to_numpy(float)
                lower, upper = pred + lower_q, pred + upper_q
                below, above = actual < lower, actual > upper
                width = upper - lower
                score = width + (2/ALPHA)*np.maximum(lower-actual,0) + (2/ALPHA)*np.maximum(actual-upper,0)
                for i in range(len(current)):
                    rows.append({
                        "model": model, "season": int(season), "game_id": str(current.game_id.iloc[i]),
                        "game_date": str(current.game_date.iloc[i]), "target": target,
                        "actual": float(actual[i]), "prediction": float(pred[i]),
                        "lower90": float(lower[i]), "upper90": float(upper[i]),
                        "covered90": bool(not below[i] and not above[i]),
                        "interval_width": float(width[i]), "interval_score90": float(score[i]),
                        "calibration_prior_games": int(len(prior)),
                        "residual_lower_quantile": lower_q, "residual_upper_quantile": upper_q,
                    })
    intervals = pd.DataFrame(rows)
    if intervals.empty:
        raise RuntimeError("No calibrated intervals were generated.")
    intervals.to_csv(OUT_CSV,index=False)
    def summarize(frame):
        summary = {}
        for (model, target), part in frame.groupby(["model", "target"]):
            summary.setdefault(model, {})[target] = {
                "games": int(len(part)),
                "coverage90_pct": float(100 * part.covered90.mean()),
                "mean_width_points": float(part.interval_width.mean()),
                "mean_interval_score90": float(part.interval_score90.mean()),
                "first_eval_season": int(part.season.min()),
                "last_eval_season": int(part.season.max()),
            }
        return summary

    complete = intervals[intervals.season.between(FIRST_EVAL_SEASON, 2026)].copy()
    partial = intervals[intervals.season == 2027].copy()
    summary = summarize(intervals)
    complete_summary = summarize(complete)
    partial_summary = summarize(partial)
    result = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "status": "research_only_prior_oos_residual_intervals",
        "nominal_coverage_pct": 90,
        "evaluation_period": f"{FIRST_EVAL_SEASON}-2026 complete seasons",
        "complete_season_metrics": complete_summary,
        "partial_2027_metrics": partial_summary,
        "all_available_seasons_metrics": summary,
        "calibration_policy": "For each test season, empirical 5th and 95th residual quantiles are estimated only from earlier seasons' out-of-sample predictions for the same model.",
        "models": summary,
        "limitations": [
            "2018 is excluded because this experiment has no earlier OOS predictions to calibrate intervals.",
            "Coverage is assessed on later seasons and is not a guarantee for future games.",
            "Interval widths and interval scores must be considered alongside empirical coverage.",
            "No market or odds data is used."
        ]
    }
    OUT_JSON.write_text(json.dumps(result,indent=2),encoding="utf-8")
    print(json.dumps({"status":result["status"],"interval_rows":len(intervals),
                      "models":len(summary),"evaluation_period":result["evaluation_period"],
                      "outputs":[str(OUT_CSV),str(OUT_JSON)]},indent=2))

if __name__ == "__main__":
    main()
