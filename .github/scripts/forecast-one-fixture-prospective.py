#!/usr/bin/env python3
"""Pure one-fixture prior-only forecaster for prospective market confirmation.

Research-only. No network, filesystem writes, odds, production imports, or mutation.
The caller supplies ESPN score history and prior candidate outcomes explicitly.
"""
import math
from collections import defaultdict
from datetime import datetime, timezone, timedelta

MARKET_KEYS = (
    "1X2_HOME", "1X2_DRAW", "1X2_AWAY", "DC_1X", "DC_X2", "DC_12",
    "BTTS_YES", "BTTS_NO",
    *(f"TOTAL_{side}{line}.5" for line in range(5) for side in ("U", "O")),
    *(f"{side}_{direction}{line}.5" for side in ("H", "A")
      for line in range(4) for direction in ("U", "O")),
)


def parse_utc(value):
    dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError("timestamp must include an explicit timezone")
    return dt.astimezone(timezone.utc)


def poisson_pmf(lam):
    p = [math.exp(-lam)]
    for k in range(1, 11):
        p.append(p[-1] * lam / k)
    return p


def market_probabilities(lambda_home, lambda_away):
    home, away = poisson_pmf(lambda_home), poisson_pmf(lambda_away)
    joint = [[home[i] * away[j] for j in range(11)] for i in range(11)]
    out = {
        "1X2_HOME": sum(joint[i][j] for i in range(11) for j in range(11) if i > j),
        "1X2_DRAW": sum(joint[i][j] for i in range(11) for j in range(11) if i == j),
        "1X2_AWAY": sum(joint[i][j] for i in range(11) for j in range(11) if i < j),
    }
    out.update({"DC_1X": out["1X2_HOME"] + out["1X2_DRAW"],
                "DC_X2": out["1X2_AWAY"] + out["1X2_DRAW"],
                "DC_12": out["1X2_HOME"] + out["1X2_AWAY"]})
    both = sum(joint[i][j] for i in range(1, 11) for j in range(1, 11))
    out.update({"BTTS_YES": both, "BTTS_NO": 1 - both})
    for line in range(5):
        under = sum(joint[i][j] for i in range(11) for j in range(11)
                    if i + j <= line)
        out[f"TOTAL_U{line}.5"] = under
        out[f"TOTAL_O{line}.5"] = 1 - under
    for side, pmf in (("H", home), ("A", away)):
        for line in range(4):
            under = sum(pmf[:line + 1])
            out[f"{side}_U{line}.5"] = under
            out[f"{side}_O{line}.5"] = 1 - under
    return out


def poisson_goal_rates(league_rows, home_rows, away_rows):
    """Mirror the frozen P0 team/competition goal-rate calculation."""
    avg_home = sum(int(x["homeFT"]) for x in league_rows) / len(league_rows)
    avg_away = sum(int(x["awayFT"]) for x in league_rows) / len(league_rows)
    midpoint = (avg_home + avg_away) / 2
    if midpoint <= 0:
        raise ValueError("invalid competition goal baseline")
    hf = sum(x["gf"] for x in home_rows) / len(home_rows)
    hc = sum(x["ga"] for x in home_rows) / len(home_rows)
    af = sum(x["gf"] for x in away_rows) / len(away_rows)
    ac = sum(x["ga"] for x in away_rows) / len(away_rows)
    lambda_home = max(.15, min(3.5, avg_home*(.5*hf/midpoint+.5)*(.5*ac/midpoint+.5)))
    lambda_away = max(.15, min(3.5, avg_away*(.5*af/midpoint+.5)*(.5*hc/midpoint+.5)))
    return lambda_home, lambda_away


def wilson_lower(hits, n):
    if n <= 0:
        return 0.0
    z = 1.959963984540054
    p = hits / n
    d = 1 + z*z/n
    return (p + z*z/(2*n) - z*math.sqrt(p*(1-p)/n + z*z/(4*n*n))) / d


