#!/usr/bin/env python3
"""Add leakage-safe NBA standings and opponent-strength matchup features (research only)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
ROOT = Path("research/basketball/results")
BASE = ROOT / "nba_score_features_v1.parquet"
OUT = ROOT / "nba_score_features_strength_v2.parquet"
REPORT = ROOT / "nba_score_features_strength_v2_audit.json"


def main() -> None:
    if not BASE.exists():
        raise FileNotFoundError(BASE)
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")

    con.execute("""
    CREATE OR REPLACE TEMP TABLE team_games AS
    SELECT s.season, s.game_id, CAST(s.game_date AS DATE) AS game_date,
           l.team_id, l.opp_team_id, l.pts,
           o.pts AS opp_pts, l.net_rating,
           CASE WHEN l.pts > o.pts THEN 1 ELSE 0 END AS win
    FROM nba.schedule s
    JOIN nba.team_game_logs l
      ON l.season=s.season AND l.game_id=s.game_id
     AND l.team_id IN (s.home_team_id,s.away_team_id)
    JOIN nba.team_game_logs o
      ON o.season=l.season AND o.game_id=l.game_id
     AND o.team_id=l.opp_team_id
    WHERE LOWER(TRIM(s.status))='final'
      AND s.game_type='regular_season'
      AND s.game_date IS NOT NULL
      AND l.pts IS NOT NULL AND o.pts IS NOT NULL
    """)

    # Every row's rolling/season-to-date values exclude that row's game.
    con.execute("""
    CREATE OR REPLACE TEMP TABLE team_pregame AS
    SELECT *,
      AVG(win) OVER ws AS pregame_win_pct,
      AVG(pts-opp_pts) OVER ws AS pregame_point_diff_avg,
      AVG(net_rating) OVER w10 AS pregame_net_rating_10,
      AVG(pts) OVER w10 AS pregame_points_for_10,
      AVG(opp_pts) OVER w10 AS pregame_points_allowed_10,
      COUNT(*) OVER ws AS prior_season_games
    FROM team_games
    WINDOW
      ws AS (PARTITION BY season,team_id ORDER BY game_date,game_id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),
      w10 AS (PARTITION BY season,team_id ORDER BY game_date,game_id
              ROWS BETWEEN 10 PRECEDING AND 1 PRECEDING)
    """)

    # Snapshot each of the 30 teams immediately before each target game date.
    con.execute("""
    CREATE OR REPLACE TEMP TABLE standings AS
    WITH dates AS (
      SELECT DISTINCT season,game_date FROM team_games
    ), teams AS (
      SELECT DISTINCT season,team_id FROM team_games
    ), grid AS (
      SELECT d.season,d.game_date,t.team_id
      FROM dates d JOIN teams t USING (season)
    ), asof_stats AS (
      SELECT g.season,g.game_date,g.team_id,
             p.pregame_win_pct,p.pregame_point_diff_avg,
             p.pregame_net_rating_10,p.prior_season_games
      FROM grid g
      ASOF LEFT JOIN team_pregame p
        ON g.season=p.season
       AND g.team_id=p.team_id
       AND g.game_date>p.game_date
    )
    SELECT *,
      RANK() OVER (PARTITION BY season,game_date
        ORDER BY COALESCE(pregame_win_pct,0) DESC,
                 COALESCE(pregame_point_diff_avg,0) DESC,
                 COALESCE(pregame_net_rating_10,0) DESC) AS league_rank_pregame,
      PERCENT_RANK() OVER (PARTITION BY season,game_date
        ORDER BY COALESCE(pregame_win_pct,0),
                 COALESCE(pregame_point_diff_avg,0),
                 COALESCE(pregame_net_rating_10,0)) AS league_strength_percentile
    FROM asof_stats
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE matchup_history AS
    SELECT t.*,
      os.league_rank_pregame AS opponent_rank_pregame,
      os.league_strength_percentile AS opponent_strength_percentile,
      CASE WHEN os.league_strength_percentile>=0.75 THEN 'strong'
           WHEN os.league_strength_percentile<=0.25 THEN 'weak'
           ELSE 'middle' END AS opponent_tier
    FROM team_games t
    LEFT JOIN standings os
      ON os.season=t.season AND os.game_date=t.game_date
     AND os.team_id=t.opp_team_id
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE team_strength_features AS
    SELECT season,game_id,team_id,
      AVG(CASE WHEN opponent_tier='strong' THEN pts END) OVER w10
        AS points_vs_strong_10,
      AVG(CASE WHEN opponent_tier='strong' THEN opp_pts END) OVER w10
        AS allowed_vs_strong_10,
      AVG(CASE WHEN opponent_tier='weak' THEN pts END) OVER w10
        AS points_vs_weak_10,
      AVG(CASE WHEN opponent_tier='weak' THEN opp_pts END) OVER w10
        AS allowed_vs_weak_10,
      AVG(CASE WHEN opponent_tier='strong' THEN pts END) OVER ws
        AS points_vs_strong_season,
      AVG(CASE WHEN opponent_tier='strong' THEN opp_pts END) OVER ws
        AS allowed_vs_strong_season,
      AVG(CASE WHEN opponent_tier='weak' THEN pts END) OVER ws
        AS points_vs_weak_season,
      AVG(CASE WHEN opponent_tier='weak' THEN opp_pts END) OVER ws
        AS allowed_vs_weak_season,
      COUNT(*) FILTER (WHERE opponent_tier='strong') OVER ws
        AS prior_games_vs_strong,
      COUNT(*) FILTER (WHERE opponent_tier='weak') OVER ws
        AS prior_games_vs_weak
    FROM matchup_history
    WINDOW
      w10 AS (PARTITION BY season,team_id ORDER BY game_date,game_id
              ROWS BETWEEN 10 PRECEDING AND 1 PRECEDING),
      ws AS (PARTITION BY season,team_id ORDER BY game_date,game_id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    """)

    con.execute("""
    CREATE OR REPLACE TEMP TABLE joined AS
    SELECT b.*,
      hs.league_rank_pregame AS home_league_rank_pregame,
      hs.pregame_win_pct AS home_pregame_win_pct,
      hs.pregame_point_diff_avg AS home_pregame_point_diff_avg,
      hs.pregame_net_rating_10 AS home_pregame_net_rating_10,
      hs.league_strength_percentile AS home_league_strength_percentile,
      as_.league_rank_pregame AS away_league_rank_pregame,
      as_.pregame_win_pct AS away_pregame_win_pct,
      as_.pregame_point_diff_avg AS away_pregame_point_diff_avg,
      as_.pregame_net_rating_10 AS away_pregame_net_rating_10,
      as_.league_strength_percentile AS away_league_strength_percentile,
      hf.points_vs_strong_10 AS home_points_vs_strong_10,
      hf.allowed_vs_strong_10 AS home_allowed_vs_strong_10,
      hf.points_vs_weak_10 AS home_points_vs_weak_10,
      hf.allowed_vs_weak_10 AS home_allowed_vs_weak_10,
      hf.points_vs_strong_season AS home_points_vs_strong_season,
      hf.allowed_vs_strong_season AS home_allowed_vs_strong_season,
      hf.points_vs_weak_season AS home_points_vs_weak_season,
      hf.allowed_vs_weak_season AS home_allowed_vs_weak_season,
      hf.prior_games_vs_strong AS home_prior_games_vs_strong,
      hf.prior_games_vs_weak AS home_prior_games_vs_weak,
      af.points_vs_strong_10 AS away_points_vs_strong_10,
      af.allowed_vs_strong_10 AS away_allowed_vs_strong_10,
      af.points_vs_weak_10 AS away_points_vs_weak_10,
      af.allowed_vs_weak_10 AS away_allowed_vs_weak_10,
      af.points_vs_strong_season AS away_points_vs_strong_season,
      af.allowed_vs_strong_season AS away_allowed_vs_strong_season,
      af.points_vs_weak_season AS away_points_vs_weak_season,
      af.allowed_vs_weak_season AS away_allowed_vs_weak_season,
      af.prior_games_vs_strong AS away_prior_games_vs_strong,
      af.prior_games_vs_weak AS away_prior_games_vs_weak
    FROM read_parquet(?) b
    LEFT JOIN standings hs
      ON hs.season=b.season AND hs.game_date=CAST(b.game_date AS DATE)
     AND hs.team_id=b.home_team_id
    LEFT JOIN standings as_
      ON as_.season=b.season AND as_.game_date=CAST(b.game_date AS DATE)
     AND as_.team_id=b.away_team_id
    LEFT JOIN team_strength_features hf
      ON hf.season=b.season AND hf.game_id=b.game_id AND hf.team_id=b.home_team_id
    LEFT JOIN team_strength_features af
      ON af.season=b.season AND af.game_id=b.game_id AND af.team_id=b.away_team_id
    """, [str(BASE)])

    con.execute("COPY joined TO ? (FORMAT PARQUET, COMPRESSION ZSTD)", [str(OUT)])
    audit = con.execute("""
      SELECT COUNT(*) AS rows,
        COUNT(*) FILTER (WHERE home_league_rank_pregame IS NULL OR away_league_rank_pregame IS NULL) AS missing_ranks,
        COUNT(*) FILTER (WHERE home_league_rank_pregame<1 OR away_league_rank_pregame<1) AS invalid_ranks,
        COUNT(*) FILTER (WHERE home_points_vs_strong_10 IS NOT NULL AND home_prior_games_vs_strong=0) AS invalid_strong_history,
        COUNT(*) FILTER (WHERE away_points_vs_weak_10 IS NOT NULL AND away_prior_games_vs_weak=0) AS invalid_weak_history
      FROM read_parquet(?)
    """, [str(OUT)]).fetchone()
    report = {
      "generated_at": datetime.now(timezone.utc).isoformat(),
      "status": "research_only_strength_and_opponent_tier_features_built",
      "rows": int(audit[0]), "missing_team_ranks": int(audit[1]),
      "invalid_ranks": int(audit[2]), "invalid_strong_history": int(audit[3]),
      "invalid_weak_history": int(audit[4]),
      "rank_definition": "Pregame standings rank within season, using each team's latest completed game strictly before target game date; win percentage, then average point differential, then rolling net rating.",
      "opponent_tiers": "Strong=top quartile and weak=bottom quartile of pregame league strength percentile on that game date.",
      "features": "Team points scored and allowed versus strong/weak opponents over prior 10 games and season-to-date; all windows exclude current game.",
      "market_inputs_used": False,
      "production_changed": False,
      "output": str(OUT)
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    if audit[2] or audit[3] or audit[4]:
        raise RuntimeError("Strength feature audit failed")


if __name__ == "__main__":
    main()
