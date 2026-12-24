# Expanded ESPN Archive: Reproducibility Audit and Corrected Development Results

Date: 2026-12-23  
Status: DEVELOPMENT WALK-FORWARD ONLY / NOT CONFIRMATION / NO MARKET APPROVED

## Reproducibility package

The P0 workflow successfully produced a machine-readable, full-fixture package.

- Workflow run: [51465847629](https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51465847629)
- Source commit: `73f4f53465eba62d2eda6fb30d3e2797e4db44cc`
- Artifact: `best-market-intelligence-p0-reproducibility` (ID `17718229418`)
- Artifact ZIP SHA-256: `88d584dbf4951683b3a9fffa560123c5272a150764e8b98bab8e135602da2a6b`
- Artifact ZIP SHA-256: `e13e74b2c6b60bebeaaf5f0cbe9f25f1bc851abdec925317f91cff93413c3443`
- Expanded ESPN JSON SHA-256: `4d2c405c980d4e8378f116a9fc35b211f4dbb9531b2976b4eb028f50412d17ee`
- Frozen ESPN JSON SHA-256: `364ad2ecb00dadbc59ad3a3d90f9756a79f66d997641722363ecbfde863db642`
- Ledger builder SHA-256: `7af5e99c91646a786dea1006ac279a6ea342fd8c2571f22aafaef92a67c3c304`

The artifact contains:
1. `eligible-fixture-manifest.csv`: one row for every archive fixture, eligibility and exclusion reason, selected market or abstention.
2. `prior-only-candidate-ledger.jsonl.gz`: all 34 exact market-side candidate records per eligible fixture, with raw Poisson probability, prior reliability-bin count, calibrated probability, Wilson lower bound, exact-side prior baseline, observed label, gate status and selected flag.
3. `reproducibility-metadata.json`: source hashes, code hash, thresholds and temporal rule.
4. `summary.json`: aggregate, market and competition metrics, date-cluster bootstrap, and manifest/ledger consistency checks.
5. `selected-picks-error-intelligence.csv` and `error-intelligence.json`: selected-only descriptive error slices.

Integrity checks passed:
- 45,938 unique fixture IDs.
- 43,960 eligible fixtures.
- 1,494,640 candidate ledger rows (= 43,960 × 34).
- 39,768 selected rows in the ledger, matching 39,768 selected fixtures in the manifest.
- 4,192 abstentions.
- No missing or duplicate ESPN event IDs in the combined archive.

## Corrected aggregate development results

| Measure | Reproducible result |
|---|---:|
| Eligible fixtures | 43,960 |
| Selected picks | 39,768 |
| Abstentions | 4,192 |
| Coverage | 90.46% |
| Accuracy | 88.39% |
| Wilson 95% interval | 88.07%–88.70% |
| Exact selected-side prior baseline | 84.19% |
| Accuracy lift | +4.21 pp |
| Mean calibrated probability | 89.27% |
| Mean Wilson lower bound | 88.16% |
| Brier | 0.09517 |
| Brier skill vs exact-side baseline | +2.27% |
| LogLoss | 0.32326 |
| LogLoss skill vs exact-side baseline | +3.09% |
| ECE (10 equal-width bins) | 0.00878 |

Date-cluster bootstrap (3,000 replicates, seed 20261223, 1,796 dates with picks):
- Accuracy 95% interval: 88.05%–88.72%.
- Lift 95% interval: +3.90 to +4.48 percentage points.

## Corrected selected-pick breakdown

| Exact market side | Picks | Accuracy | Prior baseline | Lift |
|---|---:|---:|---:|---:|
| Away Over 0.5 team goals | 1,959 | 76.47% | 68.91% | +7.56 pp |
| Away Under 1.5 team goals | 301 | 68.11% | 68.86% | -0.76 pp |
| Away Under 2.5 team goals | 5,471 | 92.01% | 87.17% | +4.84 pp |
| Away Under 3.5 team goals | 6,583 | 97.24% | 94.22% | +3.02 pp |
| 12 (either team wins) | 1,061 | 71.82% | 67.88% | +3.94 pp |
| 1X (home win or draw) | 2,458 | 77.05% | 70.67% | +6.38 pp |
| X2 (draw or away win) | 162 | 71.60% | 58.90% | +12.71 pp |
| Home Over 0.5 team goals | 4,648 | 81.97% | 76.35% | +5.62 pp |
| Home Under 1.5 team goals | 213 | 69.48% | 62.42% | +7.06 pp |
| Home Under 2.5 team goals | 3,178 | 86.72% | 82.36% | +4.36 pp |
| Home Under 3.5 team goals | 8,116 | 95.85% | 91.49% | +4.35 pp |
| Match Over 0.5 total goals | 3,512 | 90.58% | 89.22% | +1.36 pp |
| Match Over 1.5 total goals | 1,553 | 72.05% | 70.93% | +1.13 pp |
| Match Under 3.5 total goals | 173 | 68.79% | 69.23% | -0.45 pp |
| Match Under 4.5 total goals | 380 | 86.84% | 83.93% | +2.91 pp |

