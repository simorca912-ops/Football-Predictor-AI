import json, math, sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import adaptiveBatchLearning2500 as base

ART = Path("artifacts")
SOURCE = ART / "self-learning-error-intelligence-2500-report.json"
OUT = ART / "market-error-memory-calibration-2500-report.json"
EPS = 1e-7
GLOBAL_PRIOR = 250.0
BIN_PRIOR = 120.0
MIN_GLOBAL = 150
MIN_BIN = 100
MAX_BINARY_OFFSET = 0.75
MAX_CLASS_OFFSET = 0.15
BOOT = 20000
SEED = 20261213
METRICS = ["acc1", "b1", "ll1", "accO", "bO", "llO", "accB", "bB", "llB"]


def sigmoid(x):
    x = np.clip(x, -30.0, 30.0)
    return 1.0 / (1.0 + np.exp(-x))


def logit(p):
    p = np.clip(np.asarray(p, dtype=float), EPS, 1.0 - EPS)
    return np.log(p / (1.0 - p))


def softmax(x):
    z = np.asarray(x, dtype=float)
    z = z - np.max(z, axis=-1, keepdims=True)
    e = np.exp(np.clip(z, -40.0, 40.0))
    return e / e.sum(axis=-1, keepdims=True)


def solve_binary_offset(prob, target):
    """Find intercept offset making mean calibrated probability match observed rate."""
    p = np.asarray(prob, dtype=float)
    y = np.asarray(target, dtype=float)
    if len(p) == 0:
        return 0.0
    z = logit(p)
    lo, hi = -MAX_BINARY_OFFSET, MAX_BINARY_OFFSET
    for _ in range(70):
        mid = (lo + hi) / 2.0
        if sigmoid(z + mid).mean() < y.mean():
            lo = mid
        else:
            hi = mid
    return float((lo + hi) / 2.0)


def fit_binary_memory(prob, target):
    p = np.asarray(prob, dtype=float)
    y = np.asarray(target, dtype=float)
    n = len(p)
    if n < MIN_GLOBAL:
        return {"global": 0.0, "bins": [0.0] * 5, "n": n, "binN": [0] * 5}
    raw_global = solve_binary_offset(p, y)
    global_offset = raw_global * n / (n + GLOBAL_PRIOR)
    edges = np.array([0.0, .2, .4, .6, .8, 1.0000001])
    bins, bin_n = [], []
    for j in range(5):
        mask = (p >= edges[j]) & (p < edges[j + 1])
        count = int(mask.sum())
        bin_n.append(count)
        if count < MIN_BIN:
            bins.append(global_offset)
            continue
        raw_local = solve_binary_offset(p[mask], y[mask])
        shrink = count / (count + BIN_PRIOR)
        bins.append(float(np.clip(global_offset + shrink * (raw_local - raw_global),
                                  -MAX_BINARY_OFFSET, MAX_BINARY_OFFSET)))
    return {"global": float(global_offset), "bins": bins, "n": n, "binN": bin_n}


def apply_binary_memory(prob, state):
    p = np.asarray(prob, dtype=float)
    edges = np.array([0.0, .2, .4, .6, .8, 1.0000001])
    idx = np.clip(np.digitize(p, edges[1:-1], right=False), 0, 4)
    offsets = np.asarray(state["bins"], dtype=float)[idx]
    return sigmoid(logit(p) + offsets)


def fit_1x2_memory(prob, target):
    """Regularized multinomial intercept-only recalibration, fitted on prior batches."""
    p = np.asarray(prob, dtype=float)
    y = np.asarray(target, dtype=float)
    n = len(p)
    if n < MIN_GLOBAL:
        return {"bias": [0.0, 0.0, 0.0], "n": n, "iterations": 0}
    logits = np.log(np.clip(p, EPS, 1.0))
    bias = np.zeros(3, dtype=float)
    penalty = GLOBAL_PRIOR
    iterations = 0
    for iterations in range(1, 61):
        q = softmax(logits + bias)
        grad = (q - y).sum(axis=0) + penalty * bias
        hess = np.zeros((3, 3), dtype=float)
        for row in q:
            hess += np.diag(row) - np.outer(row, row)
        hess += penalty * np.eye(3)
        step = np.linalg.solve(hess, grad)
        bias -= step
        bias -= bias.mean()
        bias = np.clip(bias, -MAX_CLASS_OFFSET, MAX_CLASS_OFFSET)
        bias -= bias.mean()
        if np.max(np.abs(step)) < 1e-9:
            break
    return {"bias": bias.tolist(), "n": n, "iterations": iterations}


