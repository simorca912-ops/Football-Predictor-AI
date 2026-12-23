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
