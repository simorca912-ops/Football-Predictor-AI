# Engine Specialization Benchmark

Status: protocol and isolated research branch initialized on 2026-12-11.
Branch: `research/engine-specialization-benchmark-20261211`
Base: `audit/historical-2500-walk-forward-20261208` at `0f5926f672bcc921eabd56dc98acc33df5c4f9bd`.

## Objective

Identify which independently reproducible model is strongest for each target market, relative to the frozen original Poisson reference. This is a research-only benchmark. It must not change production code, the production Poisson model, application data, or the separate Poisson Probability Calibration Study.

## Target sample

Target 2,500 to 3,000 unique fixtures. Use the largest verified sample available within the target range. Every model must be evaluated on the exact same fixture IDs and the same pre-kickoff information cutoff. No model receives a larger or easier sample.

The existing historical-2500 workflow is a data-collection/backtest starting point, not proof that every candidate already has 2,500 forecasts. A forecast must be generated from reproducible pre-match inputs; a missing forecast is not imputed.

## Markets

1. Home win.
2. Away win.
3. Over/Under 2.5 goals (one market family; report both directions from the same coherent probability).
4. Both teams to score (Yes).
5. Exact score: Top-5 ranked scorelines.

Draw is retained as a diagnostic component of the coherent 1X2 distribution, even though it is not a standalone target market in this benchmark.

Where a model supplies a joint score distribution, derive home/draw/away, O/U 2.5 and BTTS from that same distribution. Under 2.5 must equal 1 - Over 2.5. Do not double-count Over and Under as independent market hypotheses or separate engine assignments.

## Candidate inventory rules

- Frozen reference: original Poisson.
- Full-match challengers already evidenced in repository history: Engine A, Engine B, Engine C (Negative Binomial, fixed r=6), and Simou Hybrid V3. Each requires its exact source revision and runnable implementation to be pinned before scoring.
- Specialized scoreline candidates evidenced in research artifacts include Dixon-Coles, bivariate Poisson, Conway-Maxwell-Poisson, negative-binomial, Poisson/negative-binomial mixture, empirical-Bayes scoreline adjustment, scoreline probability consensus, temperature scaling, and team/league lambda adjustments. These are not automatically counted as independent all-market engines. A specialist may enter only the market(s) it genuinely predicts and must be labelled as a specialist.
- Additional engine names/versions are added only after source code and a reproducible run are found. Never pad the requested 15–16 count with aliases, parameter variants, duplicate implementations, or unverified recollections.

## Evaluation protocol

1. Freeze fixture manifest, source revision, cutoff, and input hashes before scoring.
2. Group identical kickoff timestamps together. No same-kickoff match may train or tune another.
3. Use a chronological development/tuning split and a final reserved chronological evaluation block. Do not inspect the reserved block during model selection.
4. Use identical fixtures for every eligible candidate-market pair; publish per-market denominators and exclusions.
5. Probability metrics: Brier score and log loss; additionally accuracy, calibration/ECE and reliability bins. For 1X2 also report ranked probability score.
6. Exact score: Top-1 and Top-5 hit rates, rank counts, mean reciprocal rank, exact-score log loss and a proper distribution score where the full score grid is available.
7. Use paired bootstrap intervals, clustered by prediction date and league where feasible. Correct for multiple candidate/market comparisons. Report uncertainty and do not promote a winner on raw accuracy alone.
8. Publish per-market winners and runner-ups, not a single overall champion. Any apparent winner proceeds to a separate stricter confirmation test.

## Current readiness

- Research branch created successfully and isolated from production.
- A 2,500-fixture historical walk-forward script/workflow exists on the base research branch.
- A/B/C and several exact-score research candidates have source artifacts in repository history.
- The 2,500-fixture workflow does not itself supply predictions from every candidate. The next implementation task is to freeze the candidate registry and build a common prediction adapter/output schema before launching the full tournament.
- No 2,500–3,000 multi-engine tournament results are claimed by this protocol document.

## Required output schema

Each row must include: `fixtureId`, `kickoffUtc`, `league`, `cutoffUtc`, `engineId`, `engineVersion`, `sourceCommit`, coherent `homeWin/draw/awayWin` probabilities, `over25/under25/bttsYes` probabilities, ranked `top5ExactScores`, actual score, and input/prediction hashes. Missing or invalid fields cause that engine-fixture row to be excluded and counted transparently.