Ten exact market sides reached 1,000 picks in this development walk-forward; five did not. This is not the required 1,000 untouched out-of-sample picks per market.

Two selected market sides have negative aggregate development lift (Away Under 1.5 and Match Under 3.5). This is a useful warning: passing per-pick gates does not guarantee positive aggregate performance for every market side. Those markets must remain under error analysis and independent confirmation, not promotion.

## P1: selected-pick error intelligence

The same workflow also ran the descriptive error evaluator successfully on all 39,768 selected picks. It does not fit models or change probabilities.

- Selected picks examined: 39,768.
- Misses: 4,616 (11.61%).
- The three probability bands all show some overconfidence, strongest in the 0.70–0.80 band:
  
| Calibrated probability band | Picks | Accuracy | Mean-prediction gap (observed minus predicted) | Lift vs baseline |
|---|---:|---:|---:|---:|
| 0.70–0.80 | 7,393 | 73.70% | -2.00 pp | +4.52 pp |
| 0.80–0.90 | 8,785 | 83.95% | -1.42 pp | +5.12 pp |
| 0.90–1.00 | 23,590 | 94.65% | -0.33 pp | +3.77 pp |

Selected-pick slices by market family:

| Family | Picks | Accuracy | Calibration gap | Lift |
|---|---:|---:|---:|---:|
| Away-team goals | 14,314 | 91.78% | -0.32 pp | +4.26 pp |
| Home-team goals | 16,155 | 89.71% | -0.41 pp | +4.76 pp |
| Double chance | 3,681 | 75.31% | -1.80 pp | +5.96 pp |
| Match totals | 5,618 | 84.53% | -3.05 pp | +1.34 pp |

The match-role group (match totals, double chance and other match-level selections) has 9,299 picks, 80.88% accuracy and a -2.56 pp observed-minus-predicted gap. This makes match-level markets a priority for further diagnostic work, not a reason to alter the model immediately.

Competition slices are descriptive only. All 25 competitions have positive aggregate lift in this development sample, but the lowest lifts among substantial samples include France Ligue 2 (+1.04 pp; 1,769 picks), England Championship (+2.32 pp; 2,220), USA MLS (+2.46 pp; 2,200), UEFA Champions League (+2.61 pp; 678) and Spain Segunda (+2.82 pp; 2,097). Differences may reflect competition mix and selection composition; they are not causal findings.

The selected-only diagnostics also confirm that some exact market sides can improve hit rate while worsening probability scores. Away Under 1.5 and Match Under 3.5 have negative accuracy lift. Match Over 0.5 and Match Over 1.5 have small positive accuracy lift but negative Brier and LogLoss skill versus their exact-side baselines. This is a reason to retain Brier/LogLoss as gates, rather than ranking by hit rate alone.

Missing diagnostic dimensions (season label, history band and data-coverage band) remain `unknown` because the source archive does not provide validated values for them. They are not inferred. The evaluator cannot estimate false negatives because it sees selected picks, not a complete independently adjudicated universe of positive opportunities. All slices are exploratory, and slices below 50 observations are marked small-sample.

## Reconciliation with the earlier report

The earlier version of this report stated 39,758 picks, 88.41% accuracy, +4.25 pp lift, Brier 0.09510 and LogLoss 0.32320. The retained P0 ledger now produces 39,768 picks and slightly different aggregate and per-market values.

The earlier aggregate and per-market figures are therefore **withdrawn / superseded pending reconciliation**. The reproducible artifact and its hashes above are the current source for this development run. Do not combine the old and corrected figures or present either as confirmation evidence.

## Frozen rules and decision

The original rules remain unchanged:
- Same prior-only Poisson model and 34 exact market sides.
- Same 5-percentage-point reliability bins and minimum 100 prior observations per exact market-side/bin.
- Same gates: calibrated probability >= 0.70, Wilson lower 95% >= 0.65, and lower bound at least 0.02 above the exact-side prior competition baseline.
- Highest Wilson lower bound wins; otherwise abstain.
- Rolling competition baseline uses the last 1,000 prior competition fixtures.
- Same-UTC-date outcomes are withheld until all fixtures in that date batch are forecast.
- No odds, implied odds, bookmaker prices or quotas.

