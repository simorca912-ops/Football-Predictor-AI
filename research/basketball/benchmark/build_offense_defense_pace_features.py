#!/usr/bin/env python3
"""Build pregame-only independent offense, defense, pace and opponent-tier features."""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
import duckdb

ROOT=Path("research/basketball/results")
BASE=ROOT/"nba_score_features_strength_v2.parquet"
OUT=ROOT/"nba_score_features_ratings_v3.parquet"
REPORT=ROOT/"nba_score_features_ratings_v3_audit.json"
CATALOG="https://basketball-data.billmill.org/nba/nba.duckdb"

def main():
    if not BASE.exists(): raise FileNotFoundError(BASE)
    con=duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")
    con.execute("""
    CREATE OR REPLACE TEMP TABLE tg AS
    SELECT s.season,s.game_id,CAST(s.game_date AS DATE) game_date,
      l.team_id,l.opp_team_id,l.pts,o.pts opp_pts,l.pace,l.off_rating,l.def_rating,
      l.net_rating,l.poss
    FROM nba.schedule s
    JOIN nba.team_game_logs l ON l.season=s.season AND l.game_id=s.game_id
      AND l.team_id IN (s.home_team_id,s.away_team_id)
    JOIN nba.team_game_logs o ON o.season=l.season AND o.game_id=l.game_id
      AND o.team_id=l.opp_team_id
    WHERE LOWER(TRIM(s.status))='final' AND s.game_type='regular_season'
      AND s.game_date IS NOT NULL AND l.pts IS NOT NULL AND o.pts IS NOT NULL
      AND l.off_rating IS NOT NULL AND l.def_rating IS NOT NULL AND l.pace IS NOT NULL
    """)
    con.execute("""
    CREATE OR REPLACE TEMP TABLE hist AS
    SELECT *,
      AVG(off_rating) OVER w5 ortg_5, AVG(off_rating) OVER w10 ortg_10,
      AVG(def_rating) OVER w5 drtg_5, AVG(def_rating) OVER w10 drtg_10,
      AVG(pace) OVER w5 pace_5, AVG(pace) OVER w10 pace_10,
      AVG(pts) OVER w5 points_for_5, AVG(pts) OVER w10 points_for_10,
      AVG(opp_pts) OVER w5 points_allowed_5, AVG(opp_pts) OVER w10 points_allowed_10,
      AVG(off_rating) OVER ws ortg_season, AVG(def_rating) OVER ws drtg_season,
      AVG(pace) OVER ws pace_season, AVG(pts) OVER ws points_for_season,
      AVG(opp_pts) OVER ws points_allowed_season,
      MAX(pts) OVER ws max_points_season, MIN(pts) OVER ws min_points_season,
      MAX(opp_pts) OVER ws max_allowed_season, MIN(opp_pts) OVER ws min_allowed_season,
      COUNT(*) OVER w10 prior_games_10
    FROM tg t
    WINDOW w5 AS (PARTITION BY t.season,t.team_id ORDER BY t.game_date,t.game_id ROWS BETWEEN 5 PRECEDING AND 1 PRECEDING),
      w10 AS (PARTITION BY t.season,t.team_id ORDER BY t.game_date,t.game_id ROWS BETWEEN 10 PRECEDING AND 1 PRECEDING),
      ws AS (PARTITION BY t.season,t.team_id ORDER BY t.game_date,t.game_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    """)
    con.execute("""
    CREATE OR REPLACE TEMP TABLE snapshots AS
    WITH dates AS (SELECT DISTINCT season,game_date FROM tg),
    teams AS (SELECT DISTINCT season,team_id FROM tg),
    grid AS (SELECT d.season,d.game_date,t.team_id FROM dates d JOIN teams t USING(season)),
    prior AS (
      SELECT g.season,g.game_date,g.team_id,h.ortg_10,h.drtg_10,h.pace_10,h.points_for_5,h.points_for_10,h.points_allowed_5,h.points_allowed_10,
        h.ortg_season,h.drtg_season,h.pace_season,h.points_for_season,h.points_allowed_season,
        h.max_points_season,h.min_points_season,h.max_allowed_season,h.min_allowed_season,h.prior_games_10
      FROM grid g ASOF LEFT JOIN hist h
        ON g.season=h.season AND g.team_id=h.team_id AND g.game_date>h.game_date
    )
    SELECT *,
      PERCENT_RANK() OVER(PARTITION BY season,game_date ORDER BY COALESCE(ortg_10,ortg_season,110)) offense_percentile,
      1.0-PERCENT_RANK() OVER(PARTITION BY season,game_date ORDER BY COALESCE(drtg_10,drtg_season,115)) defense_percentile,
      PERCENT_RANK() OVER(PARTITION BY season,game_date ORDER BY COALESCE(pace_10,pace_season,98)) pace_percentile
    FROM prior
    """)
    con.execute("""
    CREATE OR REPLACE TEMP TABLE opponent_tiers AS
    SELECT t.*,
      s.offense_percentile opp_offense_percentile,
      s.defense_percentile opp_defense_percentile,
      CASE WHEN s.offense_percentile>=0.75 THEN 'strong' WHEN s.offense_percentile<=0.25 THEN 'weak' ELSE 'middle' END opp_offense_tier,
      CASE WHEN s.defense_percentile>=0.75 THEN 'strong' WHEN s.defense_percentile<=0.25 THEN 'weak' ELSE 'middle' END opp_defense_tier
    FROM tg t LEFT JOIN snapshots s
      ON s.season=t.season AND s.game_date=t.game_date AND s.team_id=t.opp_team_id
    """)
    con.execute("""
    CREATE OR REPLACE TEMP TABLE tier_history AS
    SELECT t.*,
      h.ortg_5,h.ortg_10,h.drtg_5,h.drtg_10,h.pace_5,h.pace_10,
      h.ortg_season,h.drtg_season,h.pace_season,
      h.points_for_5,h.points_for_10,h.points_allowed_5,h.points_allowed_10,
      h.points_for_season,h.points_allowed_season,h.max_points_season,h.min_points_season,
      h.max_allowed_season,h.min_allowed_season,h.prior_games_10,
      AVG(CASE WHEN opp_offense_tier='strong' THEN t.pts END) OVER w10 pts_vs_strong_off_10,
      AVG(CASE WHEN opp_offense_tier='strong' THEN t.opp_pts END) OVER w10 allowed_vs_strong_off_10,
      AVG(CASE WHEN opp_offense_tier='weak' THEN t.pts END) OVER w10 pts_vs_weak_off_10,
      AVG(CASE WHEN opp_offense_tier='weak' THEN t.opp_pts END) OVER w10 allowed_vs_weak_off_10,
      AVG(CASE WHEN opp_offense_tier='middle' THEN t.pts END) OVER w10 pts_vs_middle_off_10,
      AVG(CASE WHEN opp_offense_tier='middle' THEN t.opp_pts END) OVER w10 allowed_vs_middle_off_10,
      AVG(CASE WHEN opp_defense_tier='strong' THEN t.pts END) OVER w10 pts_vs_strong_def_10,
      AVG(CASE WHEN opp_defense_tier='strong' THEN t.opp_pts END) OVER w10 allowed_vs_strong_def_10,
      AVG(CASE WHEN opp_defense_tier='weak' THEN t.pts END) OVER w10 pts_vs_weak_def_10,
      AVG(CASE WHEN opp_defense_tier='weak' THEN t.opp_pts END) OVER w10 allowed_vs_weak_def_10,
      AVG(CASE WHEN opp_defense_tier='middle' THEN t.pts END) OVER w10 pts_vs_middle_def_10,
      AVG(CASE WHEN opp_defense_tier='middle' THEN t.opp_pts END) OVER w10 allowed_vs_middle_def_10,
      COUNT(*) FILTER(WHERE opp_offense_tier='strong') OVER ws games_vs_strong_off,
      COUNT(*) FILTER(WHERE opp_offense_tier='weak') OVER ws games_vs_weak_off,
      COUNT(*) FILTER(WHERE opp_defense_tier='strong') OVER ws games_vs_strong_def,
      COUNT(*) FILTER(WHERE opp_defense_tier='weak') OVER ws games_vs_weak_def
    FROM opponent_tiers t
    JOIN hist h ON h.season=t.season AND h.game_id=t.game_id AND h.team_id=t.team_id
    WINDOW w10 AS(PARTITION BY t.season,t.team_id ORDER BY t.game_date,t.game_id ROWS BETWEEN 10 PRECEDING AND 1 PRECEDING),
      ws AS(PARTITION BY t.season,t.team_id ORDER BY t.game_date,t.game_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
    """)
    con.execute("""
    CREATE OR REPLACE TEMP TABLE team_features AS
    SELECT h.season,h.game_id,h.team_id,
      h.ortg_5,h.ortg_10,h.drtg_5,h.drtg_10,h.pace_5,h.pace_10,
      h.ortg_season,h.drtg_season,h.pace_season,h.points_for_5,h.points_for_10,h.points_allowed_5,h.points_allowed_10,
      h.points_for_season,h.points_allowed_season,h.max_points_season,h.min_points_season,
      h.max_allowed_season,h.min_allowed_season,h.prior_games_10,
      s.offense_percentile,s.defense_percentile,s.pace_percentile,
      h.pts_vs_strong_off_10,h.allowed_vs_strong_off_10,
      h.pts_vs_weak_off_10,h.allowed_vs_weak_off_10,h.pts_vs_middle_off_10,h.allowed_vs_middle_off_10,
      h.pts_vs_strong_def_10,h.allowed_vs_strong_def_10,
      h.pts_vs_weak_def_10,h.allowed_vs_weak_def_10,h.pts_vs_middle_def_10,h.allowed_vs_middle_def_10,
      h.games_vs_strong_off,h.games_vs_weak_off,h.games_vs_strong_def,h.games_vs_weak_def
    FROM tier_history h LEFT JOIN snapshots s
      ON s.season=h.season AND s.game_date=h.game_date AND s.team_id=h.team_id
    """)
    con.execute("""
    CREATE OR REPLACE TEMP TABLE joined AS
    SELECT b.*,
      hf.ortg_5 home_ortg_5,hf.ortg_10 home_ortg_10,hf.drtg_5 home_drtg_5,hf.drtg_10 home_drtg_10,
      hf.pace_5 home_pace_5,hf.pace_10 home_pace_10,hf.ortg_season home_ortg_season,
      hf.drtg_season home_drtg_season,hf.pace_season home_pace_season,
      hf.points_for_5 home_points_for_5,hf.points_for_10 home_points_for_10,
      hf.points_allowed_5 home_points_allowed_5,hf.points_allowed_10 home_points_allowed_10,
      hf.points_for_season home_points_for_season,hf.points_allowed_season home_points_allowed_season,
      hf.max_points_season home_max_points_season,hf.min_points_season home_min_points_season,
      hf.max_allowed_season home_max_allowed_season,hf.min_allowed_season home_min_allowed_season,
      hf.offense_percentile home_offense_percentile,hf.defense_percentile home_defense_percentile,
      hf.pace_percentile home_pace_percentile,
      af.ortg_5 away_ortg_5,af.ortg_10 away_ortg_10,af.drtg_5 away_drtg_5,af.drtg_10 away_drtg_10,
      af.pace_5 away_pace_5,af.pace_10 away_pace_10,af.ortg_season away_ortg_season,
      af.drtg_season away_drtg_season,af.pace_season away_pace_season,
      af.points_for_5 away_points_for_5,af.points_for_10 away_points_for_10,
      af.points_allowed_5 away_points_allowed_5,af.points_allowed_10 away_points_allowed_10,
      af.points_for_season away_points_for_season,af.points_allowed_season away_points_allowed_season,
      af.max_points_season away_max_points_season,af.min_points_season away_min_points_season,
      af.max_allowed_season away_max_allowed_season,af.min_allowed_season away_min_allowed_season,
      af.offense_percentile away_offense_percentile,af.defense_percentile away_defense_percentile,
      af.pace_percentile away_pace_percentile,
      hf.pts_vs_strong_off_10 home_pts_vs_strong_off_10,hf.allowed_vs_strong_off_10 home_allowed_vs_strong_off_10,
      hf.pts_vs_weak_off_10 home_pts_vs_weak_off_10,hf.allowed_vs_weak_off_10 home_allowed_vs_weak_off_10,
      hf.pts_vs_middle_off_10 home_pts_vs_middle_off_10,hf.allowed_vs_middle_off_10 home_allowed_vs_middle_off_10,
      hf.pts_vs_strong_def_10 home_pts_vs_strong_def_10,hf.allowed_vs_strong_def_10 home_allowed_vs_strong_def_10,
      hf.pts_vs_weak_def_10 home_pts_vs_weak_def_10,hf.allowed_vs_weak_def_10 home_allowed_vs_weak_def_10,
      hf.pts_vs_middle_def_10 home_pts_vs_middle_def_10,hf.allowed_vs_middle_def_10 home_allowed_vs_middle_def_10,
      af.pts_vs_strong_off_10 away_pts_vs_strong_off_10,af.allowed_vs_strong_off_10 away_allowed_vs_strong_off_10,
      af.pts_vs_weak_off_10 away_pts_vs_weak_off_10,af.allowed_vs_weak_off_10 away_allowed_vs_weak_off_10,
      af.pts_vs_middle_off_10 away_pts_vs_middle_off_10,af.allowed_vs_middle_off_10 away_allowed_vs_middle_off_10,
      af.pts_vs_strong_def_10 away_pts_vs_strong_def_10,af.allowed_vs_strong_def_10 away_allowed_vs_strong_def_10,
      af.pts_vs_weak_def_10 away_pts_vs_weak_def_10,af.allowed_vs_weak_def_10 away_allowed_vs_weak_def_10,
      af.pts_vs_middle_def_10 away_pts_vs_middle_def_10,af.allowed_vs_middle_def_10 away_allowed_vs_middle_def_10,
      hf.games_vs_strong_off home_games_vs_strong_off,hf.games_vs_weak_off home_games_vs_weak_off,
      hf.games_vs_strong_def home_games_vs_strong_def,hf.games_vs_weak_def home_games_vs_weak_def,
      af.games_vs_strong_off away_games_vs_strong_off,af.games_vs_weak_off away_games_vs_weak_off,
      af.games_vs_strong_def away_games_vs_strong_def,af.games_vs_weak_def away_games_vs_weak_def,
      (hf.ortg_10-af.drtg_10) home_offense_vs_away_defense_gap,
      (af.ortg_10-hf.drtg_10) away_offense_vs_home_defense_gap,
      (hf.pace_10+af.pace_10)/2 expected_matchup_pace,
      (hf.pace_10-af.pace_10) pace_mismatch
    FROM read_parquet(?) b
    LEFT JOIN team_features hf ON hf.season=b.season AND hf.game_id=b.game_id AND hf.team_id=b.home_team_id
    LEFT JOIN team_features af ON af.season=b.season AND af.game_id=b.game_id AND af.team_id=b.away_team_id
    """,[str(BASE)])
    con.execute("COPY joined TO ? (FORMAT PARQUET, COMPRESSION ZSTD)",[str(OUT)])
    audit=con.execute(f"SELECT COUNT(*),COUNT(DISTINCT game_id),COUNT(*) FILTER(WHERE home_ortg_10 IS NULL OR away_ortg_10 IS NULL),COUNT(*) FILTER(WHERE home_offense_percentile<0 OR home_offense_percentile>1 OR home_defense_percentile<0 OR home_defense_percentile>1) FROM read_parquet('{OUT}')").fetchone()
    report={"generated_at":datetime.now(timezone.utc).isoformat(),"status":"research_only_independent_offense_defense_pace_features",
      "rows":int(audit[0]),"unique_games":int(audit[1]),"missing_team_ratings":int(audit[2]),"invalid_percentile_ranks":int(audit[3]),
      "cold_start_policy":"Missing early-season ratings are retained as null for the model imputer; no future-game values are backfilled.",
      "features_added":78,"rank_policy":"Offense percentile: higher pregame rolling ORtg is stronger; defense percentile: lower pregame rolling DRtg is stronger; pace ranked separately.",
      "opponent_tiers":"Top/bottom quartiles independently for opponent offense and defense, using snapshots strictly before each target game date.",
      "history_policy":"All rolling and season-to-date windows exclude the target game; no same-date outcomes.",
      "market_or_odds_inputs_used":False,"production_changed":False,"output":str(OUT)}
    REPORT.write_text(json.dumps(report,indent=2),encoding="utf-8")
    print(json.dumps(report,indent=2))
    if audit[3]: raise RuntimeError("Feature audit failed: invalid percentile ranks")

if __name__=="__main__": main()
