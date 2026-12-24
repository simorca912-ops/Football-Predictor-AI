#!/usr/bin/env python3
"""Prior-only calibration shrinkage experiment for the 34-market selector.

Development-only. Keeps the Poisson probabilities and production paths untouched.
For each candidate, shrinks the market x 5pp-bin empirical hit rate toward that
fixture's already-computed exact-side competition baseline. Outcomes from a UTC
date batch are added only after every fixture in that batch has been forecast.
"""
import argparse, gzip, json, math
from collections import defaultdict
from datetime import datetime, timezone


def wilson_lower(h, n):
    if n <= 0:
        return 0.0
    z = 1.959963984540054
    p = h / n
    d = 1 + z*z/n
    return (p + z*z/(2*n) - z*math.sqrt(p*(1-p)/n + z*z/(4*n*n))) / d


def logloss(y, p):
    p = max(1e-12, min(1-1e-12, p))
    return -(y*math.log(p) + (1-y)*math.log(1-p))


def metrics(rows):
    n = len(rows)
    if not n:
        return {"n": 0, "status": "no_selected_picks"}
    hits = sum(int(r["observed_label"]) for r in rows)
    brier = sum((r["probability"]-r["observed_label"])**2 for r in rows)/n
    base_brier = sum((r["baseline"]-r["observed_label"])**2 for r in rows)/n
    ll = sum(logloss(r["observed_label"], r["probability"]) for r in rows)/n
    base_ll = sum(logloss(r["observed_label"], r["baseline"]) for r in rows)/n
    ece = 0.0
    for i in range(10):
        part = [r for r in rows if i/10 <= r["probability"] < (i+1)/10 or
                (i == 9 and r["probability"] == 1)]
        if part:
            observed = sum(r["observed_label"] for r in part)/len(part)
            predicted = sum(r["probability"] for r in part)/len(part)
            ece += len(part)/n * abs(observed-predicted)
    return {
        "n": n, "correct": hits, "errors": n-hits,
        "accuracy_pct": 100*hits/n, "wilson_lower95_pct": 100*wilson_lower(hits,n),
        "brier": brier, "baseline_brier": base_brier,
        "brier_skill_pct": 100*(1-brier/base_brier) if base_brier else None,
        "logloss": ll, "baseline_logloss": base_ll,
        "logloss_skill_pct": 100*(1-ll/base_ll) if base_ll else None,
        "ece10": ece,
        "mean_probability_pct": 100*sum(r["probability"] for r in rows)/n,
    }


