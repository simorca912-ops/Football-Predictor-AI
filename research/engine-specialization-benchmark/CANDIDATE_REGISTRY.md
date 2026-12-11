# Candidate Registry

A model is counted only after its source revision, input contract, market outputs and replay are verified. Variants and parameter sweeps are not counted as independent engines.

## Frozen reference

| ID | Candidate | Scope | Status |
|---|---|---|---|
| P0 | Original production Poisson | All markets from one joint score matrix | Frozen reference |

## Full-match challengers

| ID | Candidate | Definition / source | Status |
|---|---|---|---|
| E-A | Engine A | `computeTeamStrengths + calculateShrunkPoissonPrediction + Poisson matrix`; A/B research artifacts | Source candidate; exact commit/replay pending |
| E-B | Engine B | Capped goal-difference preprocessing + shrinkage/rank/Poisson stages | Source candidate; exact commit/replay pending |
| E-C | Engine C | Negative Binomial independent marginals, fixed r=6; source branch `research/engine-c-negative-binomial-r6-20261210` | Screened on tuning and selection; no market winner |
| E-SH3 | Simou Hybrid V3 | Frozen model `simou-hybrid-v3-frozen-2026-12-08`; source commit `1e65712807fbd2f367df068bbee8e42eec7ac182`; residual GLM + Dixon-Coles rho -0.035 + temperature 1.15 | Screened on 478 selection fixtures; no market winner |

## Specialist families

| ID | Candidate family | Source evidence | Potential scope | Status |
|---|---|---|---|---|
| X-A | 1-1 cell multiplier | `scripts/exactScoreCandidatesABC933Audit.ts`, branch `audit/abc-score-candidates-20261208` | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-B | Regularized scoreline softmax, 5 residual features | Same ABC source | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-C | Regularized scoreline softmax, 6 residual features including 1-1 indicator | Same ABC source | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-NBF | Fitted Negative Binomial, separate home/away dispersion | Exact-score NB OOF source adapted to 1,499 tuning rows | Joint scoreline distribution, all derived markets | Screened; watchlist only |
| X-CMP | Conway-Maxwell-Poisson, separate home/away nu | `scripts/exactScoreComPoissonOof.ts` | Joint scoreline distribution, all derived markets | Screened; watchlist only |
| X-TEMP | Exact-score temperature scaling | `scripts/exactScoreTemperatureTrainOnlyAudit.ts` | Probability calibration; ranking unchanged | Screened; no market winner |
| X-DC | Dixon-Coles scoreline dependence | `src/shared/dixonColes.ts`, lambda + DC OOF scripts | Exact score and all markets via joint matrix | Deduplicate against Hybrid V3 |
| X-BIV | Bivariate Poisson | Exact-score candidate audit | Scoreline distribution | Tested; q=0, identical to Poisson, deduplicated |
| X-NB | Negative Binomial fixed/variable dispersion | `scripts/simouNegativeBinomialResearch.py` | Scoreline distribution | Same family as E-C / X-NBF |
| X-MIX | Poisson / Negative-Binomial mixture | Exact-score candidate audit | Scoreline distribution | Tested; weight=1, identical to X-NBF, deduplicated |
| X-EB | Empirical-Bayes scoreline calibration | `scripts/exactScoreEmpiricalBayesCalibrationOof.ts` | Exact-score ranking/distribution | Source/replay pending |
| X-CONS | Scoreline probability consensus | `scripts/scoreline-probability-consensus` audit | Exact-score ranking/distribution | Source/replay pending |
| X-LAMBDA | Team/league lambda adjustments | Team/league lambda and hierarchical-lambda audits | Scoreline distribution; all markets if full matrix retained | Source/replay pending |

## Screened results

- E-C, E-SH3, X-A, X-B and X-C were compared on the same 478 selection fixtures.
- X-NBF, X-CMP and X-TEMP were subsequently screened on the same 478 fixtures. X-NBF and X-CMP show promising unadjusted Brier point estimates, but none of their advantages survive Holm correction across 32 market comparisons.
- Bivariate Poisson fitted q=0 and the Poisson-NB mixture fitted weight=1, so they are not distinct from Poisson and fitted NB respectively.
- 23 missing feature snapshots were excluded, not imputed. All 478 joined feature cutoffs and kickoff instants matched.
- No candidate has been promoted. The reserved 500-match evaluation partition remains unopened.
- Detailed reports: `results/ENGINE_C_NB_R6_TUNING_SCREEN.md`, `results/SELECTION_SCREEN_ENGINE_C_AND_HYBRID_V3.md`, `results/EXPANDED_SELECTION_SCREEN_SIX_CANDIDATES.md`, and `results/ADDITIONAL_SPECIALIST_SELECTION_SCREEN.md`.

## Counting and eligibility rules

- E-C, X-NB and X-NBF are one Negative Binomial family unless implementation/parameter contracts differ materially.
- E-SH3 and X-DC are one family unless feature and parameter contracts differ materially.
- X-A/B/C are three specialist variants from one scoreline family, not three independent full-match engines.
- X-BIV with q=0 and X-MIX with weight=1 are degenerate duplicates, not additional candidates.
- Do not mix provider/LLM judgments with probability-generating mathematical engines without a separately defined protocol.
- The target of 15–16 is not a quota. Do not pad the registry with aliases, duplicate implementations or parameter sweeps.
- Each candidate must record immutable source SHA, inputs, cutoff compliance, supported markets, exact-score grid, deterministic replay, and missing-fixture count before it becomes READY.
