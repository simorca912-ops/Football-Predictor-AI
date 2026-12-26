# Independent Production Poisson Confirmation Results

Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51431173128
Artifact: production-poisson-independent-confirmation
Pre-registration: PRODUCTION_POISSON_HOME_TEAM_OVER_1_5_CONFIRMATION_PREREGISTRATION.md
Generated: 2026-12-23T20:31:32Z

## Independent cohort

- 25 competitions, none used in the original 25-competition discovery cohort.
- 3,000 completed fixtures; 3,000/3,000 full-time scores present.
- 2,990 fixtures had two ordered period values that sum to full-time scores.
- Production Poisson predictions: 2,313; 687 skipped because at least one team had fewer than three prior matches; zero prediction failures.
- 2,293 fixtures met both the three-prior-team-match and 20-prior-league-match rolling-baseline requirements.
- Date range: 2026-01-31 through 2026-12-23.
- Every prediction used only prior completed fixtures at least six hours before kickoff. Same-UTC-date matches were batched.
- No odds/bookmaker data, xG, player absences, red-card history or congestion inputs were used. The original Poisson source functions were imported read-only; neutral adjustment multipliers were used.

## Pre-registered primary market: Home Team Over 1.5

**Confirmation gate: PASS**

- N = 2,293
- Accuracy = 58.79%; Wilson 95% CI = 56.76%-60.78%.
- Rolling same-competition majority baseline = 54.56%.
- Accuracy lift = +4.23 percentage points.
- Brier = 0.23914 vs rolling-rate baseline 0.24848; Brier skill = +3.757%.
- Bootstrap 95% CI for Brier skill = +1.79% to +5.45%.
- LogLoss = 0.67131 vs baseline 0.69033; LogLoss skill = +2.755%.
- Bootstrap 95% CI for LogLoss skill = +1.20% to +4.07%.
- ECE10 = 0.03240.
- Positive accuracy lift in 15/25 competitions (60%).
- One-sided paired McNemar Holm-adjusted p = 0.000064 across the two pre-registered markets.
- Confirmation gate: PASS.

## Legacy control: Full-time Home Win

- N = 2,293
- Accuracy = 59.53%; rolling baseline = 53.25%; lift = +6.28 pp.
- Brier = 0.23651 vs baseline 0.24881; Brier skill = +4.941%.
- Bootstrap 95% CI for Brier skill = +3.01% to +6.89%.
- LogLoss = 0.66540 vs baseline 0.69088; LogLoss skill = +3.689%.
- Bootstrap 95% CI for LogLoss skill = +2.21% to +5.21%.
- ECE10 = 0.03957.
- Positive accuracy lift in 15/25 competitions.
- Holm-adjusted p < 0.000001.
- Confirmation gate: PASS.

## Confidence coverage (descriptive only)

| Market | Confidence | N | Coverage | Accuracy |
|---|---:|---:|---:|---:|
| Home Team Over 1.5 | >=0.70 | 390 | 17.01% | 68.97% |
| Home Team Over 1.5 | >=0.80 | 41 | 1.79% | 80.49% |
| Full-time Home Win | >=0.70 | 497 | 21.67% | 72.23% |
| Full-time Home Win | >=0.80 | 106 | 4.62% | 82.08% |

High-confidence subsets are small and are not treated as guarantees or as the primary pass criterion.

## Interpretation and decision

The original production Poisson core has independently passed the pre-registered Home Team Over 1.5 test on 25 new competitions, against a rolling prior-rate baseline. This is meaningful evidence for the new market.

It remains a research candidate, not a production activation. A second independent replication and product-level approval are still required before changing the app. No app code, Poisson source, database, UI or slips were modified; PR #154 remains Draft.
