# Tail Model Experiment 2: Prior-Only Dixon-Coles Low-Score Dependence

Date: 2026-12-23  
Status: exploratory development only; not confirmation or approval evidence.

## Question

The first forensic review found nine failed Match Over 0.5 picks caused by 0-0 results. This experiment tests whether a Dixon-Coles low-score dependence correction, with its dependence parameter estimated only from earlier historical model forecasts and results, changes those selections or improves the first 1,000 fixture outcomes.

## Frozen protocol

- Same frozen ESPN 5,000-match full-time-score archive.
- Same first 1,000 eligible fixtures: 2026-02-14 through 2026-08-30, across 20 competitions.
- Same prior-only team lambdas, market catalogue, raw-max selection, and exact selected-side prior baseline.
- For each fixture, rho is fitted only from earlier eligible matches in the same competition. Historical expected goals are the archived prior-only model lambdas generated before those matches.
- Fit uses the standard four low-score Dixon-Coles correction factors. A fixed grid from -0.15 to +0.15 in 0.005 steps is searched; at least 50 prior modelled fixtures and 5 low-score observations are required, otherwise rho=0.
- All fixture histories exclude same-UTC-date results.
- No odds, lineups, injuries, tactical or live-match inputs.

## Results

| Metric | Independent Poisson | Prior-only Dixon-Coles |
|---|---:|---:|
| Correct | 960 / 1,000 | 960 / 1,000 |
| Accuracy | 96.00% | 96.00% |
| Exact selected-side baseline | 94.58% | 94.61% |
| Accuracy lift | +1.42 pp | +1.39 pp |
| Mean stated probability | 97.43% | 97.40% |
| Brier | 0.038863 | 0.038846 |
| LogLoss | 0.183211 | 0.183036 |
| Failed picks | 40 | 40 |

The dependence correction changed the selected market on 14 fixtures, but it fixed zero Poisson misses and introduced zero new misses. The number of correct picks did not change. With no discordant correctness pairs, there is no paired accuracy improvement to claim.

The fitted rho was nonzero on 212 of 1,000 fixtures. On 76 fixtures, the maximum-likelihood estimate hit the search boundary. This boundary concentration is a warning that the parameter is unstable with sparse prior competition samples.

## Error pattern

The same 40 selections remained incorrect:
- 25 Away Team Under 3.5 failures.
- 6 Home Team Under 3.5 failures.
- 9 Match Over 0.5 failures from 0-0.

In particular, the low-score correction did not rescue any of the nine 0-0 Over 0.5 misses. This does not prove Dixon-Coles is generally ineffective; it shows that this prior-only fit and frozen selector did not improve this development cohort.

## Decision

Do not promote this Dixon-Coles candidate. Carry forward the result as a negative/neutral experiment. The negative-binomial candidate remains a separate shadow research candidate because it reduced 40 errors to 38, but its paired accuracy evidence was also weak (5 misses fixed, 3 introduced; exact McNemar p=0.7266).

The next useful direction is not another arbitrary rho setting. It is prior-only calibration of each market-side probability, with sufficient historical sample, explicit abstention, and later untouched confirmation. No thresholds should be tuned on the confirmation set.

## Safety

Research only. No production Poisson, production prediction path, UI, slips, database or activation settings changed. PR #155 remains Draft and unmerged.
