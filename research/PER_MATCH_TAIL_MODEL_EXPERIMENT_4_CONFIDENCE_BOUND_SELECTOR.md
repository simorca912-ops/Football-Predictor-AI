# Tail Model Experiment 4: Prior-Only Confidence-Bound Selector with Abstention

Date: 2026-12-23  
Status: promising development result only; not untouched confirmation or approval evidence.

## Objective

Test whether a selector that uses only earlier out-of-sample forecasts, reliability-bin empirical accuracy, and a conservative Wilson lower confidence bound can avoid the raw-max selector's high-base-rate trap. The selector may abstain when no candidate meets all frozen gates.

## Protocol

- Frozen ESPN archive: 5,000 completed fixtures, 25 competitions.
- First 1,000 eligible fixtures in chronological order: 2026-02-14 through 2026-08-30, 20 competitions.
- Same prior-only Poisson candidate probabilities and same candidate market catalogue as the raw-max experiment.
- Calibration data: earlier candidate predictions for the same exact market side, pooled across competitions, grouped into fixed 5-percentage-point raw-probability bins.
- A calibration bin is usable only after at least 100 earlier observations.
- Calibrated probability is the empirical hit rate in that prior-only market-side/bin history. Lower95 is its Wilson 95% lower confidence bound.
- Candidate gate: calibrated probability >= 70%; lower95 >= 65%; and lower95 minus the exact market-side prior competition baseline >= 2 percentage points.
- Choose the candidate with greatest lower95; ties resolve by conservative edge then lexical market key. If no candidate qualifies, abstain.
- UTC-date batches are simultaneous: no same-day results enter model history, calibration history or baseline calculations.
- 3,000 deterministic date-cluster bootstrap replicates for exploratory uncertainty intervals.
- No odds, bookmaker prices, implied odds or quota inputs.

## Results

| Metric | Result |
|---|---:|
| Fixtures evaluated | 1,000 |
| Selected picks | 245 |
| Abstentions | 755 |
| Coverage | 24.50% |
| Correct selected picks | 222 / 245 |
| Selected-pick accuracy | 90.61% |
| Wilson 95% interval | 86.31–93.66% |
| Exact selected-side baseline | 81.30% |
| Accuracy lift | +9.31 percentage points |
| Mean calibrated probability | 90.06% |
| Mean lower95 | 85.47% |
| Brier | 0.08060 |
| Brier skill vs exact-side baseline | +11.16% |
| LogLoss | 0.28653 |
| LogLoss skill vs exact-side baseline | +11.48% |

Date-cluster bootstrap:
- 40 UTC dates contained selected picks.
- Accuracy 95% interval: 86.96–94.12%.
- Lift over the exact selected-side baseline 95% interval: +5.83 to +12.67 percentage points.

This is a promising signal in the development cohort: unlike raw maximum confidence, the abstaining selector shows a sizeable lift over the exact selected-market-side baseline. It deliberately sacrifices coverage.

## Market distribution

| Selected market side | Picks | Accuracy | Exact-side baseline | Lift |
|---|---:|---:|---:|---:|
| Match Over 0.5 | 113 | 94.69% | 87.64% | +7.05 pp |
| Away Team Under 3.5 | 24 | 95.83% | 90.24% | +5.60 pp |
| Double Chance 12 | 25 | 76.00% | 66.29% | +9.71 pp |
| Home Team Under 3.5 | 22 | 100.00% | 86.65% | +13.35 pp |
| Home Team Under 2.5 | 20 | 90.00% | 67.67% | +22.33 pp |
| Other market sides | 41 | Mixed | Mixed | Mixed |

The smaller market groups are not reliable enough for market-specific approval. Only Match Over 0.5 exceeded 100 selected observations, and it is still far below the required 1,000 OOS observations per market.

## Competition stability

- 18 competitions had at least one selected pick.
- 17/18 had positive observed lift, but many groups are very small.
- Only 9 competitions had at least 10 selected picks.
- Among those 9, 8 had positive observed lift.
- The preregistered stability gate requires at least 15 evaluable competitions; this cohort does not meet that sample requirement.

Therefore the positive aggregate date-cluster interval is encouraging, but competition stability is not established and no multiplicity correction has yet been applied.

## Comparison with the raw-max and Platt prototypes

- Raw maximum: 1,000/1,000 picks, 96.00% accuracy, +1.42 pp lift, no abstention; dominated by three high-base-rate market sides.
- Prior-only Platt maximum: 1,000/1,000 picks, 95.40% accuracy, +0.70 pp lift; selected more 0-0-vulnerable Match Over 0.5 picks.
- Confidence-bound selector: 245/1,000 picks, 90.61% accuracy, +9.31 pp lift; 75.5% abstention.

The confidence-bound selector is the strongest candidate so far on conservative baseline lift, but its lower accuracy is expected because it selects a broader mix of lower-base-rate markets. Coverage and accuracy must always be reported together.

## Decision

Carry this selector forward as a frozen research candidate, not as an approved production feature. Do not tune its bins or thresholds on the next confirmation cohort. The next cohort must be later in time and untouched, with at least 1,000 selected picks, at least 1,000 OOS observations per market before market approval consideration, date-cluster intervals, Holm correction, and the competition-stability requirement.

No market is approved. PR #155 remains Draft and unmerged. No production Poisson, app UI, slips, database or activation settings changed.
