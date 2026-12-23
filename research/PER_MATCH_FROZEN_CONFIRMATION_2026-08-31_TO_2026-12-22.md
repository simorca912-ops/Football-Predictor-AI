# Frozen Per-Match Selector Confirmation: 2026-08-31 to 2026-12-22

Date: 2026-12-23
Status: Research-only chronological confirmation analysis. Not an approval or production result.

## Cohort construction
- Frozen source: the 5,000-match ESPN historical archive used by the preceding development experiment; FT scores only, no odds or bookmaker fields.
- Eligible fixtures: 3,970 after requiring at least 3 earlier matches for each team and 20 earlier competition matches.
- Development cohort: 1,020 fixtures, 2026-02-14 through 2026-08-30. The cutoff includes the entire UTC date, preventing same-day splitting.
- Untouched chronological confirmation: 2,950 fixtures, 2026-08-31 through 2026-12-22.
- Same-UTC-date batches are predicted before any outcomes from that date enter rolling histories.
- The exact-market-side calibration map is fitted only on development candidate forecasts. It is frozen for confirmation; no confirmation outcome updates it.
- Fixed calibration: 5 percentage-point raw-probability bins, minimum 100 development observations per exact market-side/bin, empirical hit rate and Wilson 95% lower bound.
- Frozen gates: calibrated p >= 0.70, lower95 >= 0.65, lower95 minus exact-side prior-only competition baseline >= 0.02. Highest lower95 wins; abstain otherwise.
- No odds, implied odds or quota inputs.

## Aggregate confirmation result
| Metric | Result |
|---|---:|
| Confirmation fixtures | 2,950 |
| Selected | 1,451 |
| Abstentions | 1,499 |
| Coverage | 49.19% |
| Correct | 1,228 / 1,451 |
| Accuracy | 84.63% |
| Wilson 95% accuracy interval | 82.68% to 86.40% |
| Exact selected-side prior baseline | 75.96% |
| Lift | +8.67 percentage points |
| Date-cluster bootstrap lift 95% interval | +6.74 to +10.73 pp |
| Brier | 0.12185 |
| Brier skill vs exact-side baseline | +6.63% |
| LogLoss | 0.39415 |
| LogLoss skill vs exact-side baseline | +6.79% |
| ECE, 10 equal-width bins | 0.02842 |

The 5,000-replicate date-cluster bootstrap covered 97 UTC dates with selected picks.

## Selected-market breakdown
| Market side | Picks | Accuracy | Exact-side baseline | Lift (pp) |
|---|---:|---:|---:|---:|
| Away Over 0.5 | 168 | 77.98% | 67.75% | +10.22 |
| Home Under 2.5 | 78 | 79.49% | 71.20% | +8.29 |
| Match Over 0.5 | 193 | 95.34% | 89.95% | +5.39 |
| Match Over 1.5 | 101 | 83.17% | 71.55% | +11.62 |
| Away Under 3.5 | 92 | 98.91% | 90.28% | +8.63 |
| Double Chance 12 | 351 | 72.36% | 69.15% | +3.22 |
| Double Chance 1X | 140 | 80.00% | 66.29% | +13.71 |
| Home Under 3.5 | 178 | 94.38% | 86.83% | +7.55 |
| Match Under 4.5 | 21 | 95.24% | 74.38% | +20.85 |
| Home Over 0.5 | 99 | 95.96% | 75.49% | +20.47 |
| Away Under 2.5 | 30 | 90.00% | 78.42% | +11.58 |

## Multiple-testing and competition stability
- 25 competitions had selected picks; all had at least 10.
- 23/25 competitions had positive observed lift.
- Exploratory one-sided date-cluster bootstrap tests with Holm step-down correction across the 11 selected market sides: 10/11 had adjusted p < 0.05; Double Chance 12 did not (adjusted p = 0.0862).
- The smallest adjusted p-values are limited by 5,000 bootstrap replicates; treat these as exploratory evidence, not precision claims.

## Important limitations and decision
1. No individual market side has 1,000 confirmation picks. The largest count is 351 (Double Chance 12), so **no market can be approved** under the preregistered >=1,000-per-market gate.
2. The selector has 1,451 confirmation picks, exceeding the selector-level 1,000-pick count gate, but this alone is insufficient: source breadth, market-level sample requirements, calibration stability and independent replication remain.
3. The archive has 25 competitions, but only one frozen historical source/archive. The 23/25 positive-lift result is not proof of transportability to new seasons or data providers.
4. ECE is 2.84 percentage points overall. The 70-80% band is overconfident (77.83% mean probability vs 73.61% observed), so calibration still needs scrutiny.
5. Corners and cards remain excluded because this archive does not contain verified complete event-stat outcomes. Period markets remain excluded until period semantics are verified.
6. This is a local reproducibility run over the frozen archive; the new confirmation analysis has not yet been executed by GitHub Actions on this commit.

## Decision
Promising selector-level confirmation signal, but **not approval evidence for any individual market**. Keep PR Draft, do not merge, do not change production Poisson, and do not activate anything. Next step is a second independent source/season archive and additional confirmation volume, with the selector and thresholds still frozen.
