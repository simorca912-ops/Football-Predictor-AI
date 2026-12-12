#!/usr/bin/env python3
"""Read-only coverage and integrity audit for historical NBA betting_lines."""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
OUT = Path("research/basketball/results")
OUT.mkdir(parents=True, exist_ok=True)

def main():
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")
    tables = con.execute("SHOW ALL TABLES").fetchdf()
    available = tables[(tables["database"] == "nba") & (tables["name"] == "betting_lines")]
    if available.empty:
        raise RuntimeError("Expected nba.betting_lines table not found; fail closed.")
    schema = con.execute("DESCRIBE SELECT * FROM nba.betting_lines").fetchdf().to_dict(orient="records")
    count = con.execute("SELECT COUNT(*) FROM nba.betting_lines").fetchone()[0]
    by_season = con.execute("""
      SELECT season, COUNT(*) rows, COUNT(DISTINCT game_id) games,
        COUNT(close_total) close_total_rows,
        COUNT(close_over_odds) close_over_price_rows,
        COUNT(open_total) open_total_rows,
        COUNT(open_over_odds) open_over_price_rows,
        COUNT(DISTINCT provider) providers
      FROM nba.betting_lines GROUP BY season ORDER BY season
    """).fetchdf().to_dict(orient="records")
    providers = con.execute("""
      SELECT provider, COUNT(*) rows, COUNT(DISTINCT game_id) games,
        COUNT(close_total) close_total_rows, COUNT(close_over_odds) close_over_price_rows,
        COUNT(open_total) open_total_rows, COUNT(open_over_odds) open_over_price_rows
      FROM nba.betting_lines GROUP BY provider ORDER BY rows DESC
    """).fetchdf().to_dict(orient="records")
    valid_close = con.execute("""
      SELECT season, COUNT(*) rows, COUNT(DISTINCT game_id) games,
        COUNT(DISTINCT provider) providers
      FROM nba.betting_lines
      WHERE close_total IS NOT NULL AND close_over_odds IS NOT NULL
      GROUP BY season ORDER BY season
    """).fetchdf().to_dict(orient="records")
    valid_open = con.execute("""
      SELECT season, COUNT(*) rows, COUNT(DISTINCT game_id) games,
        COUNT(DISTINCT provider) providers
      FROM nba.betting_lines
      WHERE open_total IS NOT NULL AND open_over_odds IS NOT NULL
      GROUP BY season ORDER BY season
    """).fetchdf().to_dict(orient="records")
    sample_valid = con.execute("""
      SELECT season, game_id, provider, open_total, open_over_odds,
        close_total, close_over_odds
      FROM nba.betting_lines
      WHERE close_total IS NOT NULL AND close_over_odds IS NOT NULL
      ORDER BY season DESC LIMIT 12
    """).fetchdf().to_dict(orient="records")
    duplicate_keys = con.execute("""
      SELECT COUNT(*) FROM (
        SELECT season, game_id, provider, COUNT(*) n
        FROM nba.betting_lines GROUP BY season, game_id, provider HAVING COUNT(*) > 1
      )
    """).fetchone()[0]
    report = {
      "generated_at": datetime.now(timezone.utc).isoformat(),
      "source": CATALOG, "table": "nba.betting_lines", "row_count": int(count),
      "schema": schema, "by_season": by_season, "by_provider": providers,
      "closing_total_and_over_price_coverage": valid_close,
      "opening_total_and_over_price_coverage": valid_open,
      "sample_rows_with_closing_over_price": sample_valid,
      "duplicate_season_game_provider_keys": int(duplicate_keys),
      "status": "coverage audit only; no odds joined to model predictions",
      "caveat": "The catalog documents opening/closing lines but does not expose quote timestamps in this table. Treat as historical closing/opening snapshots only; verify source/provider provenance and line/price pairing before grading. Closing-only evidence does not prove the quote was available at the model's exact forecast time."
    }
    path = OUT / "over_odds_source_audit.json"
    path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))
    if count == 0:
      raise RuntimeError("betting_lines table exists but is empty.")

if __name__ == "__main__":
    main()
