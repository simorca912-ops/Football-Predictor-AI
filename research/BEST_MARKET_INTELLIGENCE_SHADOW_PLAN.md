# Best Market Intelligence: Shadow Feature Plan

Date: 2026-12-23
Status: Research design / implementation plan. Draft only. No production integration or market approval.

## Objective

Turn the per-match best-market research into a separately testable intelligence layer for Simo Kora. The layer may inspect eligible outputs from the existing Poisson engine and either:
1. nominate at most one best-supported market side for a fixture; or
2. abstain when evidence, data coverage, or calibration is insufficient.

This is not a replacement, retraining, or modification of the production Poisson engine.

## Immutable boundaries

- `src/shared/poisson.ts` and all production prediction, probability, ranking, UI, slip, and database paths remain untouched.
- Research/shadow code only until the user explicitly approves a later integration proposal.
- No automatic activation, no merge to production, and no change to existing app outputs.
- No odds, implied odds, bookmaker prices, or quota in features, training, calibration, ranking, thresholds, or scoring.
- Historical forecasts must be generated strictly from information available before kickoff. UTC same-day fixtures are batch-isolated; maintain the six-hour pre-kickoff barrier.
- Missing event statistics remain null, never zero. First-half corners are excluded unless ESPN provides explicit, semantically verified first-half home/away values.
- The current 45,938-fixture archive and its 43,960 eligible walk-forward fixtures are development evidence only, not untouched confirmation.

## Proposed architecture

### Layer A: unchanged Poisson adapter
Read-only adapter over the existing pre-match Poisson probability output. It records source commit, fixture identity, kickoff timestamp, market key, raw probability, and the exact source fields needed to reproduce the forecast. It must not call a modified Poisson implementation or write to production stores.

### Layer B: market eligibility and data-quality gate
For each fixture/market side, validate:
- exact fixture identity and competition/team mapping;
- market definition and complementary-side consistency;
- source coverage and outcome label availability;
- minimum prior history and competition eligibility;
- pre-kickoff timestamp and no-leakage rules.

Ineligible or missing outcomes are excluded, not converted to negative outcomes.

### Layer C: reliability and calibration
Use the already frozen development calibration protocol for the current selector experiment. Any new calibration method must be a separately preregistered challenger, never silently substituted. Calibration and lower confidence bounds use prior-only observations.

### Layer D: per-match selector
Retain the frozen gates unless a new development-only preregistration is approved:
- calibrated probability >= 0.70;
- Wilson lower 95% bound >= 0.65;
- lower bound at least 0.02 above the prior-only baseline for the exact market side.
Select the eligible side with the greatest lower bound; stable tie-break by conservative edge then market key; otherwise abstain.

### Layer E: error intelligence
Produce diagnostic slices without changing probabilities:
- market side and market family;
- competition and season;
- home/away role;
- probability band and calibration bin;
- favorite/underdog proxy derived only from model probabilities, never bookmaker odds;
- team-history depth and data-quality coverage;
- date/time cohort and model confidence band.

Report where false positives, false negatives, overconfidence, and calibration drift concentrate. Require minimum sample sizes and confidence intervals before describing a slice as a stable pattern. No post-hoc slice may be promoted as a feature without a separate development/confirmation protocol.

### Layer F: shadow output
A research-only record per fixture containing selected market or abstention, raw probability, calibrated probability, lower bound, exact-side baseline, edge, reason codes, source snapshot, code SHA, and timestamp. No production database writes in this phase. Store artifacts in CI/research outputs until a separately approved storage design exists.

## Evaluation contract

- Preserve chronological walk-forward and same-UTC-date batch isolation.
- Keep development, calibration, and untouched confirmation cohorts separate.
- Freeze fixture manifest, data snapshot hashes, market catalogue, code SHA, thresholds, and calibration protocol before confirmation.
- Minimum 1,000 untouched OOS selected observations for each individual market before considering market approval.
- For selector-level consideration, require at least 1,000 untouched selected fixtures.
- Report accuracy with Wilson intervals, exact selected-side baseline and paired lift, Brier, LogLoss, ECE/reliability, date-cluster bootstrap intervals, season/competition stability, market concentration, coverage, and abstention.
- Apply Holm correction across preregistered market-family hypotheses.
- Report both aggregate and per-market results; a high hit rate without positive paired lift and proper-score skill is not sufficient.
- No threshold tuning or market-catalogue changes after confirmation outcomes are observed.

## Delivery phases

1. **P0: reproducibility package.** Retain exact eligible fixture manifest, per-fixture prior-only candidate ledger, selected/abstained decision, source hashes, and rerun instructions for the 45,938 archive.
2. **P1: error intelligence evaluator.** Add deterministic, tested diagnostics for error concentration and calibration drift. Diagnostic only; no feature learning or probability changes.
3. **P2: archive expansion and coverage.** Extend ESPN historical seasons and European competitions where complete, stable data exists. Add UEFA Conference League if available. Do not add first-half corners without explicit verified fields.
4. **P3: frozen untouched confirmation.** Freeze the candidate catalogue and method, then collect a later chronological cohort and evaluate once.
5. **P4: shadow integration proposal.** Only after all gates pass, prepare a separate UI/data-flow design for user review. This phase remains non-production until explicit approval.

## Acceptance tests

- Production Poisson and production output snapshots are byte-for-byte unchanged.
- No odds-like fields or dependencies exist in the research evaluator.
- Same-day batch isolation and six-hour barrier tests pass.
- Missing statistics remain null and cannot become zero.
- Repeated runs over the same manifest and source snapshot produce identical ledgers and metrics.
- Every selected pick can be traced to its exact prior-only candidate forecasts and reason codes.
- No market is marked approved unless all preregistered sample, lift, proper-score, calibration, stability, and multiplicity gates pass.

## Current decision

Proceed only with P0/P1 research implementation on this isolated branch. Keep PR #155 Draft and unmerged. Do not modify production files, database, app UI, slips, or activation paths. No market or selector is approved for live use.