Limitations:
1. This is development walk-forward, not an untouched temporal confirmation.
2. No paired market-family inference or Holm correction is included in this report.
3. The 1,000-pick gate must be satisfied on untouched confirmation data, separately for each exact market side.
4. No corners or first-half corners are included: the current ESPN archive does not contain a complete verified match-level corner outcome set, and the sampled first-half corner fields were absent.
5. This does not authorize any production change.

Decision: keep PR #155 and PR #156 Draft and unmerged. Keep the original production Poisson, app output, slips and database unchanged. No market is approved.


## First market-qualification layer experiment (development only)

A separate research-only qualification gate was added above the existing Best Market selector. It does not modify Poisson probabilities, the 34-market candidate catalogue, the production app, or the original selector. This first experiment is deliberately a **filter-only test**: it evaluates whether to keep or abstain from each of the existing selector's picks. It does not yet re-rank all 34 candidates or substitute a different market when the original pick is rejected.

Frozen qualification rules for this experiment:
- At least 300 prior selected picks for the same exact market side.
- Prior Wilson lower 95% confidence bound at least 65%.
- Prior accuracy lift at least 2 percentage points above that exact-side baseline.
- Positive prior Brier skill and positive prior LogLoss skill against the exact-side baseline.
- All qualification decisions are prior-only. Outcomes from a UTC date are appended to the learning state only after every selected pick on that UTC date has been evaluated.

The reproducible GitHub Actions run completed successfully:
- Run: [51467785414](https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51467785414)
- Commit: `7f59d146ef0f67448f38ca4a2af7129b729e1780`
- Artifact: `17720690096`, `best-market-intelligence-p0-reproducibility`
- Artifact SHA-256: `ecc174494606cb654d01c6a5ca46118435875f14d6cd86ec87cd8b8439e6bc9a`
- The P0 ledger rebuild, descriptive error analysis, qualification comparison, qualification unit tests and artifact upload all passed.

Aggregate comparison on the same 39,768 baseline-selected picks:

| Metric | Original selector | After qualification | Change |
|---|---:|---:|---:|
| Picks retained | 39,768 | 31,775 | -7,993 |
| Coverage of original picks | 100% | 79.90% | -20.10 pp |
| Correct | 35,152 | 28,574 | -6,578 |
| Errors | 4,616 | 3,201 | -1,415 |
| Accuracy | 88.39% | 89.93% | +1.53 pp |
| Wilson lower 95% | 88.07% | 89.59% | +1.52 pp |
| Brier | 0.09517 | 0.08474 | -0.01043 |
| LogLoss | 0.32326 | 0.29570 | -0.02756 |
| ECE (10 bins) | 0.00878 | 0.00525 | -0.00353 |

The layer rejected 7,993 of the original picks. Those rejected picks contained 1,415 errors (17.70% of rejected picks) and 6,578 correct outcomes. It therefore removed 30.65% of the original errors while abstaining on 20.10% of original picks. The retained set's error rate was 10.07%, compared with 11.61% before filtering.

A paired UTC-date-cluster bootstrap (3,000 resamples, seed 20261223, 1,796 UTC dates) on the same filter-only comparison gave:
- Accuracy difference: +1.53 pp; 95% percentile interval +1.33 to +1.76 pp.
- Brier difference: -0.01043; 95% interval -0.01187 to -0.00906.
- LogLoss difference: -0.02756; 95% interval -0.03143 to -0.02390.
- ECE difference: -0.00353; 95% interval -0.00522 to -0.00149.

These intervals describe this historical development stream only. The bootstrap resamples UTC dates after the qualification decisions have been generated; it is not an untouched prospective confirmation and does not account for every source of model-selection uncertainty.

Market-level behaviour is mixed, which is why no market is approved. Ten of the 15 exact market sides ever selected by the baseline selector retained at least one qualified pick; five retained none. Among the ten with qualified picks, only four had higher accuracy after filtering; six had slightly lower accuracy. Examples of declines include DC 1X2 (-0.95 pp), Match Over 0.5 (-0.38 pp) and Match Under 4.5 (-1.84 pp). This confirms that aggregate improvement must not be generalized to every market.

### Interpretation and next experiment

The first result is promising for a **take-or-abstain filter**: aggregate accuracy and all three probability scores improved while retaining about 80% of baseline selections. It is not evidence that the layer can yet find the best alternative among all 34 candidate market sides. The next research iteration should apply the frozen prior-only qualification checks to every eligible candidate side, then:
1. select the highest-ranked qualified candidate for a fixture, or abstain if none qualify;
2. compare that candidate-level selector against both the original selector and the filter-only result on identical fixtures;
3. report coverage, accuracy, Brier, LogLoss, ECE and date-cluster uncertainty overall and per exact market side;
4. keep the 1,000 untouched out-of-sample picks per exact market side as the final confirmation requirement.

