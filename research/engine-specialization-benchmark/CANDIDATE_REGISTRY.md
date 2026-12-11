# Candidate Registry

A model is counted only after its source revision, input contract, market outputs and replay are verified. Variants and parameter sweeps are not counted as independent engines unless their model definitions materially differ.

## Frozen reference

| ID | Candidate | Scope | Status |
|---|---|---|---|
| P0 / Engine A | Original production Poisson | All markets from one joint score matrix | Frozen reference; Engine A is not counted as a separate challenger |

## Full-match challengers

| ID | Candidate | Definition / source | Status |
|---|---|---|---|
| E-B | Engine B v0.3.0 | Source branch `research/engine-b-gentle-smoothing-20261209`, commit `afe946eec6614bede392b50b07674d67a84fe326`; close-lambda draw awareness and gentle probability smoothing | Screened on all 501 selection fixtures; no market winner |
| E-C | Engine C | Negative Binomial independent marginals, fixed r=6; source branch `research/engine-c-negative-binomial-r6-20261210` | Screened on frozen tuning/selection; no market winner |
| E-SH3 | Simou Hybrid V3 | Frozen model `simou-hybrid-v3-frozen-2026-12-08`; source commit `1e65712807fbd2f367df068bbee8e42eec7ac182`; residual GLM + Dixon-Coles rho -0.035 + temperature 1.15 | Screened on all 501 selection fixtures; no market winner |
| CC-V5S | Competition Context V5 Snapshot | Six context features, ridge=1, alpha=1; snapshot adaptation | Screened; not an exact full-history replay; no market winner |
| CC-V3ES | Competition Context V3-Elo Snapshot | V5 snapshot features plus Elo difference, ridge=1, alpha=1 | Screened; not an exact full-history replay; no market winner |
| CC-V2BS | Competition Context V2 Blend Snapshot | Six context features, ridge=1, alpha=0.1 selected on three expanding training folds | Screened; snapshot adaptation; no market winner |
| CC-V3EBS | Competition Context V3-Elo Blend Snapshot | Elo-extended context features, ridge=1, alpha=0.1 selected on three expanding training folds | Screened; snapshot adaptation; no market winner |

## Specialist families

| ID | Candidate family | Source evidence | Potential scope | Status |
|---|---|---|---|---|
| X-A | 1-1 cell multiplier | `scripts/exactScoreCandidatesABC933Audit.ts`, branch `audit/abc-score-candidates-20261208` | Joint scoreline distribution | Selected factor=1.00; identical to Poisson, deduplicated |
| X-B | Regularized scoreline softmax, 5 residual features | Same ABC source | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-C | Regularized scoreline softmax, 6 residual features including 1-1 indicator | Same ABC source | Joint scoreline distribution, all derived markets | Screened; no promotion |
| X-NBF | Fitted Negative Binomial, separate home/away dispersion | Exact-score NB OOF source adapted to frozen tuning cohort | Joint scoreline distribution, all derived markets | Screened; watchlist only |
| X-CMP | Conway-Maxwell-Poisson, separate home/away nu | `scripts/exactScoreComPoissonOof.ts` | Joint scoreline distribution, all derived markets | Screened; watchlist only |
| X-TEMP | Exact-score temperature scaling | `scripts/exactScoreTemperatureTrainOnlyAudit.ts` | Probability calibration; ranking unchanged | Screened; no market winner |
| X-EB | Empirical-Bayes scoreline cell shrinkage, 0-0 through 5-5 | Empirical-Bayes ranker formula adapted to frozen tuning cohort; selected k=50 | Exact-score ranking and all derived markets | Screened; watchlist only, Top-5 gain not statistically resolved |
| X-ZIP | Mean-preserving zero-inflated Poisson | Separate home/away structural-zero parameters fitted on tuning; piHome=0, piAway=0.015 | Joint scoreline distribution, all derived markets | Screened; small unadjusted gains, no corrected winner |
| X-DC | Dixon-Coles scoreline dependence | `src/shared/dixonColes.ts`, lambda + DC OOF scripts | Exact score and all markets via joint matrix | Hybrid V3 component; standalone rho rejected |
| X-BIV | Bivariate Poisson | Exact-score candidate audit | Scoreline distribution | Tested; q=0, identical to Poisson, deduplicated |
| X-NB | Negative Binomial fixed/variable dispersion | `scripts/simouNegativeBinomialResearch.py` | Scoreline distribution | Same family as E-C / X-NBF |
| X-MIX | Poisson / Negative-Binomial mixture | Exact-score candidate audit | Scoreline distribution | Tested; weight=1, collapses to its NB component |
| X-CONS | Scoreline probability consensus | Probability-consensus research scripts | Exact-score ranking/distribution | Not yet admitted; exact source revision and independent replay pending |
| X-LAMBDA | Team/league lambda adjustments | Team/league lambda and hierarchical-lambda audits | Scoreline distribution; all markets if full matrix retained | Not yet admitted; exact input archive required |

