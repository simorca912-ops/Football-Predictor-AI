# Historical Dataset Collection: 25 Competitions

Workflow: Market Discovery Historical Collection
Run: 51427045643
Artifact: `market-discovery-historical-matches`
Generated: 2026-12-23T20:09:34Z
Source: ESPN public soccer API only.

## Collection result

| Measure | Result |
|---|---:|
| Competitions | 25 |
| Target fixtures per competition | 200 |
| Selected fixtures | 5,000 |
| Complete full-time scores | 5,000 (100%) |
| Strict valid two-period labels | 4,984 (99.68%) |
| Summary failures | 0 |
| ESPN events discovered before selecting latest 200 per competition | 9,168 |

All 25 competitions returned the full target of 200 matches. Per-competition two-period coverage ranged from 97.5% to 100%. The 16 non-qualifying period records remain excluded from HT/2H markets; none were zero-filled.

## Competitions collected

English Premier League, Championship, League One, League Two; Spanish LALIGA and LALIGA 2; German Bundesliga and 2. Bundesliga; Italian Serie A and Serie B; French Ligue 1 and Ligue 2; Dutch Eredivisie; Portuguese Primeira Liga; Scottish Premiership; MLS; Brazilian Serie A; UEFA Champions League and Europa League; Saudi Pro League; Norwegian Eliteserien; Austrian Bundesliga; Belgian Pro League; Danish Superliga; Turkish Super Lig.

## Evaluation design

The next walk-forward run uses the earliest 70% of each competition's chronological sample for model fitting and the latest 30% for out-of-sample evaluation. Team and league features are calculated only from matches on earlier UTC dates; all fixtures on the same UTC date are scored before that date's results are added to history. A minimum of three prior matches per team is required.

Predeclared market set includes full-time totals and team goals, clean sheets, win-to-nil, full-time result, first-half totals/team scoring/result, second-half totals/team scoring, and team scoring in both halves.

Four model families are compared: prior-only Poisson, prior-only Negative Binomial, Logistic Regression, and Histogram Gradient Boosting. A training-only majority-class baseline is included. Metrics include Accuracy with confidence intervals, Brier, LogLoss, ECE, confidence-filtered coverage/accuracy, per-competition stability, McNemar comparisons and Holm correction.

This collection is not itself a model performance result. No market is approved by this dataset alone. The evaluator is research-only and does not change the production Poisson engine or app.
