# Third Independent Production Poisson Confirmation: Pre-registration

Registered before collecting or evaluating the third cohort.

## Question

Does the unchanged production Poisson engine retain its previously observed edge for Home Team Over 1.5 goals on a third independent set of competitions?

## Primary and control markets

1. Primary new market: Home Team Over 1.5 goals (home team scores at least two).
2. Legacy control: Full-time Home Win.

No other market will be tested as a confirmatory hypothesis in this cohort. The two hypotheses are corrected together using Holm.

## Cohort selection

- Source: ESPN public soccer API only.
- Candidate competitions are listed in .github/scripts/collect-third-market-confirmation.mjs.
- Exclude every competition used in the original discovery cohort and first independent confirmation cohort.
- Select up to 25 unused competitions with at least 40 discovered completed fixtures, ordered by completed-fixture availability only.
- Select up to 120 most recent completed fixtures per selected competition across 2023-2026.
- Selection uses fixture availability and score completeness only, never market outcome rates or model performance.
- If fewer than 1,000 eligible predictions remain after prior-history and baseline requirements, the test is inconclusive.

## Frozen engine and data rules

- Import the existing production Poisson source functions read-only.
- No fitting, retraining, threshold tuning, feature changes, or calibration on the confirmation cohort.
- Goals-only historical inputs where available; neutral multipliers for unavailable historical live inputs.
- Require at least three prior matches per team and 20 prior competition matches for the rolling baseline.
- Six-hour pre-kickoff barrier. Same-UTC-date matches are batched and cannot update one another.
- Missing outcomes remain missing and are never zero-filled.
- No odds, implied odds, bookmaker prices, or quota in data, features, selection, thresholds, or scoring.

## Confirmation gate

A market passes only if all conditions hold:

- At least 1,000 eligible predictions.
- Accuracy exceeds the prior-only same-competition majority baseline.
- Brier skill is positive versus the prior-only rolling-rate probability baseline.
- One-sided paired McNemar p-value after Holm correction across the two preregistered markets is below 0.05.
- Positive accuracy lift in at least 60% of at least 15 competitions.
- Report LogLoss, ECE, Wilson 95% accuracy interval, bootstrap 95% intervals for Brier and LogLoss skill, and per-competition stability.

## Decision

A pass makes Home Team Over 1.5 a replicated research candidate only. It does not authorize production integration, changes to Poisson, UI, slips, or automatic activation. PR #154 remains Draft pending explicit user approval.
