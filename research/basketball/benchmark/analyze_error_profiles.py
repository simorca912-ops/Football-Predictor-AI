#!/usr/bin/env python3
"""Walk-forward diagnostic study of NBA team-score error and success profiles.

Research only. Uses OOF predictions and pregame-only features. No odds or market
inputs. Does not alter the production app or any prediction engine.
"""
from __future__ import annotations

import json
from itertools import combinations
from pathlib import Path
import sys

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.metrics import (average_precision_score, brier_score_loss, roc_auc_score,
                             balanced_accuracy_score, f1_score, confusion_matrix, log_loss)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import run_team_by_team_scoring as scoring  # noqa: E402

ROOT = Path("research/basketball/results")
PRED = ROOT / "nba_team_by_team_predictions.csv"
DATA = ROOT / "nba_score_features_v1.parquet"
BANDS_OUT = ROOT / "nba_error_profile_bands.csv"
FEATURES_OUT = ROOT / "nba_error_profile_features.csv"
GAMES_OUT = ROOT / "nba_error_profile_games.csv"
CLASSIFIER_OUT = ROOT / "nba_error_profile_classifier.json"
SEED = 20261214


def error_band(ae: float) -> str:
    if ae <= 5:
        return "00-05"
    if ae <= 10:
        return "05-10"
    if ae <= 15:
        return "10-15"
    if ae <= 20:
        return "15-20"
    if ae <= 30:
        return "20-30"
    return "30+"


def summarize_group(frame: pd.DataFrame, group_cols: list[str]) -> pd.DataFrame:
    x = frame.copy()
    x["abs_error"] = (x.actual_points - x.pred_ml_direct).abs()
    x["error_over_20"] = x.abs_error > 20
    x["error_over_30"] = x.abs_error > 30
    x["within_10"] = x.abs_error <= 10
    out = x.groupby(group_cols, dropna=False).agg(
        team_games=("abs_error", "size"),
        mean_actual_points=("actual_points", "mean"),
        mean_predicted_points=("pred_ml_direct", "mean"),
        mae_points=("abs_error", "mean"),
        within_10_pct=("within_10", lambda s: 100 * s.mean()),
        error_over_20_pct=("error_over_20", lambda s: 100 * s.mean()),
        error_over_30_pct=("error_over_30", lambda s: 100 * s.mean()),
    ).reset_index()
    return out


def feature_profiles(frame: pd.DataFrame, feature_cols: list[str]) -> pd.DataFrame:
    records: list[dict] = []
    x = frame.copy()
    x["abs_error"] = (x.actual_points - x.pred_ml_direct).abs()
    x["error_over_20"] = x.abs_error > 20
    x["error_over_30"] = x.abs_error > 30
    x["within_10"] = x.abs_error <= 10

    for col in feature_cols:
        if col not in x:
            continue
        s = x[col]
        if pd.api.types.is_numeric_dtype(s):
            valid = s.notna()
            if valid.sum() < 100 or s[valid].nunique() < 2:
                continue
            try:
                bins = pd.qcut(s, q=5, duplicates="drop")
            except (ValueError, TypeError):
                continue
            temp = x.loc[valid].copy()
            temp["feature_bin"] = bins.loc[valid].astype(str)
            for key, g in temp.groupby("feature_bin", observed=True):
                if len(g) < 40:
                    continue
                records.append({
                    "feature": col, "feature_type": "numeric_quantile",
                    "feature_group": key, "team_games": int(len(g)),
                    "feature_mean": float(g[col].mean()),
                    "mean_abs_error_points": float(g.abs_error.mean()),
                    "within_10_pct": 100 * float(g.within_10.mean()),
                    "error_over_20_pct": 100 * float(g.error_over_20.mean()),
                    "error_over_30_pct": 100 * float(g.error_over_30.mean()),
                })
        else:
            counts = s.fillna("__MISSING__").value_counts()
            common = set(counts.head(12).index)
            temp = x[s.fillna("__MISSING__").isin(common)].copy()
            temp["feature_group"] = temp[col].fillna("__MISSING__").astype(str)
            for key, g in temp.groupby("feature_group"):
                if len(g) < 40:
                    continue
                records.append({
                    "feature": col, "feature_type": "category",
                    "feature_group": key, "team_games": int(len(g)),
                    "feature_mean": None,
                    "mean_abs_error_points": float(g.abs_error.mean()),
                    "within_10_pct": 100 * float(g.within_10.mean()),
                    "error_over_20_pct": 100 * float(g.error_over_20.mean()),
                    "error_over_30_pct": 100 * float(g.error_over_30.mean()),
                })
    return pd.DataFrame(records)


