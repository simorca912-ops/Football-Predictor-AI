# Exact Score Study Protocol (Research Only)

## Objective
Compare exact-score probability distributions, not just the most likely score. The original Poisson engine remains the immutable reference. All candidates remain shadow-only.

## Candidate definitions and archive mapping
- **A / Original Poisson:** use `baselinePoisson.lambdaHome/lambdaAway` from the immutable pre-kickoff prediction record.
- **B / Adjusted Poisson:** use `researchShadow.lambdaB.home/away`, the exact adjusted-lambda snapshot captured by the shadow engine.
- **C / Residual-learning candidate:** use `researchShadow.lambdaC.home/away`.
- **D / Market-calibration candidate:** current D calibration changes only 1X2, Over 2.5 and BTTS market probabilities. It does not change scoreline lambdas. D therefore uses the same `lambdaC` as C and is mathematically identical for exact-score scoring. Do not report C and D as independent exact-score wins.
- **E / Future scoreline-calibration research candidate:** not implemented. Explore only after the unmodified A-D scoreline comparison and data audit are complete.

The research resolver accepts only these explicitly archived lambda fields. Missing/invalid values fail closed. Market probabilities are never inverted to estimate lambdas. Every shadow candidate snapshot, including B, must match the fixture kickoff and have its own prediction timestamp strictly before kickoff.

## Historical archive audit (completed 2026-12-12)
The completed 2,500-fixture A/B/C report artifact was inspected directly. It contains 2,500 unique fixture rows with fields `fixtureId`, `matchDate`, `A`, `B`, `C`, and `actual`. Each candidate field is a five-element market-probability vector (1X2, Over 2.5, BTTS), and `actual` is the corresponding outcome vector. It does **not** contain `lambdaHome`, `lambdaAway`, scoreline probability grids, or full scoreline distributions.

**Decision:** this historical 2,500-match artifact cannot support an honest exact-score A/B/C comparison. Do not infer lambdas from its market vectors, because those vectors do not uniquely determine the underlying scoreline distribution. No exact-score result or winner is claimed from this cohort.

The prospective ledger schema does preserve the required lambda fields for A, B and C, but PRs #124/#125 remain unmerged and undeployed. No prospective records have been verified yet. Therefore a real exact-score comparison must wait until the isolated prospective capture is deployed and enough valid, paired, completed fixtures have accumulated.

## Distribution construction
For each candidate, construct P(H=h,A=a) = Poisson(h; lambdaHome) * Poisson(a; lambdaAway). Use an adaptive goal grid and retain omitted tail as an explicit overflow category. Never silently renormalize a truncated grid to 100%.

This is the independent-Poisson scoreline distribution implied by archived lambdas. If a candidate later uses a different joint score model, archive and score its own complete joint distribution instead.

## Primary metrics
1. Multiclass Brier score: sum squared error over every scoreline cell plus overflow.
2. Categorical log loss over the represented score grid plus overflow bucket. When the observed score falls in overflow, this is the loss for the aggregated overflow event, not the probability of that particular exact scoreline. Report overflow-observed frequency and probability mass separately; do not describe overflow cases as literal exact-score likelihoods.
3. Top-1, Top-3 and Top-5 exact-score hit rates as secondary descriptive metrics only.
4. If overflow is non-negligible, expand the grid or report the limitation.

Do not convert Brier or log loss into a win percentage. Lower Brier and log loss are better. Any later claim about literal exact-score log loss must use a grid that explicitly contains every observed scoreline in the evaluation cohort.

## Evaluation design
- Use only immutable predictions timestamped before kickoff and their subsequently verified final scores.
- Enforce fixture identity, kickoff equality, and completedAt after kickoff.
- Chronological walk-forward evaluation; at each prediction timestamp, training data must be strictly earlier and completed before that kickoff.
- Keep a final untouched temporal holdout. No hyperparameter selection on that holdout.
- Compare candidates on exactly the same fixtures.
- Bootstrap by date blocks, not individual rows, to account for match-day dependence.
- Correct for multiple comparisons when testing E against A-D.
- Report sample count, missingness, score coverage, confidence intervals, and per-league/time-slice stability.

## Candidate E gate
E must not be trained or activated until A-D exact-score distributions and scoring are independently verified; there is enough chronological data for separate training, validation and untouched test periods; a simple shrinkage baseline is included; E beats the strongest relevant baseline on both Brier and log loss on the untouched holdout with date-block confidence intervals and repeated-period stability; and no production code path imports E. Any later activation requires explicit review and separate approval.

## Paired comparator
`server/exactScoreBenchmark.ts` compares A/B/C/D on exactly the same fixture set. It requires matching prediction/result IDs, event IDs, league IDs and kickoff timestamps; a prediction timestamp strictly before kickoff; every shadow snapshot to match the kickoff and have its own pre-kickoff timestamp; a completed result timestamp at or after kickoff; and all candidate lambdas. Any fixture failing one of these checks is excluded for every candidate. It reports mean Brier, categorical log loss over grid plus overflow, Top-1/3/5 and overflow frequency. D is explicitly constrained to equal C until a separate D scoreline model exists. This comparator does not train E, bootstrap confidence intervals, or claim statistical significance; those belong to later evaluation stages with sufficient prospective data.

## CI routing
The shared shadow-validation workflow now includes the PR base branch used by this study, so this PR can receive the standard lint, regression, production-build and isolated-worker checks.

## Current scope
The code in `server/exactScoreStudy.ts` and `server/exactScoreBenchmark.ts` is research-only and is not imported by production prediction code. The historical audit is a data-availability finding, not an exact-score model result.
