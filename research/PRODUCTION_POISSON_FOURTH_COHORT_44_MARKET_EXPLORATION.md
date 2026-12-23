# Fourth Cohort: Combined 44-Market Exploration

Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51434740896
Artifact: production-poisson-fourth-combined-44-market-exploration
Source cohort: fourth independent confirmation cohort (3,000 completed fixtures; 1,254 eligible full-time evaluation rows; 23 evaluable competitions).

## Method

- 30 existing full-time/ordered-period markets and 14 additional Poisson-derived markets were evaluated.
- All 44 hypotheses were adjusted together using Holm correction, rather than applying separate corrections to each family.
- Predictions use frozen production Poisson lambdas; period 1/2 labels remain unverified as actual halves.
- Rolling baselines use only prior completed matches in the same competition.
- No odds, implied odds, bookmaker prices, fitting or tuning.
- This cohort is reused for exploration. It does not constitute an independent confirmation of any newly discovered market.

## Main results

| Market | N | Accuracy | Baseline | Lift pp | Brier skill | LogLoss skill | Positive comps | Holm p (44) | Gate |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Full-time Home Win (legacy) | 1,254 | 59.49% | 51.52% | +7.97 | +6.125% | +4.639% | 17/23 | 0.000040 | Pass |
| Full-time Away Win | 1,254 | 69.30% | 67.62% | +1.67 | +5.478% | +4.434% | 9/23 | 1.000000 | Fail |
| Home win by 2+ | 1,254 | 74.96% | 75.36% | -0.40 | +5.405% | +5.071% | 4/23 | 1.000000 | Fail |
| Away team Over 2.5 | 1,254 | 86.28% | 86.36% | -0.08 | +4.612% | +4.922% | 0/23 | 1.000000 | Fail |
| Away scores in both ESPN periods | 1,188 | 79.88% | 79.71% | +0.17 | +4.574% | +7.359% | 2/23 | 1.000000 | Fail |
| Away team scores 2+ | 1,254 | 66.99% | 66.03% | +0.96 | +4.268% | +3.267% | 6/23 | 1.000000 | Fail |
| Home team Over 1.5 | 1,254 | 60.05% | 56.46% | +3.59 | +3.355% | +2.485% | 13/23 | 0.194219 | Fail |
| Away scores in ESPN period 2 | 1,188 | 54.46% | 50.34% | +4.12 | +2.498% | +1.857% | 12/23 | 0.713318 | Fail |
| Home scores in ESPN period 1 | 1,188 | 55.72% | 52.19% | +3.54 | +1.623% | +1.828% | 11/23 | 1.000000 | Fail |

Only the existing Full-time Home Win market passes the exploratory 44-hypothesis gate. It is a legacy control, not a new market. Home Team Over 1.5 fails both the combined Holm test (p=0.194219) and competition stability (13/23 = 56.52%).

## Best-market-per-fixture selector

- N = 1,254.
- Raw accuracy = 89.07%.
- Baseline for the exact selected market = 89.07%.
- Lift = 0.00 percentage points; paired McNemar p = 1.0.
- Confidence >=0.90 covers 55.34% of fixtures at 92.07% accuracy, but still does not beat the selected-market baseline.

The automatic highest-confidence market selector remains unvalidated.

## Combined view of Home Team Over 1.5 across the three independent cohorts

The three disjoint cohorts with a primary Home Team Over 1.5 test contain 4,830 eligible fixtures in total:

- Pooled accuracy: 59.65%.
- Pooled rolling-baseline accuracy: 55.84%.
- Pooled lift: +3.81 percentage points.
- Pooled Brier skill: +3.72%.
- Pooled LogLoss skill: +2.78%.

These pooled descriptive metrics show aggregate signal, but they do not erase the cohort-level stability results: the first independent cohort passed narrowly (15/25 positive competitions), the third was under-covered (14 evaluable competitions), and the fourth failed stability (13/23 positive). The market remains a research candidate only, not an approved production market.

## Decision

- No new market passed the combined 44-hypothesis exploratory gate.
- Full-time Home Win is the only pass and is an existing market.
- Home Team Over 1.5 shows aggregate signal but insufficient repeated competition-level stability.
- The maximum-confidence selector adds no lift over the exact selected-market baseline.
- No production activation, merge, Poisson source edit, UI/database/slip change.
