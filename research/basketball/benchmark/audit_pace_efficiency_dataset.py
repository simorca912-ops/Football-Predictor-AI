#!/usr/bin/env python3
"""Independent checks for the generated NBA pregame score feature table."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_score_features_v1_audit.json"


def main() -> None:
    if not DATA.exists():
        raise FileNotFoundError(DATA)
    df = pd.read_parquet(DATA)
    required = [
        "season", "game_id", "game_date", "start_time", "feature_cutoff_utc",
        "home_team_id", "away_team_id", "actual_home_points",
        "actual_away_points", "actual_total_points",
        "actual_home_possessions", "actual_away_possessions", "actual_home_pace", "actual_away_pace",
        "home_top_scorer_injury_report_present", "home_second_scorer_injury_report_present",
        "home_top_two_injury_report_count", "away_top_scorer_injury_report_present",
        "away_second_scorer_injury_report_present", "away_top_two_injury_report_count",
        "home_team_history_latest_game_date", "away_team_history_latest_game_date",
        "home_latest_player_history_date", "away_latest_player_history_date",
        "home_top_scorer_injury_report_time", "home_second_scorer_injury_report_time",
        "away_top_scorer_injury_report_time", "away_second_scorer_injury_report_time",
    ]
    missing = sorted(set(required) - set(df.columns))
    if missing:
        raise RuntimeError(f"Missing required audit columns: {missing}")

    game_date = pd.to_datetime(df["game_date"], utc=True)
    start = pd.to_datetime(df["start_time"], utc=True)
    cutoff = pd.to_datetime(df["feature_cutoff_utc"], utc=True)
    checks = {
        "rows": int(len(df)),
        "duplicate_game_keys": int(df.duplicated(["season", "game_id"]).sum()),
        "same_team_games": int((df.home_team_id == df.away_team_id).sum()),
        "cutoff_not_exactly_60m": int(((start - cutoff).dt.total_seconds() != 3600).sum()),
        "team_history_not_strictly_prior": int((
            (pd.to_datetime(df.home_team_history_latest_game_date, utc=True) >= game_date) |
            (pd.to_datetime(df.away_team_history_latest_game_date, utc=True) >= game_date)
        ).fillna(False).sum()),
        "player_history_not_strictly_prior": int((
            (pd.to_datetime(df.home_latest_player_history_date, utc=True) >= game_date) |
            (pd.to_datetime(df.away_latest_player_history_date, utc=True) >= game_date)
        ).fillna(False).sum()),
        "missing_score_labels": int(df[["actual_home_points", "actual_away_points", "actual_total_points"]].isna().any(axis=1).sum()),
        "rows_missing_auxiliary_pace_or_possession_labels": int(df[["actual_home_pace", "actual_away_pace", "actual_home_possessions", "actual_away_possessions"]].isna().any(axis=1).sum()),
        "inconsistent_total_labels": int((
            df.actual_total_points != df.actual_home_points + df.actual_away_points
        ).sum()),
    }

    injury_cols = [
        "home_top_scorer_injury_report_time", "home_second_scorer_injury_report_time",
        "away_top_scorer_injury_report_time", "away_second_scorer_injury_report_time",
    ]
    future_injury_reports = 0
    for col in injury_cols:
        report = pd.to_datetime(df[col], utc=True)
        future_injury_reports += int((report.notna() & (report > cutoff)).sum())
    checks["injury_report_after_cutoff"] = future_injury_reports

    forbidden_tokens = ("odds", "implied", "bookmaker", "sportsbook", "market_line")
    forbidden_columns = [c for c in df.columns if any(t in c.lower() for t in forbidden_tokens)]
    checks["forbidden_market_columns"] = forbidden_columns
    checks["finite_score_labels"] = bool(np.isfinite(df[["actual_home_points", "actual_away_points", "actual_total_points"]].to_numpy(dtype=float)).all())
    auxiliary = df[["actual_home_pace", "actual_away_pace", "actual_home_possessions", "actual_away_possessions"]].to_numpy(dtype=float)
    checks["finite_non_null_auxiliary_labels"] = bool(np.isfinite(auxiliary[~np.isnan(auxiliary)]).all())
    checks["invalid_possession_labels"] = int((((df.actual_home_possessions <= 0) & df.actual_home_possessions.notna()) | ((df.actual_away_possessions <= 0) & df.actual_away_possessions.notna())).sum())
    checks["invalid_pace_labels"] = int((((df.actual_home_pace <= 0) & df.actual_home_pace.notna()) | ((df.actual_away_pace <= 0) & df.actual_away_pace.notna())).sum())
    checks["feature_count_including_metadata_and_labels"] = int(len(df.columns))
    checks["first_game_date"] = str(game_date.min())
    checks["last_game_date"] = str(game_date.max())

    failures = [
        k for k, v in checks.items()
        if (isinstance(v, int) and not isinstance(v, bool) and v > 0 and k not in ("rows", "feature_count_including_metadata_and_labels", "rows_missing_auxiliary_pace_or_possession_labels"))
        or (k in ("invalid_possession_labels", "invalid_pace_labels", "invalid_injury_presence_flags", "injury_report_count_mismatch") and v > 0)
        or (k == "forbidden_market_columns" and bool(v))
        or (k in ("finite_score_labels", "finite_non_null_auxiliary_labels") and not v)
    ]
    result = {
        "status": "pass" if not failures else "fail",
        "checks": checks,
        "failed_checks": failures,
        "interpretation": "Pregame temporal contract and label integrity checked independently of model training.",
    }
    OUT.write_text(json.dumps(result, indent=2, default=str), encoding="utf-8")
    print(json.dumps(result, indent=2, default=str))
    if failures:
        raise RuntimeError(f"Feature dataset audit failed: {failures}")


if __name__ == "__main__":
    main()
