# Fourth Independent Production Poisson Confirmation: Pre-registration

## Primary hypothesis
The unchanged production Poisson engine predicts Home Team Over 1.5 goals better than a rolling same-competition prior-rate baseline.

## Cohort and selection
- Use up to 25 ESPN competitions not used in the first discovery cohort, first independent confirmation, or third confirmation.
- Candidate competitions are drawn from the previously audited ESPN competition catalogue, restricted to competitions with demonstrated historical match availability.
- Selection is based only on completed-fixture availability (at least 40 discovered completed fixtures), before examining target-market outcomes.
- Collect up to 120 recent completed fixtures per selected competition over 2023-2026.
- If fewer than 15 competitions yield at least 10 eligible prediction rows each, the confirmation is inconclusive and fails the predeclared gate. Do not lower this requirement after seeing results.

## Frozen prediction protocol
- Original production Poisson source functions are imported read-only.
- No training, fitting, calibration, threshold tuning, or feature selection on this cohort.
- Each prediction uses only completed prior matches available at least six hours before kickoff.
- Fixtures sharing a UTC date are batched so they cannot update one another.
- Each team must have at least three prior matches and each competition must have at least 20 prior matches for its rolling baseline.
- No odds, implied odds, bookmaker prices, or market-derived features.
- No production files, database, UI, slips, or application behaviour are changed.

## Metrics and gate
For Home Team Over 1.5 and the legacy Full-time Home Win control, report:
- N, accuracy and Wilson 95% interval.
- Rolling same-competition majority accuracy and percentage-point lift.
- Brier score, Brier skill, LogLoss, LogLoss skill and ECE.
- Paired one-sided McNemar test with Holm correction across the two pre-registered markets.
- Positive accuracy lift in at least 60% of at least 15 evaluable competitions.
- Bootstrap 95% intervals for Brier and LogLoss skill.

A market passes only if N >= 1,000, accuracy exceeds its rolling baseline, Brier skill is positive, Holm-adjusted p < 0.05, and the competition-stability gate is met.

## Interpretation
A pass is research evidence only. It does not authorize production activation, PR merge, or app integration. A failed or under-covered cohort remains failed/inconclusive; it is not repaired by relaxing thresholds.
