# Research Protocol: Market vs Engine A Incremental Predictive Value

**Status:** Protocol registered; execution blocked pending eligible raw pre-match odds data.  
**Date:** 2026-12-10  
**Base reference:** `afe946eec6614bede392b50b07674d67a84fe326`  
**Branch:** `research/market-information-value-protocol-20261210`

## Purpose

Test two distinct questions without changing Engine A:

1. **Market adds to Engine A:** Does a market probability improve out-of-sample predictions after Engine A's probabilities are already known?
2. **Engine A adds to the market:** Does Engine A improve out-of-sample predictions after de-vigged market probabilities are already known?

A visible disagreement (for example, Engine A home-win probability 65% versus a materially different market probability) is not itself evidence of predictive value. The test must establish whether one source contributes incremental information on unseen matches.

## Data eligibility gate

No analysis may start until a raw, event-level odds file is available with:

- Fixture ID matching the historical prediction record.
- All three 1X2 prices (home, draw, away) from the same bookmaker/source snapshot, or a documented aggregation rule fixed before analysis.
- Exact odds capture timestamp and kickoff timestamp.
- Strict eligibility: `T_odds <= T_kickoff - 6 hours`.
- Engine A's original 1X2 probabilities recorded before kickoff, with their prediction timestamp.
- Final match result and a reproducible source/provenance record.

Exclude missing, stale, post-cutoff, ambiguous, or unmatched odds. Do not infer missing prices or substitute closing odds. De-vig the 1X2 market probabilities using one predeclared method, applied identically to every match.

## Pre-registered comparisons

On exactly the same eligible fixtures, compare these three predictors:

- **A-only:** frozen Engine A probabilities, unchanged.
- **Market-only:** de-vigged 1X2 market probabilities.
- **Combined:** a small, regularized probability-combination model using both A and market probabilities.

The combined model is research-only. It must not write to production or modify Engine A. Fit it only on an earlier chronological training period, then evaluate once on a later, untouched chronological holdout. Keep fixtures grouped by kickoff time to prevent future information leaking into training. No random splitting across time.

For the two incremental-value questions, compare:
- Combined vs A-only: tests whether market adds information beyond A.
- Combined vs Market-only: tests whether A adds information beyond the market.

The model form, regularization, feature transformations, de-vig method, time split, minimum sample size, and evaluation metrics must be fixed before inspecting holdout outcomes. Do not search thresholds or select a model after seeing holdout results.

## Evaluation

Primary metrics:
- Multiclass Log Loss.
- Multiclass Brier Score.

Secondary diagnostics:
- 1X2 accuracy / hit rate at a fixed argmax rule.
- Calibration by probability bands, with sample counts.
- Performance by predeclared probability bands and competition only where sample sizes are adequate.

Report paired per-fixture metric differences and 95% confidence intervals using a fixture-level paired bootstrap (or another predeclared paired method). Correct for multiple secondary comparisons if several are reported. A claimed improvement must be consistent on both primary proper scoring rules, statistically supported on the untouched holdout, and not caused by a reduced prediction count. Do not promise a 1% or 2% gain in advance.

## Safety and production constraints

- Engine A remains frozen and is the reference.
- Engine B and all production files remain untouched.
- No Engine C or score-distribution experiment is reopened by this protocol.
- Research branch only; no merge, activation, or production deployment.
- Any runner must use `persist: false` and `noProductionStoreWrites: true`.
- No database writes, no production credentials, and no mutation of production manifests.
- If the raw odds file does not meet every eligibility condition, stop and report the missing fields. Do not manufacture a sample.

## Decision rule

Only if the untouched holdout demonstrates a robust, statistically supported improvement should a separate review be proposed. Even then, this protocol does not authorize merging, activating, or changing Engine A. A null or inconclusive result closes the test without changing production.
