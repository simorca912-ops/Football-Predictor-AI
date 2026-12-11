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
| X-DC | Dixon-Coles scoreline dependence | `src/shared/dixonColes.ts`, lambda + DC OOF scripts | Exact score and all markets via joint matrix | Deduplicate against Hybrid V3 |
| X-BIV | Bivariate Poisson | Exact-score candidate audit | Scoreline distribution | Source/replay pending |
| X-CMP | Conway-Maxwell-Poisson | Exact-score candidate audit | Scoreline distribution | Source/replay pending |
| X-NB | Negative Binomial scoreline | `scripts/simouNegativeBinomialResearch.py` | Scoreline distribution | Same family as E-C until proven distinct |
| X-MIX | Poisson / Negative-Binomial mixture | Exact-score candidate audit | Scoreline distribution | Source/replay pending |
| X-EB | Empirical-Bayes scoreline calibration | `scripts/exactScoreEmpiricalBayesCalibrationOof.ts` | Exact-score ranking/distribution | Source/replay pending |
| X-CONS | Scoreline probability consensus | `scripts/scoreline-probability-consensus` audit | Exact-score ranking/distribution | Source/replay pending |
| X-TEMP | Exact-score temperature scaling | Train-only and walk-forward temperature audits | Exact-score distribution | Source/replay pending |
| X-LAMBDA | Team/league lambda adjustments | Team/league lambda and hierarchical-lambda audits | Scoreline distribution; all markets if full matrix retained | Source/replay pending |

## Screened results

- E-C tuning screen: 1,499 matches, 29 leagues. It did not establish a market advantage; exact-score MRR favoured Poisson.
- E-C and E-SH3 selection screen: 478 common fixtures out of 501 selection rows. 23 missing feature snapshots were excluded, not imputed. All 478 cutoffs and kickoff instants matched.
- X-A/X-B/X-C were fitted only on the 1,499 tuning fixtures and evaluated on the same 478 selection fixtures. X-A multiplier 1.10 was selected by three chronological folds; X-B/X-C used pre-specified ridge 0.5.
- Across the six scored models, no candidate established a multiple-comparison-adjusted market advantage. The reserved 500-match evaluation partition remains unopened.
- Detailed reports: `results/ENGINE_C_NB_R6_TUNING_SCREEN.md`, `results/SELECTION_SCREEN_ENGINE_C_AND_HYBRID_V3.md`, and `results/EXPANDED_SELECTION_SCREEN_SIX_CANDIDATES.md`.

## Counting and eligibility rules

- E-C and X-NB are one family unless implementation/parameter contracts differ materially.
- E-SH3 and X-DC are one family unless feature and parameter contracts differ materially.
- X-A/B/C are three specialist variants from one scoreline family, not three independent full-match engines.
- Do not mix provider/LLM judgments with probability-generating mathematical engines without a separately defined protocol.
- The target of 15–16 is not a quota. Do not pad the registry with aliases, duplicate implementations or parameter sweeps.
- Each candidate must record immutable source SHA, inputs, cutoff compliance, supported markets, exact-score grid, deterministic replay, and missing-fixture count before it becomes READY.
