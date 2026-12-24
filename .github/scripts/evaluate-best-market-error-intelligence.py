#!/usr/bin/env python3
"""Descriptive error-intelligence slices for selected OOS market predictions.

Input CSV columns:
fixture_id,kickoff_utc,competition,market_key,family,side,
probability,baseline_hit,label
Optional columns: home_away_role,history_band,data_coverage_band,selected.
If selected is present, only selected=1 rows are analyzed. No model is fitted,
no probabilities are changed, and no feature recommendations are generated.
"""
import argparse
import csv
import json
import math
import statistics
from collections import defaultdict
from datetime import datetime

PROBABILITY_BANDS = [(0.50, 0.60), (0.60, 0.70), (0.70, 0.80),
                     (0.80, 0.90), (0.90, 1.0000000001)]
MIN_SLICE_N = 50


def wilson(k, n):
    if n == 0:
        return [None, None]
    z = 1.959963984540054
    p = k / n
    den = 1 + z*z/n
    centre = (p + z*z/(2*n)) / den
    half = z * math.sqrt(p*(1-p)/n + z*z/(4*n*n)) / den
    return [round(centre-half, 6), round(centre+half, 6)]


def logloss(y, p):
    p = min(1-1e-12, max(1e-12, p))
    return -(y*math.log(p) + (1-y)*math.log(1-p))


def probability_band(p):
    for lo, hi in PROBABILITY_BANDS:
        if lo <= p < hi:
            return f"{lo:.2f}-{min(hi, 1.0):.2f}"
    return "below_0.50"


def validate_rows(path):
    rows = []
    seen = set()
    with open(path, newline="", encoding="utf-8") as handle:
        for line, raw in enumerate(csv.DictReader(handle), 2):
            try:
                row = {
                    "fixture_id": raw["fixture_id"].strip(),
                    "kickoff_utc": raw["kickoff_utc"].strip(),
                    "competition": raw["competition"].strip() or "unknown",
                    "market_key": raw["market_key"].strip(),
                    "family": raw["family"].strip() or "unknown",
                    "side": raw["side"].strip(),
                    "probability": float(raw["probability"]),
                    "baseline_hit": float(raw["baseline_hit"]),
                    "label": int(raw["label"]),
                    "home_away_role": raw.get("home_away_role", "").strip() or "unknown",
                    "history_band": raw.get("history_band", "").strip() or "unknown",
                    "data_coverage_band": raw.get("data_coverage_band", "").strip() or "unknown",
                }
                row["selected"] = raw.get("selected", "1").strip().lower() in ("1", "true", "yes")
                dt = datetime.fromisoformat(row["kickoff_utc"].replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    raise ValueError("kickoff_utc must include timezone")
            except Exception as exc:
                raise ValueError(f"Invalid row {line}: {exc}") from exc
            if not row["fixture_id"] or not row["market_key"] or not row["side"]:
                raise ValueError(f"Missing identity at row {line}")
            for key in ("probability", "baseline_hit"):
                if not 0 <= row[key] <= 1:
                    raise ValueError(f"{key} outside [0,1] at row {line}")
            if row["label"] not in (0, 1):
                raise ValueError(f"label must be 0/1 at row {line}")
            identity = (row["fixture_id"], row["market_key"], row["side"])
            if identity in seen:
                raise ValueError(f"Duplicate fixture/market/side at row {line}: {identity}")
            seen.add(identity)
            # Use the source-provided competition season label when available.
            # Do not impose one calendar cutoff across leagues with different seasons.
            row["season"] = raw.get("season", "").strip() or "unknown"
            row["probability_band"] = probability_band(row["probability"])
            rows.append(row)
    return rows


def summarize(rows):
    n = len(rows)
    if not n:
        return {"n": 0, "status": "insufficient_sample"}
    hits = sum(r["label"] for r in rows)
    accuracy = hits/n
    mean_p = statistics.mean(r["probability"] for r in rows)
    mean_base = statistics.mean(r["baseline_hit"] for r in rows)
    brier = statistics.mean((r["probability"]-r["label"])**2 for r in rows)
    base_brier = statistics.mean((r["baseline_hit"]-r["label"])**2 for r in rows)
    ll = statistics.mean(logloss(r["label"], r["probability"]) for r in rows)
    base_ll = statistics.mean(logloss(r["label"], r["baseline_hit"]) for r in rows)
    return {
        "n": n, "status": "descriptive" if n >= MIN_SLICE_N else "small_sample",
        "accuracy": round(accuracy, 6), "accuracy_ci95_wilson": wilson(hits, n),
        "errors": n-hits, "error_rate": round(1-accuracy, 6),
        "mean_predicted_probability": round(mean_p, 6),
        "calibration_gap_observed_minus_predicted": round(accuracy-mean_p, 6),
        "exact_side_baseline_expected_accuracy": round(mean_base, 6),
        "lift_pp": round((accuracy-mean_base)*100, 4),
        "brier": round(brier, 6), "baseline_brier": round(base_brier, 6),
        "brier_skill": round(1-brier/base_brier, 6) if base_brier else None,
        "logloss": round(ll, 6), "baseline_logloss": round(base_ll, 6),
        "logloss_skill": round(1-ll/base_ll, 6) if base_ll else None,
    }


def grouped(rows, key_fn):
    buckets = defaultdict(list)
    for row in rows:
        buckets[str(key_fn(row))].append(row)
    return {key: summarize(value) for key, value in sorted(buckets.items())}


def build_report(rows):
    selected = [r for r in rows if r["selected"]]
    dimensions = {
        "market": lambda r: r["market_key"] + ":" + r["side"],
        "market_family": lambda r: r["family"],
        "competition": lambda r: r["competition"],
        "season": lambda r: r["season"],
        "probability_band": lambda r: r["probability_band"],
        "home_away_role": lambda r: r["home_away_role"],
        "history_band": lambda r: r["history_band"],
        "data_coverage_band": lambda r: r["data_coverage_band"],
    }
    return {
        "protocol": "best-market-error-intelligence-descriptive-v1",
        "input_candidate_rows": len(rows),
        "selected_rows": len(selected),
        "abstained_or_unselected_rows": len(rows)-len(selected),
        "overall_selected": summarize(selected),
        "slices": {name: grouped(selected, fn) for name, fn in dimensions.items()},
        "interpretation": {
            "purpose": "Locate descriptive concentrations of selected-pick errors and calibration gaps.",
            "not_inference": "Slices are exploratory diagnostics, not causal findings or evidence to change model features.",
            "small_sample_rule": f"Slices with n < {MIN_SLICE_N} are marked small_sample and must not guide decisions.",
            "false_negative_note": "False negatives are not estimated: the file contains candidate outcomes, not a complete independently adjudicated positive-opportunity universe.",
            "missingness": "Missing optional diagnostic dimensions are grouped as unknown; missing outcome labels must be excluded upstream, never coded as zero."
        }
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("input_csv")
    parser.add_argument("--output", default="best-market-error-intelligence.json")
    args = parser.parse_args()
    report = build_report(validate_rows(args.input_csv))
    with open(args.output, "w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
