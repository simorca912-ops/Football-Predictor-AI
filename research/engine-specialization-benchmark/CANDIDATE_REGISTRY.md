# Candidate Registry (initial)

This registry is intentionally conservative. A model is not counted as a tournament entrant until its source revision, inputs, output schema, and deterministic replay are pinned.

## Frozen reference

| ID | Candidate | Scope | Status |
|---|---|---|---|
| P0 | Original Poisson reference | All six markets via one joint score matrix | Reference; frozen |

## Full-match candidates found in repository artifacts

| ID | Candidate | Known definition / artifact | Initial eligibility |
|---|---|---|---|
| E-A | Engine A | Frozen `computeTeamStrengths + calculateShrunkPoissonPrediction + Poisson matrix`; A/B comparison artifact | Candidate; pin exact commit and adapter |
| E-B | Engine B | Capped goal difference + robust goal preprocessing + same shrinkage/rank/Poisson stages | Candidate; pin exact commit and adapter |
| E-C | Engine C | Negative Binomial score distribution, fixed `r=6`, retaining the same home/away lambdas; isolated research branch | Candidate; pin exact commit and adapter |
| E-SH3 | Simou Hybrid V3 | Frozen model artifact and `src/shared/simouHybridV3.ts`; Dixon-Coles research lineage | Candidate; verify exact frozen feature contract and replay |

## Specialist families found in source history

These are market-specific candidate families, not automatically full-match engines. They may compete in Exact Score Top-5 or another market only when their output genuinely supports it.

| ID | Candidate family | Source evidence | Market scope |
|---|---|---|---|
| X-DC | Dixon-Coles scoreline adjustment / fitted rho | `src/shared/dixonColes.ts`, `scripts/lambdaOriginalPlusDixonColesOof.ts` | Scoreline distribution; derive other markets if normalized |
| X-BIV | Bivariate Poisson | Exact-score candidate audit lineage | Exact-score distribution |
| X-CMP | Conway-Maxwell-Poisson | Exact-score candidate audit lineage | Exact-score distribution |
| X-NB | Negative Binomial scoreline model | `scripts/simouNegativeBinomialResearch.py`; Engine C is a separate implementation/version | Scoreline distribution |
| X-MIX | Poisson / Negative-Binomial mixture | Exact-score candidate audit lineage | Exact-score distribution |
| X-EB | Empirical-Bayes scoreline calibration | `scripts/exactScoreEmpiricalBayesCalibrationOof.ts` | Exact-score ranking/distribution |
| X-CONS | Scoreline probability consensus | `scripts/scoreline-probability-consensus` workflow and audit | Exact-score ranking/distribution |
| X-TEMP | Exact-score temperature scaling | Exact-score train-only and walk-forward temperature audits | Exact-score distribution |
| X-LAMBDA | Team/league lambda adjustment variants | Exact-score team/league lambda and hierarchical-lambda audit lineage | Exact-score distribution; all markets only if full matrix retained |

## Important deduplication

- E-C and X-NB must not be counted as two independent ideas until the implementations and parameterizations are shown to differ materially.
- E-SH3 and X-DC may share the same Dixon-Coles core. Treat them as one family unless their feature and parameter contracts differ.
- A/B/C, exact-score-only methods, and provider/LLM systems are different candidate classes. Do not mix provider text judgments with probability-generating mathematical engines without a separately defined protocol.
- The requested 15–16 count is a target inventory size, not a quota. Do not add aliases, parameter sweeps, or duplicate forks to reach it.

## Next registry gate

For each candidate, record: immutable commit SHA, source file(s), required historical inputs, cutoff compliance, market outputs, exact-score grid coverage, deterministic replay result, and missing-fixture count. Only then mark it `READY`.
