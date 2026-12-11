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
| E-C | Engine C | Negative Binomial independent marginals, fixed r=6; source branch `research/engine-c-negative-binomial-r6-20261210` | Screened on 1,499 tuning + 501 selection fixtures; no market winner |
| E-SH3 | Simou Hybrid V3 | Frozen model `simou-hybrid-v3-frozen-2026-12-08`; source commit `1e65712807fbd2f367df068bbee8e42eec7ac182`; residual GLM + Dixon-Coles rho -0.035 + temperature 1.15 | Screened on all 501 selection fixtures; no market winner |

## Specialist families

| ID | Candidate family | Source evidence | Potential scope | Status |
|---|---|---|---|---|
| X-A | 1-1 cell multiplier | `scripts/exactScoreCandidatesABC933Audit.ts`, branch `audit/abc-score-candidates-20261208` | Joint scoreline distribution | Selected factor=1.00; identical to Poisson, deduplicated |
| X-B | Regularized scoreline softmax, 5 residual features | Same ABC source | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-C | Regularized scoreline softmax, 6 residual features including 1-1 indicator | Same ABC source | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-NBF | Fitted Negative Binomial, separate home/away dispersion | Exact-score NB OOF source adapted to frozen tuning cohort | Joint scoreline distribution, all derived markets | Screened; watchlist only |
| X-CMP | Conway-Maxwell-Poisson, separate home/away nu | `scripts/exactScoreComPoissonOof.ts` | Joint scoreline distribution, all derived markets | Screened; watchlist only |
| X-TEMP | Exact-score temperature scaling | `scripts/exactScoreTemperatureTrainOnlyAudit.ts` | Probability calibration; ranking unchanged | Screened; no market winner |
| X-DC | Dixon-Coles scoreline dependence | `src/shared/dixonColes.ts`, lambda + DC OOF scripts | Exact score and all markets via joint matrix | Deduplicate against Hybrid V3 |
| X-BIV | Bivariate Poisson | Exact-score candidate audit | Scoreline distribution | Tested; q=0, identical to Poisson, deduplicated |
| X-NB | Negative Binomial fixed/variable dispersion | `scripts/simouNegativeBinomialResearch.py` | Scoreline distribution | Same family as E-C / X-NBF |
| X-MIX | Poisson / Negative-Binomial mixture | Exact-score candidate audit | Scoreline distribution | Tested; weight=1, collapses to fitted NB, not a separate mixture |
| X-EB | Empirical-Bayes scoreline calibration | Exact-score research scripts | Exact-score ranking/distribution | Source/replay pending |
| X-CONS | Scoreline probability consensus | Probability-consensus research scripts | Exact-score ranking/distribution | Not yet admitted; separate audit lineage |
| X-LAMBDA | Team/league lambda adjustments | Team/league lambda and hierarchical-lambda audits | Scoreline distribution; all markets if full matrix retained | Not yet admitted; exact input archive required |

## Authoritative screen

- The authoritative cohort is the frozen 2,500-match archive with exact feature snapshot alignment: 1,499 tuning, 501 selection, 500 reserved.
- All 501 selection fixtures joined to features. All information cutoffs and kickoff instants matched. No missing rows.
- Eight distinct challengers were screened against Poisson on the same 501 fixtures: Engine C, Hybrid V3, Scoreline B, Scoreline C, fitted NB, COM-Poisson, temperature, plus the scoreline A/B/C family audit. Scoreline A was degenerate and is not counted as a challenger.
- Bivariate Poisson q=0 is identical to Poisson. The Poisson-NB mixture weight=1 collapses to its NB component. Neither is counted separately.
- No challenger passed Holm correction across 28 primary market comparisons. No market is promoted.
- The reserved 500-match challenger evaluation partition remains unopened.
- Authoritative results: `results/FROZEN_COHORT_EIGHT_CANDIDATE_SCREEN.md` and `DATASET_STATUS.md`.

## Counting and eligibility rules

- E-C and X-NBF are variants of the same Negative Binomial family; report them separately only as fixed-r6 vs fitted-dispersion versions.
- E-SH3 and X-DC are one family unless feature and parameter contracts differ materially.
- X-B/C are specialist scoreline variants, not separate independent full-match engines.
- Do not mix provider/LLM judgments with probability-generating mathematical engines without a separately defined protocol.
- The target of 15–16 is not a quota. Do not pad the registry with aliases, duplicate implementations or parameter sweeps.
- Each candidate must record immutable source SHA, inputs, cutoff compliance, supported markets, exact-score grid, deterministic replay, and missing-fixture count before it becomes READY.
