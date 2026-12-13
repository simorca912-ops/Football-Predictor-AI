#!/usr/bin/env python3
"""Nested walk-forward evaluation of lagged team error-history risk signals.

Research only. Reads frozen out-of-fold team score predictions. All history
features are shifted by one team game. Feature choice for each test season is
made using prior seasons only. Four-of-nine slip risk is measured empirically
by enumerating all 126 combinations, without an independence assumption.
"""
from __future__ import annotations

import argparse
import itertools
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path("research/basketball/results")
DEFAULT_INPUT = ROOT / "nba_team_by_team_predictions.csv"
DEFAULT_OUTPUT = ROOT / "nba_nested_history_evaluation.json"
WINDOWS = (5, 10, 20)


def build_game_rows(path: Path) -> pd.DataFrame:
    team = pd.read_csv(path)
    required = {"season", "game_id", "game_date", "team_id", "is_home",
                "actual_points", "pred_ml_direct"}
    missing = sorted(required - set(team.columns))
    if missing:
        raise ValueError(f"Missing required columns: {missing}")
    team["game_date"] = pd.to_datetime(team.game_date, utc=True)
    team["abs_error"] = (team.actual_points - team.pred_ml_direct).abs()
    team = team.sort_values(["team_id", "game_date", "game_id"]).copy()

    for window in WINDOWS:
        for threshold in (20, 30):
            team[f"prior_gt{threshold}_{window}"] = (
                team.groupby("team_id").abs_error.transform(
                    lambda values: values.gt(threshold).shift(1).rolling(
                        window, min_periods=max(3, window // 2)
                    ).mean()
                )
            )

    history_cols = [
        f"prior_gt{threshold}_{window}"
        for threshold in (20, 30) for window in WINDOWS
    ]
    sides = []
    for is_home, side in ((1, "home"), (0, "away")):
        part = team.loc[team.is_home.eq(is_home),
                        ["season", "game_id", "game_date", "abs_error"] + history_cols].copy()
        part = part.rename(columns={
            "abs_error": f"{side}_error",
            **{column: f"{side}_{column}" for column in history_cols},
        })
        sides.append(part)

    games = sides[0].merge(
        sides[1], on=["season", "game_id", "game_date"],
        how="inner", validate="one_to_one"
    )
    for threshold in (20, 30):
        games[f"any_over_{threshold}"] = (
            (games.home_error > threshold) | (games.away_error > threshold)
        ).astype(int)
        for window in WINDOWS:
            col = f"prior_gt{threshold}_{window}"
            games[f"mean_{threshold}_{window}"] = games[
                [f"home_{col}", f"away_{col}"]
            ].mean(axis=1)
            games[f"max_{threshold}_{window}"] = games[
                [f"home_{col}", f"away_{col}"]
            ].max(axis=1)
    return games


def full_nine_game_batches(frame: pd.DataFrame) -> list[pd.DataFrame]:
    batches = []
    for _, day in frame.sort_values(["game_date", "game_id"]).groupby(
        frame.game_date.dt.date
    ):
        day = day.sort_values("game_id").reset_index(drop=True)
        for start in range(0, len(day) - 8, 9):
            batches.append(day.iloc[start:start + 9].copy())
    return batches


def evaluate_target(games: pd.DataFrame, threshold: int,
                    bootstrap_samples: int, seed: int) -> dict:
    target = f"any_over_{threshold}"
    candidates = [
        f"{aggregation}_{threshold}_{window}"
        for aggregation in ("mean", "max") for window in WINDOWS
    ]
    scored_seasons = []

    # Nested walk-forward: each season's feature is selected from prior seasons.
    for season in sorted(int(value) for value in games.season.dropna().unique()):
        train = games.loc[games.season < season]
        test = games.loc[games.season.eq(season)].copy()
        if len(train) < 500 or test.empty:
            continue
        separation = {}
        for feature in candidates:
            sample = train[[feature, target]].dropna()
            if len(sample) < 300:
                continue
            lower = sample[feature].quantile(0.20)
            upper = sample[feature].quantile(0.80)
            low_rate = sample.loc[sample[feature] <= lower, target].mean()
            high_rate = sample.loc[sample[feature] >= upper, target].mean()
            separation[feature] = float(high_rate - low_rate)
        if not separation:
            continue
        chosen = max(separation, key=separation.get)
        test = test.dropna(subset=[chosen]).copy()
        if test.empty:
            continue
        test["risk_score"] = test[chosen]
        test["chosen_feature"] = chosen
        scored_seasons.append(test)

    if not scored_seasons:
        return {"status": "no_walkforward_predictions"}

    predictions = pd.concat(scored_seasons, ignore_index=True)
    series = []
    for season, season_frame in predictions.groupby("season"):
        for batch in full_nine_game_batches(season_frame):
            labels = batch[target].to_numpy(dtype=int)
            risk = batch.risk_score.to_numpy(dtype=float)
            low_four = np.argsort(risk)[:4]
            high_four = np.argsort(-risk)[:4]
            random_four_probability = np.mean([
                int(labels[list(indices)].sum() > 0)
                for indices in itertools.combinations(range(9), 4)
            ])
            series.append({
                "season": int(season),
                "series_date": str(pd.Timestamp(batch.game_date.iloc[0]).date()),
                "low_risk_four_error": int(labels[low_four].sum() > 0),
                "high_risk_four_error": int(labels[high_four].sum() > 0),
                "exact_random_four_error_probability": float(random_four_probability),
                "all_nine_error": int(labels.sum() > 0),
                "selected_feature": str(batch.chosen_feature.iloc[0]),
            })

    if not series:
        return {"status": "no_full_nine_game_batches"}

    result = pd.DataFrame(series)
    differences = (
        result.low_risk_four_error -
        result.exact_random_four_error_probability
    ).to_numpy(dtype=float)
    # Cluster bootstrap by calendar date. Multiple nine-game batches from the
    # same date are resampled together, avoiding false precision from treating
    # same-slate batches as independent observations.
    rng = np.random.default_rng(seed)
    date_groups = {
        date: group.index.to_numpy()
        for date, group in result.groupby("series_date", sort=False)
    }
    date_keys = np.array(list(date_groups), dtype=object)
    bootstrap = np.empty(bootstrap_samples, dtype=float)
    for sample_idx in range(bootstrap_samples):
        sampled_dates = rng.choice(date_keys, size=len(date_keys), replace=True)
        sampled_indices = np.concatenate([date_groups[date] for date in sampled_dates])
        sampled = result.loc[sampled_indices]
        bootstrap[sample_idx] = (
            sampled.low_risk_four_error -
            sampled.exact_random_four_error_probability
        ).mean()
    return {
        "status": "nested_walkforward_evaluated",
        "target": target,
        "series": int(len(result)),
        "games": int(len(result) * 9),
        "low_risk_four_slip_error_pct": 100 * float(result.low_risk_four_error.mean()),
        "exact_random_four_slip_error_pct": 100 * float(result.exact_random_four_error_probability.mean()),
        "high_risk_four_slip_error_pct": 100 * float(result.high_risk_four_error.mean()),
        "all_nine_slip_error_pct": 100 * float(result.all_nine_error.mean()),
        "low_minus_random_percentage_points": 100 * float(differences.mean()),
        "date_cluster_bootstrap_95_ci_percentage_points": [
            100 * float(np.quantile(bootstrap, 0.025)),
            100 * float(np.quantile(bootstrap, 0.975)),
        ],
        "bootstrap_method": "20,000 paired cluster-bootstrap samples; resample calendar dates and retain all nine-game batches from each sampled date together.",
        "season_breakdown": {
            str(int(season)): {
                "series": int(len(group)),
                "low_risk_four_pct": 100 * float(group.low_risk_four_error.mean()),
                "random_four_pct": 100 * float(group.exact_random_four_error_probability.mean()),
                "difference_pp": 100 * float((
                    group.low_risk_four_error -
                    group.exact_random_four_error_probability
                ).mean()),
            }
            for season, group in result.groupby("season")
        },
        "selected_feature_counts": {
            str(feature): int(count)
            for feature, count in result.selected_feature.value_counts().items()
        },
        "guardrails": [
            "Feature selection for each test season uses only earlier seasons.",
            "Each team's error history is shifted by one game before rolling.",
            "Four-of-nine random baseline enumerates all 126 combinations.",
            "Confidence intervals resample calendar dates as clusters, not individual nine-game batches.",
            "Slip risk is measured jointly; no team/game independence assumption.",
            "No odds, spreads, market lines, or current-game outcomes are inputs.",
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--bootstrap-samples", type=int, default=20000)
    parser.add_argument("--seed", type=int, default=20261213)
    args = parser.parse_args()

    games = build_game_rows(args.input)
    output = {
        str(threshold): evaluate_target(
            games, threshold, args.bootstrap_samples, args.seed + threshold
        )
        for threshold in (20, 30)
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, indent=2))
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
