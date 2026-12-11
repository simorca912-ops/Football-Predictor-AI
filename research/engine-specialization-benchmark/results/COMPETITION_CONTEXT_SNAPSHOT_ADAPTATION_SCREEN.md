# Competition Context snapshot-adaptation screen

These are fresh adaptations of the V2, V3-Elo and V5 model families to the exact frozen 2,500-match feature-snapshot cohort. They are **not exact full-history replays** of the original scripts because the separate domestic/continental raw-history archives required by those scripts were not part of the frozen feature artifact. All inputs used here are nevertheless pre-match and pass the six-hour cutoff.

## Variants

| Candidate | Features | Ridge | Blend alpha |
|---|---|---:|---:|
| Competition Context V5 Snapshot | Attack/concession, PPM difference, opponent-strength difference, home/away venue splits | 1.0 fixed | 1.0 |
| Competition Context V3-Elo Snapshot | Same plus Elo difference | 1.0 fixed | 1.0 |
| Competition Context V2 Blend Snapshot | Same six-feature set as V5 snapshot | 1.0 fixed | 0.1, selected on 3 expanding training folds |
| Competition Context V3-Elo Blend Snapshot | Elo-extended seven-feature set | 1.0 fixed | 0.1, selected on 3 expanding training folds |

The fitted weights were trained on the 1,499 tuning fixtures only. All four variants were evaluated on the same 501 selection fixtures. The 500-match reserved partition remains unopened.

## Selection metrics

| Candidate | Home Brier | Away Brier | Over/Under Brier | BTTS Brier | 1X2 Brier | Exact Top-1 | Exact Top-5 | MRR | Exact-score LL |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Original Poisson | 0.231154 | 0.200157 | 0.246819 | 0.252565 | 0.600578 | 11.18% | 47.90% | 0.23912 | 3.00563 |
| V5 Snapshot | 0.231195 | 0.200071 | 0.248314 | 0.253070 | 0.600869 | 10.78% | 47.90% | 0.23626 | 3.00703 |
| V3-Elo Snapshot | 0.230834 | 0.199396 | 0.248438 | 0.253226 | 0.599864 | 10.58% | 48.30% | 0.23553 | 3.00585 |
| V2 Blend Snapshot | 0.231126 | 0.200122 | 0.246912 | 0.252585 | 0.600545 | 11.38% | 47.70% | 0.23886 | 3.00544 |
| V3-Elo Blend Snapshot | 0.231085 | 0.200047 | 0.246913 | 0.252596 | 0.600431 | 11.38% | 47.70% | 0.23886 | 3.00526 |

## Paired bootstrap (5,000 cluster resamples)

Delta = candidate minus Poisson Brier. Negative favours the candidate.

| Candidate / market | Mean delta | 95% interval |
|---|---:|---:|
| V5 Snapshot / Home | +0.000031 | [-0.001657, +0.001668] |
| V5 Snapshot / Away | -0.000093 | [-0.001331, +0.001203] |
| V5 Snapshot / Over 2.5 | +0.001530 | [-0.000841, +0.004056] |
| V5 Snapshot / BTTS | +0.000525 | [-0.001320, +0.002452] |
| V3-Elo Snapshot / Home | -0.000325 | [-0.002108, +0.001415] |
| V3-Elo Snapshot / Away | -0.000766 | [-0.002189, +0.000668] |
| V3-Elo Snapshot / Over 2.5 | +0.001657 | [-0.000983, +0.004413] |
| V3-Elo Snapshot / BTTS | +0.000672 | [-0.001231, +0.002714] |
| V2 Blend Snapshot / Home | -0.000029 | [-0.000195, +0.000133] |
| V2 Blend Snapshot / Away | -0.000035 | [-0.000161, +0.000094] |
| V2 Blend Snapshot / Over 2.5 | +0.000096 | [-0.000133, +0.000340] |
| V2 Blend Snapshot / BTTS | +0.000021 | [-0.000164, +0.000212] |
| V3-Elo Blend Snapshot / Home | -0.000070 | [-0.000245, +0.000102] |
| V3-Elo Blend Snapshot / Away | -0.000110 | [-0.000253, +0.000033] |
| V3-Elo Blend Snapshot / Over 2.5 | +0.000097 | [-0.000159, +0.000364] |
| V3-Elo Blend Snapshot / BTTS | +0.000032 | [-0.000159, +0.000231] |

No paired interval excludes zero. The blend variants are almost identical to Poisson; V3-Elo snapshot has a small point-estimate advantage on home/away and Top-5 but worsens goals/BTTS and does not establish a stable specialist edge.

**Decision:** retain these as research-only snapshot adaptations, not as exact V2/V3/V5 full-history engines. No market promotion.
