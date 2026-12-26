# Football Market Discovery & Best-Pick Research

## Purpose
Discover which pre-match football betting markets the existing Poisson engine can forecast most reliably, rather than optimizing only the current three headline markets. The objective is market discovery, not match-winner prediction.

## Non-negotiable production boundaries
- Research-only. No production source, UI, market ranking, slips, probability path, or database writes are changed.
- `src/shared/poisson.ts` remains the immutable production source of truth.
- No odds, implied odds, bookmaker prices, or quota fields may enter features, model fitting, candidate selection, thresholds, or scoring.
- No automatic activation, no merge, and no production integration without explicit user approval.
- Every historical prediction must be generated using information available before kickoff; same-day fixtures are batched and a six-hour pre-kickoff barrier is enforced.

## Existing evidence to reuse, not repeat
1. PR #101 already evaluated nested chronological challengers on 479 common OOF fixtures for 1X2, Over 2.5, BTTS and exact-score distributions. It did not test the broad market catalogue and is too small to certify a new market at the 1,000-match gate.
2. PR #135 reports an ESPN coverage diagnostic across 220 competitions: 114 passed >=90% complete-match coverage for both corners and yellow cards. Its historical collection contains 6,611 matches, 6,415 complete for both metrics. On common chronological held-out fixtures, the 1,000-match comparison reported Over 9.5 corners accuracy 56.8% for Engine A and Over 3.5 yellow cards accuracy 61.5% for Engines A/C. These are research baselines, not proven market edges; confidence intervals overlapped and the yellow-card models disagreed on proper scoring metrics.
3. PR #140 reports 1,000 common chronological EPL fixtures: Over 9.5 corners Engine A accuracy 56.8%, Brier .2461, LogLoss .6856; Over 3.5 yellow cards Engine A accuracy 61.5%, Brier .2366, LogLoss .6658. The report cautions that accuracy intervals overlap and there is no decisive cards winner.
4. The current UI contains many score-matrix markets and first-/second-half markets. First-half probabilities are currently inferred by splitting full-match lambdas using historical half-time team averages, with a 25%-75% clamp. That is a model assumption, not proof of first-half market calibration.

## In-app catalogue inventory (main branch audit)
The current `src/components/BettingMarketsPage.tsx` contains 31 distinct market keys:
- 1X2: `home`, `draw`, `away`.
- Full-time totals: `o15`, `u15`, `o25`, `u25`, `o35`, `u35`.
- BTTS: `btts`, `nobtts`.
- Result + total combinations: `hw-o25`, `hw-u25`, `hw-u35`, `aw-o25`, `aw-u25`, `aw-u35`.
- First-half team scoring: `fh-home-score`, `fh-away-score`.
- Team scores in both halves: `home-both-halves-yes/no`, `away-both-halves-yes/no`.
- Team wins either half: `home-win-either-half-yes/no`, `away-win-either-half-yes/no`.
- Second-half team scoring: `home-second-score-yes/no`, `away-second-score-yes/no`.

These are 31 keys, not 31 statistically independent outcomes. Several are complements or derived combinations and must be grouped to avoid inflating the number of discoveries or multiple-testing burden. The UI's half-market calculations depend on a split of full-match lambdas and are not historical outcome labels.

## Candidate market inventory
### Directly derivable from full-time score distribution
- Team total goals: Over/Under 0.5, 1.5, 2.5, 3.5 and higher lines where sample supports them.
- Clean sheet by home/away; either team clean sheet.
- Win to nil; team to score at least one/two goals.
- Exact score and score bands (0-1, 2-3, 4+ total goals).
- Odd/even total goals.
- Winning margin bands and both-teams-to-score plus result combinations.
- First team to score only if goal-order/event-time evidence is available; it is not derivable from final score alone.

### Half-specific markets (require genuine half-time score records)
- First-half total goals and home/away team to score in first half.
- Second-half total goals and team to score in second half.
- Team to score in both halves.
- Half-time 1X2 and half-time/full-time combinations.
- A scoreline-derived lambda split is a challenger only and must not be treated as observed half-time truth.

### Independent event-statistics markets (require complete event-stat feeds)
- Total corners and team corners, multiple lines, most corners.
- Total yellow cards and team cards, multiple lines.
- Red cards only if sufficient sample size and consistent definitions exist.
- Missing values remain missing; never coerce absent stats to zero.

## Data admission gates
- Inventory every in-app market key and label, map it to an exact outcome definition, and identify the required source fields.
- Audit source availability by competition and season before modeling.
- For every market, report scheduled fixtures, completed fixtures, numeric outcome coverage, missingness, duplicates, source failures, and team/competition identity joins.
- Do not pool competitions blindly. Establish league/season eligibility from observed coverage and sample size.
- Target >=1,000 eligible out-of-sample fixtures per market before any adoption discussion. Report smaller samples as exploratory only.

## Evaluation protocol
- Freeze a manifest of fixture IDs and pre-kickoff snapshots.
- Walk-forward temporal evaluation only; train/tune strictly on earlier fixtures, evaluate later fixtures once.
- Same-day fixture batches cannot update one another.
- Compare unchanged Poisson where mathematically applicable, a simple league/base-rate baseline, and independent market-specific research challengers where required.
- Report sample size, Accuracy at a predeclared threshold, Brier, LogLoss, calibration/ECE, confidence intervals, and season/competition stability.
- Use paired date-cluster uncertainty estimates and multiple-testing correction when screening many markets.
- Do not select a winner on the final holdout. Keep discovery, development, and untouched confirmation cohorts separate.

## Initial execution order
1. Reconcile the in-app market catalogue with prior audits and remove duplicate/derived market definitions.
2. Reuse PR #135/#140 corners/cards coverage and 1,000-match results; do not rerun without a specific correction or expanded cohort.
3. Audit true half-time score coverage from ESPN before attempting first-half model fitting.
4. Audit score-derived markets from frozen pre-kickoff lambdas and outcomes, with a common fixture manifest.
5. Rank only after coverage and statistical evaluation; a high raw hit rate alone is not an adoption criterion.

## Current decision
This PR records the research contract and inventory only. It adds no app feature, does not change the production engine, and does not authorize any market for live use.