This run is still development data because the archive has already been inspected. No untouched confirmation has started, no market is approved, and no production activation is permitted.


## Candidate-level qualification across the 34-side catalogue

The candidate-level experiment applied the prior-only quality gate to every candidate row that first passed the original selector's frozen eligibility rules. It then re-ranked surviving candidates using the original ranking (Wilson lower bound, conservative edge, market key), selected at most one market per fixture, and abstained when no candidate survived. This tests alternate-market substitution, not merely filtering the original pick.

The reproducible workflow including both candidate-level variants completed successfully:
- Run: [51469232384](https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51469232384)
- Commit: `cd417d6758335e851f64530569d0e5215760ed91`
- Artifact: `17720760900`
- Artifact SHA-256: `5084d06578eaf222cb9a32dbeb739c088430eaa6eb5819563a560e6f863a063a`
- P0 rebuild, filter-only tests, candidate-substitution tests, market-bin tests and artifact upload all passed.

### Variant A: market-side aggregate history

| Metric | Original selector | Candidate-level gate | Change |
|---|---:|---:|---:|
| Eligible fixtures | 43,960 | 43,960 | same |
| Selected picks | 39,768 | 37,349 | -2,419 |
| Coverage | 90.46% | 84.96% | -5.50 pp |
| Abstentions | 4,192 | 6,611 | +2,419 |
| Accuracy | 88.39% | 88.02% | -0.37 pp |
| Errors | 4,616 | 4,473 | -143 |
| Brier | 0.09517 | 0.09753 | +0.00237 (worse) |
| LogLoss | 0.32326 | 0.32896 | +0.00570 (worse) |
| ECE (10 bins) | 0.00878 | 0.00817 | -0.00061 (better) |
| Market switches vs original | — | 2,981 | — |

This candidate-substitution approach did **not** improve overall accuracy, Brier or LogLoss. It removed only 143 errors while selecting 2,419 fewer fixtures. Per-market results were mixed, with notable declines for Double Chance 12 (-2.54 pp) and Home Under 1.5 (-4.73 pp). It is not suitable for adoption in its current form.

### Variant B: market-side × 5-percentage-point reliability-bin history

This diagnostic requires at least 100 prior eligible candidate opportunities for the exact market side and original Poisson reliability bin, while retaining the same prior Wilson, lift, Brier and LogLoss gates. The 100-observation minimum matches the existing frozen calibration-bin minimum.

| Metric | Original selector | Market-bin candidate gate | Change |
|---|---:|---:|---:|
| Selected picks | 39,768 | 36,829 | -2,939 |
| Coverage of 43,960 eligible fixtures | 90.46% | 83.78% | -6.68 pp |
| Abstentions | 4,192 | 7,131 | +2,939 |
| Accuracy | 88.39% | 88.45% | +0.06 pp |
| Errors | 4,616 | 4,253 | -363 |
| Brier | 0.09517 | 0.09453 | -0.00064 (better) |
| LogLoss | 0.32326 | 0.32090 | -0.00236 (better) |
| ECE (10 bins) | 0.00878 | 0.00784 | -0.00093 (better) |
| Market switches vs original | — | 2,709 | — |

A paired UTC-date-cluster bootstrap (3,000 resamples, seed 20261224, 1,796 date clusters) gives:
- Accuracy difference: +0.06 pp; 95% interval -0.14 to +0.26 pp.
- Brier difference: -0.00064; 95% interval -0.00184 to +0.00056.
- LogLoss difference: -0.00236; 95% interval -0.00539 to +0.00063.
- ECE difference: -0.00093; 95% interval -0.00245 to +0.00127.

All four intervals include zero. The small point improvements therefore do not establish a reliable gain. Per-market behaviour is again mixed; for example, Home Under 1.5 declined by 6.28 pp and Match Under 3.5 by 5.15 pp. This variant is also not suitable for adoption.

### Decision from the three experiments

The experiments answer different questions:
- **Filter-only qualification** is the strongest development result so far. It keeps the original selected market and abstains when the evidence gate fails. It improved aggregate accuracy by 1.53 pp and improved Brier, LogLoss and ECE, retaining 79.90% of original selections. Its date-cluster accuracy interval was +1.33 to +1.76 pp.
- **Candidate substitution using market-side aggregate history** did not improve accuracy or probability scores.
- **Candidate substitution using market-side × probability-bin history** showed only tiny point improvements, with date-cluster intervals including zero.

Therefore, keep filter-only as the leading research candidate, but do not activate it. Do not adopt either candidate-substitution variant. The archive has already been used for development, so none of these findings is untouched confirmation. The 1,000 untouched OOS picks per exact market side and all existing confirmation gates remain mandatory. No market is approved; no production integration is allowed; the original Poisson and app remain unchanged.
