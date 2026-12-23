# Expanded ESPN Archive: Prior-Only Selector Development Run

Date: 2026-12-23  
Status: DEVELOPMENT EXPLORATION ONLY / NOT CONFIRMATION / NO MARKET APPROVED

## Data snapshot

- Additional ESPN score archive: 40,938 completed fixtures, 25 competitions, 2021-01-01 through 2025-11-23 (exclusive cutoff 2025-11-24).
- Existing frozen ESPN archive: 5,000 completed fixtures, 2025-11-24 through 2026-12-22.
- Combined: 45,938 fixtures; 45,938 unique ESPN event IDs; zero event-ID overlap.
- Walk-forward eligible fixtures under the frozen rule (at least 3 prior matches for each team and 20 prior competition matches): 43,960.
- Eligible date range: 2021-01-15 through 2026-12-22.
- 25 competitions represented; same-UTC-date outcomes are withheld until every fixture in that date batch is forecast. This is stricter than a six-hour barrier.
- New archive artifact: workflow run 51453839674, artifact 17714642569, SHA-256 35766d7a35c191798d4686d0c5bb1ea8ce7de9f2b4151bc6bc8b36ddf62c4e96.
- Existing archive artifact: workflow run 51427045643, artifact 17702057143, SHA-256 f47550edf97cbcfa0653cfa4452d092b0add795181fa9363a93312f346d21ca5.
- Frozen selector source snapshot: commit e265919ee94445f8bbae1e85371bbb8afc2f57d6.

## Frozen method retained

No thresholds or model rules were changed:
- Prior-only Poisson goal model and same 27 exact market sides.
- 5-percentage-point reliability bins, minimum 100 prior observations per exact market-side/bin.
- Select only when calibrated probability >= 0.70, Wilson lower 95% bound >= 0.65, and lower bound exceeds the exact market-side prior baseline by >= 0.02.
- Select the highest lower bound; otherwise abstain.
- Prior-only rolling competition baseline, last 1,000 competition fixtures.
- No odds, implied odds, bookmaker prices or quota in inputs or calculations.
- No production Poisson, UI, slips, database or activation path changes.

The implementation was parity-checked against the retained original 1,000-fixture confidence-bound artifact: selected count, accuracy, baseline, lift, Brier and LogLoss all matched exactly.

## Expanded development results

| Measure | Result |
|---|---:|
| Eligible fixtures | 43,960 |
| Selected picks | 39,758 |
| Abstentions | 4,202 |
| Coverage | 90.44% |
| Accuracy | 88.41% |
| Wilson 95% interval | 88.09%–88.72% |
| Exact selected-side prior baseline | 84.17% |
| Accuracy lift | +4.25 pp |
| Mean calibrated probability | 89.25% |
| Mean Wilson lower bound | 88.14% |
| Brier | 0.09510 |
| Brier skill vs exact-side baseline | +2.34% |
| LogLoss | 0.32320 |
| LogLoss skill vs exact-side baseline | +3.15% |

Date-cluster bootstrap, 3,000 replicates over 1,796 dates with selected picks:
- Accuracy 95% interval: 88.08%–88.74%.
- Lift 95% interval: +3.95 to +4.53 percentage points.

All 25 competitions had positive descriptive lift; all 25 had at least 10 picks. This is descriptive stability only, not Holm-adjusted inference.

## Selected picks by exact market side

| Market side | Picks | Accuracy | Prior baseline | Lift |
|---|---:|---:|---:|---:|
| Away Over 0.5 team goals | 1,987 | 76.80% | 68.98% | +7.82 pp |
| Away Under 1.5 team goals | 305 | 67.54% | 68.82% | -1.27 pp |
| Away Under 2.5 team goals | 5,475 | 92.11% | 87.17% | +4.94 pp |
| Away Under 3.5 team goals | 6,572 | 97.23% | 94.22% | +3.01 pp |
| 12 (either team wins) | 1,046 | 71.51% | 67.78% | +3.73 pp |
| 1X (home win or draw) | 2,471 | 77.09% | 70.69% | +6.40 pp |
| X2 (draw or away win) | 163 | 71.78% | 58.88% | +12.90 pp |
| Home Over 0.5 team goals | 4,694 | 81.91% | 76.36% | +5.55 pp |
| Home Under 1.5 team goals | 213 | 69.95% | 62.43% | +7.53 pp |
| Home Under 2.5 team goals | 3,170 | 86.78% | 82.36% | +4.42 pp |
| Home Under 3.5 team goals | 8,062 | 95.84% | 91.49% | +4.35 pp |
| Match Over 0.5 total goals | 3,515 | 90.50% | 89.22% | +1.28 pp |
| Match Over 1.5 total goals | 1,523 | 72.75% | 70.95% | +1.80 pp |
| Match Under 3.5 total goals | 175 | 68.57% | 69.15% | -0.58 pp |
| Match Under 4.5 total goals | 387 | 86.56% | 83.80% | +2.76 pp |

Ten selected market sides reached 1,000 picks in this development walk-forward run. Five did not. These counts do NOT satisfy the preregistered requirement of 1,000 untouched confirmation picks per market.

## Corners coverage audit

Across 125 league-year samples (2,480 matches):
- Any full-time corner fields: 1,841 / 2,480 (74.23%).
- Explicit home/away corner split: 1,841 / 2,480 (74.23%).
- Explicit first-half corner fields: 0 / 2,480 (0%).

The corner sample is a schema-coverage diagnostic, not a complete match-level corner outcome archive. Do not yet add corner markets to selector testing. First-half corner markets are unsupported by this ESPN sample and must remain excluded. Missing corner fields remain null, never zero.

## Limitations and decision

1. This is an expanded prior-only development walk-forward, not the preregistered untouched confirmation.
2. The run's full per-fixture prediction ledger and exact eligibility manifest have not yet been committed as retained machine-readable artifacts; reproducible workflow packaging is still required.
3. No date-clustered paired market-family inference or Holm correction has been run.
4. The 1,000-pick per-market confirmation gate is unmet for every market because no untouched holdout has been run, even where development counts exceed 1,000.
5. Full-time corners are not yet testable from the current score-only archive plus small schema sample. First-half corners are not supported.
6. The confidence-bound selector's high overall coverage on the expanded archive must not be interpreted as proof of market reliability or as permission to activate it.

Decision: keep PR Draft, keep the original production Poisson unchanged, do not merge or activate any research selector or market. The next research step is to package the expanded run reproducibly, retain every eligible fixture's prior-only forecasts and selected/abstained result, then freeze a temporal holdout before running confirmation once.