def make_classifier(feature_cols: list[str]) -> Pipeline:
    cats = [c for c in feature_cols if c in scoring.CATEGORICAL or c in
            ("top_injury_status", "second_injury_status")]
    nums = [c for c in feature_cols if c not in cats]
    transformers = []
    if nums:
        transformers.append(
            ("num", SimpleImputer(strategy="median", add_indicator=True, keep_empty_features=True), nums)
        )
    if cats:
        transformers.append((
            "cat", Pipeline([
                ("impute", SimpleImputer(strategy="constant", fill_value="__MISSING__", keep_empty_features=True)),
                ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
            ]), cats
        ))
    if not transformers:
        raise ValueError("No pregame feature columns available for the error classifier.")
    prep = ColumnTransformer(
        transformers, remainder="drop", sparse_threshold=0.0
    )
    model = HistGradientBoostingClassifier(
        max_iter=160, learning_rate=0.035, max_leaf_nodes=12,
        l2_regularization=10.0, min_samples_leaf=50,
        early_stopping=False, random_state=SEED,
    )
    return Pipeline([("prep", prep), ("model", model)])


def classifier_walkforward(frame: pd.DataFrame, feature_cols: list[str],
                           label_col: str, positive_name: str) -> dict:
    scored = []
    seasons = sorted(int(s) for s in frame.season.dropna().unique())
    for season in seasons:
        train = frame[frame.season < season].dropna(subset=[label_col])
        test = frame[frame.season == season].dropna(subset=[label_col]).copy()
        if len(test) == 0:
            continue
        positives = int(train[label_col].sum()) if len(train) else 0
        negatives = int(len(train) - positives)
        if positives < 60 or negatives < 150:
            continue
        model = make_classifier(feature_cols)
        model.fit(train[feature_cols], train[label_col].astype(int))
        test["risk_probability"] = model.predict_proba(test[feature_cols])[:, 1]
        test["diagnostic_season"] = season
        scored.append(test[["season", "game_id", "team_id", label_col, "risk_probability"]])
    if not scored:
        return {"status": "insufficient_prior_season_training_data", "positive_class": positive_name}
    pred = pd.concat(scored, ignore_index=True)
    y = pred[label_col].astype(int).to_numpy()
    p = pred.risk_probability.to_numpy(float)
    if len(np.unique(y)) < 2:
        return {"status": "single_class_oos", "positive_class": positive_name, "rows": int(len(pred))}
    thresholds = {}
    for frac in (0.05, 0.10, 0.20):
        n = max(1, int(np.ceil(len(pred) * frac)))
        idx = np.argsort(-p)[:n]
        thresholds[f"top_{int(frac*100)}_pct"] = {
            "selected_rows_pct": 100 * n / len(pred),
            "precision_pct": 100 * float(y[idx].mean()),
            "recall_pct": 100 * float(y[idx].sum() / max(1, y.sum())),
        }
    pred["probability_decile"] = pd.qcut(
        pred.risk_probability.rank(method="first"), 10, labels=False, duplicates="drop"
    )
    calibration = pred.groupby("probability_decile").apply(
        lambda g: {
            "rows": int(len(g)),
            "mean_predicted_pct": 100 * float(g.risk_probability.mean()),
            "actual_positive_pct": 100 * float(g[label_col].mean()),
        }, include_groups=False
    ).to_dict()
    return {
        "status": "walkforward_evaluated",
        "positive_class": positive_name,
        "oos_team_games": int(len(pred)),
        "actual_positive_pct": 100 * float(y.mean()),
        "roc_auc_pct": 100 * float(roc_auc_score(y, p)),
        "average_precision_pct": 100 * float(average_precision_score(y, p)),
        "baseline_average_precision_pct": 100 * float(y.mean()),
        "brier_score": float(brier_score_loss(y, p)),
        "top_ranked_groups": thresholds,
        "probability_deciles": calibration,
        "seasons_tested": sorted(int(s) for s in pred.season.unique()),
    }



ERROR_BANDS = ["00-05", "05-10", "10-15", "15-20", "20-30", "30+"]
ERROR_BAND_PREDICTIONS_OUT = ROOT / "nba_error_band_predictions.csv"
BALANCED_ERROR_BAND_PREDICTIONS_OUT = ROOT / "nba_error_band_predictions_balanced.csv"