def apply_1x2_memory(prob, state):
    p = np.asarray(prob, dtype=float)
    return softmax(np.log(np.clip(p, EPS, 1.0)) + np.asarray(state["bias"], dtype=float))


def fit_memory(prior_predictions, prior_truth):
    if not prior_predictions:
        return {"1X2": {"bias": [0.0, 0.0, 0.0], "n": 0},
                "Over25": {"global": 0.0, "bins": [0.0]*5, "n": 0, "binN": [0]*5},
                "BTTS": {"global": 0.0, "bins": [0.0]*5, "n": 0, "binN": [0]*5}}
    p = np.asarray(prior_predictions, dtype=float)
    y = np.asarray(prior_truth, dtype=float)
    return {
        "1X2": fit_1x2_memory(p[:, :3], y[:, :3]),
        "Over25": fit_binary_memory(p[:, 3], y[:, 3]),
        "BTTS": fit_binary_memory(p[:, 4], y[:, 4]),
    }


def apply_memory(prediction, state):
    p = np.asarray(prediction, dtype=float).copy()
    p[:3] = apply_1x2_memory(p[:3], state["1X2"])
    p[3] = float(apply_binary_memory(np.array([p[3]]), state["Over25"])[0])
    p[4] = float(apply_binary_memory(np.array([p[4]]), state["BTTS"])[0])
    if not np.isfinite(p).all() or np.any(p < 0) or np.any(p > 1):
        raise RuntimeError("Non-finite or out-of-range calibrated probability.")
    if abs(float(p[:3].sum()) - 1.0) > 1e-10:
        raise RuntimeError("1X2 probabilities no longer sum to one.")
    return p


def ece(p, y):
    p, y = np.asarray(p), np.asarray(y)
    total = 0.0
    for lo in np.linspace(0, 1, 11)[:-1]:
        hi = lo + .1
        mask = (p >= lo) & ((p < hi) if hi < 1 else (p <= hi))
        if mask.any():
            total += mask.mean() * abs(p[mask].mean() - y[mask].mean())
    return float(total)


def score(predictions, truths):
    p, y = np.asarray(predictions), np.asarray(truths)
    rows = [base.metrics(a, b) for a, b in zip(p, y)]
    result = {k: float(np.mean([r[k] for r in rows])) for k in METRICS}
    result["ECE"] = {
        "1X2": float(np.mean([ece(p[:, j], y[:, j]) for j in range(3)])),
        "Over25": ece(p[:, 3], y[:, 3]),
        "BTTS": ece(p[:, 4], y[:, 4]),
    }
    return result


def bootstrap_delta(rows, left, right):
    # left - right; negative is better for proper scoring rules.
    per_match = [base.metrics(a, b) for a, b in zip(left, [r["actual"] for r in rows])]
    per_match_r = [base.metrics(a, b) for a, b in zip(right, [r["actual"] for r in rows])]
    dates = [r["matchDate"][:10] for r in rows]
    unique = list(dict.fromkeys(dates))
    bydate = {d: [] for d in unique}
    for i, d in enumerate(dates):
        bydate[d].append(i)
    rng = np.random.default_rng(SEED)
    fixture_ix = rng.integers(0, len(rows), size=(BOOT, len(rows)))
    date_ix = rng.integers(0, len(unique), size=(BOOT, len(unique)))
    result = {}
    counts = np.asarray([len(bydate[d]) for d in unique], dtype=float)
    for key in METRICS:
        delta = np.asarray([per_match[i][key] - per_match_r[i][key] for i in range(len(rows))])
        fixture = delta[fixture_ix].mean(axis=1)
        date_sums = np.asarray([sum(delta[i] for i in bydate[d]) for d in unique])
        clustered = date_sums[date_ix].sum(axis=1) / counts[date_ix].sum(axis=1)
        result[key] = {
            "leftMinusRight": float(delta.mean()),
            "fixtureBootstrapCI95": [float(np.quantile(fixture, .025)), float(np.quantile(fixture, .975))],
            "dateClusterBootstrapCI95": [float(np.quantile(clustered, .025)), float(np.quantile(clustered, .975))],
        }
    return result



