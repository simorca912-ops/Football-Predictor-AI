# Engine C fixed-r6 tuning screen on authoritative frozen cohort

- Cohort: 1,499 tuning fixtures, 29 leagues.
- Date range: 2025-08-23 16:00 UTC to 2026-11-01 15:15 UTC.
- Tuning SHA-256: `7a6f67ecb2275bc6f31b791efb51861a85219f1ab5c31804a25b5041400c2439`.
- 587 clusters (prediction date, league).
- Engine C: independent Negative Binomial marginals, fixed r=6, original Poisson lambdas unchanged.
- 5,000 paired cluster-bootstrap resamples.

| Market | Poisson Brier | Engine C Brier | Poisson log loss | Engine C log loss |
|---|---:|---:|---:|---:|
| Home win | 0.232406 | **0.232269** | 0.656891 | **0.656208** |
| Away win | **0.200595** | 0.200696 | **0.586812** | 0.587664 |
| Over/Under 2.5 | **0.247464** | 0.247624 | 0.688757 | **0.688578** |
| BTTS | **0.247691** | 0.250453 | **0.688972** | 0.694240 |

| Exact-score metric | Poisson | Engine C |
|---|---:|---:|
| Top-1 | **11.47%** | 9.67% |
| Top-5 | **43.30%** | 41.89% |
| Mean reciprocal rank | **0.22001** | 0.20466 |

Paired Brier delta = Engine C minus Poisson:
- Home: -0.000139, CI95% [-0.000936, +0.000645].
- Away: +0.000096, CI95% [-0.000628, +0.000811].
- Over/Under: +0.000150, CI95% [-0.001174, +0.001489].
- BTTS: +0.002763, CI95% [+0.000025, +0.005546].

Exact-score MRR delta: -0.015389, CI95% [-0.026040, -0.005042].

**Conclusion:** Engine C fixed r=6 does not win on the tuning cohort. Its exact-score ranking and BTTS Brier are worse than Poisson. It remains a candidate only because the later selection comparison tests market-specific performance; no production use or promotion.
