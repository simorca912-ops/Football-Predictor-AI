#!/usr/bin/env python3
"""Full-history read-only integrity audit for every season used by NBA V2."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
OUT = Path("research/basketball/results")
OUT.mkdir(parents=True, exist_ok=True)


def records(con: duckdb.DuckDBPyConnection, sql: str):
    return con.execute(sql).fetchdf().to_dict(orient="records")


def main() -> None:
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")

    scope = records(con, """
        SELECT MIN(season) AS first_season, MAX(season) AS last_season,
               MIN(game_date) AS first_game_date, MAX(game_date) AS last_game_date,
               COUNT(*) AS games_rows,
               COUNT(*) FILTER (WHERE game_type='regular_season') AS regular_season_rows
        FROM nba.games
    """)[0]
    per_season = records(con, """
        SELECT g.season,
               COUNT(DISTINCT g.game_id) AS regular_season_games,
               COUNT(DISTINCT CASE WHEN h.team_id IS NOT NULL AND a.team_id IS NOT NULL THEN g.game_id END) AS games_with_both_team_logs,
               COUNT(DISTINCT CASE WHEN p.game_id IS NOT NULL THEN g.game_id END) AS games_with_player_logs,
               COUNT(DISTINCT CASE WHEN i.game_id IS NOT NULL THEN g.game_id END) AS games_with_injury_reports
        FROM nba.games g
        LEFT JOIN nba.schedule s
          ON s.season=g.season AND s.game_id=g.game_id
        LEFT JOIN nba.team_game_logs h
          ON h.season=g.season AND h.game_id=g.game_id AND h.team_id=s.home_team_id
        LEFT JOIN nba.team_game_logs a
          ON a.season=g.season AND a.game_id=g.game_id AND a.team_id=s.away_team_id
        LEFT JOIN (SELECT DISTINCT season,game_id FROM nba.player_game_logs) p
          ON p.season=g.season AND p.game_id=g.game_id
        LEFT JOIN (SELECT DISTINCT season,game_id FROM nba.injury_report) i
          ON i.season=g.season AND i.game_id=g.game_id
        WHERE g.game_type='regular_season'
        GROUP BY g.season ORDER BY g.season
    """)
    missing_team_log_games = records(con, """
        SELECT COUNT(*) AS regular_season_games_without_both_team_logs
        FROM nba.games g
        LEFT JOIN nba.schedule s
          ON s.season=g.season AND s.game_id=g.game_id
        LEFT JOIN nba.team_game_logs h
          ON h.season=g.season AND h.game_id=g.game_id
         AND h.team_id=s.home_team_id
        LEFT JOIN nba.team_game_logs a
          ON a.season=g.season AND a.game_id=g.game_id
         AND a.team_id=s.away_team_id
        WHERE g.game_type='regular_season'
          AND (s.game_id IS NULL OR h.team_id IS NULL OR a.team_id IS NULL)
    """)[0]
    missing_team_log_game_details = records(con, """
        SELECT g.season,g.game_id,g.game_date,g.game_type,
               g.home_team_id AS games_home_team_id,g.away_team_id AS games_away_team_id,
               s.home_team_id AS schedule_home_team_id,s.away_team_id AS schedule_away_team_id,
               h.team_id AS home_log_team_id,a.team_id AS away_log_team_id,
               COUNT(DISTINCT l.team_id) AS any_team_log_teams
        FROM nba.games g
        LEFT JOIN nba.schedule s
          ON s.season=g.season AND s.game_id=g.game_id
        LEFT JOIN nba.team_game_logs h
          ON h.season=g.season AND h.game_id=g.game_id
         AND h.team_id=s.home_team_id
        LEFT JOIN nba.team_game_logs a
          ON a.season=g.season AND a.game_id=g.game_id
         AND a.team_id=s.away_team_id
        LEFT JOIN nba.team_game_logs l
          ON l.season=g.season AND l.game_id=g.game_id
        WHERE g.game_type='regular_season'
        GROUP BY ALL
        HAVING s.game_id IS NULL OR s.home_team_id IS NULL OR s.away_team_id IS NULL
           OR h.team_id IS NULL OR a.team_id IS NULL
        ORDER BY g.game_date,g.game_id
    """)
    anomalous_team_log_details = records(con, """
        WITH missing AS (
          SELECT g.season,g.game_id
          FROM nba.games g
          LEFT JOIN nba.schedule s
            ON s.season=g.season AND s.game_id=g.game_id
          LEFT JOIN nba.team_game_logs h
            ON h.season=g.season AND h.game_id=g.game_id
           AND h.team_id=s.home_team_id
          LEFT JOIN nba.team_game_logs a
            ON a.season=g.season AND a.game_id=g.game_id
           AND a.team_id=s.away_team_id
          WHERE g.game_type='regular_season'
          GROUP BY g.season,g.game_id,s.game_id,h.team_id,a.team_id
          HAVING s.game_id IS NULL OR h.team_id IS NULL OR a.team_id IS NULL
        )
        SELECT m.season,m.game_id,l.team_id,l.opp_team_id,l.home,l.pts,l.game_date
        FROM missing m
        LEFT JOIN nba.team_game_logs l
          ON l.season=m.season AND l.game_id=m.game_id
        ORDER BY m.season,m.game_id,l.team_id
    """)
    duplicates = records(con, """
        SELECT COUNT(*) AS duplicate_team_game_keys
        FROM (
          SELECT season,game_id,team_id FROM nba.team_game_logs
          GROUP BY season,game_id,team_id HAVING COUNT(*)>1
        )
    """)[0]
    pairs = records(con, """
        WITH q AS (
          SELECT l.season,l.game_id,COUNT(*) AS n,
                 COUNT(DISTINCT l.team_id) AS teams,
                 COUNT(*) FILTER (WHERE l.team_id=s.home_team_id) AS home_n,
                 COUNT(*) FILTER (WHERE l.team_id=s.away_team_id) AS away_n
          FROM nba.team_game_logs l
          JOIN nba.games g USING (season,game_id)
          JOIN nba.schedule s ON s.season=l.season AND s.game_id=l.game_id
          WHERE g.game_type='regular_season'
          GROUP BY l.season,l.game_id
        )
        SELECT COUNT(*) AS logged_games,
               COUNT(*) FILTER (WHERE n<>2 OR teams<>2 OR home_n<>1 OR away_n<>1) AS invalid_pairs
        FROM q
    """)[0]
    opponent_links = records(con, """
        SELECT COUNT(*) AS bad_opponent_links
        FROM nba.team_game_logs h
        JOIN nba.games g USING (season,game_id)
        LEFT JOIN nba.team_game_logs a
          ON a.season=h.season AND a.game_id=h.game_id
         AND a.team_id=h.opp_team_id AND a.opp_team_id=h.team_id
         AND a.home=NOT h.home
        WHERE g.game_type='regular_season' AND h.home IS NOT NULL
          AND a.team_id IS NULL
    """)[0]
    player_mapping = records(con, """
        SELECT COALESCE(g.game_type,'<NO_GAMES_ROW>') AS game_type,
               COUNT(*) AS player_log_rows,
               COUNT(DISTINCT p.game_id) AS distinct_game_ids,
               MIN(p.game_date) AS first_game_date,
               MAX(p.game_date) AS last_game_date
        FROM nba.player_game_logs p
        LEFT JOIN nba.games g USING (season,game_id)
        GROUP BY 1 ORDER BY 1
    """)
    player_regular_integrity = records(con, """
        SELECT
          COUNT(*) FILTER (WHERE g.game_type='regular_season') AS regular_player_rows,
          COUNT(*) FILTER (WHERE g.game_type='regular_season' AND p.game_date<>g.game_date) AS player_game_date_mismatches,
          COUNT(*) FILTER (WHERE g.game_type='regular_season'
            AND p.team_id NOT IN (s.home_team_id,s.away_team_id)) AS player_team_not_in_game
        FROM nba.player_game_logs p
        JOIN nba.games g ON g.season=p.season AND g.game_id=p.game_id
        JOIN nba.schedule s ON s.season=p.season AND s.game_id=p.game_id
        WHERE g.game_type='regular_season'
    """)[0]
    unmatched_player_logs = records(con, """
        SELECT COUNT(*) AS unmatched_player_rows,
               COUNT(DISTINCT p.game_id) AS unmatched_game_ids,
               MIN(p.game_date) AS first_game_date,
               MAX(p.game_date) AS last_game_date
        FROM nba.player_game_logs p
        LEFT JOIN nba.games g USING (season,game_id)
        WHERE g.game_id IS NULL
    """)[0]
    home_flag_quality = records(con, """
        SELECT COUNT(*) AS regular_team_rows,
               COUNT(*) FILTER (WHERE l.home IS NULL) AS null_home_flags,
               COUNT(*) FILTER (
                 WHERE l.home IS NOT NULL AND
                   ((l.team_id=s.home_team_id AND NOT l.home) OR
                    (l.team_id=s.away_team_id AND l.home))
               ) AS home_flag_disagreements
        FROM nba.team_game_logs l
        JOIN nba.games g ON g.season=l.season AND g.game_id=l.game_id
        JOIN nba.schedule s ON s.season=l.season AND s.game_id=l.game_id
        WHERE g.game_type='regular_season'
    """)[0]
    team_ranges = records(con, """
        SELECT COUNT(*) AS regular_team_rows,
               COUNT(*) FILTER (WHERE l.pts<50 OR l.pts>180) AS points_outside_50_180,
               COUNT(*) FILTER (WHERE l.pace<60 OR l.pace>130) AS pace_outside_60_130,
               MIN(l.game_date) AS first_game_date,
               MAX(l.game_date) AS last_game_date
        FROM nba.team_game_logs l
        JOIN nba.games g USING (season,game_id)
        WHERE g.game_type='regular_season'
    """)[0]

    point_outlier_details = records(con, """
        SELECT l.season,l.game_id,l.game_date,l.team_id,l.opp_team_id,
               l.home,l.pts,g.game_type
        FROM nba.team_game_logs l
        JOIN nba.games g ON g.season=l.season AND g.game_id=l.game_id
        WHERE g.game_type='regular_season' AND (l.pts<50 OR l.pts>180)
        ORDER BY l.game_date,l.game_id,l.team_id
    """)
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": CATALOG,
        "read_only": True,
        "purpose": "Extend structural integrity checks to the entire historical regular-season range. Schedule is the canonical source for home/away team IDs because games metadata can be incomplete.",
        "team_pair_join_basis": "nba.schedule home_team_id/away_team_id, not nullable nba.games team ID fields.",
        "scope": scope,
        "per_season_coverage": per_season,
        "missing_team_log_games": missing_team_log_games,
        "missing_team_log_game_details": missing_team_log_game_details,
        "anomalous_team_log_details": anomalous_team_log_details,
        "duplicate_keys": duplicates,
        "team_pair_integrity": pairs,
        "home_flag_quality": home_flag_quality,
        "opponent_link_integrity": opponent_links,
        "player_log_game_type_mapping": player_mapping,
        "player_regular_season_integrity": player_regular_integrity,
        "unmatched_player_logs": unmatched_player_logs,
        "team_metric_ranges": team_ranges,
        "point_outlier_details": point_outlier_details,
        "guardrails": [
            "No source rows are modified.",
            "Preseason, playoffs, play-in, and all-star games are not silently relabelled as regular season.",
            "Unmatched player logs are reported by game_type and date, not assumed to be preseason.",
            "Missing injury reports remain unknown, never Available."
        ],
    }
    path = OUT / "nba_full_history_source_audit_v1.json"
    path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))

    if duplicates["duplicate_team_game_keys"] != 0:
        raise RuntimeError("Duplicate team-game keys detected across full history.")
    if pairs["invalid_pairs"] != 0:
        raise RuntimeError("Invalid regular-season team-game pairs detected.")
    if opponent_links["bad_opponent_links"] != 0:
        raise RuntimeError("Opponent links failed across full history.")
    if player_regular_integrity["player_game_date_mismatches"] != 0:
        raise RuntimeError("Player log dates disagree with their game records.")
    if player_regular_integrity["player_team_not_in_game"] != 0:
        raise RuntimeError("Player logs contain teams outside the linked game.")


if __name__ == "__main__":
    main()
