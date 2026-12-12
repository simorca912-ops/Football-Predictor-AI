#!/usr/bin/env python3
"""Read-only integrity and coverage audit for the public NBA research catalog."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
OUT = Path("research/basketball/results")
OUT.mkdir(parents=True, exist_ok=True)


def rows(con, sql: str):
    return con.execute(sql).fetchdf().to_dict(orient="records")


def main() -> None:
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")

    catalog_tables = con.execute("SHOW ALL TABLES").fetchdf()
    available_tables = set(
        catalog_tables.loc[catalog_tables["database"] == "nba", "name"].astype(str).tolist()
    )
    feature_tables = [
        "games", "team_game_logs", "player_game_logs", "player_season_stats",
        "injury_report", "schedule", "player_game_status", "game_rotations", "rosters_daily"
    ]
    feature_table_audit = {}
    for table in feature_tables:
        if table in available_tables:
            try:
                count = con.execute(f"SELECT COUNT(*) FROM nba.{table}").fetchone()[0]
                description = con.execute(f"DESCRIBE SELECT * FROM nba.{table}").fetchdf()
                column_names = description["column_name"].astype(str).tolist()
                table_audit = {
                    "available": True,
                    "rows": int(count),
                    "columns": column_names,
                    "column_types": {
                        str(row["column_name"]): str(row["column_type"])
                        for _, row in description.iterrows()
                    },
                }
                temporal_columns = [
                    name for name in column_names
                    if any(token in name.lower() for token in ("date", "time", "timestamp"))
                ]
                temporal_coverage = {}
                for column in temporal_columns:
                    quoted = '"' + column.replace('"', '""') + '"'
                    bounds = con.execute(
                        f"SELECT CAST(MIN(TRY_CAST({quoted} AS TIMESTAMP)) AS VARCHAR), "
                        f"CAST(MAX(TRY_CAST({quoted} AS TIMESTAMP)) AS VARCHAR), "
                        f"COUNT(TRY_CAST({quoted} AS TIMESTAMP)) FROM nba.{table}"
                    ).fetchone()
                    temporal_coverage[column] = {
                        "min": bounds[0], "max": bounds[1], "parseable_rows": int(bounds[2])
                    }
                if temporal_coverage:
                    table_audit["temporal_coverage"] = temporal_coverage
                season_column = next(
                    (name for name in column_names if name.lower() in ("season", "season_year", "season_id")),
                    None,
                )
                if season_column:
                    quoted = '"' + season_column.replace('"', '""') + '"'
                    table_audit["season_coverage"] = rows(
                        con,
                        f"SELECT CAST({quoted} AS VARCHAR) AS season, COUNT(*) AS rows "
                        f"FROM nba.{table} GROUP BY 1 ORDER BY 1"
                    )
                feature_table_audit[table] = table_audit
            except Exception as exc:
                feature_table_audit[table] = {"available": True, "query_error": str(exc)}
        else:
            feature_table_audit[table] = {"available": False, "rows": 0}

    metadata = rows(con, """
        SELECT dataset, source, first_season, last_season, seasons, updated
        FROM nba.metadata
        WHERE dataset IN ('team_game_logs', 'games', 'player_game_logs', 'injury_report', 'schedule', 'player_game_status', 'rosters_daily')
        ORDER BY dataset
    """)
    season_coverage = rows(con, """
        SELECT g.season,
               COUNT(DISTINCT g.game_id) AS regular_season_games,
               COUNT(DISTINCT l.game_id) AS games_with_team_logs,
               COUNT(*) AS team_game_rows
        FROM nba.games g
        LEFT JOIN nba.team_game_logs l USING (season, game_id)
        WHERE g.game_type = 'regular_season'
          AND g.season BETWEEN 2014 AND 2027
        GROUP BY g.season
        ORDER BY g.season
    """)
    duplicates = rows(con, """
        SELECT COUNT(*) AS duplicate_team_game_keys
        FROM (
            SELECT season, game_id, team_id
            FROM nba.team_game_logs
            WHERE season BETWEEN 2014 AND 2027
            GROUP BY season, game_id, team_id
            HAVING COUNT(*) > 1
        )
    """)[0]
    pair_integrity = rows(con, """
        WITH pairs AS (
            SELECT l.season, l.game_id,
                   COUNT(*) AS row_count,
                   COUNT(DISTINCT l.team_id) AS distinct_teams,
                   COUNT(DISTINCT l.home) AS distinct_home_flags,
                   COUNT(*) FILTER (WHERE l.home) AS home_rows,
                   COUNT(*) FILTER (WHERE NOT l.home) AS away_rows
            FROM nba.team_game_logs l
            JOIN nba.games g USING (season, game_id)
            WHERE g.game_type = 'regular_season'
              AND l.season BETWEEN 2014 AND 2027
              AND l.home IS NOT NULL
            GROUP BY l.season, l.game_id
        )
        SELECT COUNT(*) AS total_games,
               COUNT(*) FILTER (WHERE row_count != 2) AS not_two_rows,
               COUNT(*) FILTER (WHERE distinct_teams != 2) AS not_two_teams,
               COUNT(*) FILTER (WHERE distinct_home_flags != 2 OR home_rows != 1 OR away_rows != 1) AS bad_home_away_pair
        FROM pairs
    """)[0]
    opponent_integrity = rows(con, """
        SELECT COUNT(*) AS bad_opponent_links
        FROM nba.team_game_logs h
        JOIN nba.games g USING (season, game_id)
        LEFT JOIN nba.team_game_logs a
          ON a.season = h.season
         AND a.game_id = h.game_id
         AND a.team_id = h.opp_team_id
         AND a.opp_team_id = h.team_id
         AND a.home = NOT h.home
        WHERE g.game_type = 'regular_season'
          AND h.season BETWEEN 2014 AND 2027
          AND h.home IS NOT NULL
          AND a.team_id IS NULL
    """)[0]
    metric_ranges = rows(con, """
        SELECT
          COUNT(*) AS team_rows,
          COUNT(*) FILTER (WHERE pts < 50 OR pts > 180) AS points_outside_50_180,
          COUNT(*) FILTER (WHERE pace < 60 OR pace > 130) AS pace_outside_60_130,
          COUNT(*) FILTER (WHERE off_rating < 70 OR off_rating > 160) AS off_rating_outside_70_160,
          COUNT(*) FILTER (WHERE def_rating < 70 OR def_rating > 160) AS def_rating_outside_70_160,
          MIN(l.game_date) AS first_game_date,
          MAX(l.game_date) AS last_game_date
        FROM nba.team_game_logs l
        JOIN nba.games g USING (season, game_id)
        WHERE g.game_type = 'regular_season'
          AND l.season BETWEEN 2014 AND 2027
          AND l.home IS NOT NULL
    """)[0]

    injury_checks = {
        "status_distribution": rows(con, """
            SELECT COALESCE(CAST(status AS VARCHAR), '<NULL>') AS status, COUNT(*) AS rows
            FROM nba.injury_report
            GROUP BY 1 ORDER BY rows DESC
        """),
        "pregame_timestamp_join": rows(con, """
            SELECT
              COUNT(*) AS joined_injury_rows,
              COUNT(*) FILTER (
                WHERE TRY_CAST(i.report_time AS TIMESTAMPTZ) <= TRY_CAST(s.start_time AS TIMESTAMPTZ)
              ) AS rows_reported_no_later_than_scheduled_start,
              COUNT(*) FILTER (
                WHERE TRY_CAST(i.report_time AS TIMESTAMPTZ) <= TRY_CAST(s.start_time AS TIMESTAMPTZ) - INTERVAL '60 minutes'
              ) AS rows_available_at_t_minus_60m,
              COUNT(*) FILTER (
                WHERE TRY_CAST(i.report_time AS TIMESTAMPTZ) <= TRY_CAST(s.start_time AS TIMESTAMPTZ) - INTERVAL '6 hours'
              ) AS rows_available_at_t_minus_6h,
              COUNT(DISTINCT i.game_id) AS games_with_injury_reports,
              COUNT(DISTINCT CASE
                WHEN TRY_CAST(i.report_time AS TIMESTAMPTZ) <= TRY_CAST(s.start_time AS TIMESTAMPTZ)
                THEN i.game_id END
              ) AS games_with_at_least_one_report_no_later_than_start,
              COUNT(DISTINCT CASE
                WHEN TRY_CAST(i.report_time AS TIMESTAMPTZ) <= TRY_CAST(s.start_time AS TIMESTAMPTZ) - INTERVAL '60 minutes'
                THEN i.game_id END
              ) AS games_with_reports_at_t_minus_60m,
              COUNT(DISTINCT CASE
                WHEN TRY_CAST(i.report_time AS TIMESTAMPTZ) <= TRY_CAST(s.start_time AS TIMESTAMPTZ) - INTERVAL '6 hours'
                THEN i.game_id END
              ) AS games_with_reports_at_t_minus_6h
            FROM nba.injury_report i
            JOIN nba.schedule s USING (season, game_id)
            WHERE i.report_time IS NOT NULL AND s.start_time IS NOT NULL
        """),
        "timestamp_comparison_warning": "Preliminary comparison only. Confirm report_time and start_time timezone semantics and inspect exact snapshots before using any report as pregame truth.",
    }

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": CATALOG,
        "source_note": "Third-party public catalog derived primarily from NBA Stats; this audit does not establish redistribution or commercial-use rights.",
        "scope": {"first_season": 2014, "last_season": 2027, "game_type": "regular_season"},
        "required_future_feature_datasets": ["player_game_logs", "injury_report", "schedule", "game_rotations", "rosters_daily"],
        "postgame_only_or_non_pregame_caution": {"player_game_status": "postgame participation/status; never use the target game status as a pregame feature", "game_rotations": "actual game rotation/stints; only earlier games may inform historical player-role features", "rosters_daily": "verify effective date and coverage before treating roster membership as historical pregame truth"},
        "feature_dataset_presence": feature_table_audit,
        "injury_report_checks": injury_checks,
        "metadata": metadata,
        "season_coverage": season_coverage,
        "duplicate_keys": duplicates,
        "team_pair_integrity": pair_integrity,
        "opponent_integrity": opponent_integrity,
        "metric_range_checks": metric_ranges,
        "interpretation": "Out-of-range values are flagged for review, not automatically deleted. A passing structural audit is not an independent source reconciliation.",
    }
    (OUT / "data_source_audit.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))

    if duplicates["duplicate_team_game_keys"] != 0:
        raise RuntimeError("Duplicate team-game keys detected.")
    if pair_integrity["not_two_rows"] or pair_integrity["not_two_teams"] or pair_integrity["bad_home_away_pair"]:
        raise RuntimeError("Game pair integrity checks failed.")
    if opponent_integrity["bad_opponent_links"] != 0:
        raise RuntimeError("Opponent team ID links failed integrity checks.")
    metadata_datasets = {str(item.get("dataset")) for item in metadata}
    required_metadata = {"games", "team_game_logs"}
    if not required_metadata.issubset(metadata_datasets):
        missing = sorted(required_metadata - metadata_datasets)
        raise RuntimeError(f"Required core dataset metadata is missing: {missing}")


if __name__ == "__main__":
    main()
