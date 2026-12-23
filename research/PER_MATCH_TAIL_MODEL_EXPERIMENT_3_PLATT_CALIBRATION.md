# Tail Model Experiment 3: Prior-Only Exact-Market Platt Calibration

Date: 2026-12-23  
Status: exploratory development only; not confirmation or approval evidence.

## Question

The raw selector averaged 97.43% stated probability but achieved 96.00% accuracy. This experiment tests whether fitting a separate Platt calibration map for each exact market side, using only earlier candidate predictions and labels, improves the selected probabilities.

## Frozen protocol

- Same frozen ESPN archive and first 1,000 eligible fixtures: 2026-02-14 through 2026-08-30, 20 competitions.
- Same prior-only Poisson score model and candidate market catalogue.
- Each exact market-side calibrator is a regularized Platt map: logit(q) = intercept + slope × logit(p), with ridge shrinkage toward the identity map.
- A market-side calibrator is fitted only after at least 100 earlier observations for that exact market side; otherwise its raw probability is retained.
- Calibration training data consists of earlier out-of-sample candidate predictions, not just the selected market. It is pooled globally by exact market side across competitions.
- All fixtures on the same UTC date form one batch. Same-day labels are added only after all same-day predictions are generated.
- Selector chooses the maximum calibrated probability, with no abstention in this prototype.
- No odds, implied odds, bookmaker prices or quota inputs.

## Results

| Metric | Raw maximum | Prior-only Platt maximum |
|---|---:|---:|
| Correct | 960 / 1,000 | 954 / 1,000 |
| Accuracy | 96.00% | 95.40% |
| Exact selected-side baseline | 94.58% | 94.70% |
| Accuracy lift | +1.42 pp | +0.70 pp |
| Mean stated probability | 97.43% | 95.95% |
| Brier | 0.038863 | 0.044109 |
| Brier skill vs selected-side baseline | +3.31% | +2.86% |
| LogLoss | 0.183211 | 0.192571 |
| LogLoss skill vs selected-side baseline | +26.48% | +33.56% |
| Failed picks | 40 | 46 |

Calibration reduced mean stated confidence and improved LogLoss skill relative to the exact selected-side baseline, but selected-pick accuracy and Brier skill became worse.

## Paired selection changes

- The calibrated selector changed the chosen market on 256 fixtures.
- 10 raw-selector misses became correct.
- 16 previously correct picks became misses.
- Net change: 6 fewer correct picks.
- Exact two-sided McNemar p-value: 0.3269.

The change is not a statistically persuasive improvement. It also changed market concentration:
- Raw selector: Away Team Under 3.5 = 516, Match Over 0.5 = 270, Home Team Under 3.5 = 214.
- Calibrated selector: Match Over 0.5 = 471, Away Team Under 3.5 = 455, Home Team Under 3.5 = 74.

The calibrated selector therefore chose Match Over 0.5 much more often, and its 0-0 failures rose from 9 to 22.

## Calibration bands

| Stated probability | Raw accuracy (n) | Platt accuracy (n) |
|---|---:|---:|
| 90–95% | 92.86% (28) | 94.26% (209) |
| 95–97% | 96.84% (348) | 96.28% (619) |
| 97–99% | 96.19% (499) | 94.00% (150) |
| 99–100% | 93.60% (125) | 90.91% (22) |

The highest probability band remains substantially overconfident. The Platt map reduced the overall mean probability gap but did not solve the tail calibration problem.

## Interpretation

1. Naive per-market Platt calibration is not enough to improve the maximum-probability selector.
2. The calibrator's LogLoss skill improved relative to the exact-side baseline, but accuracy and Brier skill declined.
3. The calibrated maximum shifted heavily toward Match Over 0.5, increasing 0-0 failures.
4. This demonstrates why calibration and market selection must be evaluated separately. A better probability score does not automatically mean a better one-pick-per-match selector.
5. The preregistered lower-confidence-bound and conservative-edge gates remain essential. This prototype had no abstention and is not the final selector.

## Decision and next work

Do not promote this calibration prototype. Next, compare a calibration-aware selector with explicit abstention and uncertainty bounds, using prior-only training and the already preregistered thresholds. Report coverage as well as accuracy, and freeze all choices before a later untouched chronological confirmation set.

No market or model is approved. PR #155 remains Draft and unmerged. No production Poisson, app UI, slips, database or activation settings were changed.
