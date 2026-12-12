#!/usr/bin/env python3
"""Free-first NBA walk-forward benchmark. No odds or sportsbook data are queried."""
from __future__ import annotations

import csv
import json
import math
import os
import random
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import duckdb

CATALOG = "https://basketball-data.billmill.org/nba/nba.duckdb"
MIN_PRIOR = 3
ROLLING_N = 10
LOGISTIC_SCALE = 12.5
ELO_BASE = 1500.0
ELO_HOME_ADV = 100.0
ELO_K = 20.0
ELO_DIVISOR = 400.0
FIRST_EVAL_SEASON = 2021
LAST_SOURCE_SEASON = 2027
OUT = Path("research/basketball/results")
OUT.mkdir(parents=True, exist_ok=True)


def logistic(x: float) -> float:
    z = max(-30.0, min(30.0, x))
    return 1.0 / (1.0 + math.exp(-z))


def mean(values: list[float]) -> float:
    return sum(values) / len(values)


def summarize_probability(rows: list[dict], model: str) -> dict:
    if not rows:
        return {"model": model, "n": 0}
    eps = 1e-12
    outcomes = [r["home_win"] for r in rows]
    probs = [min(1 - eps, max(eps, r[f"{model}_p_home"])) for r in rows]
    brier = mean([(p - y) ** 2 for p, y in zip(probs, outcomes)])
    logloss = mean([-(y * math.log(p) + (1 - y) * math.log(1 - p)) for p, y in zip(probs, outcomes)])
    ece = 0.0
    for lo in range(10):
        members = [(p, y) for p, y in zip(probs, outcomes) if lo / 10 <= p < (lo + 1) / 10]
        if lo == 9:
            members = [(p, y) for p, y in zip(probs, outcomes) if lo / 10 <= p <= 1.0]
        if members:
            ece += (len(members) / len(rows)) * abs(mean([p for p, _ in members]) - mean([y for _, y in members]))
    return {
        "model": model,
        "n": len(rows),
        "home_win_rate_pct": round(100 * mean(outcomes), 2),
        "brier": round(brier, 6),
        "log_loss": round(logloss, 6),
        "ece_10_bins": round(ece, 6),
        "home_win_accuracy_pct": round(100 * mean([int((p >= 0.5) == bool(y)) for p, y in zip(probs, outcomes)]), 2),
    }


def summarize(rows: list[dict], model: str) -> dict:
    if not rows:
        return {"model": model, "n": 0}
    eps = 1e-12
    outcomes = [r["home_win"] for r in rows]
    probs = [min(1 - eps, max(eps, r[f"{model}_p_home"])) for r in rows]
    brier = mean([(p - y) ** 2 for p, y in zip(probs, outcomes)])
    logloss = mean([-(y * math.log(p) + (1 - y) * math.log(1 - p)) for p, y in zip(probs, outcomes)])
    score_errors = []
    total_errors = []
    margin_errors = []
    for r in rows:
        score_errors.extend([
            r[f"{model}_home_pts"] - r["actual_home_pts"],
            r[f"{model}_away_pts"] - r["actual_away_pts"],
        ])
        total_errors.append(
            r[f"{model}_home_pts"] + r[f"{model}_away_pts"] - r["actual_home_pts"] - r["actual_away_pts"]
        )
        margin_errors.append(
            r[f"{model}_home_pts"] - r[f"{model}_away_pts"] - r["actual_home_pts"] + r["actual_away_pts"]
        )
    # Ten-bin expected calibration error; bins are fixed before scoring.
    ece = 0.0
    for lo in range(10):
        members = [(p, y) for p, y in zip(probs, outcomes) if lo / 10 <= p < (lo + 1) / 10]
        if lo == 9:
            members = [(p, y) for p, y in zip(probs, outcomes) if lo / 10 <= p <= 1.0]
        if members:
            ece += (len(members) / len(rows)) * abs(mean([p for p, _ in members]) - mean([y for _, y in members]))
    return {
        "model": model,
        "n": len(rows),
        "home_win_rate_pct": round(100 * mean(outcomes), 2),
        "brier": round(brier, 6),
        "log_loss": round(logloss, 6),
        "ece_10_bins": round(ece, 6),
        "home_win_accuracy_pct": round(100 * mean([int((p >= 0.5) == bool(y)) for p, y in zip(probs, outcomes)]), 2),
        "score_mae": round(mean([abs(x) for x in score_errors]), 3),
        "score_rmse": round(math.sqrt(mean([x * x for x in score_errors])), 3),
        "total_points_mae": round(mean([abs(x) for x in total_errors]), 3),
        "margin_mae": round(mean([abs(x) for x in margin_errors]), 3),
    }


