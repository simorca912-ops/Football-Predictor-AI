# Market Discovery Walk-Forward Results

Run: 51430217632
Artifact: market-discovery-walk-forward-results
Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51430217632
Generated: 2026-12-23T20:25:44Z

## Dataset and split

- 5,000 completed ESPN fixtures across 25 competitions.
- 5,000/5,000 have complete full-time scores.
- 4,984/5,000 have valid exactly-two-period score components that sum to the official full-time score.
- 0 summary failures.
- Production Poisson predictions generated for 3,977 fixtures; 0 engine failures.
- Chronological UTC-date cohorts: 60% training, 10% development, 30% untouched confirmation.
- After the minimum-three-prior-matches rule, 2,937 training rows, 465 development rows and 1,598 confirmation rows remained.
- Market confirmation samples: 1,524 for full-time markets and 1,522 for ordered period markets.
- Features use a six-hour pre-kickoff barrier. Same-UTC-date fixtures are batched and cannot update one another.
- No odds, implied odds or bookmaker prices are used.

## Engines compared

1. `production_poisson`: existing production source functions imported read-only from `src/shared/poisson.ts` and `src/shared/bestBet.ts`.
2. `poisson`: independent rolling-rate research challenger.
3. `negative_binomial`: research challenger.
4. `logistic`: Logistic Regression.
5. `hist_gradient_boosting`: Histogram Gradient Boosting.

The production engine run uses goals-only historical inputs because this dataset does not include historical xG, congestion, red-card or player-absence data. Neutral adjustment multipliers are used. This is not a claim that all live production inputs were reconstructed.

## Development-selected candidates and untouched confirmation

All figures below are from the 1,524-match confirmation cohort, except period markets which have 1,522. Baselines are learned from the training cohort.

| Engine | Market | Accuracy | Majority baseline | Brier | Brier skill | LogLoss | ECE | Positive competitions | Holm p | Gate |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Production Poisson | Full-time Home Win (legacy control) | 61.15% | 54.33% | .23153 | +6.752% | .65487 | .05454 | 22/25 | .000001 | Pass |
| Research Poisson | Full-time Home Win | 57.15% | 54.33% | .23722 | +4.461% | .66630 | .07297 | 15/25 | .002215 | Pass |
| Negative Binomial | Full-time Home Win | 57.22% | 54.33% | .23700 | +4.550% | .66590 | .06497 | 16/25 | .001746 | Pass |
| Hist Gradient Boosting | Full-time Home Win | 59.12% | 54.33% | .24214 | +2.479% | .68045 | .07274 | 20/25 | .000520 | Pass |
| Research Poisson | Home Team Over 1.5 | 56.43% | 50.72% | .24288 | +2.859% | .67871 | .03502 | 15/25 | .000136 | Pass |
| Negative Binomial | Home Team Over 1.5 | 56.30% | 50.72% | .24323 | +2.720% | .67943 | .03962 | 14/25 | .000114 | Fails stability |

The predeclared gate requires >=1,000 confirmation fixtures, accuracy above the training-majority baseline, positive Brier skill, one-sided paired McNemar with Holm p<0.05 across the development-selected candidates, and positive lift in >=60% of at least 15 competitions.

## Important exploratory result for the original engine

Production Poisson Home Team Over 1.5, although it was not selected in the production engine's top-three development shortlist, scored 57.41% against a 50.72% majority baseline on the confirmation cohort, with Brier .24096, Brier skill +3.629%, LogLoss .67541 and ECE .04797. It had positive accuracy lift in 15/25 competitions. Because it was not preselected on development, it does **not** receive a confirmation Holm pass here. It is being sent to a separate, independent competition holdout, pre-registered in `PRODUCTION_POISSON_HOME_TEAM_OVER_1_5_CONFIRMATION_PREREGISTRATION.md`.

## Markets that did not establish an edge

- Full-time Away Win improved raw accuracy for research Poisson/NB, but only 12/25 competitions showed positive lift, so it failed the stability gate.
- Many 80-85% raw accuracies on rare-event complements were equal to the majority baseline and did not establish model edge.
- Ordered ESPN period-1/period-2 markets are not called half-time/second-half markets because the collected linescore response does not explicitly label period semantics. They remain exploratory only.

## Best-market-per-fixture selector

The predeclared maximum-confidence selector across 27 correlated markets did not beat the same-market majority baseline:

| Engine | Confirmation accuracy | Same-market baseline | Lift |
|---|---:|---:|---:|
| Production Poisson | 89.11% | 89.11% | 0.00 pp |
| Research Poisson | 87.73% | 87.73% | 0.00 pp |
| Negative Binomial | 88.06% | 88.06% | 0.00 pp |
| Logistic Regression | 85.50% | 85.50% | 0.00 pp |
| Hist Gradient Boosting | 86.09% | 86.15% | -0.07 pp |

Therefore, the automatic "pick the most confident market for every match" policy is not validated. The high raw hit rate was explained by base rates.

## Decision

- Full-time Home Win is the strongest result for the original production Poisson core, but it is a legacy market and not the new-market objective.
- Home Team Over 1.5 is the most promising new-market candidate. The research Poisson challenger passed this first confirmation gate; Negative Binomial failed cross-competition stability.
- Production Poisson Home Team Over 1.5 remains exploratory in this cohort because it was not selected on development. It is undergoing a separate pre-registered confirmation across 25 different competitions.
- No new market is approved for production. No app, Poisson source, database, UI or slips were changed. PR #154 remains Draft.
