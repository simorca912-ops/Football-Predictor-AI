# Nested Walk-Forward Model Selection Protocol

## Purpose

Prevent optimistic model selection caused by tuning hyperparameters and selecting the winning engine on the same validation fixtures.

## Roles are immutable

1. **Tuning**: fit parameters and calibrators, run inner walk-forward folds, and compare parameter configurations. No model-family winner is declared here.
2. **Selection**: score only frozen configurations from the tuning stage and select the engine using predeclared market metrics. Do not change parameters after inspecting this segment.
3. **Reserved challenger evaluation**: evaluate the single frozen winner once. Do not tune, recalibrate, change thresholds, remove markets, or choose another candidate based on this segment.

All partitions are chronological. Fixtures sharing the exact kickoff timestamp remain in the same partition. The script validates fixture uniqueness, non-overlap, and strict time ordering.

## Current 2,500-match snapshot

Snapshot SHA-256: `8d62fa4e5a3b59ac47f5c199426bcaf3f6030017cb9295e21a498de160025b74`.

The current chronological split is 60/20/20 (1,500 / 500 / 500 matches). The split manifest and the three separate data files are emitted by `scripts/historical2500WalkForwardAudit.ts`.

**Important qualification:** the original production/reference Poisson benchmark was already scored across all 2,500 fixtures in the earlier audit. Therefore the final 500 are reserved from challenger-candidate scoring, but must not be described as a pristine never-seen historical holdout. The prior exploratory 933-match cohort and other historical audits must be checked for fixture overlap before any independent-validation claim.

## Nested walk-forward inside tuning

For every outer evaluation period:
- Only fixtures before the period are eligible for fitting.
- Hyperparameter search uses inner chronological folds contained entirely in the fitting period.
- The candidate configuration is frozen before the selection period is read.
- The selected engine is frozen before the outer evaluation period is scored.
- The outer evaluation labels never feed back into tuning or selection.

When reporting the final performance of a chosen engine, use a genuinely prospective holdout collected after the model, parameters, markets, thresholds, and selection rule have been frozen. Keep that holdout sealed until the predeclared sample size is complete.

## Required comparisons

All engines must be scored on identical fixtures and report:
- 1X2: accuracy, Brier, Log Loss, and RPS.
- Over 2.5 and BTTS: accuracy, Brier, and Log Loss.
- Exact Score: Top1, Top5, rank distribution, and MRR.
- Paired uncertainty intervals, with the resampling unit and seed recorded.

Do not rank models on accuracy alone. Any claimed improvement must state absolute percentage-point changes separately from relative changes.

## Production safety

This audit protocol does not change the production Poisson implementation or defaults. No model is promoted or merged based only on tuning or selection performance. A challenger must beat the production reference on the sealed evaluation under predeclared criteria, and all required CI checks must pass.