def multiclass_error_band_walkforward(frame: pd.DataFrame,
                                      feature_cols: list[str],
                                      class_balanced: bool = False) -> tuple[dict, pd.DataFrame]:
    """Predict the absolute team-score error band using pregame-only inputs."""
    label_to_id = {name: idx for idx, name in enumerate(ERROR_BANDS)}
    data = frame.copy()
    data["error_band_id"] = data.error_band.map(label_to_id)
    if data.error_band_id.isna().any():
        raise RuntimeError("Unknown or missing error-band labels.")
    scored: list[pd.DataFrame] = []
    seasons = sorted(int(v) for v in data.season.dropna().unique())
    for season in seasons:
        train = data[data.season < season].dropna(subset=["error_band_id"]).copy()
        test = data[data.season == season].dropna(subset=["error_band_id"]).copy()
        if len(train) < 500 or len(test) == 0 or train.error_band_id.nunique() < 2:
            continue
        y_train = train.error_band_id.astype(int)
        model = make_classifier(feature_cols)
        if class_balanced:
            counts = y_train.value_counts().reindex(range(len(ERROR_BANDS)), fill_value=0)
            class_weights = {
                class_id: len(y_train) / (len(ERROR_BANDS) * count)
                for class_id, count in counts.items() if count > 0
            }
            sample_weights = y_train.map(class_weights).to_numpy(float)
            model.fit(train[feature_cols], y_train, model__sample_weight=sample_weights)
        else:
            model.fit(train[feature_cols], y_train)
        raw = model.predict_proba(test[feature_cols])
        probs = np.zeros((len(test), len(ERROR_BANDS)), dtype=float)
        for col_idx, class_id in enumerate(model.named_steps["model"].classes_):
            probs[:, int(class_id)] = raw[:, col_idx]
        out = test[["season", "game_id", "team_id", "error_band", "error_band_id"]].copy()
        out["predicted_error_band"] = np.asarray(ERROR_BANDS)[probs.argmax(axis=1)]
        for idx, band in enumerate(ERROR_BANDS):
            out[f"prob_{band.replace('-', '_').replace('+', 'plus')}_pct"] = 100 * probs[:, idx]
        out["season"] = season
        scored.append(out)
    if not scored:
        return {"status": "insufficient_walkforward_training_data"}, pd.DataFrame()
    pred = pd.concat(scored, ignore_index=True)
    y = pred.error_band_id.to_numpy(int)
    predicted = np.asarray([label_to_id[v] for v in pred.predicted_error_band])
    prob_cols = [f"prob_{b.replace('-', '_').replace('+', 'plus')}_pct" for b in ERROR_BANDS]
    p = pred[prob_cols].to_numpy(float) / 100.0
    cm = confusion_matrix(y, predicted, labels=np.arange(len(ERROR_BANDS)))
    per_band = {}
    for idx, band in enumerate(ERROR_BANDS):
        mask = y == idx
        predicted_mask = predicted == idx
        per_band[band] = {
            "actual_rows": int(mask.sum()),
            "actual_share_pct": 100 * float(mask.mean()),
            "recall_pct": 100 * float(np.mean(predicted[mask] == idx)) if mask.any() else None,
            "precision_pct": 100 * float(np.mean(y[predicted_mask] == idx)) if predicted_mask.any() else None,
            "predicted_rows": int(predicted_mask.sum()),
        }
    baseline = np.bincount(y, minlength=len(ERROR_BANDS)).astype(float)
    baseline /= baseline.sum()
    return {
        "status": "walkforward_evaluated",
        "oos_team_games": int(len(pred)),
        "seasons_tested": sorted(int(v) for v in pred.season.unique()),
        "accuracy_pct": 100 * float(np.mean(y == predicted)),
        "balanced_accuracy_pct": 100 * float(balanced_accuracy_score(y, predicted)),
        "macro_f1_pct": 100 * float(f1_score(y, predicted, labels=np.arange(len(ERROR_BANDS)), average="macro", zero_division=0)),
        "within_one_error_band_pct": 100 * float(np.mean(np.abs(y - predicted) <= 1)),
        "mean_absolute_band_distance": float(np.mean(np.abs(y - predicted))),
        "multiclass_log_loss": float(log_loss(y, p, labels=np.arange(len(ERROR_BANDS)))),
        "multiclass_brier": float(np.mean(np.sum((p - np.eye(len(ERROR_BANDS))[y]) ** 2, axis=1))),
        "majority_class_baseline_accuracy_pct": 100 * float(np.max(np.bincount(y, minlength=len(ERROR_BANDS))) / len(y)),
        "per_band": per_band,
        "confusion_matrix_actual_rows_predicted_columns": cm.tolist(),
        "guardrail": "All predictions are out-of-season; error bands are labels only, never input features."
    }, pred


