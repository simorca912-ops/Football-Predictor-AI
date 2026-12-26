# Additional 14 Production Poisson Markets: Exploratory Results

Date: 2026-12-23
Source cohort: independent 25-competition confirmation dataset from workflow 51431173128.
Data artifact: `production-poisson-independent-confirmation`.
Evaluator: `.github/scripts/explore-production-poisson-derived-markets.py`.
This analysis is exploratory and reuses the same independent confirmation cohort. It is not a new confirmation.

## Dataset and method

- 3,000 completed ESPN fixtures collected across 25 competitions.
- Original production Poisson generated 2,313 predictions; 2,293 met both the minimum three prior matches per team and 20 prior competition matches.
- Every prediction uses the frozen production Poisson lambdas generated before kickoff, with a six-hour barrier and same-UTC-date batching.
- For the additional markets, joint independent-Poisson score matrices were reconstructed from the saved production lambdas, matching the production matrix approach and 0.1 percentage-point probability rounding.
- Outcome labels come only from official full-time scores.
- Rolling same-competition outcome rates are the comparator, calculated from earlier matches only.
- No odds or bookmaker prices used.
- Holm correction applied across all 14 additional hypotheses.

## Results

| Market | N | Accuracy | Rolling baseline | Lift (pp) | Brier skill | LogLoss skill | ECE | Positive competitions | Holm p | Gate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Home win by 2+ | 2,293 | 79.07% | 78.54% | +0.52 | +4.99% | +4.55% | .0258 | 8/25 | .012817 | Fail |
| Home team Over 2.5 | 2,293 | 80.81% | 80.59% | +0.22 | +3.46% | +3.13% | .0321 | 4/25 | .812500 | Fail |
| Home team Over 3.5 | 2,293 | 92.32% | 92.28% | +0.04 | +3.41% | +8.78% | .0067 | 1/25 | 1.000000 | Fail |
| Away win by exactly 1 | 2,293 | 82.60% | 82.60% | +0.00 | +3.20% | +4.65% | .0097 | 0/25 | 1.000000 | Fail |
| Away win by 2+ | 2,293 | 87.53% | 87.57% | -0.04 | +2.52% | +4.50% | .0352 | 2/25 | 1.000000 | Fail |
| Home win by exactly 1 | 2,293 | 77.37% | 77.37% | +0.00 | +2.35% | +2.40% | .0216 | 0/25 | 1.000000 | Fail |
| Odd total goals | 2,293 | 50.46% | 50.28% | +0.17 | +2.18% | +1.64% | .0019 | 13/25 | 1.000000 | Fail |
| Away team Over 2.5 | 2,293 | 88.40% | 88.49% | -0.09 | +1.20% | +2.26% | .0384 | 1/25 | 1.000000 | Fail |
| FT total Over 0.5 | 2,293 | 93.15% | 93.15% | +0.00 | +0.59% | +10.46% | .0139 | 0/25 | 1.000000 | Fail |
| Total goals 0-1 | 2,293 | 75.67% | 75.75% | -0.09 | +0.25% | +0.62% | .0384 | 0/25 | 1.000000 | Fail |
| FT total Over 4.5 | 2,293 | 85.78% | 85.74% | +0.04 | +0.07% | +0.33% | .0306 | 1/25 | 1.000000 | Fail |
| FT total Over 5.5 | 2,293 | 94.51% | 94.51% | +0.00 | -0.13% | +7.81% | .0162 | 0/25 | 1.000000 | Fail |
| Total goals 6+ | 2,293 | 94.51% | 94.51% | +0.00 | -0.13% | +7.81% | .0162 | 0/25 | 1.000000 | Fail |
| Away team Over 3.5 | 2,293 | 96.64% | 96.64% | +0.00 | -1.16% | +15.64% | .0192 | 0/25 | 1.000000 | Fail |

## Interpretation

- None of the 14 additional markets passes the complete exploratory gate.
- Home win by 2+ has the strongest additional signal: +0.52 percentage points accuracy lift, positive Brier/LogLoss skill and Holm-adjusted p=.012817. However, lift appears in only 8/25 competitions (32%), far below the required 60%; it is not stable enough to promote.
- Home team Over 2.5 has only +0.22 pp lift and no multiplicity-adjusted significance; it is weaker than the independently confirmed Home Team Over 1.5.
- Several markets show 90%+ raw accuracy because the event is rare and the rolling majority baseline is also 90%+. These are not useful edges.
- This analysis does not establish a new market beyond Home Team Over 1.5.

## Decision

Keep Home Team Over 1.5 as the only new-market candidate that has passed a pre-registered independent confirmation so far. Do not promote any of these 14 additional markets. The next valid step is a third, fresh competition cohort for replication of Home Team Over 1.5; any further market must be preregistered before that cohort is examined.
