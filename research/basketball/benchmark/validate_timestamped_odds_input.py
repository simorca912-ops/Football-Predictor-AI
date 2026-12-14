#!/usr/bin/env python3
"""Fail-closed validator for normalized, timestamped NBA pregame odds CSV.

This validates input integrity only. It does not fit models, infer missing odds,
or calculate betting returns.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

import pandas as pd

REQUIRED = {
    "season", "game_id", "snapshot_time_utc", "scheduled_start_utc",
    "bookmaker", "market", "selection", "line", "decimal_odds", "phase",
}
TARGET_SEASONS = {"2024-25", "2025-26"}
MARKETS = {"total", "moneyline", "spread"}
SELECTIONS = {"over", "under", "home", "away"}
CUTOFF_MINUTES = 60


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, help="Normalized CSV path")
    parser.add_argument("--output", default="research/basketball/results/timestamped_odds_input_audit.json")
    args = parser.parse_args()

    src = Path(args.input)
    if not src.is_file():
        raise FileNotFoundError(src)

    df = pd.read_csv(src, dtype={"game_id": "string", "season": "string"})
    missing = sorted(REQUIRED - set(df.columns))
    if missing:
        raise ValueError(f"Missing required columns: {missing}")

    for col in ("snapshot_time_utc", "scheduled_start_utc"):
        df[col] = pd.to_datetime(df[col], utc=True, errors="coerce")

    df["line"] = pd.to_numeric(df["line"], errors="coerce")
    df["decimal_odds"] = pd.to_numeric(df["decimal_odds"], errors="coerce")
    df["season"] = df["season"].astype("string").str.strip()
    df["game_id"] = df["game_id"].astype("string").str.strip()
    df["market"] = df["market"].astype("string").str.lower().str.strip()
    df["selection"] = df["selection"].astype("string").str.lower().str.strip()
    df["phase"] = df["phase"].astype("string").str.lower().str.strip()

    bad = {
        "invalid_timestamps": int((df["snapshot_time_utc"].isna() | df["scheduled_start_utc"].isna()).sum()),
        "invalid_game_or_season": int((df["game_id"].isna() | df["game_id"].eq("") | ~df["season"].isin(TARGET_SEASONS)).sum()),
        "invalid_odds": int((df["decimal_odds"].isna() | (df["decimal_odds"] <= 1.0)).sum()),
        "invalid_market_or_selection": int((~df["market"].isin(MARKETS) | ~df["selection"].isin(SELECTIONS)).sum()),
        "non_prematch": int((df["phase"] != "prematch").sum()),
        "at_or_after_tipoff": int((df["snapshot_time_utc"] >= df["scheduled_start_utc"]).sum()),
        "later_than_t_minus_60": int((df["snapshot_time_utc"] > (df["scheduled_start_utc"] - pd.Timedelta(minutes=CUTOFF_MINUTES))).sum()),
    }

    key = ["season", "game_id", "bookmaker", "market", "selection", "line", "snapshot_time_utc"]
    duplicate_rows = int(df.duplicated(key, keep=False).sum())
    df["minutes_before_tip"] = (
        (df["scheduled_start_utc"] - df["snapshot_time_utc"]).dt.total_seconds() / 60.0
    )

    eligible = df[
        (df["phase"] == "prematch")
        & df["snapshot_time_utc"].notna()
        & df["scheduled_start_utc"].notna()
        & (df["snapshot_time_utc"] <= df["scheduled_start_utc"] - pd.Timedelta(minutes=CUTOFF_MINUTES))
        & (df["decimal_odds"] > 1.0)
        & df["season"].isin(TARGET_SEASONS)
        & df["market"].isin(MARKETS)
        & df["selection"].isin(SELECTIONS)
    ].copy()

    # For total markets, require Over and Under at the same game/book/line/snapshot.
    total = eligible[eligible["market"] == "total"]
    pair_key = ["season", "game_id", "bookmaker", "line", "snapshot_time_utc"]
    if total.empty:
        paired_keys = 0
        total_keys = 0
    else:
        paired = total.groupby(pair_key)["selection"].agg(
            lambda s: {"over", "under"}.issubset(set(s))
        )
        paired_keys = int(paired.sum())
        total_keys = int(len(paired))

    by_season = {}
    for season in sorted(TARGET_SEASONS):
        raw_s = df[df["season"] == season]
        elig_s = eligible[eligible["season"] == season]
        by_season[season] = {
            "raw_rows": int(len(raw_s)),
            "raw_games": int(raw_s["game_id"].nunique()),
            "eligible_rows_at_or_before_t_minus_60": int(len(elig_s)),
            "eligible_games": int(elig_s["game_id"].nunique()),
            "total_quote_rows": int((elig_s["market"] == "total").sum()),
            "total_paired_quote_keys": int(
                total[total["season"] == season]
                .groupby(["game_id", "bookmaker", "line", "snapshot_time_utc"])["selection"]
                .agg(lambda s: {"over", "under"}.issubset(set(s))).sum()
            ) if not total[total["season"] == season].empty else 0,
        }

    report = {
        "input_file": str(src),
        "rows": int(len(df)),
        "eligible_rows": int(len(eligible)),
        "eligible_games": int(eligible["game_id"].nunique()),
        "duplicate_rows_on_quote_key": duplicate_rows,
        "rejection_counts_nonexclusive": bad,
        "paired_total_quote_keys": paired_keys,
        "total_quote_keys": total_keys,
        "by_season": by_season,
        "cutoff_rule": "phase=prematch AND snapshot_time_utc <= scheduled_start_utc - 60 minutes",
        "status": "PASS" if (
            len(eligible) > 0
            and duplicate_rows == 0
            and bad["invalid_timestamps"] == 0
            and bad["invalid_game_or_season"] == 0
            and bad["invalid_odds"] == 0
            and bad["invalid_market_or_selection"] == 0
            and bad["non_prematch"] == 0
            and bad["at_or_after_tipoff"] == 0
            and bad["later_than_t_minus_60"] == 0
        ) else "FAIL_CLOSED",
        "limitations": [
            "PASS means schema/time/integrity checks passed, not that source provenance or game mapping is independently authenticated.",
            "Verify provider terms, team/game joins, season coverage, and both sides of each market before benchmark use.",
            "This script does not impute quotes, fabricate timestamps, or run forecasting models."
        ],
    }

    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return 0 if report["status"] == "PASS" else 2


if __name__ == "__main__":
    sys.exit(main())
