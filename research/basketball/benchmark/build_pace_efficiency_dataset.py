#!/usr/bin/env python3
"""Build a chronological, pregame-only NBA score feature dataset (research branch)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
OUT = Path("research/basketball/results")
OUT.mkdir(parents=True, exist_ok=True)


def main() -> None:
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")

    # Only completed regular-season games are targets. All rolling inputs are
    # explicitly prior-game rows; same-date results are never fed forward.
    con.execute("""
    CREATE OR REPLACE TEMP TABLE target_games AS
    SELECT s.season, s.game_id, s.game_date, s.start_time, s.home_team_id, s.away_team_id,
           s.neutral_site, s.game_type, s.playoff_round, s.series_number, s.series_game,
           h.pts AS actual_home_points, a.pts AS actual_away_points,
           h.pts + a.pts AS actual_total_points,
           h.pace AS actual_home_pace, a.pace AS actual_away_pace,
           h.poss AS actual_home_possessions, a.poss AS actual_away_possessions
    FROM nba.schedule s
    JOIN nba.team_game_logs h
      ON h.season=s.season AND h.game_id=s.game_id
     AND h.team_id=s.home_team_id
    JOIN nba.team_game_logs a
      ON a.season=s.season AND a.game_id=s.game_id
     AND a.team_id=s.away_team_id
    WHERE LOWER(TRIM(s.status))='final'
      AND s.game_type='regular_season'
      AND s.game_date IS NOT NULL
      AND h.pts IS NOT NULL AND a.pts IS NOT NULL
      AND h.pace IS NOT NULL AND a.pace IS NOT NULL
      AND h.poss IS NOT NULL AND a.poss IS NOT NULL
      AND h.pace > 0 AND a.pace > 0
      AND h.poss > 0 AND a.poss > 0
    """)

    # Team history is derived only from completed earlier games. The current
    # target's team log is never part of its own feature row.
    con.execute("""
    CREATE OR REPLACE TEMP TABLE team_history AS
    SELECT l.season, l.game_id, l.team_id, l.opp_team_id, l.game_date,
           CASE WHEN l.team_id=s.home_team_id THEN TRUE
                WHEN l.team_id=s.away_team_id THEN FALSE END AS home,
           l.pts, o.pts AS opp_pts, l.pace, l.off_rating, l.def_rating,
           l.net_rating, l.ts_pct, l.efg_pct, l.poss,
           AVG(l.pts) OVER w5 AS pts_avg_5,
           AVG(l.pts) OVER w10 AS pts_avg_10,
           AVG(o.pts) OVER w10 AS allowed_avg_10,
           AVG(l.pace) OVER w10 AS pace_avg_10,
           AVG(l.off_rating) OVER w10 AS ortg_avg_10,
           AVG(l.def_rating) OVER w10 AS drtg_avg_10,
           AVG(l.net_rating) OVER w10 AS net_avg_10,
           AVG(l.pts) OVER ws AS season_pts_avg,
           AVG(o.pts) OVER ws AS season_allowed_avg,
           AVG(l.pace) OVER ws AS season_pace_avg,
           AVG(l.off_rating) OVER ws AS season_ortg_avg,
           AVG(l.def_rating) OVER ws AS season_drtg_avg,
           AVG(l.pts) OVER wh AS home_away_pts_avg_10,
           AVG(o.pts) OVER wh AS home_away_allowed_avg_10,
           COUNT(*) OVER w10 AS prior_games_10
    FROM nba.team_game_logs l
    JOIN nba.games g USING (season, game_id)
    JOIN nba.schedule s
      ON s.season=l.season AND s.game_id=l.game_id
     AND l.team_id IN (s.home_team_id,s.away_team_id)
    JOIN nba.team_game_logs o
      ON o.season=l.season AND o.game_id=l.game_id AND o.team_id=l.opp_team_id
    WHERE g.game_type='regular_season' AND l.pts IS NOT NULL AND o.pts IS NOT NULL
    WINDOW
      w5 AS (PARTITION BY l.team_id ORDER BY l.game_date, l.game_id ROWS BETWEEN 4 PRECEDING AND CURRENT ROW),
      w10 AS (PARTITION BY l.team_id ORDER BY l.game_date, l.game_id ROWS BETWEEN 9 PRECEDING AND CURRENT ROW),
      ws AS (PARTITION BY l.team_id, l.season ORDER BY l.game_date, l.game_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
      wh AS (PARTITION BY l.team_id, (l.team_id=s.home_team_id)
        ORDER BY l.game_date, l.game_id ROWS BETWEEN 9 PRECEDING AND CURRENT ROW)
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE team_target_features AS
    SELECT t.season, t.game_id, t.game_date, t.start_time, t.team_id,
           t.opp_team_id, t.home, t.actual_points,
           h.game_date AS team_history_latest_game_date,
           h.pts_avg_5, h.pts_avg_10, h.allowed_avg_10, h.pace_avg_10,
           h.ortg_avg_10, h.drtg_avg_10, h.net_avg_10,
           hs.season_pts_avg, hs.season_allowed_avg, hs.season_pace_avg,
           hs.season_ortg_avg, hs.season_drtg_avg,
           h.home_away_pts_avg_10, h.home_away_allowed_avg_10, h.prior_games_10,
           CASE WHEN sched.prev_game_date IS NULL THEN NULL ELSE GREATEST(date_diff('day', sched.prev_game_date, t.game_date)-1,0) END AS rest_days,
           sched.prev_game_date,
           sched.games_last_4d, sched.games_last_6d, sched.games_last_7d,
           sched.road_games_last_5, sched.previous_game_was_road
    FROM (
      SELECT g.season, g.game_id, g.game_date, g.start_time,
             x.team_id, x.opp_team_id,
             CASE WHEN x.team_id=g.home_team_id THEN TRUE ELSE FALSE END AS home,
             x.pts AS actual_points
      FROM target_games g
      JOIN nba.team_game_logs x
        ON x.season=g.season AND x.game_id=g.game_id
       AND x.team_id IN (g.home_team_id,g.away_team_id)
    ) t
    LEFT JOIN team_history h
      ON h.game_id=(
        SELECT ph.game_id FROM team_history ph
        WHERE ph.team_id=t.team_id AND ph.game_date<t.game_date
        ORDER BY ph.game_date DESC, ph.game_id DESC LIMIT 1
      ) AND h.team_id=t.team_id
    LEFT JOIN team_history hs
      ON hs.season=t.season AND hs.team_id=t.team_id
     AND hs.game_id=(SELECT ph.game_id FROM team_history ph
       WHERE ph.team_id=t.team_id AND ph.season=t.season AND ph.game_date<t.game_date
       ORDER BY ph.game_date DESC,ph.game_id DESC LIMIT 1)
    LEFT JOIN LATERAL (
      SELECT
        MAX(s2.game_date) AS prev_game_date,
        COUNT(*) FILTER (WHERE s2.game_date >= t.game_date - INTERVAL '4 days') AS games_last_4d,
        COUNT(*) FILTER (WHERE s2.game_date >= t.game_date - INTERVAL '6 days') AS games_last_6d,
        COUNT(*) FILTER (WHERE s2.game_date >= t.game_date - INTERVAL '7 days') AS games_last_7d,
        COUNT(*) FILTER (WHERE s2.game_date >= t.game_date - INTERVAL '5 days'
                           AND s2.away_team_id=t.team_id) AS road_games_last_5,
        ARG_MAX(CASE WHEN s2.away_team_id=t.team_id THEN 1 ELSE 0 END,s2.game_date) AS previous_game_was_road
      FROM nba.schedule s2
      WHERE (s2.home_team_id=t.team_id OR s2.away_team_id=t.team_id)
        AND s2.game_date<t.game_date
        AND LOWER(TRIM(s2.status))='final'
        AND s2.game_type='regular_season'
    ) sched ON TRUE
    """)

    # Player rolling statistics are shifted by one game. The as-of join below
    # selects the last prior appearance for each player/team, never target-game
    # minutes, points, starters, or status.
    con.execute("""
    CREATE OR REPLACE TEMP TABLE player_history AS
    SELECT p.season, p.game_id, p.game_date, p.player_id, p.team_id,
           AVG(p.pts) OVER w5 AS pts_pg_5,
           AVG(p.pts) OVER w10 AS pts_pg_10,
           AVG(p.min) OVER w5 AS min_pg_5,
           AVG(p.min) OVER w10 AS min_pg_10,
           SUM(p.pts) OVER w10 / NULLIF(SUM(p.min) OVER w10,0) * 36 AS pts_per36_10,
           AVG(p.usg_pct) OVER w10 AS usg_10,
           AVG(p.ts_pct) OVER w10 AS ts_10,
           AVG(p.efg_pct) OVER w10 AS efg_10,
           AVG(p.ast) OVER w10 AS ast_10,
           AVG(p.fta) OVER w10 AS fta_10,
           AVG(p.pts) OVER ws AS pts_season,
           AVG(p.min) OVER ws AS min_season,
           AVG(p.usg_pct) OVER ws AS usg_season,
           AVG(p.ts_pct) OVER ws AS ts_season,
           COUNT(*) OVER w10 AS prior_player_games
    FROM nba.player_game_logs p
    JOIN nba.games g USING (season, game_id)
    WHERE g.game_type='regular_season' AND p.min>0
    WINDOW
      w5 AS (PARTITION BY p.player_id,p.team_id ORDER BY p.game_date,p.game_id ROWS BETWEEN 4 PRECEDING AND CURRENT ROW),
      w10 AS (PARTITION BY p.player_id,p.team_id ORDER BY p.game_date,p.game_id ROWS BETWEEN 9 PRECEDING AND CURRENT ROW),
      ws AS (PARTITION BY p.player_id,p.team_id,p.season ORDER BY p.game_date,p.game_id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE player_candidates AS
    WITH asof_players AS (
      SELECT t.season AS target_season, t.game_id AS target_game_id, t.game_date AS target_date,
             t.team_id, p.player_id, p.game_date AS player_history_date, p.pts_pg_5, p.pts_pg_10, p.min_pg_5, p.min_pg_10,
             p.pts_per36_10, p.usg_10, p.ts_10, p.efg_10, p.ast_10, p.fta_10,
             p.pts_season, p.min_season, p.usg_season, p.ts_season, p.prior_player_games,
             ROW_NUMBER() OVER (
               PARTITION BY t.season,t.game_id,t.team_id,p.player_id
               ORDER BY p.game_date DESC,p.game_id DESC
             ) AS latest_prior_row,
             ROW_NUMBER() OVER (
               PARTITION BY t.season,t.game_id,p.player_id
               ORDER BY p.game_date DESC,p.game_id DESC
             ) AS latest_player_team_row
      FROM team_target_features t
      JOIN player_history p
        ON p.team_id=t.team_id
       AND p.game_date<t.game_date
       AND p.game_date>=t.game_date-INTERVAL '365 days'
    ), eligible AS (
      SELECT *,
        SUM(COALESCE(pts_pg_10,pts_season,0)) OVER (PARTITION BY target_season,target_game_id,team_id) AS team_recent_points_sum,
        SUM(COALESCE(usg_10,usg_season,0)) OVER (PARTITION BY target_season,target_game_id,team_id) AS team_recent_usage_sum
      FROM asof_players WHERE latest_prior_row=1 AND latest_player_team_row=1
    ), scored AS (
      SELECT *,
        (0.30 * PERCENT_RANK() OVER (PARTITION BY target_season,target_game_id,team_id ORDER BY COALESCE(pts_pg_10,pts_season,0)) +
         0.15 * PERCENT_RANK() OVER (PARTITION BY target_season,target_game_id,team_id ORDER BY COALESCE(pts_per36_10,0)) +
         0.20 * PERCENT_RANK() OVER (PARTITION BY target_season,target_game_id,team_id ORDER BY COALESCE(usg_10,usg_season,0)) +
         0.10 * PERCENT_RANK() OVER (PARTITION BY target_season,target_game_id,team_id ORDER BY COALESCE(ts_10,ts_season,0)) +
         0.10 * PERCENT_RANK() OVER (PARTITION BY target_season,target_game_id,team_id ORDER BY COALESCE(ast_10,0)) +
         0.15 * PERCENT_RANK() OVER (PARTITION BY target_season,target_game_id,team_id ORDER BY COALESCE(min_pg_5,min_pg_10,min_season,0))) AS role_score
      FROM eligible
    ), ranked AS (
      SELECT *, ROW_NUMBER() OVER (
        PARTITION BY target_season,target_game_id,team_id ORDER BY role_score DESC, player_id
      ) AS scorer_rank
      FROM scored
    )
    SELECT * FROM ranked WHERE scorer_rank<=2
    """)
    
    con.execute("""
    CREATE OR REPLACE TEMP TABLE injury_snapshot AS
    SELECT season, game_id, player_id, team_id, status, reason, detail, report_time
    FROM (
      SELECT i.season,i.game_id,i.player_id,i.team_id,i.status,i.reason,i.detail,i.report_time,
             ROW_NUMBER() OVER (
               PARTITION BY i.season,i.game_id,i.player_id
               ORDER BY i.report_time DESC
             ) AS rn
      FROM nba.injury_report i
      JOIN target_games g USING (season,game_id)
      WHERE i.report_time<=g.start_time-INTERVAL '60 minutes'
    ) q WHERE rn=1
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE scorer_summary AS
    SELECT p.target_season AS season,p.target_game_id AS game_id,p.team_id,
      MAX(p.player_history_date) AS latest_player_history_date,
      MAX(CASE WHEN p.scorer_rank=1 THEN p.player_id END) AS top_scorer_id,
      MAX(CASE WHEN p.scorer_rank=2 THEN p.player_id END) AS second_scorer_id,
      MAX(CASE WHEN p.scorer_rank=1 THEN COALESCE(p.pts_pg_10,p.pts_season) END) AS top_scorer_pts_pg,
      MAX(CASE WHEN p.scorer_rank=2 THEN COALESCE(p.pts_pg_10,p.pts_season) END) AS second_scorer_pts_pg,
      MAX(CASE WHEN p.scorer_rank=1 THEN COALESCE(p.min_pg_5,p.min_pg_10,p.min_season) END) AS top_scorer_expected_minutes,
      MAX(CASE WHEN p.scorer_rank=2 THEN COALESCE(p.min_pg_5,p.min_pg_10,p.min_season) END) AS second_scorer_expected_minutes,
      MAX(CASE WHEN p.scorer_rank=1 THEN COALESCE(p.usg_10,p.usg_season) END) AS top_scorer_usage,
      MAX(CASE WHEN p.scorer_rank=2 THEN COALESCE(p.usg_10,p.usg_season) END) AS second_scorer_usage,
      (MAX(CASE WHEN p.scorer_rank=1 THEN COALESCE(p.pts_pg_10,p.pts_season) END)+MAX(CASE WHEN p.scorer_rank=2 THEN COALESCE(p.pts_pg_10,p.pts_season) END))/NULLIF(MAX(p.team_recent_points_sum),0) AS top_two_scoring_share,
      (MAX(CASE WHEN p.scorer_rank=1 THEN COALESCE(p.usg_10,p.usg_season) END)+MAX(CASE WHEN p.scorer_rank=2 THEN COALESCE(p.usg_10,p.usg_season) END))/NULLIF(MAX(p.team_recent_usage_sum),0) AS top_two_usage_share,
      MAX(CASE WHEN p.scorer_rank=1 THEN i.status END) AS top_scorer_injury_status,
      MAX(CASE WHEN p.scorer_rank=1 THEN i.report_time END) AS top_scorer_injury_report_time,
      MAX(CASE WHEN p.scorer_rank=2 THEN i.status END) AS second_scorer_injury_status,
      MAX(CASE WHEN p.scorer_rank=2 THEN i.report_time END) AS second_scorer_injury_report_time,
      COUNT(*) AS identified_top_two_count
    FROM player_candidates p
    LEFT JOIN injury_snapshot i
      ON i.season=p.target_season AND i.game_id=p.target_game_id
     AND i.player_id=p.player_id AND i.team_id=p.team_id
    GROUP BY p.target_season,p.target_game_id,p.team_id
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE final_features AS
    SELECT g.season,g.game_id,g.game_date,g.start_time,
      g.home_team_id,g.away_team_id,g.neutral_site,g.game_type,
      g.playoff_round,g.series_number,g.series_game,
      h.pts_avg_5 AS home_pts_avg_5,h.pts_avg_10 AS home_pts_avg_10,
      h.allowed_avg_10 AS home_allowed_avg_10,h.pace_avg_10 AS home_pace_avg_10,
      h.ortg_avg_10 AS home_ortg_avg_10,h.drtg_avg_10 AS home_drtg_avg_10,
      h.net_avg_10 AS home_net_avg_10,h.season_pts_avg AS home_season_pts_avg,
      h.season_allowed_avg AS home_season_allowed_avg,h.season_pace_avg AS home_season_pace_avg,
      h.season_ortg_avg AS home_season_ortg_avg,h.season_drtg_avg AS home_season_drtg_avg,
      h.home_away_pts_avg_10 AS home_home_pts_avg_10,
      h.home_away_allowed_avg_10 AS home_home_allowed_avg_10,
      h.team_history_latest_game_date AS home_team_history_latest_game_date,
      h.rest_days AS home_rest_days,h.games_last_4d AS home_games_last_4d,
      h.games_last_6d AS home_games_last_6d,h.games_last_7d AS home_games_last_7d,
      h.road_games_last_5 AS home_road_games_last_5,h.previous_game_was_road AS home_previous_game_was_road,
      a.pts_avg_5 AS away_pts_avg_5,a.pts_avg_10 AS away_pts_avg_10,
      a.allowed_avg_10 AS away_allowed_avg_10,a.pace_avg_10 AS away_pace_avg_10,
      a.ortg_avg_10 AS away_ortg_avg_10,a.drtg_avg_10 AS away_drtg_avg_10,
      a.net_avg_10 AS away_net_avg_10,a.season_pts_avg AS away_season_pts_avg,
      a.season_allowed_avg AS away_season_allowed_avg,a.season_pace_avg AS away_season_pace_avg,
      a.season_ortg_avg AS away_season_ortg_avg,a.season_drtg_avg AS away_season_drtg_avg,
      a.home_away_pts_avg_10 AS away_away_pts_avg_10,
      a.home_away_allowed_avg_10 AS away_away_allowed_avg_10,
      a.team_history_latest_game_date AS away_team_history_latest_game_date,
      a.rest_days AS away_rest_days,a.games_last_4d AS away_games_last_4d,
      a.games_last_6d AS away_games_last_6d,a.games_last_7d AS away_games_last_7d,
      a.road_games_last_5 AS away_road_games_last_5,a.previous_game_was_road AS away_previous_game_was_road,
      sh.latest_player_history_date AS home_latest_player_history_date,
      sh.top_scorer_id AS home_top_scorer_id,sh.second_scorer_id AS home_second_scorer_id,
      sh.top_scorer_pts_pg AS home_top_scorer_pts_pg,sh.second_scorer_pts_pg AS home_second_scorer_pts_pg,
      sh.top_scorer_expected_minutes AS home_top_scorer_expected_minutes,
      sh.second_scorer_expected_minutes AS home_second_scorer_expected_minutes,
      sh.top_scorer_usage AS home_top_scorer_usage,sh.second_scorer_usage AS home_second_scorer_usage,
      sh.top_two_scoring_share AS home_top_two_scoring_share,sh.top_two_usage_share AS home_top_two_usage_share,
      sh.top_scorer_injury_status AS home_top_scorer_injury_status,
      sh.top_scorer_injury_report_time AS home_top_scorer_injury_report_time,
      sh.second_scorer_injury_status AS home_second_scorer_injury_status,
      sh.second_scorer_injury_report_time AS home_second_scorer_injury_report_time,
      CASE WHEN sh.top_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END AS home_top_scorer_injury_report_present,
      CASE WHEN sh.second_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END AS home_second_scorer_injury_report_present,
      (CASE WHEN sh.top_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END +
       CASE WHEN sh.second_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END) AS home_top_two_injury_report_count,
      sh.identified_top_two_count AS home_identified_top_two_count,
      sa.latest_player_history_date AS away_latest_player_history_date,
      sa.top_scorer_id AS away_top_scorer_id,sa.second_scorer_id AS away_second_scorer_id,
      sa.top_scorer_pts_pg AS away_top_scorer_pts_pg,sa.second_scorer_pts_pg AS away_second_scorer_pts_pg,
      sa.top_scorer_expected_minutes AS away_top_scorer_expected_minutes,
      sa.second_scorer_expected_minutes AS away_second_scorer_expected_minutes,
      sa.top_scorer_usage AS away_top_scorer_usage,sa.second_scorer_usage AS away_second_scorer_usage,
      sa.top_two_scoring_share AS away_top_two_scoring_share,sa.top_two_usage_share AS away_top_two_usage_share,
      sa.top_scorer_injury_status AS away_top_scorer_injury_status,
      sa.top_scorer_injury_report_time AS away_top_scorer_injury_report_time,
      sa.second_scorer_injury_status AS away_second_scorer_injury_status,
      sa.second_scorer_injury_report_time AS away_second_scorer_injury_report_time,
      CASE WHEN sa.top_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END AS away_top_scorer_injury_report_present,
      CASE WHEN sa.second_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END AS away_second_scorer_injury_report_present,
      (CASE WHEN sa.top_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END +
       CASE WHEN sa.second_scorer_injury_report_time IS NOT NULL THEN 1 ELSE 0 END) AS away_top_two_injury_report_count,
      sa.identified_top_two_count AS away_identified_top_two_count,
      g.start_time-INTERVAL '60 minutes' AS feature_cutoff_utc,
      g.actual_home_points,g.actual_away_points,g.actual_total_points,
      g.actual_home_pace,g.actual_away_pace,
      g.actual_home_possessions,g.actual_away_possessions
    FROM target_games g
    LEFT JOIN team_target_features h
      ON h.season=g.season AND h.game_id=g.game_id AND h.team_id=g.home_team_id
    LEFT JOIN team_target_features a
      ON a.season=g.season AND a.game_id=g.game_id AND a.team_id=g.away_team_id
    LEFT JOIN scorer_summary sh
      ON sh.season=g.season AND sh.game_id=g.game_id AND sh.team_id=g.home_team_id
    LEFT JOIN scorer_summary sa
      ON sa.season=g.season AND sa.game_id=g.game_id AND sa.team_id=g.away_team_id
    """)

    # Hard leakage/shape checks before publishing the artifact.
    checks = con.execute("""
      SELECT COUNT(*) AS rows,
        COUNT(*) FILTER (WHERE home_team_id=away_team_id) AS same_team_games,
        COUNT(*) FILTER (WHERE start_time IS NULL OR feature_cutoff_utc>=start_time) AS invalid_cutoff,
        COUNT(*) FILTER (WHERE actual_home_points IS NULL OR actual_away_points IS NULL
          OR actual_total_points IS NULL OR actual_home_pace IS NULL OR actual_away_pace IS NULL
          OR actual_home_possessions IS NULL OR actual_away_possessions IS NULL
          OR actual_home_pace<=0 OR actual_away_pace<=0
          OR actual_home_possessions<=0 OR actual_away_possessions<=0) AS missing_labels,
        COUNT(*) FILTER (WHERE home_team_history_latest_game_date>=game_date OR away_team_history_latest_game_date>=game_date) AS future_team_history,
        COUNT(*) FILTER (WHERE home_latest_player_history_date>=game_date OR away_latest_player_history_date>=game_date) AS future_player_history
      FROM final_features
    """).fetchone()
    if checks[1] or checks[2] or checks[3] or checks[4] or checks[5]:
        raise RuntimeError(f"Feature dataset integrity check failed: {checks}")

    con.execute(f"COPY final_features TO '{(OUT / 'nba_score_features_v1.parquet').as_posix()}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    feature_cols = [r[0] for r in con.execute("DESCRIBE final_features").fetchall()]
    forbidden = [c for c in feature_cols if any(x in c.lower() for x in ("odds","line","implied","bookmaker"))]
    if forbidden:
        raise RuntimeError(f"Forbidden market fields found: {forbidden}")

    recovered_null_home_flags = con.execute("""
      SELECT COUNT(DISTINCT g.game_id)
      FROM target_games g
      JOIN nba.team_game_logs h
        ON h.season=g.season AND h.game_id=g.game_id AND h.team_id=g.home_team_id
      JOIN nba.team_game_logs a
        ON a.season=g.season AND a.game_id=g.game_id AND a.team_id=g.away_team_id
      WHERE h.home IS NULL OR a.home IS NULL
    """).fetchone()[0]

    summary = {
      "generated_at": datetime.now(timezone.utc).isoformat(),
      "source": CATALOG,
      "rows": int(checks[0]),
      "games_recovered_using_schedule_team_ids_when_home_flag_null": int(recovered_null_home_flags),
      "first_game_date": str(con.execute("SELECT MIN(game_date) FROM final_features").fetchone()[0]),
      "last_game_date": str(con.execute("SELECT MAX(game_date) FROM final_features").fetchone()[0]),
      "feature_columns": len(feature_cols),
      "forbidden_market_columns": forbidden,
      "home_team_feature_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE home_pts_avg_10 IS NOT NULL) FROM final_features").fetchone()[0],
      "away_team_feature_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE away_pts_avg_10 IS NOT NULL) FROM final_features").fetchone()[0],
      "home_top_two_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE home_identified_top_two_count=2) FROM final_features").fetchone()[0],
      "away_top_two_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE away_identified_top_two_count=2) FROM final_features").fetchone()[0],
      "home_top_scorer_injury_status_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE home_top_scorer_injury_status IS NOT NULL) FROM final_features").fetchone()[0],
        "home_top_two_injury_report_presence_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE home_top_two_injury_report_count > 0) FROM final_features").fetchone()[0],
      "away_top_scorer_injury_status_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE away_top_scorer_injury_status IS NOT NULL) FROM final_features").fetchone()[0],
        "away_top_two_injury_report_presence_coverage": con.execute("SELECT COUNT(*) FILTER (WHERE away_top_two_injury_report_count > 0) FROM final_features").fetchone()[0],
      "same_date_freeze": "Rolling windows use only earlier game rows; all same-date outcomes are excluded.",
      "injury_cutoff": "Latest archived status at or before scheduled start minus 60 minutes; missing remains unknown.",
      "labels_separate": ["actual_home_points","actual_away_points","actual_total_points"],
      "status": "feature_build_complete_not_yet_model_benchmark_eligible"
    }
    (OUT / "nba_score_features_v1_summary.json").write_text(json.dumps(summary,indent=2,default=str),encoding="utf-8")
    print(json.dumps(summary,indent=2,default=str))


if __name__ == "__main__":
    main()
