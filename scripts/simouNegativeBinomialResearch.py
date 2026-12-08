#!/usr/bin/env python3
"""Tuning-only Negative Binomial challenger for the frozen 2,500-match cohort.

Uses only the 1,499-match tuning partition. Three expanding, chronological
validation folds are scored with a shared NB dispersion parameter fitted by
MLE on each fold's earlier training prefix. Selection and reserved evaluation
files are never opened.
"""
import json
import math
import random
from pathlib import Path

INPUT = Path("artifacts/historical-2500-tuning.json")
OUTPUT = Path("artifacts/simou-negative-binomial-tuning-report.json")
EXPECTED_TUNING = 1499
GRID_MAX_GOALS = 24
BOOTSTRAP_REPLICATES = 2000
SEED = 20261208
METRIC_KEYS = [
    "top1", "top5", "mrr", "llExact", "brierExact",
    "brier1x2", "ll1x2", "brierO", "llO", "brierB", "llB",
]


def abort(message):
    raise RuntimeError("[SIMOU_NEGATIVE_BINOMIAL_ABORT] " + message)


def fit_dispersion(training_rows):
    """Fit one common NB size k from past home/away goals and baseline lambdas."""
    observations = []
    means = []
    for row in training_rows:
        for side in ("home", "away"):
            goal = row["actual"][side + "Goals"]
            mean = row["baselinePoisson"]["lambda" + side.capitalize()]
            if not isinstance(goal, int) or goal < 0 or not isinstance(mean, (int, float)) or not math.isfinite(mean) or mean <= 0:
                abort("invalid historical score or baseline lambda in " + row["fixtureId"])
            observations.append(goal)
            means.append(float(mean))

    if len(observations) < 100:
        abort("insufficient training observations to estimate dispersion")

    def nll(log_k):
        k = math.exp(log_k)
        total = 0.0
        for y, mu in zip(observations, means):
            total -= (
                math.lgamma(y + k) - math.lgamma(k) - math.lgamma(y + 1)
                + k * math.log(k / (k + mu))
                + y * math.log(mu / (k + mu))
            )
        return total

    # Deterministic golden-section minimization on k in [0.1, 500].
    left, right = math.log(0.1), math.log(500.0)
    ratio = (math.sqrt(5.0) - 1.0) / 2.0
    x1 = right - ratio * (right - left)
    x2 = left + ratio * (right - left)
    f1, f2 = nll(x1), nll(x2)
    for _ in range(120):
        if f1 <= f2:
            right, x2, f2 = x2, x1, f1
            x1 = right - ratio * (right - left)
            f1 = nll(x1)
        else:
            left, x1, f1 = x1, x2, f2
            x2 = left + ratio * (right - left)
            f2 = nll(x2)
    return math.exp((left + right) / 2.0)


def pmf(mean, dispersion):
    values = [math.exp(-mean)]
    for goals in range(1, GRID_MAX_GOALS + 1):
        if dispersion is None:
            values.append(values[-1] * mean / goals)
        else:
            values.append(values[-1] * (goals - 1 + dispersion) / goals * mean / (dispersion + mean))
            # Convert the recurrence's NB zero mass to the exact parameterized value.
    if dispersion is not None:
        values[0] = math.exp(dispersion * math.log(dispersion / (dispersion + mean)))
        for goals in range(1, GRID_MAX_GOALS + 1):
            values[goals] = values[goals - 1] * (goals - 1 + dispersion) / goals * mean / (dispersion + mean)
    mass = sum(values)
    if not math.isfinite(mass) or mass <= 0:
        abort("invalid scoreline probability mass")
    return [value / mass for value in values]


