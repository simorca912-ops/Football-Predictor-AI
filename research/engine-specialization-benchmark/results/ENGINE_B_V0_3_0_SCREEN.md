# Engine B v0.3.0 selection screen

- Source branch: `research/engine-b-gentle-smoothing-20261209`
- Source commit: `afe946eec6614bede392b50b07674d67a84fe326`
- Version: 0.3.0
- Selection: 501 fixtures, 30 leagues, 174 date-league clusters.
- Fixed rules: close-lambda threshold 0.25; maximum draw boost 1.5%; gentle 1X2 smoothing strength 2%; binary neutral band 40-60%.
- No fitted parameters. Original lambdas and exact-score matrix are unchanged.

| Market | Poisson Brier | Engine B Brier | Poisson log loss | Engine B log loss |
|---|---:|---:|---:|---:|
| Home win | 0.231154 | 0.231163 | 0.657593 | 0.657650 |
| Away win | 0.200157 | 0.200064 | 0.584529 | 0.584574 |
| Over/Under 2.5 | 0.246819 | 0.246592 | 0.686537 | 0.686412 |
| BTTS | 0.252565 | 0.252327 | 0.699148 | 0.699012 |

| Metric | Poisson | Engine B |
|---|---:|---:|
| 1X2 Brier | 0.600578 | 0.600644 |
| 1X2 log loss | 1.005712 | 1.005891 |
| 1X2 accuracy | 53.29% | 53.09% |
| Exact-score Top-1 | 56 | 56 |
| Exact-score Top-5 | 240 | 240 |
| Exact-score MRR | 0.23912 | 0.23912 |

Paired bootstrap (5,000 clusters resamples):
- Over/Under Brier delta: -0.000233, CI95% [-0.000470, +0.000013].
- BTTS Brier delta: -0.000227, CI95% [-0.000484, +0.000008].
- Home and away Brier intervals also include zero.
- 1X2 Brier and log-loss point estimates are slightly worse.

**Decision:** Engine B v0.3.0 does not establish a specialist market advantage on the frozen selection cohort. Its exact-score ranking is unchanged by design. Keep it in the registry for completeness, but do not route a market to it.
