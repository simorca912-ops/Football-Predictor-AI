# Engine C r=6: first tuning-only screening

Date: 2026-12-11
Candidate source: `research/engine-c-negative-binomial-r6-20261210/src/research/engineC/negativeBinomial.ts`
Candidate definition: fixed Negative Binomial dispersion (r=6), independent home/away marginals, fed the frozen original Poisson `lambdaHome` and `lambdaAway`. No parameters were fitted.

## Sample and leakage controls

- Tuning partition only: 1,499 fixtures, 29 leagues.
- Date range: 2025-08-23 16:00 UTC to 2026-11-01 16:15 UTC.
- 582 clusters: (prediction calendar date, league).
- Tuning partition hash: `633b0404b9744f872b3627aa84679549c5ce95a84989904ea3eaaa387fbb1e5a`.
- Selection (501 fixtures) and reserved evaluation (500 fixtures) were not read for this screen.
- Both distributions were rebuilt from the exact same frozen lambdas and scored on the same fixtures.
- Under 2.5 is the exact complement of Over 2.5. All markets are derived from the same joint score distribution.

## Results

Lower is better for Brier, log loss and ECE. Higher is better for accuracy and Top-5.

| Market | Model | Brier | Log loss | Accuracy | ECE-10 |
|---|---|---:|---:|---:|---:|
| Home win | Poisson | 0.232905 | 0.657913 | 61.04% | 0.04905 |
| Home win | Engine C | **0.232789** | **0.657271** | 60.57% | 0.04955 |
| Away win | Poisson | **0.199454** | **0.584284** | 68.71% | **0.06230** |
| Away win | Engine C | 0.199560 | 0.585182 | **69.45%** | 0.06664 |
| Over 2.5 | Poisson | **0.247919** | 0.689665 | **55.24%** | 0.07557 |
| Over 2.5 | Engine C | 0.247939 | **0.689204** | 53.50% | **0.06693** |
| Under 2.5 | Poisson | **0.247919** | 0.689665 | **55.24%** | 0.07557 |
| Under 2.5 | Engine C | 0.247939 | **0.689204** | 53.50% | **0.06693** |
| BTTS | Poisson | **0.248153** | **0.689910** | **55.84%** | **0.04172** |
| BTTS | Engine C | 0.250472 | 0.694278 | 52.57% | 0.05932 |

### Exact score Top-5

| Metric | Poisson | Engine C |
|---|---:|---:|
| Top-1 hits | **172 (11.47%)** | 149 (9.94%) |
| Top-5 hits | **651 (43.43%)** | 632 (42.16%) |
| Mean reciprocal rank | **0.22018** | 0.20668 |

## Paired cluster bootstrap (5,000 resamples)

Delta = Engine C minus Poisson. For Brier, negative favours Engine C. For Top-5 and MRR, positive favours Engine C.

| Metric | Mean delta | 95% interval | Interpretation |
|---|---:|---:|---|
| Home-win Brier | -0.000114 | [-0.000888, +0.000677] | Inconclusive |
| Away-win Brier | +0.000099 | [-0.000612, +0.000789] | Inconclusive |
| Over/Under Brier | +0.000026 | [-0.001329, +0.001362] | Inconclusive |
| BTTS Brier | +0.002306 | [-0.000467, +0.005152] | No evidence of improvement |
| Exact Top-5 rate | -1.25 percentage points | [-3.16, +0.64] pp | Inconclusive, point estimate favours Poisson |
| Exact-score MRR | -0.01351 | [-0.02402, -0.00284] | Poisson ranks exact scores better in this screen |

## Screening conclusion

Engine C does **not** currently qualify as a specialist winner.

- A tiny home-win Brier advantage is not statistically resolved.
- Away-win accuracy is slightly higher, but its Brier and log loss are worse. Accuracy alone is not sufficient.
- Over/Under and BTTS do not show a reliable improvement.
- Exact-score Top-5 is lower, and the MRR interval favours Poisson.

This is a tuning-only screen, not the final tournament verdict. Do not use Engine C in production or promote it for any market. The candidate remains eligible for a later selection-stage comparison only if the full candidate registry is frozen and the reserved block remains sealed until the one-time final evaluation.

## Reproduction

Run the committed script against the extracted tuning JSON:

`python research/engine-specialization-benchmark/scripts/engine_c_nb_r6_tuning.py path/to/historical-2500-tuning.json path/to/engine-c-nb-r6-tuning-report.json`

The generated JSON contains full per-market metrics, reliability bins and bootstrap intervals.