def score_row(row, dispersion):
    baseline = row["baselinePoisson"]
    home_lambda = float(baseline["lambdaHome"])
    away_lambda = float(baseline["lambdaAway"])
    actual_home = int(row["actual"]["homeGoals"])
    actual_away = int(row["actual"]["awayGoals"])
    if not (0 < home_lambda <= 10 and 0 < away_lambda <= 10):
        abort("baseline lambda outside validated range for " + row["fixtureId"])
    if actual_home > GRID_MAX_GOALS or actual_away > GRID_MAX_GOALS:
        abort("actual score outside score grid for " + row["fixtureId"])

    home = pmf(home_lambda, dispersion)
    away = pmf(away_lambda, dispersion)
    matrix = [[ph * pa for pa in away] for ph in home]
    mass = sum(sum(line) for line in matrix)
    matrix = [[value / mass for value in line] for line in matrix]

    ranked = sorted(
        ((matrix[h][a], h, a) for h in range(len(home)) for a in range(len(away))),
        key=lambda item: (-item[0], -item[1], -item[2]),
    )
    rank = next((i + 1 for i, (_, h, a) in enumerate(ranked)
                 if h == actual_home and a == actual_away), len(ranked) + 1)
    p_exact = max(1e-15, matrix[actual_home][actual_away])
    brier_exact = sum(value * value for line in matrix for value in line) - 2 * p_exact + 1.0

    p_home = sum(matrix[h][a] for h in range(len(home)) for a in range(len(away)) if h > a)
    p_draw = sum(matrix[h][a] for h in range(len(home)) for a in range(len(away)) if h == a)
    p_away = max(0.0, 1.0 - p_home - p_draw)
    p_over = sum(matrix[h][a] for h in range(len(home)) for a in range(len(away)) if h + a >= 3)
    p_btts = sum(matrix[h][a] for h in range(1, len(home)) for a in range(1, len(away)))

    outcome_index = 0 if actual_home > actual_away else 1 if actual_home == actual_away else 2
    p_1x2 = [p_home, p_draw, p_away]
    y_1x2 = [float(i == outcome_index) for i in range(3)]
    actual_over = float(actual_home + actual_away >= 3)
    actual_btts = float(actual_home > 0 and actual_away > 0)

    return {
        "top1": float(rank == 1),
        "top5": float(rank <= 5),
        "mrr": 1.0 / rank if rank <= 5 else 0.0,
        "rank": rank,
        "llExact": -math.log(p_exact),
        "brierExact": brier_exact,
        "brier1x2": sum((p - y) ** 2 for p, y in zip(p_1x2, y_1x2)),
        "ll1x2": -math.log(max(1e-15, p_1x2[outcome_index])),
        "brierO": (p_over - actual_over) ** 2,
        "llO": -math.log(max(1e-15, p_over if actual_over else 1.0 - p_over)),
        "brierB": (p_btts - actual_btts) ** 2,
        "llB": -math.log(max(1e-15, p_btts if actual_btts else 1.0 - p_btts)),
        "accO": float((p_over >= 0.5) == bool(actual_over)),
        "accB": float((p_btts >= 0.5) == bool(actual_btts)),
        "acc1x2": float(p_1x2.index(max(p_1x2)) == outcome_index),
    }


def summarize(predictions):
    count = len(predictions)
    if count == 0:
        abort("empty validation fold")
    summary = {key: round(sum(row[key] for row in predictions) / count, 6)
               for key in METRIC_KEYS + ["accO", "accB", "acc1x2"]}
    summary["rankCounts"] = [
        sum(row["rank"] == rank for row in predictions) for rank in range(1, 6)
    ] + [sum(row["rank"] > 5 for row in predictions)]
    summary["n"] = count
    return summary


def boundary(rows, index):
    while index < len(rows) and rows[index]["matchDate"] == rows[index - 1]["matchDate"]:
        index += 1
    return index


def percentile(values, probability):
    ordered = sorted(values)
    position = (len(ordered) - 1) * probability
    low = int(math.floor(position))
    high = int(math.ceil(position))
    if low == high:
        return ordered[low]
    return ordered[low] * (high - position) + ordered[high] * (position - low)


