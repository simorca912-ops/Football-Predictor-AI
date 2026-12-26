# Adaptive Open / Closed Top-5 Exact Score Research

Research-only extension of PR #181. It does not alter production Poisson, UI, API, database, slips, or live forecasts.

## Design
- No hard-coded short scoreline list and no fixed low-score ceiling.
- Build a dynamic exact-score grid until each independent Poisson marginal leaves less than 1e-10 tail mass.
- Classify each fixture as closed, balanced, or open using adjusted expected total goals (2.25 / 3.25 exploratory thresholds).
- Use the latest five prior fixtures for each team, recency weighted at 0.72, only when their kickoff is strictly earlier than the fixture's six-hour history cutoff.
- Require at least three prior matches for each team; otherwise retain the original frozen lambdas.
- Derive team attack and opponent defensive-concession form relative to the league's prior goal average. Tune a restrained exponent alpha from 0.0 to 0.5 on training dates only.
- Update history chronologically. Earlier completed fixtures may inform later fixtures; same-kickoff or future fixtures may not.

## Evaluation
- Whole-date chronological split, approximately 63.7% train and 36.3% validation.
- Select alpha on training only by Top-5 with LogLoss tie-break.
- Compare frozen baseline lambdas (alpha=0) with the adaptive challenger on validation.
- Report Top 1/3/5, LogLoss, Brier, and results by open/balanced/closed profile.
- This first cohort is exploratory and partially sampled. No promotion without a larger independent walk-forward holdout and date-cluster uncertainty analysis.

## Important limitation
The frozen 933-fixture cohort is not a complete team match archive. Team-form features are therefore computed only from earlier fixtures present in this frozen cohort. Insufficient history falls back to original lambdas. This is an exploratory test, not a claim that all historical team form has been recovered.