def run_alpha(path, alpha, min_prior=100, p_min=.70, lower_min=.65, edge_min=.02):
    # Per market-side x 5pp raw-probability bin. The only calibration evidence
    # used for a fixture is from strictly earlier UTC dates.
    state = defaultdict(lambda: {"n": 0, "hits": 0})
    baseline, selected, selected_only_filter = [], [], []
    selected_only_thresholds = {t: [] for t in (0.70, 0.75, 0.80, 0.85, 0.90)}
    fixtures_n = switches = abstentions = 0
    previous_day = None
    day_rows = []

    def flush(rows):
        nonlocal fixtures_n, switches, abstentions
        if not rows:
            return
        fixtures = defaultdict(lambda: {"candidates": [], "baseline": None})
        updates = []
        for r in sorted(rows, key=lambda x:(x["competition"], str(x["event_id"]), x["market_key"])):
            event = str(r["event_id"])
            group = fixtures[event]
            if int(r.get("selected", 0)) == 1:
                group["baseline"] = r
                baseline.append({
                    "observed_label": int(r["observed_label"]),
                    "probability": float(r["calibrated_probability"]),
                    "baseline": float(r["exact_side_prior_baseline"]),
                    "market_key": r["market_key"],
                })
            # Preserve the frozen base selector eligibility universe.
            if r.get("qualification_status") != "qualified":
                continue
            key = (r["market_key"], int(r["reliability_bin"]))
            s = state[key]
            n, h = s["n"], s["hits"]
            prior = float(r["exact_side_prior_baseline"])
            raw_empirical = h/n if n else prior
            p = (h + alpha*prior)/(n + alpha) if n + alpha else prior
            if int(r.get("selected", 0)) == 1:
                selected_item = {
                    "observed_label": int(r["observed_label"]),
                    "probability": p, "baseline": prior, "market_key": r["market_key"],
                }
                if p >= p_min:
                    selected_only_filter.append(selected_item)
                for threshold in selected_only_thresholds:
                    if p >= threshold:
                        selected_only_thresholds[threshold].append(selected_item)
            lo = wilson_lower(h, n)
            edge = lo-prior
            if n >= min_prior and p >= p_min and lo >= lower_min and edge >= edge_min:
                group["candidates"].append({
                    "event_id": event, "market_key": r["market_key"],
                    "observed_label": int(r["observed_label"]),
                    "probability": p, "baseline": prior,
                    "wilson_lower95": lo, "edge": edge,
                    "raw_empirical_probability": raw_empirical,
                })
            updates.append((key, int(r["observed_label"])))
        fixtures_n += len(fixtures)
        for group in fixtures.values():
            if not group["candidates"]:
                abstentions += 1
                continue
            pick = max(group["candidates"],
                       key=lambda x:(x["wilson_lower95"], x["edge"], x["market_key"]))
            selected.append(pick)
            original = group["baseline"]
            if original and original["market_key"] != pick["market_key"]:
                switches += 1
        # Crucial: no outcome from this UTC date enters state until all
        # candidate decisions for the date have been made.
        for key, y in updates:
            state[key]["n"] += 1
            state[key]["hits"] += y

    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            r = json.loads(line)
            dt = datetime.fromisoformat(r["kickoff_utc"].replace("Z", "+00:00"))
            if dt.tzinfo is None:
                raise ValueError("kickoff_utc must include timezone")
            day = dt.astimezone(timezone.utc).date().isoformat()
            if previous_day is not None and day < previous_day:
                raise ValueError("ledger must be chronological by UTC date")
            if previous_day is not None and day != previous_day:
                flush(day_rows)
                day_rows = []
            previous_day = day
            day_rows.append(r)
    flush(day_rows)

    per_market = {}
    keys = sorted({r["market_key"] for r in baseline} | {r["market_key"] for r in selected})
    for key in keys:
        b = [r for r in baseline if r["market_key"] == key]
        q = [r for r in selected if r["market_key"] == key]
        per_market[key] = {
            "baseline": metrics(b), "shrunk_candidate": metrics(q),
            "retained_vs_baseline_pct": 100*len(q)/len(b) if b else None,
        }
    return {
        "alpha_prior_strength": alpha,
        "eligible_fixtures": fixtures_n,
        "baseline_selected": len(baseline),
        "shrunk_candidate_selected": len(selected),
        "abstentions": abstentions,
        "coverage_pct": 100*len(selected)/fixtures_n if fixtures_n else 0,
        "market_switches_vs_baseline": switches,
        "baseline": metrics(baseline),
        "selected_only_filter": metrics(selected_only_filter),
        "selected_only_retained_vs_baseline_pct": 100*len(selected_only_filter)/len(baseline) if baseline else None,
        "selected_only_threshold_sweep": [
            {"threshold": t, "retained_vs_baseline_pct": 100*len(rows)/len(baseline) if baseline else None,
             "metrics": metrics(rows)}
            for t, rows in selected_only_thresholds.items()
        ],
        "shrunk_candidate": metrics(selected),
        "per_market": per_market,
    }


def evaluate(path, alphas=(25, 50, 100)):
    return {
        "protocol": "prior-only-market-bin-calibration-shrinkage-v1",
        "status": "development_only_not_untouched_confirmation",
        "rules": {
            "shrinkage": "posterior_mean=(prior_bin_hits+alpha*exact_side_competition_baseline)/(prior_bin_n+alpha)",
            "prior_scope": "exact_market_side_x_original_5pp_raw_Poisson_probability_bin",
            "minimum_prior_bin_observations": 100,
            "candidate_gates": {"shrunk_probability_min": .70, "wilson_lower95_min": .65,
                                "wilson_lower95_minus_exact_side_baseline_min": .02},
            "selection": "highest prior Wilson lower bound, then conservative edge, then lexical market key",
            "UTC_date_batch_isolation": True,
            "production_changes": False,
            "odds_inputs": False,
        },
        "experiments": [run_alpha(path, a) for a in alphas],
        "interpretation": "Exploratory calibration-only development comparison; no activation or market approval.",
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--ledger", required=True)
    p.add_argument("--output", default="p0-ledger/calibration-shrinkage.json")
    p.add_argument("--alphas", default="25,50,100")
    a = p.parse_args()
    alphas = tuple(int(x) for x in a.alphas.split(","))
    if not alphas or any(x <= 0 for x in alphas):
        raise SystemExit("alphas must be positive integers")
    result = evaluate(a.ledger, alphas)
    with open(a.output, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=2)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
