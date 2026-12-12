#!/usr/bin/env python3
"""Read-only audit of NBA pregame joins, timestamps, and player feature coverage."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
OUT = Path("research/basketball/results")
OUT.mkdir(parents=True, exist_ok=True)


def records(con, sql: str):
    return con.execute(sql).fetchdf().to_dict(orient="records")


def schema(con, table: str) -> dict:
    frame = con.execute(f"DESCRIBE SELECT * FROM nba.{table}").fetchdf()
    return {
        "columns": frame["column_name"].astype(str).tolist(),
        "types": {str(r["column_name"]): str(r["column_type"]) for _, r in frame.iterrows()},
    }


def main() -> None:
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")

    schemas = {name: schema(con, name) for name in (
        "games", "team_game_logs", "schedule", "player_game_logs",
        "injury_report", "game_rotations", "rosters_daily"
    )}

    schedule_status_distribution = records(con, """
        SELECT game_type, status, status_text, COUNT(*) AS rows
        FROM nba.schedule
        GROUP BY game_type, status, status_text
        ORDER BY game_type, status, status_text
    """)

    key_checks = records(con, """
        SELECT
          (SELECT COUNT(*) FROM (
            SELECT season, game_id FROM nba.schedule
            GROUP BY season, game_id HAVING COUNT(*) > 1
          )) AS duplicate_schedule_game_keys,
          (SELECT COUNT(*) FROM (
            SELECT season, game_id, player_id, team_id FROM nba.player_game_logs
            GROUP BY season, game_id, player_id, team_id HAVING COUNT(*) > 1
          )) AS duplicate_player_game_keys,
          (SELECT COUNT(*) FROM nba.player_game_logs p
            LEFT JOIN nba.schedule s USING (season, game_id)
            WHERE s.game_id IS NULL) AS player_logs_without_schedule,
          (SELECT COUNT(*) FROM nba.injury_report i
            LEFT JOIN nba.schedule s USING (season, game_id)
            WHERE s.game_id IS NULL) AS injury_rows_without_schedule
    """)[0]

    unmatched_player_logs = {
        "by_season": records(con, """
            SELECT p.season, COUNT(*) AS rows,
                   MIN(p.game_date) AS first_game_date,
                   MAX(p.game_date) AS last_game_date
            FROM nba.player_game_logs p
            LEFT JOIN nba.schedule s USING (season, game_id)
            WHERE s.game_id IS NULL
            GROUP BY p.season ORDER BY p.season
        """),
        "sample_rows": records(con, """
            SELECT p.season, p.game_id, p.game_date, p.team_id, p.player_id, p.home
            FROM nba.player_game_logs p
            LEFT JOIN nba.schedule s USING (season, game_id)
            WHERE s.game_id IS NULL
            ORDER BY p.game_date DESC LIMIT 20
        """),
    }

    player_coverage = records(con, """
        SELECT
          COUNT(*) AS rows,
          COUNT(min) AS rows_with_minutes,
          COUNT(pts) AS rows_with_points,
          COUNT(usg_pct) AS rows_with_usage,
          COUNT(ts_pct) AS rows_with_true_shooting,
          COUNT(efg_pct) AS rows_with_effective_fg,
          COUNT(ast) AS rows_with_assists,
          COUNT(fta) AS rows_with_free_throw_attempts,
          COUNT(off_rating) AS rows_with_off_rating,
          COUNT(poss) AS rows_with_possessions,
          MIN(TRY_CAST(game_date AS DATE)) AS first_game_date,
          MAX(TRY_CAST(game_date AS DATE)) AS last_game_date
        FROM nba.player_game_logs
    """)[0]

    injury_cutoffs = {}
    for label, interval in (("t_minus_60m", "60 minutes"), ("t_minus_6h", "6 hours")):
        eligible = records(con, f"""
            WITH eligible AS (
              SELECT i.season, i.game_id, i.player_id, i.team_id, i.status,
                     ROW_NUMBER() OVER (
                       PARTITION BY i.season, i.game_id, i.player_id
                       ORDER BY TRY_CAST(i.report_time AS TIMESTAMPTZ) DESC
                     ) AS rn
              FROM nba.injury_report i
              JOIN nba.schedule s USING (season, game_id)
              WHERE TRY_CAST(i.report_time AS TIMESTAMPTZ)
                    <= TRY_CAST(s.start_time AS TIMESTAMPTZ) - INTERVAL '{interval}'
            ),
            latest AS (SELECT * FROM eligible WHERE rn = 1),
            game_teams AS (
              SELECT season, game_id, COUNT(DISTINCT team_id) AS teams
              FROM latest GROUP BY season, game_id
            )
            SELECT
              COUNT(*) AS latest_player_game_status_rows,
              COUNT(DISTINCT CAST(season AS VARCHAR) || ':' || CAST(game_id AS VARCHAR)) AS games_with_any_report,
              COUNT(DISTINCT player_id) AS distinct_players,
              COUNT(DISTINCT team_id) AS distinct_teams,
              (SELECT COUNT(*) FROM game_teams WHERE teams = 2) AS games_with_both_teams_reported
            FROM latest
        """)[0]
        statuses = records(con, f"""
            WITH eligible AS (
              SELECT i.season, i.game_id, i.player_id, i.status,
                     ROW_NUMBER() OVER (
                       PARTITION BY i.season, i.game_id, i.player_id
                       ORDER BY TRY_CAST(i.report_time AS TIMESTAMPTZ) DESC
                     ) AS rn
              FROM nba.injury_report i
              JOIN nba.schedule s USING (season, game_id)
              WHERE TRY_CAST(i.report_time AS TIMESTAMPTZ)
                    <= TRY_CAST(s.start_time AS TIMESTAMPTZ) - INTERVAL '{interval}'
            )
            SELECT COALESCE(CAST(status AS VARCHAR), '<NULL>') AS status, COUNT(*) AS rows
            FROM eligible WHERE rn = 1 GROUP BY 1 ORDER BY rows DESC
        """)
        injury_cutoffs[label] = {"latest_snapshot_coverage": eligible, "latest_status_distribution": statuses}

    result = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": CATALOG,
        "read_only": True,
        "schemas": schemas,
        "schedule_status_distribution": schedule_status_distribution,
        "key_integrity": key_checks,
        "player_feature_non_null_coverage": player_coverage,
        "unmatched_player_logs": unmatched_player_logs,
        "injury_snapshot_cutoffs": injury_cutoffs,
        "rules": {
            "same_date_freeze": "All games on a date must be predicted before any same-date game results are added to history.",
            "player_logs": "Only rows with game_date strictly earlier than target game_date may contribute to player features.",
            "injury_report": "Use latest report_time at or before fixed game-specific cutoff; missing status remains unknown.",
            "game_rotations": "Only prior-game rotations may be used for workload/role; target-game rotations are postgame leakage.",
            "player_game_status": "Postgame status only; never use target-game status as a pregame injury feature.",
            "timezone": "Timestamp comparisons are preliminary until source timezone semantics are confirmed.",
        },
    }
    (OUT / "pregame_feature_contract_audit.json").write_text(
        json.dumps(result, indent=2, default=str), encoding="utf-8"
    )
    print(json.dumps(result, indent=2, default=str))

    if key_checks["duplicate_schedule_game_keys"] != 0:
        raise RuntimeError("Duplicate schedule game keys detected.")
    if key_checks["duplicate_player_game_keys"] != 0:
        raise RuntimeError("Duplicate player-game keys detected.")


if __name__ == "__main__":
    main()