def paired_bootstrap(predictions: list[dict], repetitions: int = 2000) -> dict:
    """Paired game-level bootstrap for all candidate probability comparisons."""
    rng = random.Random(20261212)
    n = len(predictions)
    comparisons = {}
    for left, right in (("A", "B"), ("A", "C"), ("B", "C")):
        per_game = {"brier": [], "log_loss": []}
        if left in ("A", "B") and right in ("A", "B"):
            per_game["score_mae"] = []
        for r in predictions:
            y = int(r["home_win"])
            pl = min(1 - 1e-12, max(1e-12, float(r[f"{left}_p_home"])))
            pr = min(1 - 1e-12, max(1e-12, float(r[f"{right}_p_home"])))
            ll = -(y * math.log(pl) + (1 - y) * math.log(1 - pl))
            lr = -(y * math.log(pr) + (1 - y) * math.log(1 - pr))
            per_game["brier"].append((pr - y) ** 2 - (pl - y) ** 2)
            per_game["log_loss"].append(lr - ll)
            if "score_mae" in per_game:
                err_l = (abs(r[f"{left}_home_pts"] - r["actual_home_pts"]) + abs(r[f"{left}_away_pts"] - r["actual_away_pts"])) / 2
                err_r = (abs(r[f"{right}_home_pts"] - r["actual_home_pts"]) + abs(r[f"{right}_away_pts"] - r["actual_away_pts"])) / 2
                per_game["score_mae"].append(err_r - err_l)
        metric_results = {}
        for metric, observed in per_game.items():
            samples = []
            for _ in range(repetitions):
                samples.append(mean([observed[rng.randrange(n)] for _ in range(n)]))
            samples.sort()
            metric_results[metric] = {
                f"mean_{right}_minus_{left}": round(mean(observed), 7),
                "ci95_low": round(samples[int(0.025 * repetitions)], 7),
                "ci95_high": round(samples[min(repetitions - 1, int(0.975 * repetitions))], 7),
                "interpretation": f"negative favors {right}; positive favors {left}",
            }
        comparisons[f"{left}_vs_{right}"] = metric_results
    return {"method": "paired game bootstrap", "repetitions": repetitions, "seed": 20261212, "comparisons": comparisons}


