# Forecast Audit v1: Preregistered Protocol

Status: PRE-REGISTERED / HOLDOUT NOT OPENED
Branch: audit/exact-score-dixon-coles-20261207
Base commit: e7333b1f0881e91b34c62f4ca277c32364b01e35

## Non-negotiable isolation
- This audit is research-only. It must not import from or write to production prediction paths, and it must not change the app's adjustedPoisson output.
- Historical Tournament outputs and runs 47935696004 / 47935695886 are excluded from all v1 fitting, selection, and scoring.
- The previously inspected 931-fixture cohort is not a fresh holdout. It is ineligible for confirmatory claims.
- No candidate may be added, removed, or retuned after the holdout file is frozen.
- The holdout is prospective: predictions must be captured after this preregistration commit (2026-12-07 22:55:41 UTC) and before kickoff; source snapshots must be hashed; outcomes are joined only after settlement. Any earlier prediction is ineligible.
- The holdout may be scored exactly once. A failed/partial run is not silently retried; it is recorded and reviewed before any new cohort is designated.

## Frozen eight experiments
E0 is the unchanged adjustedPoisson reference. The eight pre-registered challengers are:
1. Poisson + de-vigged pre-match 1X2 odds (first priority; skipped if timestamped odds are absent).
2. Poisson score-grid temperature calibration (temperature fitted on calibration partition only).
3. Market-wise isotonic calibration (1X2 one-vs-rest then renormalized; O2.5 and BTTS binary; calibration partition only).
4. Fixed 50/50 ensemble: baseline and the single best eligible expert selected on tuning data only.
5. Tuned-weight ensemble: weights selected from a fixed, declared grid on tuning data only.
6. Time-decay + shrinkage correction, with half-life and shrinkage grid fixed before holdout.
7. Time-weighted Dixon-Coles correction, rho estimated from strictly prior training fixtures only.
8. Bivariate Poisson shared-component correction, dependence estimated from strictly prior training fixtures only.

Optional xG extension is a separately registered addendum, not silently folded into E6/E8: xG must be historical, available before the target kickoff, and transformed into rolling team features using strictly earlier fixtures. A match's own post-match xG is never a pre-match feature.

## Chronological partitions
- Sort unique fixtures by kickoff date; all fixtures on the same UTC date remain in one partition.
- 60% Tuning / 20% Calibration / 20% Holdout by distinct date blocks.
- Tuning selects model family settings and ensemble weights.
- Calibration fits temperature and isotonic mappings. It cannot inspect holdout.
- Holdout remains sealed until the candidate registry, data dictionary, matching report, and code commit are frozen.
- Every forecast must be captured on a UTC calendar day strictly before kickoff day; same-day targets are rejected. All team-form, xG, and dependence estimates use fixtures strictly earlier than the target UTC day.

## Markets and metrics
- 1X2: LogLoss, multiclass Brier, RPS, Accuracy.
- Over 2.5: LogLoss, Brier, Accuracy.
- BTTS: LogLoss, Brier, Accuracy.
- Exact Score: categorical LogLoss; Top-1/Top-3/Top-5 are descriptive only.
- For the requested summary table, Brier and Accuracy are N/A for Exact Score because the registered primary exact-score evaluation is categorical LogLoss only.
- Report every model × market overall and per league, with paired 95% bootstrap confidence intervals versus E0 and Holm-adjusted p-values across the eight registered challengers, separately for every reported proper score and Accuracy error rate. Exact Score uses LogLoss only.
- Report sample size and data coverage per metric; comparisons use identical fixture rows.

## Decision rule
A challenger is eligible only if it improves proper scoring rules on at least 3 of 4 markets, its paired 95% CI for the relevant improvement excludes zero, Holm-adjusted p < 0.05, and the direction is stable in a majority of adequately sampled leagues. Accuracy alone cannot qualify a model. Relative improvement of 1–2% is acceptable only if all statistical and coverage gates pass.

## Required input contract
One row per fixture, with: stable fixture ID; UTC kickoff date; competition ID; canonical home/away team IDs and raw names; pre-kickoff baseline lambdaHome/lambdaAway; settled full-time goals; source snapshot ID/hash and prediction timestamp. Optional odds must include observation timestamp, bookmaker/source, decimal prices and market line. Optional xG must be prior-only rolling team features, not the target fixture's realized xG.

## Match reconciliation
Join only within the same competition and season where possible. Normalize Unicode, case, punctuation, whitespace and known abbreviations, then use an explicit reviewed alias table. Candidate match key: competition + season + UTC date + canonical home team + canonical away team. Kickoff-date tolerance is zero days for final acceptance; a one-day discrepancy is a review queue, never an automatic join. Reject ambiguous duplicate matches, reversed home/away, neutral-venue ambiguity, postponed/rescheduled mismatches, and low-confidence fuzzy matches. Record exact, alias, reviewed-manual and rejected counts.

## Data-source constraints
- Football-Data.co.uk provides downloadable historical odds/results but states free data is for private individuals and not commercial or AI/data-training products. It is not approved for training this app or a future commercial product without written permission.
- Prefer datasets with explicit CC-BY/CC0 terms and retain attribution and source hashes.
- A source's historical xG for the target match is an outcome-side statistic; only earlier-match xG can enter a pre-match rolling feature.
- Do not infer missing odds/xG and do not backfill with current prices.

## Output files
- preregistration: this file
- source manifest and license review
- frozen input manifest (SHA-256 per source file)
- reconciliation report
- tuning/calibration report (no holdout metrics)
- one-time holdout report with all model × market × league metrics, paired CIs, Holm p-values, and calibration diagnostics
- pre-kickoff capture log: npm run audit:capture (uses analyzeMatchPrediction with skipBacktestSave=true and skipAiAnalysis=true; does not write to the app's prediction store)
- settlement and odds-enrichment log: npm run audit:settle
- runner preparation: npm run audit:prepare -- --input artifacts/forecast-audit-v1-ready.json
- before the one-time evaluation, create and commit artifacts/forecast-audit-v1-holdout-claim.json with status=CLAIMED, branch=audit/exact-score-dixon-coles-20261207, the exact SHA-256 inputHash of forecast-audit-v1-ready.json, and claimedAt after preregistration
- one-time evaluation only after that claim is committed: npm run audit:prepare -- --input artifacts/forecast-audit-v1-ready.json --open-holdout
- after the run, commit the automatically updated claim (CONSUMED or FAILED_CONSUMED), local lock file and report; never rerun the same holdout
- run log with branch, commit, timestamps, fixture counts, exclusions, and errors