def forecast_one(fixture, score_history, calibration_history, forecasted_at,
                 minimum_team_history=3, minimum_league_history=20,
                 minimum_bin_history=100):
    """Return frozen-selector forecast or explicit abstention for one fixture.

    score_history rows: eventId,date,league,homeTeamId,awayTeamId,homeFT,awayFT.
    calibration_history rows: kickoff_utc,competition,market_key,
      raw_poisson_probability,observed_label. These must be prior settled records.
    """
    kickoff = parse_utc(fixture["date"])
    issued = parse_utc(forecasted_at)
    if issued > kickoff - timedelta(hours=6):
        raise ValueError("forecast must be saved at least six hours before kickoff")
    if issued >= kickoff:
        raise ValueError("forecast timestamp must precede kickoff")
    day = kickoff.date()

    # Same-UTC-date results are excluded, even if kickoff ordering would appear safe.
    prior_scores = []
    for row in score_history:
        dt = parse_utc(row["date"])
        if dt.date() < day and dt < issued:
            prior_scores.append((dt, row))
    prior_scores.sort(key=lambda x: (x[0], str(x[1].get("eventId", ""))))

    league = str(fixture["league"])
    hid, aid = str(fixture["homeTeamId"]), str(fixture["awayTeamId"])
    league_rows = [r for _, r in prior_scores if str(r["league"]) == league]
    home_rows, away_rows = [], []
    for _, r in prior_scores:
        if str(r["league"]) != league:
            continue
        if str(r["homeTeamId"]) == hid:
            home_rows.append({"gf": int(r["homeFT"]), "ga": int(r["awayFT"])})
        elif str(r["awayTeamId"]) == hid:
            home_rows.append({"gf": int(r["awayFT"]), "ga": int(r["homeFT"])})
        if str(r["homeTeamId"]) == aid:
            away_rows.append({"gf": int(r["homeFT"]), "ga": int(r["awayFT"])})
        elif str(r["awayTeamId"]) == aid:
            away_rows.append({"gf": int(r["awayFT"]), "ga": int(r["homeFT"])})

    home_rows, away_rows = home_rows[-10:], away_rows[-10:]
    # Match the historical ledger: competition scoring averages use all prior fixtures.
    base_record = {
        "schema_version": "prospective-market-forecast-v1",
        "event_id": str(fixture["eventId"]), "kickoff_utc": kickoff.isoformat(),
        "forecasted_at_utc": issued.isoformat(), "utc_date": day.isoformat(),
        "competition": league, "home_team_id": hid, "away_team_id": aid,
        "status": "abstain", "selected_market": None, "selected_probability": None,
        "candidate_count": 34, "eligible_candidate_count": 0,
        "reason": None, "model": "frozen-poisson-selector-research-replay",
        "odds_used": False,
    }
    if len(home_rows) < minimum_team_history or len(away_rows) < minimum_team_history or len(league_rows) < minimum_league_history:
        base_record["reason"] = "insufficient_prior_team_or_competition_history"
        return base_record

    try:
        lambda_home, lambda_away = poisson_goal_rates(league_rows, home_rows, away_rows)
    except ValueError:
        base_record["reason"] = "invalid_competition_goal_baseline"
        return base_record
    probabilities = market_probabilities(lambda_home, lambda_away)

    bins = defaultdict(lambda: [0, 0])
    shrink_bins = defaultdict(lambda: [0, 0])
    competition_labels = defaultdict(list)
    ordered_calibration = sorted(calibration_history, key=lambda row: parse_utc(row["kickoff_utc"]))
    for row in ordered_calibration:
        row_dt = parse_utc(row["kickoff_utc"])
        if row_dt.date() >= day or row_dt >= issued:
            continue
        key = str(row["market_key"])
        p = float(row["raw_poisson_probability"])
        if not 0 <= p <= 1:
            raise ValueError("calibration probability must be in [0,1]")
        label = int(row["observed_label"])
        if label not in (0, 1):
            raise ValueError("observed_label must be binary")
        if str(row["competition"]) == league:
            labels = competition_labels[key]
            labels.append((row_dt, label))
            if len(labels) > 1000:
                del labels[:-1000]
        bi = min(19, max(0, int(p * 20)))
        bins[(key, bi)][0] += 1
        bins[(key, bi)][1] += label
        if row.get("qualification_status") == "qualified":
            shrink_bins[(key, bi)][0] += 1
            shrink_bins[(key, bi)][1] += label

    candidates = []
    if set(probabilities) != set(MARKET_KEYS):
        raise AssertionError("market catalogue drift: expected exactly 34 candidate sides")
    for key, raw_p in probabilities.items():
        bi = min(19, max(0, int(raw_p * 20)))
        n, hits = bins[(key, bi)]
        if n < minimum_bin_history:
            continue
        prior = competition_labels[key][-1000:]
        if len(prior) < minimum_league_history:
            continue
        baseline = sum(y for _, y in prior) / len(prior)
        calibrated = hits / n
        lower = wilson_lower(hits, n)
        edge = lower - baseline
        if calibrated >= .70 and lower >= .65 and edge >= .02:
            candidates.append((lower, edge, key, calibrated, n, baseline))
    base_record.update({"lambda_home": lambda_home, "lambda_away": lambda_away,
                        "eligible_candidate_count": len(candidates)})
    if not candidates:
        base_record["reason"] = "no_candidate_passed_frozen_selector_gates"
        base_record["arm_a"] = {"status": "abstain", "selected_market": None,
                                "selected_probability": None,
                                "reason": "no_candidate_passed_frozen_selector_gates"}
        base_record["arm_b"] = {"status": "abstain", "selected_market": None,
                                "selected_probability": None,
                                "reason": "arm_a_abstained"}
        return base_record
    lower, edge, key, probability, n, baseline = max(candidates, key=lambda x: (x[0], x[1], x[2]))
    bi = min(19, max(0, int(probabilities[key] * 20)))
    prior_n, prior_hits = bins[(key, bi)]
    shrink_n, shrink_hits = shrink_bins[(key, bi)]
    shrunk = (shrink_hits + 100 * baseline) / (shrink_n + 100)
    arm_a = {"status": "selected", "selected_market": key,
             "selected_probability": probability,
             "selected_probability_source": "prior_empirical_market_bin_rate",
             "selected_bin_prior_n": n, "selected_bin_prior_hits": prior_hits,
             "selected_wilson_lower95": lower,
             "selected_competition_baseline": baseline,
             "selected_conservative_edge": edge}
    if shrunk >= .80:
        arm_b = {"status": "selected", "selected_market": key,
                 "selected_probability": shrunk,
                 "selected_probability_source": "alpha100_shrunk_prior_bin_rate",
                 "selected_bin_prior_n": shrink_n, "selected_bin_prior_hits": shrink_hits,
                 "shrinkage_alpha": 100, "minimum_probability": .80,
                 "selected_competition_baseline": baseline,
                 "reason": None}
    else:
        arm_b = {"status": "abstain", "selected_market": None,
                 "selected_probability": None,
                 "candidate_market_before_filter": key,
                 "candidate_shrunk_probability": shrunk,
                 "selected_bin_prior_n": shrink_n, "selected_bin_prior_hits": shrink_hits,
                 "shrinkage_alpha": 100, "minimum_probability": .80,
                 "reason": "original_selected_market_below_shrunk_probability_threshold"}
    base_record.update({"status": arm_a["status"], "selected_market": key,
                        "selected_probability": probability,
                        "selected_probability_source": arm_a["selected_probability_source"],
                        "selected_bin_prior_n": n, "selected_bin_prior_hits": prior_hits,
                        "selected_wilson_lower95": lower,
                        "selected_competition_baseline": baseline,
                        "selected_conservative_edge": edge, "reason": None,
                        "arm_a": arm_a, "arm_b": arm_b,
                        "arm_b_market_switching": False})
    return base_record


