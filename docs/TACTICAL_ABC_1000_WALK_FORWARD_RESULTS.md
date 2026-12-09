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

## Subsequent verified work on this branch

- `scripts/trainTacticalResidualModel.ts` now builds 11 team tactical features from the five most recent eligible completed matches and fits separate home/away Poisson residual models.
- The model was frozen on 969 complete historical tuning fixtures. Missing snapshots: 31. Missing tactical history among the used cohort: 0. Additional low-coverage exclusions: 0. Recorded prior-match cutoff exclusions: 0.
- Frozen model SHA-256: `16262c8d68937a2468b018ba9de1420f45f03ed7c1c2b3a463db297ef1929e57`.
- `.github/workflows/tactical-model-freeze.yml` completed successfully and uploaded artifact `tactical-b-frozen-model`.
- `scripts/captureProspectiveTacticalCohort.ts` and `.github/workflows/prospective-tactical-capture.yml` now capture A/B forecasts before kickoff. First successful batch: 20 unique fixtures, all at least six hours before kickoff and with five verified prior matches per team. Run ID: `48335356750`; artifact ID: `16300925806`.
- An independent artifact check confirmed unique event IDs, valid probability ranges, 1X2 normalization, positive lambdas, and five Top-5 score candidates for A and B. The minimum lead time was 7.626 hours.

## Still not implemented or proven

- No valid historical A/B/C walk-forward performance comparison. The previously displayed metrics remain withdrawn.
- No C evaluation: the complete Hybrid V1 implementation and fold-specific transforms remain unavailable.
- No prospective outcomes have been scored yet. Twenty frozen forecasts are the first batch only.
- No independent test suite yet covers every possible future data mutation/leakage path, although the capture script now enforces cutoff, coverage, uniqueness, and probability-consistency assertions.

Therefore no model-performance conclusion is currently supported. Keep the original Poisson engine as the sole production reference.

## Next required steps

1. Implement and test the tactical feature builder using only completed prior matches available before each target's information cutoff.
2. Implement B as a research-only challenger, preserving original Poisson lambdas as the baseline anchor and keeping home advantage unchanged.
3. Reproduce A exactly from the production Poisson implementation.
4. Do not claim C is reproducible until the complete Hybrid V1 pipeline, including preprocessing and fold logic, is recovered.
5. Freeze a candidate and generate A/B predictions for upcoming fixtures before kickoff. Store raw source timestamps, feature vectors, model version/hash, lambdas, all market probabilities, and Top-5 score lists in append-only artifacts.
6. After matches complete, append official outcomes without overwriting predictions. Evaluate only the pre-registered common fixture set.
7. Do not tune, refit, or change the frozen candidate during the prospective evaluation window. Any change starts a new version and a new cohort.
8. No PR, merge, activation, or deployment without separate explicit approval.