## Rejected direct market models

| ID | Candidate | Scope | Result |
|---|---|---|---|
| M-1X2 | Context multinomial logistic GLM | Home/draw/away | Worse 1X2 Brier, log loss and accuracy than Poisson |
| M-OU | Context Over 2.5 logistic GLM | Over/Under | Worse Brier, log loss and accuracy than Poisson |
| M-BTTS | Context BTTS logistic GLM | Both teams score | Worse Brier, log loss and accuracy than Poisson |
| M-DC | Standalone Dixon-Coles rho correction | Joint scoreline distribution | Worse home and BTTS scores, worse Top-5/MRR; rejected |

## Authoritative screen

- Authoritative cohort: exact frozen 2,500-match archive with matching feature snapshots: 1,499 tuning, 501 selection, 500 reserved.
- All 2,500 feature snapshots join to all 2,500 backtest fixtures. All 501 selection cutoffs and kickoff instants match exactly.
- Fourteen challengers were screened against Poisson on the same 501 fixtures: Engine B, Engine C, Hybrid V3, Scoreline B, Scoreline C, fitted NB, COM-Poisson, temperature scaling, Empirical Bayes, Zero-Inflated Poisson, and four Competition Context snapshot adaptations. The main results table therefore contains fifteen models including the Poisson reference.
- Three direct market GLMs and standalone Dixon-Coles were also screened and rejected.
- Scoreline A multiplier=1, Bivariate Poisson q=0 and the Poisson-NB mixture weight=1 are degenerate/duplicate configurations and are not counted as independent challengers.
- No challenger passed Holm correction across 56 primary market comparisons. No market is promoted.
- The reserved 500-match challenger evaluation partition remains unopened.
- Authoritative results: `results/FROZEN_COHORT_FIFTEEN_MODEL_SCREEN.md`, `results/MARKET_LEADERBOARD.md`, `results/COMPETITION_CONTEXT_SNAPSHOT_ADAPTATION_SCREEN.md`, `results/FROZEN_COHORT_ENGINE_C_TUNING_SCREEN.md`, `results/ENGINE_B_V0_3_0_SCREEN.md`, `results/EMPIRICAL_BAYES_SCORELINE_SCREEN.md`, `results/ZERO_INFLATED_POISSON_SCREEN.md`, `results/DIRECT_MARKET_GLM_SCREEN.md`, and `results/DIXON_COLES_ONLY_SCREEN.md`.

## Counting and eligibility rules

- E-C and X-NBF are variants of the same Negative Binomial family; report them separately only as fixed-r6 vs fitted-dispersion versions.
- E-SH3 and X-DC are one family unless feature and parameter contracts differ materially.
- X-B/C are specialist scoreline variants, not separate independent full-match engines.
- The four Competition Context variants are snapshot adaptations, not exact full-history reproductions. Keep that distinction in any future reports.
- X-ZIP is a separate distribution family, but its current gains are tiny and not multiplicity-robust.
- Do not mix provider/LLM judgments with probability-generating mathematical engines without a separately defined protocol.
- The target of 15–16 is not a quota. Do not pad the registry with aliases, duplicate implementations or parameter sweeps.
- Each candidate must record immutable source SHA, inputs, cutoff compliance, supported markets, exact-score grid, deterministic replay, and missing-fixture count before it becomes READY.