def main():
    data = json.loads(INPUT.read_text())
    rows = sorted(data.get("matches", []), key=lambda row: (row["matchDate"], row["fixtureId"]))
    ids = [row["fixtureId"] for row in rows]
    if len(rows) != EXPECTED_TUNING or len(set(ids)) != EXPECTED_TUNING:
        abort("tuning cohort count or uniqueness mismatch")
    if data.get("role") not in ("tuning", "TUNING") and data.get("metadata", {}).get("role") not in ("tuning", "TUNING"):
        # Older frozen artifact uses role at root; tolerate exact role metadata only.
        if data.get("role") != "tuning":
            abort("input is not explicitly marked as the tuning partition")
    for row in rows:
        if row.get("predictedAt") and row["predictedAt"] >= row["matchDate"]:
            abort("prediction timestamp is not before kickoff: " + row["fixtureId"])

    fold_starts = [boundary(rows, value) for value in (900, 1100, 1300)]
    if not (fold_starts[0] < fold_starts[1] < fold_starts[2] < len(rows)):
        abort("invalid chronological fold boundaries")

    folds = []
    all_poisson, all_nb, paired = [], [], []
    for fold_index, start in enumerate(fold_starts):
        end = fold_starts[fold_index + 1] if fold_index + 1 < len(fold_starts) else len(rows)
        training, validation = rows[:start], rows[start:end]
        if not training or not validation or training[-1]["matchDate"] >= validation[0]["matchDate"]:
            abort("chronology or same-kickoff separation failed")
        k = fit_dispersion(training)
        poisson_predictions = [score_row(row, None) for row in validation]
        nb_predictions = [score_row(row, k) for row in validation]
        folds.append({
            "fold": fold_index + 1,
            "trainingMatches": len(training),
            "validationMatches": len(validation),
            "trainingThrough": training[-1]["matchDate"],
            "validationFrom": validation[0]["matchDate"],
            "validationThrough": validation[-1]["matchDate"],
            "dispersionK": round(k, 6),
            "poisson": summarize(poisson_predictions),
            "negativeBinomial": summarize(nb_predictions),
        })
        all_poisson.extend(poisson_predictions)
        all_nb.extend(nb_predictions)
        paired.extend(zip(poisson_predictions, nb_predictions))

    rng = random.Random(SEED)
    bootstrap = {key: [] for key in METRIC_KEYS}
    count = len(paired)
    for _ in range(BOOTSTRAP_REPLICATES):
        sample = [paired[rng.randrange(count)] for _ in range(count)]
        for key in METRIC_KEYS:
            bootstrap[key].append(sum(nb[key] - poisson[key] for poisson, nb in sample) / count)
    confidence = {
        key: [round(percentile(values, 0.025), 6), round(percentile(values, 0.975), 6)]
        for key, values in bootstrap.items()
    }

    report = {
        "status": "SIMOU_NEGATIVE_BINOMIAL_TUNING_ONLY_COMPLETE",
        "researchOnly": True,
        "productionChanged": False,
        "selectionRead": False,
        "reservedEvaluationRead": False,
        "cohort": {
            "tuningMatches": len(rows),
            "validationMatches": count,
            "sameKickoffNeverSplit": True,
            "chronologicalWalkForward": True,
        },
        "method": {
            "challenger": "Independent Negative Binomial home/away goals with one shared dispersion k",
            "lambdaHandling": "Original Poisson baseline lambdas unchanged",
            "dispersionFit": "Maximum likelihood on each outer training prefix only",
            "validationFolds": "Expanding prefixes at 900, 1100, 1300; same kickoff timestamps remain in one partition",
            "scoreGrid": "0..24 goals per team, normalized probability mass",
            "bootstrap": {"replicates": BOOTSTRAP_REPLICATES, "seed": SEED, "unit": "paired fixture"},
        },
        "folds": folds,
        "aggregatePoisson": summarize(all_poisson),
        "aggregateNegativeBinomial": summarize(all_nb),
        "pairedDeltaNegativeBinomialMinusPoisson95CI": confidence,
        "decision": "INCONCLUSIVE_NO_PROMOTION" if (
            confidence["top1"][0] <= 0 <= confidence["top1"][1]
            and confidence["top5"][0] <= 0 <= confidence["top5"][1]
            and confidence["llExact"][0] <= 0 <= confidence["llExact"][1]
        ) else "REQUIRES_REVIEW",
    }
    OUTPUT.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print("[SIMOU_NEGATIVE_BINOMIAL_TUNING_COMPLETE] " + json.dumps({
        "validationMatches": count,
        "top1Poisson": report["aggregatePoisson"]["top1"],
        "top1NegativeBinomial": report["aggregateNegativeBinomial"]["top1"],
        "top5Poisson": report["aggregatePoisson"]["top5"],
        "top5NegativeBinomial": report["aggregateNegativeBinomial"]["top5"],
        "exactLogLossPoisson": report["aggregatePoisson"]["llExact"],
        "exactLogLossNegativeBinomial": report["aggregateNegativeBinomial"]["llExact"],
        "decision": report["decision"],
    }))


if __name__ == "__main__":
    main()
