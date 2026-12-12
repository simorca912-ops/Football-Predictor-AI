#!/usr/bin/env python3
"""Evaluate pregame A/B/C-Total projections against historical closing Over markets.
Odds are joined only after forecasts are frozen; they never enter model generation.
"""
from __future__ import annotations
import csv, json, math
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
OUT = Path("research/basketball/results")
PREDICTIONS = OUT / "game_predictions.csv"
MODELS = ("A", "B", "C-Total")
OUT.mkdir(parents=True, exist_ok=True)

def decimal_odds(american):
    if american is None:
        return None
    value = float(american)
    if value > 0:
        return 1.0 + value / 100.0
    if value < 0:
        return 1.0 + 100.0 / abs(value)
    return None

def wilson(successes, n, z=1.959963984540054):
    if n == 0:
        return [None, None]
    p = successes / n
    den = 1 + z*z/n
    center = (p + z*z/(2*n)) / den
    half = z * math.sqrt((p*(1-p)/n) + z*z/(4*n*n)) / den
    return [round(center-half, 5), round(center+half, 5)]

def summarize(rows):
    settled = [r for r in rows if not r["push"]]
    wins = sum(r["win"] for r in settled)
    losses = len(settled) - wins
    pushes = len(rows) - len(settled)
    profit = sum(r["profit_units"] for r in rows)
    n = len(settled)
    return {
        "bets": len(rows), "wins": wins, "losses": losses, "pushes": pushes,
        "hit_rate_pct_ex_push": round(100*wins/n, 2) if n else None,
        "wilson_95_pct": [round(x*100, 2) if x is not None else None for x in wilson(wins,n)],
        "profit_units_flat_1u": round(profit, 3),
        "roi_pct_per_bet": round(100*profit/len(rows), 2) if rows else None,
    }

