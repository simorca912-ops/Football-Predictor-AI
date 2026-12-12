# Exact Score Study Protocol (Research Only)

## Objective
Compare exact-score probability distributions, not just the most likely score. The original Poisson engine remains the immutable reference. All candidates remain shadow-only.

## Candidate definitions
- **A / Original Poisson:** use archived pre-kickoff baseline lambdas.
- **B / Adjusted Poisson:** use archived pre-kickoff adjusted lambdas.
- **C / Residual-learning candidate:** use archived pre-kickoff C lambdas.
- **D / Market-calibration candidate:** current D calibration changes only 1X2, Over 2.5 and BTTS market probabilities. It does not change the scoreline distribution. D's exact-score distribution is therefore mathematically identical to C's in this version. Do not report C and D as independent exact-score wins.
- **E / Future scoreline-calibration research candidate:** not implemented. Explore only after the unmodified A-D scoreline comparison and data audit are complete.

## Distribution construction
For each candidate, construct P(H=h,A=a) = Poisson(h; lambdaHome) * Poisson(a; lambdaAway). Use an adaptive goal grid and retain omitted tail as an explicit overflow category. Never silently renormalize a truncated grid to 100%.

This is the independent-Poisson scoreline distribution implied by archived lambdas. If a candidate later uses a different joint score model, archive and score its own complete joint distribution instead.

## Primary metrics
1. Multiclass Brier score: sum squared error over every scoreline cell plus overflow.
2. Exact-score log loss: negative log probability assigned to the observed scoreline.
3. Top-1, Top-3 and Top-5 exact-score hit rates as secondary descriptive metrics only.
4. Report overflow-observed frequency and probability mass. If overflow is non-negligible, expand the grid or report the limitation.

Do not convert Brier or log loss into a win percentage. Lower Brier and log loss are better.

## Evaluation design
- Use only immutable predictions timestamped before kickoff and their subsequently verified final scores.
- Enforce fixture identity, kickoff equality, and completedAt after kickoff.
- Use chronological walk-forward evaluation. At each prediction timestamp, training data must be strictly earlier and completed before that kickoff.
- Keep a final untouched temporal holdout. No hyperparameter selection on that holdout.
- Compare candidates on exactly the same fixtures.
- Bootstrap by date blocks, not individual rows, to account for match-day dependence.
- Correct for multiple comparisons when testing E against A-D.
- Report sample count, missingness, score coverage, confidence intervals, and per-league/time-slice stability.

## Candidate E gate
E must not be trained or activated until A-D exact-score distributions and scoring are independently verified; there is enough chronological data for separate training, validation and untouched test periods; a simple shrinkage baseline is included; E beats the strongest relevant baseline on both Brier and log loss on the untouched holdout with date-block confidence intervals and repeated-period stability; and no production code path imports E. Any later activation requires explicit review and separate approval.

## Current scope
The code in server/exactScoreStudy.ts is a research-only scoring foundation. It is not imported by production prediction code. This protocol and tests do not claim that an exact-score benchmark has been run or that any engine has won.
