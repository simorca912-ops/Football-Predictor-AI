# Reused Evidence: Corners and Yellow Cards

This note re-analyses the existing PR #135 ESPN model-evaluation artifact. It is not a new model run and must not be counted as an independent confirmation sample.

## Existing chronological holdout

- Source: ESPN public soccer API only.
- Competitions: 114 coverage-qualified leagues.
- Collected fixtures: 6,611.
- Training fixtures: 4,481.
- Chronological held-out fixtures: 1,934.
- All four models were evaluated on the same held-out fixtures per metric.
- Models: league Poisson, Negative Binomial, recency-weighted recent form, and league-average baseline.
- Referee ID was present in 0 held-out card fixtures, so referee adjustment did not contribute to this test.

## Why raw accuracy is not enough

For each Over/Under line, the majority-class baseline is the percentage of whichever outcome (Over or Under) occurred more often. Several apparently high-accuracy lines are almost entirely explained by this base rate.

### Corners

| Line | Actual Over rate | Majority baseline | Recent-form accuracy | Lift vs baseline | Recent-form Brier |
|---:|---:|---:|---:|---:|---:|
| 7.5 | 69.8% | 69.8% | 68.7% | -1.1 pp | 0.2317 |
| 8.5 | 58.8% | 58.8% | 60.1% | +1.3 pp | 0.2609 |
| 9.5 | 48.1% | 51.9% | 55.2% | +3.3 pp | 0.2628 |
| 10.5 | 37.4% | 62.6% | 61.1% | -1.5 pp | 0.2432 |
| 11.5 | 29.0% | 71.0% | 70.7% | -0.3 pp | 0.2125 |
| 12.5 | 20.7% | 79.3% | 79.3% | 0.0 pp | 0.1683 |

### Yellow cards

| Line | Actual Over rate | Majority baseline | Recent-form accuracy | Lift vs baseline | Recent-form Brier |
|---:|---:|---:|---:|---:|---:|
| 1.5 | 85.2% | 85.2% | 85.4% | +0.2 pp | 0.1161 |
| 2.5 | 68.5% | 68.5% | 72.1% | +3.6 pp | 0.1944 |
| 3.5 | 49.6% | 50.4% | 61.7% | +11.3 pp | 0.2293 |
| 4.5 | 32.4% | 67.6% | 67.7% | +0.1 pp | 0.2068 |
| 5.5 | 19.3% | 80.7% | 80.6% | -0.1 pp | 0.1506 |
| 6.5 | 9.8% | 90.2% | 90.2% | 0.0 pp | 0.0871 |

## Research interpretation

- Yellow Cards Over 3.5 is the strongest prior candidate in this artifact: 61.7% accuracy against a 50.4% majority baseline on 1,934 held-out fixtures.
- Corners Over 9.5 has a smaller lift: 55.2% against 51.9%.
- Do not interpret 79-90% accuracy on the high Under lines as a strong model edge; those values are close to the majority-class baseline.
- The model ranking differences are small. Recent-form has the best mean Brier in this prior report, but that does not establish statistical significance or cross-league stability.
- The prior artifact does not provide the per-league confirmation analysis required by the new discovery project.

## Decision

Carry Yellow Cards Over 3.5 and Corners Over 9.5 forward as candidates for independent confirmation, not as approved markets. Do not spend compute repeating the same 1,934-match split. The new market-discovery run must use a fresh temporal cohort or a predeclared untouched confirmation window.