PAIRED_GAME_OUT = ROOT / "nba_paired_game_risk.json"
PAIRED_GAME_PRED_OUT = ROOT / "nba_paired_game_risk_predictions.csv"


def paired_game_walkforward(data: pd.DataFrame, feature_cols: list[str]) -> dict:
    """Predict joint game outcomes without assuming home/away error independence."""
    pred_cols = [c for c in (
        "pred_ml_direct", "pred_own_recent", "pred_attack_defense",
        "pred_home_away_split", "pred_h2h_context"
    ) if c in data.columns]
    base_cols = list(dict.fromkeys(feature_cols + pred_cols))
    sides = []
    for is_home, side in ((1, "home"), (0, "away")):
        part = data[data.is_home.eq(is_home)][
            ["season", "game_id", "game_date", "abs_error"] + base_cols
        ].copy()
        part = part.rename(columns={
            "abs_error": f"{side}_abs_error",
            **{c: f"{side}__{c}" for c in base_cols},
        })
        sides.append(part)
    games = sides[0].merge(
        sides[1], on=["season", "game_id", "game_date"],
        how="inner", validate="one_to_one"
    )
    games = games.dropna(subset=["home_abs_error", "away_abs_error"]).copy()
    games["both_within_10"] = (
        (games.home_abs_error <= 10) & (games.away_abs_error <= 10)
    ).astype(int)
    games["both_within_15"] = (
        (games.home_abs_error <= 15) & (games.away_abs_error <= 15)
    ).astype(int)
    for limit in (15, 20, 30):
        games[f"any_over_{limit}"] = (
            (games.home_abs_error > limit) | (games.away_abs_error > limit)
        ).astype(int)

    # Keep only pregame features and frozen score predictions. Never use labels,
    # residuals, actual scores, dates, IDs, or season as model inputs.
    numeric_cols = [
        c for c in games.columns
        if c.startswith(("home__", "away__"))
        and pd.api.types.is_numeric_dtype(games[c])
    ]
    categorical_cols = [
        c for c in games.columns
        if c.startswith(("home__", "away__"))
        and c.endswith(("top_injury_status", "second_injury_status"))
    ]
    input_cols = list(dict.fromkeys(numeric_cols + categorical_cols))
    forbidden = [c for c in input_cols if (
        any(token in c.lower() for token in
            ("actual", "abs_error", "label", "outcome", "odds", "spread", "line", "market"))
        and not ("prior_" in c.lower() and "error" in c.lower())
    )]
    if forbidden:
        raise RuntimeError(f"Forbidden paired-model inputs: {forbidden}")
    if not input_cols:
        raise RuntimeError("No valid pregame inputs for paired-game model.")

    results = {}
    all_predictions = []
    for target in ("both_within_10", "both_within_15",
                   "any_over_15", "any_over_20", "any_over_30"):
        scored = []
        for season in sorted(games.season.unique()):
            train = games[games.season < season]
            test = games[games.season == season].copy()
            if len(test) == 0:
                continue
            y_train = train[target].astype(int)
            positives = int(y_train.sum())
            negatives = int(len(y_train) - positives)
            # Rare tails need sufficient historical examples, not a model trained
            # on a handful of incidents. If support is low, mark season unscored.
            if positives < 30 or negatives < 100:
                continue
            num_cols = [c for c in numeric_cols if c in input_cols]
            cat_cols = [c for c in categorical_cols if c in input_cols]
            transformers = []
            if num_cols:
                transformers.append((
                    "num",
                    SimpleImputer(strategy="median", add_indicator=True,
                                  keep_empty_features=True),
                    num_cols,
                ))
            if cat_cols:
                transformers.append((
                    "cat",
                    Pipeline([
                        ("impute", SimpleImputer(
                            strategy="constant", fill_value="__MISSING__",
                            keep_empty_features=True)),
                        ("onehot", OneHotEncoder(
                            handle_unknown="ignore", sparse_output=False)),
                    ]),
                    cat_cols,
                ))
            model = Pipeline([
                ("prep", ColumnTransformer(
                    transformers, remainder="drop", sparse_threshold=0.0)),
                ("model", HistGradientBoostingClassifier(
                    max_iter=140, learning_rate=0.035, max_leaf_nodes=10,
                    l2_regularization=12.0, min_samples_leaf=40,
                    early_stopping=False, random_state=SEED,
                )),
            ])
            model.fit(train[input_cols], y_train)
            test["risk_probability"] = model.predict_proba(test[input_cols])[:, 1]
            test["target"] = target
            test["test_season"] = int(season)
            scored.append(test[[
                "season", "game_id", "game_date", target,
                "risk_probability", "target", "test_season",
            ]].rename(columns={target: "actual"}))
        if not scored:
            results[target] = {
                "status": "insufficient_prior_season_class_support",
                "positive_rate_pct": 100 * float(games[target].mean()),
                "games": int(len(games)),
            }
            continue
        out = pd.concat(scored, ignore_index=True)
        y = out.actual.astype(int).to_numpy()
        p = out.risk_probability.to_numpy(float)
        if len(np.unique(y)) < 2:
            results[target] = {"status": "single_class_oos", "oos_games": int(len(out))}
            continue
        top_groups = {}
        for fraction in (0.10, 0.20):
            n = max(1, int(np.ceil(len(out) * fraction)))
            idx = np.argsort(-p)[:n]
            top_groups[f"top_{int(fraction*100)}_pct"] = {
                "selected_games_pct": 100 * n / len(out),
                "precision_pct": 100 * float(y[idx].mean()),
                "recall_pct": 100 * float(y[idx].sum() / max(1, y.sum())),
            }
        results[target] = {
            "status": "walkforward_evaluated",
            "oos_games": int(len(out)),
            "seasons_tested": sorted(int(x) for x in out.test_season.unique()),
            "actual_positive_pct": 100 * float(y.mean()),
            "roc_auc_pct": 100 * float(roc_auc_score(y, p)),
            "average_precision_pct": 100 * float(average_precision_score(y, p)),
            "prevalence_baseline_ap_pct": 100 * float(y.mean()),
            "brier_score": float(brier_score_loss(y, p)),
            "log_loss": float(log_loss(y, np.clip(p, 1e-6, 1-1e-6))),
            "top_ranked_groups": top_groups,
        }
        all_predictions.append(out)
    if all_predictions:
        pd.concat(all_predictions, ignore_index=True).to_csv(
            PAIRED_GAME_PRED_OUT, index=False
        )
    report = {
        "status": "research_only",
        "unit": "one row per completed game, with home and away errors modeled jointly",
        "games": int(len(games)),
        "pregame_input_count": int(len(input_cols)),
        "inputs_include_frozen_score_predictions": True,
        "odds_or_market_inputs_used": False,
        "out_of_sample_method": "Walk-forward by season; each test season uses earlier seasons only.",
        "independence_assumption": False,
        "targets": results,
        "limitations": [
            "This estimates joint uncertainty, not a replacement for the team score model.",
            "Rare error tails are not scored until prior-season positive support reaches 30.",
            "Top-ranked precision and recall must be compared with prevalence and coverage.",
            "No production app or prediction engine is modified.",
        ],
    }
    PAIRED_GAME_OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return report



