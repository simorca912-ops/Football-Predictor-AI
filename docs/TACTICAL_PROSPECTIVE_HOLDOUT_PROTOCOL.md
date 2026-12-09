# Prospective evaluation protocol: Tactical B vs production Poisson A

## Objective

Evaluate a frozen tactical challenger B against the unchanged production Poisson baseline A on fixtures that have not been used in any historical development, tuning, or prior holdout evaluation.

Target cohort: 600 eligible fixtures (400 is the minimum useful interim checkpoint), with the actual number and exclusions reported. Do not claim completion before 600 valid, completed, common-cohort fixtures have been collected. If fewer than 600 eligible fixtures exist in the discovery window, report the actual available count rather than lowering quality gates.

## Candidate definitions

- **A:** Production Poisson baseline probabilities, captured before kickoff. Save the exact baseline lambda values, 1X2 probabilities, Over 2.5, BTTS, and Exact Score Top 5.
- **B:** A frozen research-only tactical residual model layered over the same A lambdas. Home advantage remains in A. Tactical features are computed only from completed prior matches available before the prediction cutoff.
- **C:** Excluded from this prospective run until the full Hybrid V1 training and inference implementation, including training-only transforms, is independently recovered and reproduced.

## Freeze gate before first scored fixture

The first prospective forecast must not be stored until all of the following are true:

1. The feature builder and B training runner are checked in on this research branch.
2. B is trained only on the historical tuning partition. The consumed 500-match reserved evaluation is not reused as a pristine holdout.
3. All feature definitions, missing-value rules, regularization, blending, training window, and coefficients are frozen.
4. A and B use the same eligible fixture set and identical information cutoff.
5. A/B model versions and source commit hashes are recorded.
6. A small synthetic/unit test suite proves that changing target-match or post-cutoff data cannot change the feature vector or prediction.

If any gate fails, collect no scored prospective predictions and do not label the cohort started.

## Prediction capture

For every eligible fixture, append one immutable record containing:

- provider, competition, event ID, teams, kickoff timestamp, and prediction timestamp;
- source retrieval timestamps and the explicit information cutoff;
- raw prior-fixture IDs and their completion/cutoff eligibility;
- raw tactical values, normalized feature vector, and missingness indicators;
- A and B lambdas, 1X2 probabilities, Over 2.5, BTTS, and Exact Score Top 5;
- model version, commit SHA, and feature-schema hash.

Predictions must be captured at least six hours before kickoff for this study. Each team must have at least 8 of the 11 tactical features observed from verified prior-match summaries; missing features below this threshold cause fixture exclusion rather than silent mean-imputation. No update or overwrite is permitted after capture. If a fixture is postponed, abandoned, or lacks a verified final result, retain the record and exclude it from scored metrics with a reason.

## Outcome capture and evaluation

- Fetch official final results only after the match is completed.
- Append outcomes to the frozen prediction record; never recompute A/B predictions after kickoff.
- Compare A and B on the exact same complete-case fixture IDs.
- Report sample coverage and exclusions before metrics.
- Markets: multiclass 1X2 (accuracy, Brier, Log Loss, RPS), Over 2.5 (accuracy, Brier, Log Loss), BTTS (accuracy, Brier, Log Loss), Exact Score Top 1 and Top 5.
- Use paired fixture bootstrap with a fixed published seed and at least 5,000 replicates.
- Report league and date-period breakdowns to expose concentration effects.
- Do not tune, retrain, change coefficients, or alter the feature schema during this cohort. Any change starts a new version and a new prospective cohort.

## Promotion rule

No integration or activation is permitted from this study alone. A must remain the production reference unless B demonstrates a consistent, statistically supported improvement without material degradation in the other markets, passes all regression tests, and receives separate explicit approval.

## Current implementation status

**In progress.** The research-only B model has been trained and frozen from 969 complete historical tuning fixtures. The expanded discovery run (GitHub Actions run 48338712460) captured 600 scheduled fixture records across a 30-day discovery window. Of these, 577 passed the prior-history gate (at least three verified prior matches per team); 23 failed that gate. Independent checks confirmed unique IDs, the six-hour cutoff, valid probabilities, Top-5 structure, and prior-history coverage. A deeper feature audit found that 43 of those 577 records have fewer than 8 of 11 observed tactical features for at least one team, so they must be excluded from the qualified cohort. The remaining 534 records meet the proposed feature-coverage threshold. A duplicate verification run (48340186201) used the same 600 event IDs but recalculated one fixture differently; the earliest valid predictions from run 48338712460 remain canonical. A checkpoint-enabled capture implementation with the 8/11 feature gate and reason-coded exclusions is being validated in a subsequent run. No match outcomes have been evaluated yet. The cohort is prospective and not a completed holdout.

Research-only branch: `audit/tactical-coach-abc-1000-20261209`.
