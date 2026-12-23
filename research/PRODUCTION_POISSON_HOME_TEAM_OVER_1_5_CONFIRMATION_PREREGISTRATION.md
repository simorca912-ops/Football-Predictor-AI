# Pre-Registered Independent Confirmation: Production Poisson Home Team Over 1.5

Registration date: 2026-12-23.
Status: pre-registered before the independent cohort is collected and evaluated.

## Question

Can the existing production Poisson core predict **Home Team Over 1.5 goals** (home team scores at least two goals) better than a rolling same-competition base-rate policy on competitions not used in the original discovery dataset?

## Frozen markets

1. Primary new-market candidate: Home Team Over 1.5 goals.
2. Legacy control: Full-time Home Win.

No other market may be promoted from this confirmation run. No odds, bookmaker prices, implied probabilities or quota fields are used.

## Frozen engine

Use the existing source functions read-only:
- computeTeamStrengths
- calculateShrunkPoissonPrediction
- calculateHtFtPoissonPrediction
- buildUnifiedPoissonMatrix

No production source files are changed. No database writes or app integration occur. The production engine is evaluated with goals-only prior records because this independent ESPN dataset does not provide historical xG, congestion, red-card or player-absence inputs; adjustment multipliers remain neutral.

## Independent competitions

These 25 competitions were not part of the original discovery cohort:

mex.1, aus.1, rus.1, gre.1, chn.1, eng.5, sco.2, ned.2, swe.1, arg.2, bra.2, chi.1, uru.1, col.1, per.1, par.1, ecu.1, ven.1, bol.1, jpn.1, hon.1, crc.1, gua.1, slv.1, ind.1.

Target: latest 120 completed fixtures per competition, across ESPN calendar-year endpoints 2026, 2025, 2024 and 2023. Missing results are excluded, never zero-filled.

## Leakage controls

- Each fixture is predicted using only prior completed matches in the same competition and team histories.
- Every source match must be at least six hours before the target kickoff.
- All fixtures on the same UTC date are predicted before any result from that date is added to history.
- At least three prior matches for both teams and at least 20 prior league matches for the rolling baseline.
- Rolling majority baseline probability is calculated only from earlier results in the same competition.
- No fitting, calibration or threshold tuning is performed on this confirmation cohort.

## Pass criteria

A market passes only if all conditions hold:
- At least 1,000 valid out-of-sample predictions.
- Accuracy exceeds the rolling majority-class baseline.
- Brier skill versus the rolling prior-rate probability is positive.
- One-sided paired McNemar test improves over the baseline and Holm-adjusted p < 0.05 across the two pre-registered markets.
- Positive accuracy lift in at least 60% of at least 15 competitions with sufficient sample.

Report Wilson 95% accuracy intervals, Brier, LogLoss, ECE, bootstrap 95% intervals for Brier/LogLoss skill, confidence-filtered coverage and per-competition results.

## Decision rule

A pass identifies a candidate market for further monitoring; it does not automatically change the app, activate a market, or guarantee future accuracy. A fail means the candidate is not promoted on this evidence.