NINE_GAME_SERIES_OUT = ROOT / "nba_nine_game_series_evaluation.json"
NINE_GAME_SERIES_PICKS_OUT = ROOT / "nba_nine_game_series_picks.csv"


def evaluate_nine_game_series(paired_predictions: pd.DataFrame) -> dict:
    """Evaluate selecting four games from each chronological nine-game slate.

    Games are grouped by actual NBA game date. Dates with fewer than nine
    out-of-sample games are excluded; dates with more than nine are split into
    consecutive nine-game series. Random-four risk is computed exactly over
    all C(9,4)=126 combinations, so no independence assumption is needed.
    """
    if paired_predictions.empty:
        return {"status": "no_paired_predictions"}
    outputs = []
    target_reports = {}
    for target in ("any_over_20", "any_over_30"):
        frame = paired_predictions[paired_predictions.target.eq(target)].copy()
        if frame.empty:
            target_reports[target] = {"status": "no_predictions"}
            continue
        frame["game_date"] = pd.to_datetime(frame.game_date, errors="coerce")
        frame = frame.dropna(subset=["game_date"]).sort_values(
            ["game_date", "game_id"]
        )
        series_rows = []
        for date, day in frame.groupby(frame.game_date.dt.date, sort=True):
            day = day.sort_values("game_id").reset_index(drop=True)
            # Every tested unit contains exactly nine games, matching the user's
            # usual daily slate. A short remainder is not padded or fabricated.
            for batch_idx, start in enumerate(range(0, len(day) - 8, 9), start=1):
                slate = day.iloc[start:start + 9].copy()
                if len(slate) != 9:
                    continue
                probs = slate.risk_probability.to_numpy(float)
                actual = slate.actual.astype(int).to_numpy()
                low_idx = np.argsort(probs)[:4]
                high_idx = np.argsort(-probs)[:4]
                combos = list(combinations(range(9), 4))
                random_slip_rate = float(np.mean([
                    int(actual[list(combo)].any()) for combo in combos
                ]))
                low_slip = int(actual[low_idx].any())
                high_slip = int(actual[high_idx].any())
                row = {
                    "target": target,
                    "series_date": str(date),
                    "series_batch": batch_idx,
                    "games_in_series": 9,
                    "selected_games": ",".join(slate.iloc[low_idx].game_id.astype(str)),
                    "selected_mean_risk_probability_pct": 100 * float(probs[low_idx].mean()),
                    "selected_four_any_error": low_slip,
                    "random_four_exact_any_error_probability_pct": 100 * random_slip_rate,
                    "highest_risk_four_any_error": high_slip,
                    "all_nine_any_error": int(actual.any()),
                }
                series_rows.append(row)
        if not series_rows:
            target_reports[target] = {
                "status": "insufficient_full_nine_game_dates",
                "available_oos_games": int(len(frame)),
            }
            continue
        result = pd.DataFrame(series_rows)
        outputs.append(result)
        target_reports[target] = {
            "status": "evaluated",
            "nine_game_series": int(len(result)),
            "games_evaluated": int(len(result) * 9),
            "four_lowest_risk_slip_error_rate_pct": 100 * float(result.selected_four_any_error.mean()),
            "four_random_slip_error_rate_pct": float(result.random_four_exact_any_error_probability_pct.mean()),
            "four_highest_risk_slip_error_rate_pct": 100 * float(result.highest_risk_four_any_error.mean()),
            "all_nine_slip_error_rate_pct": 100 * float(result.all_nine_any_error.mean()),
            "mean_selected_four_risk_probability_pct": float(result.selected_mean_risk_probability_pct.mean()),
            "method": "Actual date-grouped nine-game series; exact average over all 126 four-game combinations for random baseline; no independence assumption.",
        }
    if outputs:
        pd.concat(outputs, ignore_index=True).to_csv(NINE_GAME_SERIES_PICKS_OUT, index=False)
    report = {
        "status": "research_only",
        "series_size": 9,
        "selected_per_series": 4,
        "grouping": "Actual game date; split dates with more than nine OOS games into consecutive groups of nine; exclude dates with fewer than nine.",
        "targets": target_reports,
        "limitations": [
            "This evaluates historical selection quality, not a guarantee for future slates.",
            "Only full nine-game out-of-sample series are included.",
            "The random-four baseline is calculated exactly from all 126 combinations per series.",
            "No independence assumption is made between games.",
            "No production app or prediction engine is modified."
        ],
    }
    NINE_GAME_SERIES_OUT.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return report


