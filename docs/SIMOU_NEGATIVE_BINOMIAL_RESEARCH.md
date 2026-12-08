# Negative Binomial Exact-Score Challenger (Research Only)

## Status

The Negative Binomial challenger is an isolated research experiment. It does not modify or replace the production Poisson engine. The frozen 2,500-match cohort is split into 1,499 tuning, 501 selection, and 500 reserved-evaluation matches. This experiment reads only the 1,499 tuning rows.

## Method

- Keep each fixture's original Poisson home and away expected-goal values unchanged.
- Replace each independent Poisson goal count with an independent Negative Binomial distribution using the same mean.
- Estimate one shared dispersion parameter (k) by maximum likelihood on each expanding training prefix.
- Evaluate three chronological walk-forward folds, beginning at rows 900, 1,100, and 1,300. All fixtures with the same kickoff timestamp remain in one partition.
- Compare Exact Score Top 1, Top 5, MRR, exact-score Log Loss and Brier, plus 1X2, Over 2.5, and BTTS proper scores.
- Use 2,000 paired fixture-bootstrap replicates for uncertainty intervals.
- Selection and reserved-evaluation labels are never read.

## Local exploratory result

A local implementation of this protocol on the frozen tuning data produced 587 validation predictions. Shared dispersion estimates by fold were approximately 40.29, 58.01, and 38.65.

| Metric | Original Poisson | Negative Binomial |
|---|---:|---:|
| Exact Top 1 | 11.41% | 11.58% |
| Exact Top 5 | 42.25% | 42.59% |
| Exact Score Log Loss | 3.1525 | 3.1514 |
| Exact Score Brier | 0.9451 | 0.9453 |
| 1X2 Brier | 0.6027 | 0.6027 |

The paired 95% bootstrap intervals cross zero for Top 1, Top 5, and Exact Score Log Loss. The result is therefore **inconclusive**, not evidence of a reliable improvement. The candidate must not be promoted.

The reproducible CI runner is `scripts/simouNegativeBinomialResearch.py`; it writes `artifacts/simou-negative-binomial-tuning-report.json`. The report artifact and CI result must be inspected before treating the experiment as complete.

## Nine UEFA Champions League fixtures

This historical tuning cohort does not contain the nine fixtures from 8 December 2026 as a saved pre-match prediction cohort. No baseline lambdas or immutable pre-kickoff predictions for those nine fixtures were found in the available artifacts. Consequently, the 587-match tuning experiment is not represented as a nine-match UCL backtest. A valid UCL comparison requires the original pre-kickoff Poisson lambdas or an explicitly labelled reconstruction from pre-match data.

