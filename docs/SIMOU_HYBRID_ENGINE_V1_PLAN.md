# Simou Hybrid Engine V1: isolated research plan

## Status

- Research-only branch: `audit/simou-hybrid-engine-v1-20261208`
- Base commit: `ccfc4087457af81574a41612feb2dec64978f143`
- Production Poisson: unchanged.
- No production integration, no merge, and no PR promotion is authorized by this branch.
- This document is a protocol, not a claim that the hybrid engine has been implemented or tested.

## Existing work to reuse, not duplicate

The base branch already contains:
- `src/shared/dixonColes.ts`: low-score Dixon-Coles correction and market/score-grid calculations.
- `scripts/competitionContextEngineV3EloOof.ts` and tuned/full-history variants: Elo/competition-context research.
- Historical walk-forward audit and 2,500-row dataset/split artifacts.

These are research assets. Their presence does not establish that the combined engine has been tested on the same 2,500 fixtures. The earlier 933-row context engines must not be described as 2,500-row results.

## Candidate architecture

Build the challenger as a separate, deterministic research module. It must never mutate or replace the production Poisson lambdas or market probabilities.

1. **Pre-match feature snapshots**
   - For every target fixture, materialize only information available at kickoff minus six hours.
   - Include full-season goals for/against and per-match rates; last-five form; separate home/away attack and concession rates; opponent-adjusted strength; competition context; and Elo ratings.
   - Keep domestic and continental archives distinct unless a validated cross-competition mapping is available.
   - Exclude same-day results and all matches at or after the six-hour cutoff.
   - Store source fixture IDs, source timestamps, feature calculation version, and a deterministic snapshot hash.
   - Reject ambiguous team/date joins, duplicate fixtures, missing kickoff times, and incomplete feature provenance rather than guessing.

2. **Strength and goal-rate layer**
   - Start with the original production lambdas as an immutable baseline input.
   - Estimate separate home and away log-rate adjustments from pre-match attack, defence, Elo, opponent strength, competition, and venue features.
   - Use regularization and shrinkage toward the baseline/competition mean. Constrain adjustments to a pre-registered range.
   - Home advantage must enter the home/away rate model explicitly and be tested separately, not added as an unvalidated post-hoc multiplier.
   - Missing or low-confidence features fall back to zero adjustment, preserving baseline lambdas.

3. **Score distribution layer**
   - Reuse the existing Dixon-Coles implementation only as a candidate distribution correction.
   - Estimate rho from strictly prior matches only, with minimum sample requirements and shrinkage.
   - Validate positive tau factors, finite non-negative probabilities, and normalized score-grid mass.
   - Derive 1X2, Over 2.5, BTTS, and exact-score rankings from the same candidate score distribution so markets remain coherent.
   - Do not change the baseline output; expose challenger output alongside it.

4. **Calibration and ranking**
   - Fit calibration parameters only inside chronological tuning folds.
   - Evaluate 1X2 with accuracy, Brier, log loss, and RPS; Over 2.5 and BTTS with accuracy, Brier, and log loss.
   - Evaluate exact score with Top 1, Top 5, rank counts, MRR, and proper probability scores.
   - Temperature scaling is a candidate, not an assumed improvement. It must not be used to reorder scores unless that is an explicitly separate ranking experiment.
   - Never sacrifice Top 5 or probability quality to chase Top 1.

## Evaluation protocol

- Same fixture IDs for baseline and every challenger.
- Strict chronological walk-forward with same-kickoff batching and six-hour information cutoff.
- Nested tuning/selection/evaluation boundaries. No parameter tuning on selection or evaluation rows.
- Report sample counts, league coverage, feature missingness, and join coverage.
- Use paired fixture bootstrap confidence intervals for metric deltas.
- Require improvement in proper scoring metrics and no material regression in the other markets before considering promotion.
- The 2,500-row reserved evaluation slice has already been considered during earlier review; do not call it a pristine untouched holdout. Use it only according to the existing consumed-split rules. Final independent promotion evidence must come from prospective future fixtures or a newly frozen untouched dataset.
- Freeze the feature schema, candidate list, tuning grid, and decision thresholds before opening any final evaluation set.

## Promotion gate

A challenger remains research-only unless all conditions hold:
1. Reproducible feature snapshots and zero known leakage.
2. Same-fixture comparisons against the unchanged production Poisson.
3. Positive, statistically supported gains in relevant proper scoring metrics.
4. No material regression in 1X2, Over 2.5, BTTS, or Exact Score Top 5.
5. Type-check, all regression tests, and production build pass.
6. A separate review explicitly approves production integration.

## Immediate next implementation step

Build and validate the historical pre-match feature-snapshot exporter for the 2,500 cohort. Do not tune the hybrid model until exact fixture joins, cutoff compliance, provenance, and deterministic hashes pass.

## Snapshot exporter implementation

The first implementation is in `scripts/historical2500FeatureSnapshotExport.ts`. It is pinned to the reviewed canonical 2,500-row cohort hash, verifies six-hour cutoffs and exact ESPN fixture joins, and keeps missing season metadata null. The workflow regenerates the cohort from the frozen audit protocol before export because cross-run artifact download is not available to the current Actions token.

Workflow note: the repository has no npm lockfile, so the research workflow uses `npm install` rather than `npm ci` and does not enable setup-node's npm cache.


## Review correction: six-hour cutoff and season table

The exporter validation now matches the repository's `isEligibleCompletedPriorFixture` contract: a prior fixture is eligible only when its kickoff is strictly earlier than target kickoff minus six hours. The audit assertion checks that exact boundary (it does not subtract the six-hour buffer twice). Season-to-date totals and `observedSeasonRank` use only prior fixtures with the target season year; when season metadata is missing, those fields remain unavailable rather than silently pooling seasons. Elo remains a separate all-prior-history rating.