def main() -> None:
    if not PRED.exists() or not DATA.exists():
        raise FileNotFoundError("Run the team-by-team scoring benchmark before this diagnostic.")
    pred = pd.read_csv(PRED)
    source = pd.read_parquet(DATA).sort_values(["season", "game_date", "game_id"])
    base = scoring.make_team_rows(source)
    # Normalize identifiers across CSV/parquet serialization.
    join = ["season", "game_id", "team_id"]
    for key in join:
        pred[key] = pred[key].astype(str)
        base[key] = base[key].astype(str)
    feature_cols = [
        c for c in scoring.make_team_rows(source.iloc[:1]).columns
        if c not in {"season", "game_id", "game_date", "team_id", "opponent_id",
                     "is_home", "actual_points"}
    ]
    feature_cols += [
        "own_pts_5", "own_pts_10", "own_allowed_10", "own_season_pts",
        "own_season_allowed", "own_pace_10", "own_ortg_10", "own_drtg_10",
        "own_net_10", "own_split_pts_10", "own_split_allowed_10",
        "own_rest_days", "own_games_4d", "own_games_7d",
        "opp_pts_10", "opp_allowed_10", "opp_season_pts", "opp_season_allowed",
        "opp_pace_10", "opp_ortg_10", "opp_drtg_10", "opp_net_10",
        "opp_split_pts_10", "opp_split_allowed_10", "opp_rest_days",
        "top_scorer_pts", "second_scorer_pts", "top_scorer_minutes",
        "second_scorer_minutes", "top_two_usage", "top_two_scoring_share",
        "top_injury_status", "second_injury_status",
        "top_injury_report", "second_injury_report",
        "h2h_pts_for_avg_5", "h2h_pts_for_avg_all", "h2h_meetings_prior",
    ]
    feature_cols = list(dict.fromkeys(c for c in feature_cols if c in base.columns))
    data = pred.merge(base[join + feature_cols], on=join, how="left", validate="one_to_one")
    # season was string-normalized for the join; restore numeric type for temporal splits.
    data["season"] = pd.to_numeric(data["season"], errors="raise").astype(int)
    # Normalize both sides of the team/opponent self-join to the same key type.
    # team_id was string-normalized above; opponent_id originates in the feature
    # dataset and can otherwise remain int64, causing a merge dtype failure.
    if "opponent_id" in data.columns:
        data["opponent_id"] = data["opponent_id"].astype(str)

    # Historical model-error memory: each value uses only earlier completed games
    # for that team, never the current game's actual score. This tests whether a
    # team's recent score-prediction reliability is a useful pregame signal.
    data["abs_error"] = (data.actual_points - data.pred_ml_direct).abs()
    data = data.sort_values(["game_date", "game_id", "team_id"]).copy()
    grouped_error = data.groupby("team_id", sort=False)["abs_error"]
    history_cols = []
    for window in (5, 10):
        mean_col = f"team_prior_abs_error_mean_{window}"
        data[mean_col] = grouped_error.transform(
            lambda values, w=window: values.shift(1).rolling(w, min_periods=max(3, w // 2)).mean()
        )
        history_cols.append(mean_col)
    data["team_prior_abs_error_std_10"] = grouped_error.transform(
        lambda values: values.shift(1).rolling(10, min_periods=5).std()
    )
    data["team_prior_error_over_20_rate_10"] = grouped_error.transform(
        lambda values: (values.shift(1) > 20).rolling(10, min_periods=5).mean()
    )
    data["team_prior_error_over_30_rate_10"] = grouped_error.transform(
        lambda values: (values.shift(1) > 30).rolling(10, min_periods=5).mean()
    )
    history_cols += [
        "team_prior_abs_error_std_10",
        "team_prior_error_over_20_rate_10",
        "team_prior_error_over_30_rate_10",
    ]
    # Attach the opponent's lagged reliability profile from its row in the same
    # game. Since each row's history is shifted, this is also strictly pregame.
    opponent_history = data[["season", "game_id", "team_id"] + history_cols].rename(
        columns={"team_id": "opponent_id", **{c: f"opponent_{c}" for c in history_cols}}
    )
    data = data.merge(
        opponent_history, on=["season", "game_id", "opponent_id"],
        how="left", validate="one_to_one"
    )
    history_cols += [f"opponent_{c}" for c in history_cols.copy()]

    data = data[data.season.between(2019, 2026)].copy()
    if data.empty:
        raise RuntimeError("No primary-period out-of-fold prediction rows to profile.")
    data["error_band"] = data.abs_error.map(error_band)
    data["error_over_20"] = (data.abs_error > 20).astype(int)
    data["error_over_30"] = (data.abs_error > 30).astype(int)
    data["within_10"] = (data.abs_error <= 10).astype(int)

    bands = summarize_group(data, ["error_band"])
    order = ["00-05", "05-10", "10-15", "15-20", "20-30", "30+"]
    bands["sort_order"] = bands.error_band.map({v: i for i, v in enumerate(order)})
    bands = bands.sort_values("sort_order").drop(columns="sort_order")
    bands.to_csv(BANDS_OUT, index=False)

    profiles = feature_profiles(data, feature_cols)
    profiles.to_csv(FEATURES_OUT, index=False)

    games = data.groupby(["season", "game_id"], as_index=False).agg(
        game_date=("game_date", "first"),
        team_rows=("team_id", "size"),
        both_teams_within_10=("within_10", "all"),
        both_teams_error_over_20=("error_over_20", "all"),
        at_least_one_error_over_20=("error_over_20", "any"),
        at_least_one_error_over_30=("error_over_30", "any"),
        max_team_error_points=("abs_error", "max"),
        mean_team_error_points=("abs_error", "mean"),
    )
    side_errors = data[["season", "game_id", "is_home", "abs_error"]].copy()
    home_errors = side_errors[side_errors.is_home.eq(1)][["season", "game_id", "abs_error"]].rename(
        columns={"abs_error": "home_error_points"})
    away_errors = side_errors[side_errors.is_home.eq(0)][["season", "game_id", "abs_error"]].rename(
        columns={"abs_error": "away_error_points"})
    games = games.merge(home_errors, on=["season", "game_id"], how="left", validate="one_to_one")
    games = games.merge(away_errors, on=["season", "game_id"], how="left", validate="one_to_one")
    games = games[games.team_rows == 2].copy()
    games["game_error_class"] = np.select(
        [games.both_teams_within_10, games.both_teams_error_over_20,
         games.at_least_one_error_over_30, games.at_least_one_error_over_20],
        ["both_within_10", "both_over_20", "one_or_more_over_30", "one_or_more_over_20"],
        default="mixed_or_moderate",
    )
    games.to_csv(GAMES_OUT, index=False)

    # Prediction outputs and pregame feature values are valid predictors; actual
    # scores, residuals, and postgame statistics are deliberately excluded.
    model_inputs = [c for c in feature_cols if c in data.columns]
    model_inputs += [c for c in ("is_home", "pred_ml_direct", "pred_own_recent",
                                  "pred_attack_defense", "pred_home_away_split",
                                  "pred_h2h_context") if c in data.columns]
    model_inputs += history_cols
    model_inputs = list(dict.fromkeys(c for c in model_inputs if c in data.columns))
    model_inputs = [c for c in model_inputs if c != "actual_points"]
    data["label_error_over_20"] = data.error_over_20.astype(int)
    data["label_within_10"] = data.within_10.astype(int)
    error_band_report, error_band_predictions = multiclass_error_band_walkforward(data, model_inputs)
    if not error_band_predictions.empty:
        error_band_predictions.to_csv(ERROR_BAND_PREDICTIONS_OUT, index=False)

    balanced_error_band_report, balanced_error_band_predictions = multiclass_error_band_walkforward(
        data, model_inputs, class_balanced=True
    )
    if not balanced_error_band_predictions.empty:
        balanced_error_band_predictions.to_csv(BALANCED_ERROR_BAND_PREDICTIONS_OUT, index=False)

    risk20 = classifier_walkforward(data, model_inputs, "label_error_over_20", "team score error >20 points")
    paired_game_report = paired_game_walkforward(data, model_inputs)
    if PAIRED_GAME_PRED_OUT.exists():
        paired_predictions = pd.read_csv(PAIRED_GAME_PRED_OUT)
        nine_game_series_report = evaluate_nine_game_series(paired_predictions)
    else:
        nine_game_series_report = {"status": "paired_predictions_not_available"}
    hit10 = classifier_walkforward(data, model_inputs, "label_within_10", "team score error <=10 points")

    report = {
        "status": "research_only",
        "primary_period": "2019-2026 complete seasons",
        "team_game_rows": int(len(data)),
        "games_with_both_team_rows": int(len(games)),
        "prediction_source": "Frozen walk-forward predictions from the direct ML model; no in-sample fitted predictions.",
        "feature_source": "Pregame-only feature dataset; joined by season, game and team.",
        "odds_or_market_inputs_used": False,
        "error_band_counts": {str(r.error_band): int(r.team_games) for r in bands.itertuples()},
        "error_over_20_pct": 100 * float(data.error_over_20.mean()),
        "error_over_30_pct": 100 * float(data.error_over_30.mean()),
        "within_10_pct": 100 * float(data.within_10.mean()),
        "error_band_classifier": error_band_report,
        "error_band_classifier_class_balanced": balanced_error_band_report,
        "error_risk_classifier": risk20,
        "success_within_10_classifier": hit10,
        "paired_game_joint_risk": paired_game_report,
        "nine_game_series_evaluation": nine_game_series_report,
        "interpretation_guardrails": [
            "Feature profiles are descriptive associations, not causal explanations.",
            "Classifier scores are out-of-season walk-forward only and are not assumed useful unless they beat prevalence and remain stable.",
            "The same game contributes two team-game rows; game-level outcomes are reported separately.",
            "No odds, spreads, totals lines, moneylines, bookmaker data or postgame features are used.",
            "No production app or prediction engine is modified."
        ],
        "outputs": [str(BANDS_OUT), str(FEATURES_OUT), str(GAMES_OUT), str(CLASSIFIER_OUT), str(ERROR_BAND_PREDICTIONS_OUT),
                      str(BALANCED_ERROR_BAND_PREDICTIONS_OUT), str(PAIRED_GAME_OUT),
                      str(PAIRED_GAME_PRED_OUT), str(NINE_GAME_SERIES_OUT),
                      str(NINE_GAME_SERIES_PICKS_OUT)]
    }
    CLASSIFIER_OUT.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    print(json.dumps(report, indent=2, default=str))


if __name__ == "__main__":
    main()