def main():
    if not PREDICTIONS.exists():
        raise RuntimeError("game_predictions.csv missing; run frozen walk-forward first.")
    with PREDICTIONS.open(newline="", encoding="utf-8") as f:
        predictions = list(csv.DictReader(f))
    if not predictions:
        raise RuntimeError("No model predictions available.")
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")
    ids = sorted({(int(r["season"]), r["game_id"]) for r in predictions})
    # Pull only odds rows for evaluated game IDs. Keep provider and line-price pairing intact.
    odds = con.execute("""
      SELECT season, game_id, provider, close_total, close_over_odds
      FROM nba.betting_lines
      WHERE close_total IS NOT NULL AND close_over_odds IS NOT NULL
    """).fetchdf().to_dict(orient="records")
    eligible = set(ids)
    odds = [r for r in odds if (int(r["season"]), str(r["game_id"])) in eligible]
    provider_games = defaultdict(set)
    for r in odds:
        provider_games[str(r["provider"])].add((int(r["season"]), str(r["game_id"])))
    if not provider_games:
        raise RuntimeError("No evaluated games have both closing total and closing Over price.")
    # One consistent source across the whole benchmark, chosen by coverage only.
    provider = sorted(provider_games, key=lambda p: (-len(provider_games[p]), p))[0]
    odds_by_game = {}
    for r in odds:
        if str(r["provider"]) == provider:
            key = (int(r["season"]), str(r["game_id"]))
            if key in odds_by_game:
                raise RuntimeError(f"Duplicate odds rows for selected provider/game: {key}")
            odds_by_game[key] = r

    matched_games = []
    unmatched = 0
    for p in predictions:
        key = (int(p["season"]), str(p["game_id"]))
        o = odds_by_game.get(key)
        if o is None:
            unmatched += 1
            continue
        price = decimal_odds(o["close_over_odds"])
        if price is None or price < 1.0:
            continue
        matched_games.append({
            **p, "provider": provider, "market_total_line": float(o["close_total"]),
            "over_american_odds": int(o["close_over_odds"]),
            "over_decimal_odds": price,
            "actual_total": int(p["actual_home_pts"]) + int(p["actual_away_pts"]),
        })

    if not matched_games:
        raise RuntimeError("No usable matched games after odds conversion.")
    model_reports = {}
    pick_rows = []
    for model in MODELS:
        picks = []
        for g in matched_games:
            total_field = "C_total_pts" if model == "C-Total" else f"{model}_total_pts"
            projection = float(g[total_field])
            line = g["market_total_line"]
            # A candidate supports Over only if its independently generated total projection
            # is strictly above the pregame market's exact main total line.
            if projection <= line:
                continue
            actual = g["actual_total"]
            push = abs(actual-line) < 1e-9
            win = int(actual > line)
            profit = 0.0 if push else (g["over_decimal_odds"]-1.0 if win else -1.0)
            row = {
                "model": model, "season": int(g["season"]), "game_date": g["game_date"],
                "game_id": g["game_id"], "home_team_id": g["home_team_id"],
                "away_team_id": g["away_team_id"], "projected_total": round(projection,3),
                "market_total_line": line, "edge_points": round(projection-line,3), "provider": provider,
                "over_american_odds": g["over_american_odds"],
                "over_decimal_odds": round(g["over_decimal_odds"],4),
                "actual_total": actual, "win": win, "push": push,
                "profit_units": round(profit,4),
            }
            picks.append(row)
            pick_rows.append(row)
        cohorts = {
            "all_prices": summarize(picks),
            "under_1_30": summarize([r for r in picks if r["over_decimal_odds"] < 1.30]),
            "1_30_to_1_50": summarize([r for r in picks if 1.30 <= r["over_decimal_odds"] < 1.50]),
            "1_50_to_1_80": summarize([r for r in picks if 1.50 <= r["over_decimal_odds"] < 1.80]),
            "1_80_plus": summarize([r for r in picks if r["over_decimal_odds"] >= 1.80]),
        }
        edge_bands = {
            "0_to_2_5": summarize([r for r in picks if 0 < r["edge_points"] <= 2.5]),
            "2_5_to_5": summarize([r for r in picks if 2.5 < r["edge_points"] <= 5]),
            "5_to_7_5": summarize([r for r in picks if 5 < r["edge_points"] <= 7.5]),
            "over_7_5": summarize([r for r in picks if r["edge_points"] > 7.5]),
        }
        by_season = {}
        for season in sorted({r["season"] for r in picks}):
            by_season[str(season)] = summarize([r for r in picks if r["season"] == season])
        model_reports[model] = {
            "matched_games_available": len(matched_games),
            "model_supported_over_picks": len(picks),
            "support_rate_pct_of_matched": round(100*len(picks)/len(matched_games),2),
            "cohorts": cohorts, "projection_edge_bands_points": edge_bands, "by_season": by_season,
        }

    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "benchmark": "NBA Over-only model-support vs exact historical closing main total",
        "candidate_labels": {"A": "Rolling points-for/against", "B": "Pace plus offensive/defensive efficiency", "C-Total": "Separate rolling recent-game-total baseline; not Elo C"},
        "source": CATALOG, "provider_selected_by_coverage": provider,
        "prediction_rows": len(predictions), "matched_games_with_line_and_price": len(matched_games),
        "unmatched_prediction_games": unmatched,
        "matching": "same season + NBA game_id; exact closing main total and its paired closing Over price; no alternate-line substitution",
        "model_rule": "A/B/C-Total forecast is generated without odds; model supports Over only when projected full-game total > historical closing total line",
        "odds_usage": "post-prediction evaluation only; never a model feature or probability input",
        "limitations": [
          "This evaluates support against the bookmaker main total, not model-selected alternate lines.",
          "The catalog has no quote timestamp in this table; closing prices are pregame closing snapshots but not proven available at each model's exact prediction timestamp.",
          "The source/provider may be an archive or consensus feed; do not claim a named live sportsbook without source verification.",
          "Closing-line results do not establish that a bettor could obtain the same price earlier."
        ],
        "models": model_reports,
    }
    (OUT / "over_only_benchmark_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    with (OUT / "over_only_picks.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(pick_rows[0].keys()) if pick_rows else ["model"])
        w.writeheader(); w.writerows(pick_rows)
    print(json.dumps(report, indent=2))

if __name__ == "__main__":
    main()