def main() -> None:
    con = duckdb.connect()
    con.execute("INSTALL httpfs; LOAD httpfs;")
    con.execute(f"ATTACH '{CATALOG}' AS nba (READ_ONLY);")
    query = f"""
        SELECT l.season, l.game_id, CAST(l.game_date AS VARCHAR) AS game_date,
               l.team_id, l.opp_team_id, l.home, l.pts,
               l.off_rating, l.def_rating, l.pace,
               g.neutral_site
        FROM nba.team_game_logs AS l
        JOIN nba.games AS g USING (season, game_id)
        WHERE g.game_type = 'regular_season'
          AND l.season BETWEEN 2014 AND {LAST_SOURCE_SEASON}
          AND l.home IS NOT NULL
          AND g.neutral_site = FALSE
          AND l.pts IS NOT NULL
          AND l.off_rating IS NOT NULL
          AND l.def_rating IS NOT NULL
          AND l.pace IS NOT NULL
        ORDER BY l.season, l.game_date, l.game_id, l.team_id
    """
    source_rows = con.execute(query).fetchdf()
    if source_rows.empty:
        raise RuntimeError("No eligible rows returned from the public NBA data catalog.")
    source_rows["game_date"] = source_rows["game_date"].astype(str)

    games_by_date: dict[tuple[int, str], list[dict]] = defaultdict(list)
    for row in source_rows.to_dict(orient="records"):
        games_by_date[(int(row["season"]), row["game_date"])].append(row)

    team_history: dict[tuple[int, str], list[dict]] = defaultdict(list)
    elo_ratings: dict[tuple[int, str], float] = defaultdict(lambda: ELO_BASE)
    elo_games: dict[tuple[int, str], int] = defaultdict(int)
    season_league_off: dict[int, list[float]] = defaultdict(list)
    season_home_margins: dict[int, list[float]] = defaultdict(list)
    predictions: list[dict] = []
    excluded = {"not_two_team_rows": 0, "not_one_home_one_away": 0, "insufficient_prior": 0, "invalid_metrics": 0}
    grouped = sorted(games_by_date.items(), key=lambda item: (item[0][0], item[0][1]))

    for (season, game_date), day_rows in grouped:
        by_game: dict[str, list[dict]] = defaultdict(list)
        for row in day_rows:
            by_game[str(row["game_id"])].append(row)

        # Predict every game on the date before adding any results from that date.
        day_updates: list[tuple[dict, dict]] = []
        day_elo_updates: list[tuple[tuple[int, str], tuple[int, str], float, float]] = []
        for game_id, pair in by_game.items():
            if len(pair) != 2:
                excluded["not_two_team_rows"] += 1
                continue
            home_rows = [r for r in pair if bool(r["home"])]
            away_rows = [r for r in pair if not bool(r["home"])]
            if len(home_rows) != 1 or len(away_rows) != 1:
                excluded["not_one_home_one_away"] += 1
                continue
            h, a = home_rows[0], away_rows[0]
            if str(h["opp_team_id"]) != str(a["team_id"]) or str(a["opp_team_id"]) != str(h["team_id"]):
                excluded["invalid_metrics"] += 1
                continue
            hk, ak = (season, str(h["team_id"])), (season, str(a["team_id"]))
            hh, ah = team_history[hk], team_history[ak]
            elo_diff = elo_ratings[hk] - elo_ratings[ak] + ELO_HOME_ADV
            elo_expected = logistic(elo_diff * math.log(10) / ELO_DIVISOR)
            elo_actual = 1.0 if float(h["pts"]) > float(a["pts"]) else 0.0
            day_elo_updates.append((hk, ak, elo_expected, elo_actual))
            if len(hh) < MIN_PRIOR or len(ah) < MIN_PRIOR:
                excluded["insufficient_prior"] += 1
                day_updates.append((h, a))
                continue

            h10, a10 = hh[-ROLLING_N:], ah[-ROLLING_N:]
            # Candidate A: recent points for/against with an as-of home-court margin.
            home_adv = mean(season_home_margins[season]) if season_home_margins[season] else 0.0
            a_home_pts = (mean([float(x["pts"]) for x in h10]) + mean([float(x["opp_pts"]) for x in a10])) / 2 + home_adv / 2
            a_away_pts = (mean([float(x["pts"]) for x in a10]) + mean([float(x["opp_pts"]) for x in h10])) / 2 - home_adv / 2

            # Candidate B: matchup pace and efficiency, using prior games only.
            pace = (mean([float(x["pace"]) for x in h10]) + mean([float(x["pace"]) for x in a10])) / 2
            home_off = (mean([float(x["off_rating"]) for x in h10]) + mean([float(x["def_rating"]) for x in a10])) / 2
            away_off = (mean([float(x["off_rating"]) for x in a10]) + mean([float(x["def_rating"]) for x in h10])) / 2
            b_home_pts = pace * home_off / 100 + home_adv / 2
            b_away_pts = pace * away_off / 100 - home_adv / 2

            # Candidate C-Total: a separate total-only rolling baseline.
            # This is NOT the existing Elo moneyline candidate C.
            c_total = mean([float(x["game_total"]) for x in h10] + [float(x["game_total"]) for x in a10])

            actual_home = int(h["pts"])
            actual_away = int(a["pts"])
            rec = {
                "season": season, "game_date": game_date, "game_id": game_id,
                "home_team_id": str(h["team_id"]), "away_team_id": str(a["team_id"]),
                "actual_home_pts": actual_home, "actual_away_pts": actual_away,
                "home_win": int(actual_home > actual_away),
                "A_home_pts": a_home_pts, "A_away_pts": a_away_pts,
                "A_p_home": logistic((a_home_pts - a_away_pts) / LOGISTIC_SCALE),
                "B_home_pts": b_home_pts, "B_away_pts": b_away_pts,
                "B_p_home": logistic((b_home_pts - b_away_pts) / LOGISTIC_SCALE),
                "A_total_pts": a_home_pts + a_away_pts,
                "B_total_pts": b_home_pts + b_away_pts,
                "C_total_pts": c_total,
                "C_p_home": elo_expected,
            }
            if season >= FIRST_EVAL_SEASON:
                predictions.append(rec)
            day_updates.append((h, a))

        # Update Elo only after all games on this date have been predicted.
        # Every same-day Elo update uses ratings frozen at the start of that date.
        for hk, ak, expected, actual in day_elo_updates:
            delta = ELO_K * (actual - expected)
            elo_ratings[hk] += delta
            elo_ratings[ak] -= delta
            elo_games[hk] += 1
            elo_games[ak] += 1

        # Update histories only after all games on this date have been predicted.
        for h, a in day_updates:
            season = int(h["season"])
            h_pts, a_pts = float(h["pts"]), float(a["pts"])
            for own, opp in ((h, a), (a, h)):
                key = (season, str(own["team_id"]))
                team_history[key].append({
                    "pts": float(own["pts"]), "opp_pts": float(opp["pts"]),
                    "off_rating": float(own["off_rating"]),
                    "def_rating": float(own["def_rating"]),
                    "pace": float(own["pace"]),
                    "game_total": h_pts + a_pts,
                })
                season_league_off[season].append(float(own["off_rating"]))
            season_home_margins[season].append(h_pts - a_pts)

    if len(predictions) < 500:
        raise RuntimeError(f"Insufficient benchmark sample: only {len(predictions)} eligible games.")
    summaries = []
    for model in ("A", "B"):
        summaries.append(summarize(predictions, model))
    elo_summary = summarize_probability(predictions, "C")
    by_season = []
    for season in sorted({r["season"] for r in predictions}):
        subset = [r for r in predictions if r["season"] == season]
        by_season.append({
            "season": season,
            "A": summarize(subset, "A"),
            "B": summarize(subset, "B"),
            "C": summarize_probability(subset, "C"),
        })

    report = {
        "project": "Simo Kora Basketball AI",
        "benchmark": "NBA regular-season team-level walk-forward",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": CATALOG,
        "source_note": "Third-party public DuckDB catalog derived from NBA Stats; research use only pending terms review.",
        "query_scope": {
            "first_source_season": 2014,
            "last_source_season": LAST_SOURCE_SEASON,
            "first_evaluation_season": FIRST_EVAL_SEASON,
            "game_type": "regular_season",
            "neutral_site": "excluded",
            "odds_used": False,
        },
        "frozen_parameters": {
            "minimum_prior_games_per_team": MIN_PRIOR,
            "rolling_window": ROLLING_N,
            "probability_logistic_scale_points": LOGISTIC_SCALE,
            "elo_start_rating": ELO_BASE,
            "elo_home_advantage_points": ELO_HOME_ADV,
            "elo_k_factor": ELO_K,
            "elo_rating_divisor": ELO_DIVISOR,
            "same_date_results_excluded_until_all_predictions_complete": True,
            "season_histories_reset": True,
        },
        "source_rows": int(len(source_rows)),
        "evaluated_games": len(predictions),
        "excluded": excluded,
        "overall": {"A": summaries[0], "B": summaries[1], "C": elo_summary},
        "paired_bootstrap": paired_bootstrap(predictions),
        "by_season": by_season,
        "selection_rule": "No winner declared from a single aggregate metric. Review Brier, log loss, calibration, score errors, season consistency and sample size together.",
    }
    (OUT / "benchmark_report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    with (OUT / "game_predictions.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(predictions[0].keys()))
        writer.writeheader()
        writer.writerows(predictions)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