def validate_forecast_record(record):
    required = ("schema_version", "event_id", "kickoff_utc", "forecasted_at_utc",
                "utc_date", "competition", "home_team_id", "away_team_id",
                "status", "candidate_count", "odds_used")
    missing = [k for k in required if k not in record]
    if missing:
        raise ValueError("missing required forecast fields: " + ",".join(missing))
    if record["schema_version"] != "prospective-market-forecast-v1":
        raise ValueError("unsupported forecast schema_version")
    if record["odds_used"] is not False:
        raise ValueError("odds must not be used")
    if record["status"] not in ("selected", "abstain"):
        raise ValueError("invalid forecast status")
    kickoff, issued = parse_utc(record["kickoff_utc"]), parse_utc(record["forecasted_at_utc"])
    if issued > kickoff - timedelta(hours=6):
        raise ValueError("six-hour pre-kickoff barrier violated")
    if record["utc_date"] != kickoff.date().isoformat():
        raise ValueError("utc_date does not match kickoff_utc")
    if record["status"] == "selected" and (not record.get("selected_market") or record.get("selected_probability") is None):
        raise ValueError("selected record requires market and probability")
    if record["status"] == "abstain" and record.get("selected_market") is not None:
        raise ValueError("abstention must not carry a selected market")
    return True


def append_forecast_jsonl(path, record):
    """Append once per ESPN event ID; never overwrite or silently deduplicate."""
    import json, os
    validate_forecast_record(record)
    event_id = str(record["event_id"])
    if not event_id:
        raise ValueError("event_id cannot be blank")
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as source:
            for line in source:
                if not line.strip():
                    continue
                old = json.loads(line)
                if str(old.get("event_id")) == event_id:
                    raise ValueError("duplicate event_id: " + event_id)
    with open(path, "a", encoding="utf-8") as out:
        out.write(json.dumps(record, sort_keys=True, separators=(",", ":")) + "\n")
        out.flush()
        os.fsync(out.fileno())
    return True
