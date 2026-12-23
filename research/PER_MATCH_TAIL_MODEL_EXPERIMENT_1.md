# Tail Model Experiment 1: Poisson vs Prior-Only Negative Binomial

Date: 2026-12-23  
Status: exploratory development only; not confirmation or approval evidence.

## Question

The forensic review found 31 failed team Under 3.5 picks caused by a team scoring at least four goals, plus 9 failed Match Over 0.5 picks caused by 0-0. This experiment tests whether a negative-binomial team-goal distribution, which allows variance greater than the mean, better represents scoring tails than the current exploratory independent Poisson distribution.

## Frozen protocol

- Same frozen ESPN archive: 5,000 completed matches, 25 competitions.
- Same first 1,000 eligible fixtures in chronological order: 2026-02-14 through 2026-08-30, 20 competitions.
- Same prior-only team lambdas as the raw-max Poisson experiment.
- Same candidate market catalogue and raw-maximum selection rule.
- Same exact selected-side prior-only baseline.
- Strict earlier-UTC-date history only. Same-day fixtures cannot update each other's features or baselines.
- Negative-binomial dispersion is estimated from prior competition home-goal and away-goal mean/variance separately; size parameter is clipped to [1.5, 100]. No future or target-fixture result enters this estimate.
- No odds, lineups, injuries, tactical or live-match inputs.
- Production Poisson remains untouched.

## Results

| Metric | Poisson | Negative Binomial |
|---|---:|---:|
| Correct | 960 / 1,000 | 962 / 1,000 |
| Accuracy | 96.00% | 96.20% |
| Wilson 95% interval | 94.60–97.05% | 94.83–97.22% |
| Exact selected-side baseline | 94.58% | 94.69% |
| Lift over exact-side baseline | +1.42 pp | +1.51 pp |
| Mean stated probability | 97.43% | 96.87% |
| Brier | 0.038863 | 0.036911 |
| Brier skill vs selected-side baseline | +3.31% | +3.59% |
| LogLoss | 0.183211 | 0.173453 |
| LogLoss skill vs selected-side baseline | +26.48% | +28.45% |
| Failed picks | 40 | 38 |

The negative-binomial model reduced mean stated confidence from 97.43% to 96.87%, bringing it closer to realized accuracy, although calibration is still not fully solved.

## Paired comparison

The two models changed the selected market on 64 of the same 1,000 fixtures.

- 5 Poisson misses became correct under negative binomial.
- 3 Poisson-correct picks became misses under negative binomial.
- Net change: +2 correct picks.
- Exact two-sided McNemar p-value: 0.7266.

This is not statistically persuasive evidence that the negative-binomial selector is more accurate. The Brier and LogLoss improvements are small and remain exploratory.

## Error pattern after the change

| Selected market | Poisson misses | Negative-binomial misses |
|---|---:|---:|
| Away team Under 3.5 | 25 | 22 |
| Home team Under 3.5 | 6 | 7 |
| Match Over 0.5 | 9 | 9 |
| **Total** | **40** | **38** |

The model reduced away-team four-plus tail misses by three, but did not reduce the nine 0-0 failures. Home Under 3.5 gained one miss. This supports a narrow hypothesis: competition-level over-dispersion may help the away-team upper tail, but it does not solve the low-score/zero-goal issue.

## Calibration by stated probability band

| Probability band | Poisson accuracy (n) | NB accuracy (n) |
|---|---:|---:|
| 90–95% | 92.86% (28) | 96.06% (127) |
| 95–97% | 96.84% (348) | 96.15% (390) |
| 97–99% | 96.19% (499) | 97.01% (401) |
| 99–100% | 93.60% (125) | 92.68% (82) |

Both models remain notably overconfident in the 99%+ band. The NB model still reports roughly 99.35% mean probability there while actual accuracy is only 92.68%. A raw confidence threshold cannot be treated as a reliable safety gate.

## Interpretation

1. Negative-binomial dispersion is a plausible research improvement for the four-plus team-score tail.
2. The observed improvement is small: two additional correct picks in 1,000, with no significant paired accuracy difference.
3. The 0-0 errors did not improve. A separate low-score dependence/calibration study is still needed.
4. The selector still concentrates on only three market sides. It has not discovered a diverse, robust set of best markets.
5. The very-high-confidence band remains badly overconfident.

## Next experiment

- Keep Poisson as the frozen comparator and negative binomial as a separate shadow candidate.
- Study the 0-0 tail with a separately specified low-score dependence model, estimating any dependence parameter from prior-only data rather than selecting it after seeing these 1,000 outcomes.
- Add date-cluster uncertainty and paired probability-score comparisons before drawing conclusions.
- Freeze the candidate model and selector before a later untouched chronological confirmation cohort.
- Do not approve a market or model based on this development slice.

## Decision

No model or market is approved. The negative-binomial candidate is worth carrying into the next shadow experiment, but it has not demonstrated a reliable accuracy advantage. PR #155 remains Draft and unmerged. No production Poisson, app UI, slips, database or activation settings were changed.
