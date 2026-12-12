#!/usr/bin/env python3
"""Read-only discovery audit for historical NBA betting_lines in the public catalog."""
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
    sample = con.execute("SELECT * FROM nba.betting_lines LIMIT 5").fetchdf()
    count = con.execute("SELECT COUNT(*) FROM nba.betting_lines").fetchone()[0]
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": CATALOG,
        "table": "nba.betting_lines",
        "row_count": int(count),
        "schema": schema,
        "sample_rows": sample.to_dict(orient="records"),
        "status": "schema discovery only; no odds joined to model predictions",
        "caveat": "Provider/quote timestamps and exact Over line availability must be verified before any historical grading. Closing consensus is not timestamp-verified pregame availability."
    }
    path = OUT / "over_odds_source_audit.json"
    path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))
    if count == 0:
        raise RuntimeError("betting_lines table exists but is empty.")

if __name__ == "__main__":
    main()
