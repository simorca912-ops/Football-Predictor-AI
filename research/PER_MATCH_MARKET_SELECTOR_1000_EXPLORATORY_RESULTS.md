# Per-Match Market Selector: 1,000-Fixture Exploratory Run

Date: 2026-12-23
Status: Exploratory development result only. Not an untouched confirmation and not approval evidence.

## Data
- Source: previously collected ESPN public soccer match archive.
- Archive: 5,000 completed fixtures, 25 competitions, 2025-11-24 through 2026-12-22.
- Valid full-time scores: 5,000/5,000.
- Eligible walk-forward predictions in archive: 3,970 after requiring at least 3 earlier matches for each team and 20 earlier league matches.
- Evaluated first 1,000 eligible fixtures in chronological order: 2026-02-14 through 2026-08-30, across 20 competitions.
- Same-UTC-date results were excluded from all rolling team and league histories. Only strictly earlier calendar dates were used.
- No odds, implied odds or bookmaker data used.

## Frozen exploratory model
A simple independent-goals Poisson model was calculated from prior match scores only. Team recent scored/conceded averages used up to the last 10 earlier fixtures, shrunk 50% toward the competition mean; lambdas were clipped to [0.15, 3.5]. A score grid generated 1X2, double chance, BTTS, match total goals and team total goals probabilities. For each fixture, the raw highest-probability market side was selected. The comparator was the prior-only competition frequency for that exact market side, calculated from earlier league results only.

This is a deliberately simple baseline experiment. No calibration layer, no calibration-aware lower confidence bound, no market-specific feature models, and no frozen confirmation selector gates were applied. Therefore this run tests the raw-maximum idea, not the final preregistered selector.

## Results: first 1,000 eligible fixtures

| Metric | Result |
|---|---:|
| Fixtures / picks | 1,000 / 1,000 |
| Raw-selector accuracy | 96.00% |
| Wilson 95% interval | 94.60%–97.05% |
| Exact selected-side prior-only expected accuracy | 94.58% |
| Accuracy lift | +1.42 percentage points |
| Mean selected model probability | 97.43% |
| Mean probability minus observed accuracy | +1.43 percentage points |
| Brier score | 0.03886 |
| Prior-only baseline Brier | 0.04019 |
| Brier skill | +3.31% |
| LogLoss | 0.18321 |
| Prior-only baseline LogLoss | 0.24921 |
| LogLoss skill | +26.48% |

## Which markets did the raw selector choose?

| Selected market side | Picks | Accuracy | Prior-only baseline | Lift |
|---|---:|---:|---:|---:|
| Away team Under 3.5 goals | 516 | 95.16% | 95.82% | -0.67 pp |
| Match Over 0.5 goals | 270 | 96.67% | 93.60% | +3.07 pp |
| Home team Under 3.5 goals | 214 | 97.20% | 92.84% | +4.36 pp |

The raw maximum selector concentrated all 1,000 choices in only three market sides. In particular, Away Team Under 3.5 had negative lift despite frequently carrying the highest raw probability. This is a clear reason not to rank markets by raw probability alone.

## Interpretation
The exploratory result is promising but not sufficient for adoption:
1. Accuracy is high partly because the selected markets have very high prior base rates.
2. The selector improved over the exact selected-market baseline by only 1.42 pp in accuracy.
3. Mean stated probability (97.43%) exceeded realized accuracy (96.00%) by 1.43 pp, indicating overconfidence.
4. One of the three dominant selections underperformed its own baseline.
5. This was a development/exploratory slice, not untouched confirmation; no date-cluster bootstrap or multiplicity-adjusted test was run.

## Next required work
- Build strictly prior-only calibration from earlier out-of-sample forecasts, separately by market family/market side where sample size permits.
- Estimate calibration uncertainty and lower confidence bounds without using the target fixture or same-day outcomes.
- Freeze the selector and thresholds before an untouched later-date confirmation cohort.
- Add corners and yellow cards only after complete-stat archive coverage and exact fixture identity are verified.
- Report coverage/abstentions and per-market/per-competition results; do not promote based on accuracy alone.

## Decision
No market is approved. No production code, Poisson source, UI, slips, database or activation setting was changed. Research only.