def ece_date_cluster_bootstrap(rows, left, right):
    """Paired UTC-date-cluster bootstrap for ECE; returns left-minus-right CIs."""
    dates = [r["matchDate"][:10] for r in rows]
    unique = list(dict.fromkeys(dates))
    date_index = {d: i for i, d in enumerate(unique)}
    groups = [[] for _ in unique]
    for i, d in enumerate(dates):
        groups[date_index[d]].append(i)
    rng = np.random.default_rng(SEED + 1)
    # Resample the same number of UTC dates with replacement.
    draws = rng.multinomial(len(unique), [1.0 / len(unique)] * len(unique), size=BOOT)
    date_sizes = np.asarray([len(g) for g in groups], dtype=float)
    total = draws @ date_sizes
    edges = np.linspace(0.0, 1.0, 11)

    def resampled_ece(prob, truth):
        prob, truth = np.asarray(prob), np.asarray(truth)
        per_date = np.zeros((len(unique), 10, 3), dtype=float)
        for di, indices in enumerate(groups):
            pp, yy = prob[indices], truth[indices]
            for bi in range(10):
                mask = (pp >= edges[bi]) & ((pp < edges[bi + 1]) if bi < 9 else (pp <= edges[bi + 1]))
                per_date[di, bi, 0] = mask.sum()
                per_date[di, bi, 1] = pp[mask].sum()
                per_date[di, bi, 2] = yy[mask].sum()
        aggregated = np.einsum("bd,djk->bjk", draws, per_date, optimize=True)
        n, sp, sy = aggregated[:, :, 0], aggregated[:, :, 1], aggregated[:, :, 2]
        gap = np.divide(np.abs(sp - sy), n, out=np.zeros_like(n), where=n > 0)
        return ((n / total[:, None]) * gap).sum(axis=1)

    y = np.asarray([r["actual"] for r in rows], dtype=float)
    l, r = np.asarray(left), np.asarray(right)
    outputs = {}
    for name, cols in (("1X2", (0, 1, 2)), ("Over25", (3,)), ("BTTS", (4,))):
        deltas = []
        for col in cols:
            deltas.append(resampled_ece(l[:, col], y[:, col]) -
                          resampled_ece(r[:, col], y[:, col]))
        delta = np.mean(np.vstack(deltas), axis=0)
        outputs[name] = {
            "D_minus_C": float(np.mean([ece(l[:, col], y[:, col]) - ece(r[:, col], y[:, col]) for col in cols])),
            "dateClusterBootstrapCI95": [float(np.quantile(delta, .025)), float(np.quantile(delta, .975))]
        }
    return outputs

