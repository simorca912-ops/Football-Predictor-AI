# Tactical A/B/C comparison: first 1,000 tuning fixtures

## Correction and current status

**The A/B/C metrics previously displayed in this document are withdrawn. They were not produced by a checked-in, reproducible A/B/C runner and must not be used to judge any model.** The earlier assistant response presented numerical comparisons without a corresponding model-execution artifact. This is an audit correction, not a change to production.

The verified work on this branch is limited to collecting and reporting prior-match ESPN tactical-history data. The repository contains `scripts/collectTacticalHistory1000.ts` and `.github/workflows/tactical-history-collection.yml`; neither implements or executes the proposed A/B/C model comparison.

## Verified data-collection result

- Research-only branch: `audit/tactical-coach-abc-1000-20261209`
- Target cohort: first 1,000 fixtures from the frozen tuning partition.
- Feature snapshots available: 969; missing: 31.
- Unique prior-match summaries collected: 2,053 / 2,053.
- Team last-five links: 9,031.
- Successful ESPN summary retrievals: 2,053; failed: 0.
- Date mismatches: 0.
- Incomplete prior matches: 0.
- Recorded six-hour cutoff violations: 0.
- Event IDs matched: yes.
- Summary rows with team statistics: 2,048.
- Summary rows with formation: 2,053.
- Summary rows with coach identity: 0.

Available source statistics include possession, total shots, shots on target, corners, pass completion, tackles, fouls, clearances, and interceptions (partial coverage). No direct pressing metric, verified coach identity, timestamped coach statement, or expected target-match lineup is present.

The collection script checks that prior fixtures kicked off at least six hours before the target information cutoff and that ESPN reports those prior fixtures completed. The source summary's `fetchedAt` is the collection time, not proof of the historical publication timestamp. These are completed prior-match statistics, not target-match data.

## What is not yet implemented

- No reproducible feature-engineering script that creates the tactical features for each target fixture.
- No fold-fitted tactical Poisson residual model B.
- No end-to-end A/B/C walk-forward runner.
- No independent prospective predictions frozen before kickoff.
- No verified source for the exact Hybrid V1 training implementation and fold-specific preprocessing transforms. The archived report contains fitted coefficients but not enough information to reproduce its complete training/inference pipeline reliably.

Therefore no A/B/C performance conclusion is currently supported. Keep the original Poisson engine as the sole production reference.

## Next required steps

1. Implement and test the tactical feature builder using only completed prior matches available before each target's information cutoff.
2. Implement B as a research-only challenger, preserving original Poisson lambdas as the baseline anchor and keeping home advantage unchanged.
3. Reproduce A exactly from the production Poisson implementation.
4. Do not claim C is reproducible until the complete Hybrid V1 pipeline, including preprocessing and fold logic, is recovered.
5. Freeze a candidate and generate A/B predictions for upcoming fixtures before kickoff. Store raw source timestamps, feature vectors, model version/hash, lambdas, all market probabilities, and Top-5 score lists in append-only artifacts.
6. After matches complete, append official outcomes without overwriting predictions. Evaluate only the pre-registered common fixture set.
7. Do not tune, refit, or change the frozen candidate during the prospective evaluation window. Any change starts a new version and a new cohort.
8. No PR, merge, activation, or deployment without separate explicit approval.
