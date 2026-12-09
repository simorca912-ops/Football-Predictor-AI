# Tactical A/B/C comparison: first 1,000 tuning fixtures

## Status and safety

- Research-only branch: `audit/tactical-coach-abc-1000-20261209`
- Production Poisson and `main` were not changed.
- No PR, merge, feature activation, or deployment was performed.
- This is a development walk-forward result, not an independent promotion holdout.

## Frozen cohort and tactical-history coverage

The cohort is the first 1,000 fixtures from the existing chronological tuning partition, dated 2025-08-23 through 2026-10-18.

- Target fixtures: 1,000
- Feature snapshots available: 969
- Missing snapshots: 31
- Unique prior-match summaries collected: 2,053 / 2,053
- Prior-team links: 9,031
- Core tactical-stat links available: 9,008 / 9,031
- Interceptions available: 6,917 / 9,031
- Formations available in all 2,053 prior-match summaries
- Coach identity available: 0
- Retrieval failures, event-ID mismatches, date mismatches, incomplete prior matches, and recorded six-hour cutoff violations: 0

Every prior match used in the feature vectors was checked to have kicked off strictly before the target's information cutoff minus six hours. Target-match statistics were never used as predictors.

Available indicators include possession, total shots, shots on target, corners, pass completion, tackles, fouls, clearances, interceptions (partial coverage), and prior-match formations. There is no direct pressing metric, coach identity, timestamped coach statement, or expected target-match lineup. Tackles/interceptions are defensive-activity proxies, not direct measurements of high pressing.

## Models

- **A:** Original production Poisson probabilities, unchanged.
- **B:** Original Poisson baseline plus a fold-fitted tactical residual Poisson model using 12 tactical features per scoring side.
- **C:** Hybrid V1 feature set (10 competition/context features) plus the same tactical features, fitted fold by fold.

B and C retained the original baseline lambda as an offset, used training-only standardization, ridge alpha 0.0003, and conservative log-rate blend gamma 0.3. Home advantage remained in the original baseline lambdas. All markets for B/C were derived from the same normalized independent-Poisson score grid (0–10 goals).

## Walk-forward protocol

- Complete-case cohort: 969 fixtures with feature snapshots.
- Four expanding chronological folds; identical kickoff timestamps were never split.
- Training sizes: 194, 389, 582, and 776.
- Validation sizes: 195, 193, 194, and 193.
- Common out-of-fold evaluation set: 775 fixtures, identical for A, B, and C.
- The first 194 fixtures supplied initial training history and were not included in the pooled out-of-fold score.
- Paired bootstrap: 5,000 resamples of the 775 validation fixtures, seed 20261209.

## Pooled out-of-fold results

Lower is better for Brier, Log Loss, and RPS. Higher is better for accuracy and exact-score hit rates.

| Metric | A: Original Poisson | B: + Tactical | C: Hybrid V1 + Tactical |
|---|---:|---:|---:|
| 1X2 accuracy | 48.52% | **50.32%** | 49.81% |
| 1X2 Brier | 0.61629 | **0.61004** | 0.61156 |
| 1X2 Log Loss | 1.02796 | **1.01969** | 1.02186 |
| 1X2 RPS | 0.21430 | **0.21142** | 0.21198 |
| Over 2.5 accuracy | 55.48% | 55.74% | 54.97% |
| Over 2.5 Brier | **0.24879** | 0.25021 | 0.25044 |
| Over 2.5 Log Loss | **0.69178** | 0.69511 | 0.69548 |
| BTTS accuracy | **56.26%** | 55.74% | 54.58% |
| BTTS Brier | **0.24871** | 0.24985 | 0.24988 |
| BTTS Log Loss | **0.69089** | 0.69329 | 0.69338 |
| Exact Score Top 1 | **12.52% (97/775)** | 11.87% (92/775) | 11.61% (90/775) |
| Exact Score Top 5 | 44.65% (346/775) | 45.16% (350/775) | **45.29% (351/775)** |

A uses the stored production market probabilities and stored Top-5 score list. B/C use their model lambdas and the common 0–10 score grid.

## Paired bootstrap deltas versus A

Candidate minus A; negative is better for loss metrics.

| Metric | B minus A | 95% CI | C minus A | 95% CI |
|---|---:|---:|---:|---:|
| 1X2 accuracy | +1.81 pp | [+0.52, +3.23] pp | +1.29 pp | [-0.26, +2.97] pp |
| 1X2 Brier | -0.00625 | [-0.00929, -0.00321] | -0.00474 | [-0.00901, -0.00060] |
| 1X2 Log Loss | -0.00828 | [-0.01249, -0.00397] | -0.00610 | [-0.01189, -0.00025] |
| 1X2 RPS | -0.00288 | [-0.00430, -0.00150] | -0.00232 | [-0.00429, -0.00030] |
| Over 2.5 Brier | +0.00142 | [-0.00046, +0.00319] | +0.00165 | [-0.00085, +0.00408] |
| BTTS Brier | +0.00114 | [-0.00029, +0.00250] | +0.00117 | [-0.00070, +0.00300] |
| Exact Top 1 | -0.65 pp | [-1.81, +0.52] pp | -0.90 pp | [-2.32, +0.52] pp |
| Exact Top 5 | +0.52 pp | [-1.03, +2.06] pp | +0.65 pp | [-1.03, +2.45] pp |

The 1X2 improvements for B are supported by the paired intervals. The intervals for Over 2.5, BTTS, and exact-score Top 1/Top 5 cross zero. C does not show a statistically clear advantage over B; its 1X2 point estimates are slightly weaker, while its Top 5 point estimate is slightly higher.

## Decision

1. Tactical history is sufficiently available to support a research feature set for most of this cohort.
2. B is promising for 1X2 probability quality, but it weakens the point estimates for Over 2.5 and BTTS proper scores and lowers Exact Top 1.
3. C does not establish a broad improvement over B or A.
4. Do not integrate or activate B/C in the app. Keep original Poisson as production reference.
5. Do not label this as a coach-style model: coach identity is absent. Any user-facing 1–5 score must be described as a recent team tactical profile, not the manager's verified style.
6. Before promotion, freeze the candidate and evaluate it prospectively on new fixtures that were not used in earlier development. Do not reuse the previously consumed 500-match reserved slice as a pristine holdout.
