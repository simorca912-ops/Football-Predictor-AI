#!/usr/bin/env python3
"""M8: LOW/MEDIUM specialists augmented with walk-forward M0 continuous forecasts.

M0 forecasts are generated out-of-time for each season and are used only as
pregame meta-features. M7 remains unchanged as the comparison baseline.
"""
from __future__ import annotations
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import precision_score, recall_score, f1_score, accuracy_score, fbeta_score
from sklearn.utils.class_weight import compute_sample_weight
from run_m7_low_medium_specialists import (
    build_model, positive_probability, binary_metrics, CLASSES, ALL_BUCKETS,
    THRESHOLD_GRID, CLASSIFIERS, bucket
)

ROOT = Path("research/basketball/results")
DATA = ROOT / "nba_score_features_v1.parquet"
M0 = ROOT / "nba_m0_m1_matchup_predictions.csv"
PRED = ROOT / "nba_m8_m0_guided_specialist_predictions.csv"
REPORT = ROOT / "nba_m8_m0_guided_specialist_report.json"


def add_m0_meta_features(df: pd.DataFrame) -> pd.DataFrame:
    pred = pd.read_csv(M0)
    pred = pred[(pred.model == "M0_original")].copy()
    pred["game_id"] = pred.game_id.astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(8)
    pred["season"] = pred.season.astype(int)
    # M0 is a walk-forward regressor: each season's forecast is produced only
    # from games dated before that season. Pivot the three learner forecasts.
    value_cols = ["pred_home", "pred_away", "pred_total"]
    wide = pred.pivot(index=["season", "game_id"], columns="learner", values=value_cols)
    wide.columns = [f"m0_{metric}_{learner}" for metric, learner in wide.columns]
    wide = wide.reset_index()
    for metric in value_cols:
        cols = [f"m0_{metric}_{learner}" for learner in ["histgb", "xgboost", "catboost"]]
        available = [c for c in cols if c in wide.columns]
        wide[f"m0_{metric}_mean"] = wide[available].mean(axis=1)
        wide[f"m0_{metric}_std"] = wide[available].std(axis=1)
        wide[f"m0_{metric}_min"] = wide[available].min(axis=1)
        wide[f"m0_{metric}_max"] = wide[available].max(axis=1)
    wide["m0_total_distance_to_200"] = wide["m0_pred_total_mean"] - 200.0
    wide["m0_total_distance_to_225"] = wide["m0_pred_total_mean"] - 225.0
    wide["m0_home_away_prediction_gap"] = wide["m0_pred_home_mean"] - wide["m0_pred_away_mean"]
    wide["m0_total_low_flag"] = (wide["m0_pred_total_mean"] < 200).astype(int)
    wide["m0_total_medium_flag"] = ((wide["m0_pred_total_mean"] >= 200) & (wide["m0_pred_total_mean"] < 225)).astype(int)
    wide["m0_total_high_flag"] = (wide["m0_pred_total_mean"] >= 225).astype(int)
    out = df.copy()
    out["game_id"] = out.game_id.astype(str).str.replace(r"\.0$", "", regex=True).str.zfill(8)
    out["season"] = out.season.astype(int)
    out = out.merge(wide, on=["season", "game_id"], how="left", validate="one_to_one")
    return out


def choose_threshold(y: np.ndarray, p: np.ndarray, beta: float = 0.5) -> tuple[float, float]:
    best_score, best_precision, best_distance, best_t = -1.0, -1.0, float("inf"), 0.5
    for t in THRESHOLD_GRID:
        pred = (p >= t).astype(int)
        precision = precision_score(y, pred, zero_division=0)
        score = fbeta_score(y, pred, beta=beta, zero_division=0)
        distance = abs(float(t) - 0.5)
        if (score, precision, -distance) > (best_score, best_precision, -best_distance):
            best_score, best_precision, best_distance, best_t = float(score), float(precision), distance, float(t)
    return best_t, best_score