def main():
    source = json.loads(SOURCE.read_text())
    rows = source["perMatchPredictions"]
    if len(rows) != 2500 or len({r["fixtureId"] for r in rows}) != 2500:
        raise RuntimeError("Expected exactly 2,500 unique source fixtures.")
    batch_sizes = [int(b["matches"]) for b in source["batches"]]
    if len(batch_sizes) != 25 or sum(batch_sizes) != 2500:
        raise RuntimeError("Source batch manifest is invalid.")
    predictions_d = []
    calibration_log = []
    prior_p, prior_y = [], []
    cursor = 0
    for batch_no, size in enumerate(batch_sizes, 1):
        batch = rows[cursor:cursor + size]
        state = fit_memory(prior_p, prior_y)
        # All D predictions for this batch are made before any outcomes from this batch are revealed.
        for r in batch:
            predictions_d.append(apply_memory(r["C"], state))
        calibration_log.append({
            "batch": batch_no, "matches": size, "priorSettledMatches": len(prior_p),
            "fitCounts": {k: v["n"] for k, v in state.items()},
            "fit1X2Bias": state["1X2"]["bias"],
            "fitOver25GlobalOffset": state["Over25"]["global"],
            "fitBTTSGlobalOffset": state["BTTS"]["global"],
        })
        # Reveal/update only after the entire kickoff-safe batch is predicted.
        prior_p.extend([r["C"] for r in batch])
        prior_y.extend([r["actual"] for r in batch])
        cursor += size
    if cursor != 2500 or len(predictions_d) != 2500:
        raise RuntimeError("Prediction count mismatch.")

    truths = [r["actual"] for r in rows]
    a = [r["A"] for r in rows]
    b = [r["B"] for r in rows]
    c = [r["C"] for r in rows]
    scores = {"A_original": score(a, truths), "B_previous_adaptive": score(b, truths),
              "C_goal_residual_memory": score(c, truths), "D_market_error_memory": score(predictions_d, truths)}
    ci_dc = bootstrap_delta(rows, predictions_d, c)
    ci_db = bootstrap_delta(rows, predictions_d, b)
    ece_ci = ece_date_cluster_bootstrap(rows, predictions_d, c)
    gate = {}
    for market, keys in (("1X2", ("b1", "ll1")), ("Over25", ("bO", "llO")), ("BTTS", ("bB", "llB"))):
        gate[market] = all(ci_dc[k]["dateClusterBootstrapCI95"][1] < 0 for k in keys)
    report = {
        "status": "MARKET_ERROR_MEMORY_CALIBRATION_2500_COMPLETE",
        "researchOnly": True, "productionChanged": False, "originalEngineFrozen": True,
        "cohort": source["cohort"],
        "protocol": {
            "sameExact2500FixturesForA_B_C_D": True, "sameBatchManifest": batch_sizes,
            "noSameBatchLearning": True, "D": "C plus independent market-probability error memory.",
            "1X2": "Regularized multinomial intercept calibration fitted on prior C probability vectors and prior outcomes.",
            "Over25_BTTS": "Separate shrunken logistic-intercept calibration; five fixed probability bands with minimum-bin support.",
            "fixedParametersBeforeReplay": {"globalPrior": GLOBAL_PRIOR, "binPrior": BIN_PRIOR,
              "minimumGlobalHistory": MIN_GLOBAL, "minimumBinHistory": MIN_BIN,
              "maxBinaryOffset": MAX_BINARY_OFFSET, "max1X2ClassOffset": MAX_CLASS_OFFSET},
            "noFeaturesAdded": True, "postMatchInputsUsedForPrediction": False
        },
        "overall": scores, "D_minus_C_dateClusterBootstrap": ci_dc,
        "D_minus_B_dateClusterBootstrap": ci_db, "D_minus_C_ECE_dateClusterBootstrap": ece_ci, "perMarketDateClusterGate": gate,
        "promotionDecision": "NO_PROMOTION_HISTORICAL_REPLAY_ONLY",
        "calibrationByBatch": calibration_log,
        "perMatchPredictions": [{"fixtureId": r["fixtureId"], "matchDate": r["matchDate"],
          "A": r["A"], "B": r["B"], "C": r["C"], "D": predictions_d[i].tolist(), "actual": r["actual"]}
          for i, r in enumerate(rows)],
        "limitations": ["D is an exploratory calibration layer, not a prospective result.",
          "The 2,500 historical fixtures are reused only for controlled ablation; a new sealed future cohort is required.",
          "No production model or original Poisson implementation was changed."]
    }
    OUT.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
    print("[MARKET_MEMORY_SUMMARY]", json.dumps({"overall": scores, "D_minus_C": ci_dc, "ECE_CI": ece_ci,
          "marketGate": gate, "decision": report["promotionDecision"]}))


if __name__ == "__main__":
    main()