def main() -> None:
    df = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"]).reset_index(drop=True)
    df = add_m0_meta_features(df)
    df = df[df.season >= 2018].copy()
    df["actual_bucket"] = df.actual_total_points.map(bucket)
    excluded = set(["actual_home_points", "actual_away_points", "actual_total_points",
                    "actual_home_possessions", "actual_away_possessions", "actual_home_pace",
                    "actual_away_pace", "season", "game_id", "game_date", "start_time",
                    "feature_cutoff_utc", "home_top_scorer_id", "home_second_scorer_id",
                    "away_top_scorer_id", "away_second_scorer_id",
                    "home_team_history_latest_game_date", "away_team_history_latest_game_date",
                    "home_latest_player_history_date", "away_latest_player_history_date",
                    "home_top_scorer_injury_report_time", "home_second_scorer_injury_report_time",
                    "away_top_scorer_injury_report_time", "away_second_scorer_injury_report_time",
                    "actual_bucket"])
    cols = [c for c in df.columns if c not in excluded and not c.startswith("actual_")]
    forbidden = [c for c in cols if any(token in c.lower() for token in
        ("odds", "spread", "over_under", "moneyline", "implied_prob", "bookmaker", "market_line"))]
    if forbidden:
        raise RuntimeError(f"Market leakage in M8 features: {forbidden}")
    m0_cols = [c for c in cols if c.startswith("m0_")]
    if len(m0_cols) < 10:
        raise RuntimeError(f"Missing M0 pregame meta-features: {m0_cols}")
    outputs, fold_meta = [], []
    for test_season in range(2022, 2027):
        train_final = df[(df.season >= max(2018, test_season - 5)) & (df.season < test_season)].copy()
        test = df[df.season == test_season].copy()
        if len(train_final) < 1500 or test.empty:
            raise RuntimeError(f"Insufficient train/test rows for {test_season}")
        for classifier in CLASSIFIERS:
            for target_class in CLASSES:
                cal_frames = []
                for cal_season in [test_season - 2, test_season - 1]:
                    cal_train = df[(df.season >= max(2018, cal_season - 5)) & (df.season < cal_season)].copy()
                    cal_test = df[df.season == cal_season].copy()
                    if len(cal_train) < 1000 or cal_test.empty:
                        raise RuntimeError(f"Insufficient calibration fold {classifier}/{target_class}/{cal_season}")
                    y_cal_train = (cal_train.actual_bucket == target_class).astype(int).to_numpy()
                    weights = compute_sample_weight(class_weight="balanced", y=y_cal_train)
                    model = build_model(classifier, cols)
                    model.fit(cal_train[cols], y_cal_train, model__sample_weight=weights)
                    p_cal = positive_probability(model, cal_test, cols)
                    cal_frames.append(pd.DataFrame({
                        "actual": (cal_test.actual_bucket == target_class).astype(int).to_numpy(),
                        "probability": p_cal,
                        "season": cal_season,
                    }))
                cal = pd.concat(cal_frames, ignore_index=True)
                y_cal = cal.actual.to_numpy(int)
                p_cal = cal.probability.to_numpy(float)
                if int(y_cal.sum()) < 30:
                    raise RuntimeError(f"Too few calibration positives for {target_class}/{test_season}")
                # Conservative F0.5 thresholding prioritizes precision to reduce
                # the false alarms observed in M7's LOW and MEDIUM specialists.
                threshold, cal_fbeta = choose_threshold(y_cal, p_cal, beta=0.5)

                y_train = (train_final.actual_bucket == target_class).astype(int).to_numpy()
                weights = compute_sample_weight(class_weight="balanced", y=y_train)
                final_model = build_model(classifier, cols)
                final_model.fit(train_final[cols], y_train, model__sample_weight=weights)
                p_test = positive_probability(final_model, test, cols)
                pred_test = (p_test >= threshold).astype(int)
                part = pd.DataFrame({
                    "season": test.season.astype(int).to_numpy(),
                    "game_id": test.game_id.astype(str).to_numpy(),
                    "game_date": test.game_date.astype(str).to_numpy(),
                    "actual_bucket": test.actual_bucket.to_numpy(),
                    "classifier": classifier,
                    "specialist_class": target_class,
                    "probability": p_test,
                    "threshold": threshold,
                    "threshold_policy": "F0.5_on_two_prior_walk_forward_seasons",
                    "predicted_positive": pred_test,
                    "m0_pred_total_mean": test.m0_pred_total_mean.to_numpy(float),
                    "calibration_games": len(cal),
                    "calibration_positive_games": int(y_cal.sum()),
                    "calibration_f0_5_pct": cal_fbeta * 100,
                })
                outputs.append(part)
                fold_meta.append({
                    "test_season": test_season, "classifier": classifier,
                    "specialist_class": target_class, "threshold": threshold,
                    "calibration_seasons": [test_season - 2, test_season - 1],
                    "calibration_games": int(len(cal)),
                    "calibration_positive_games": int(y_cal.sum()),
                    "calibration_f0_5_pct": cal_fbeta * 100,
                    "final_train_seasons": [max(2018, test_season - 5), test_season - 1],
                    "m0_meta_features": len(m0_cols),
                })
    pred = pd.concat(outputs, ignore_index=True)
    pred.to_csv(PRED, index=False)
    reports = {}
    for classifier, group in pred.groupby("classifier"):
        reports[classifier] = {}
        for target_class in CLASSES:
            g = group[group.specialist_class == target_class]
            y = (g.actual_bucket == target_class).astype(int).to_numpy()
            reports[classifier][target_class] = {
                "walk_forward_2022_2026": binary_metrics(y, g.predicted_positive.to_numpy(int)),
            }
            h = g[g.season == 2026]
            yh = (h.actual_bucket == target_class).astype(int).to_numpy()
            reports[classifier][target_class]["holdout_2026"] = binary_metrics(yh, h.predicted_positive.to_numpy(int))
    ref = pred[(pred.classifier == "histgb") & (pred.specialist_class == CLASSES[0])]
    expected = set(zip(ref.season.astype(int), ref.game_id.astype(str)))
    for classifier in CLASSIFIERS:
        for target_class in CLASSES:
            g = pred[(pred.classifier == classifier) & (pred.specialist_class == target_class)]
            if set(zip(g.season.astype(int), g.game_id.astype(str))) != expected:
                raise RuntimeError(f"Unpaired M8 test cohort {classifier}/{target_class}")
    report = {
        "status": "research_only_no_production_changes",
        "protocol": "M8 adds strictly walk-forward M0 original-regression forecasts (three learners' predicted home/away/total points, ensemble mean/spread, and distances to 200/225) to the same 75 pregame team/player features. Binary LOW and MEDIUM specialists are calibrated with F0.5 thresholds on two prior out-of-time seasons to reduce false positives. Test seasons 2022-2026. M7 baseline is preserved separately.",
        "evaluation_seasons": [2022, 2023, 2024, 2025, 2026],
        "holdout_2026_games": int(pred[(pred.classifier == "histgb") & (pred.specialist_class == CLASSES[0]) & (pred.season == 2026)].shape[0]),
        "feature_count": len(cols), "m0_meta_feature_count": len(m0_cols),
        "bucket_definitions": {"low_under_200": "<200", "medium_200_224": "200-224", "high_225_plus": ">=225"},
        "specialists": reports, "folds": fold_meta,
        "paired_game_key_audit": {"exact_same_test_games_for_all_specialists": True, "paired_test_games": int(len(expected))},
        "guardrails": [
            "M0 forecasts are out-of-time walk-forward predictions, never actual outcomes.",
            "No odds, lines, spreads, or implied probabilities.",
            "No actual outcomes, realized pace, or target-game player rows in features.",
            "Threshold calibration uses only prior out-of-time seasons.",
            "HIGH XGBoost M4 remains frozen and untouched.",
            "M0 score engine is used only as a read-only research feature source; no production changes.",
            "No merge, deployment, or automatic activation."
        ]
    }
    REPORT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"status": report["status"], "paired_test_games": report["paired_game_key_audit"]["paired_test_games"],
        "features": len(cols), "m0_meta_features": len(m0_cols), "report": str(REPORT), "predictions": str(PRED)}, indent=2))


if __name__ == "__main__":
    main()
