# Selection-stage screen: Engine C r=6 and Simou Hybrid V3

Date: 2026-12-11

## Cohort integrity

- Selection partition: 501 fixtures, 30 leagues, 2026-11-01 16:30 UTC to 2026-11-23 20:00 UTC.
- Feature snapshot archive: artifact `16225290445`, created from run `48175718489`.
- Frozen V3 model: `simou-hybrid-v3-frozen-2026-12-08`, source commit `1e65712807fbd2f367df068bbee8e42eec7ac182`.
- V3 training ended at 2026-11-01 15:15 UTC, before the selection partition began.
- Exact fixture join: 478/501. 23 fixtures had no matching snapshot in the archived feature package and were excluded, not imputed.
- All 478 joined rows had exact matching information cutoffs and matching kickoff instants. No cutoff or kickoff mismatch.
- All three models were scored on the same 478 fixtures: frozen original Poisson, Engine C NB r=6, and frozen Simou Hybrid V3.
- Reserved evaluation partition (500 fixtures) was not opened.
- 5,000 paired bootstrap resamples, clustered by prediction date and league.

## Probability metrics

Lower is better for Brier, log loss and ECE. Higher is better for accuracy.

| Market | Model | Brier | Log loss | Accuracy | ECE-10 |
|---|---|---:|---:|---:|---:|
| Home win | Poisson | 0.230146 | 0.655705 | 62.76% | 0.06258 |
| Home win | Engine C | 0.230087 | 0.654091 | **62.97%** | 0.07089 |
| Home win | Hybrid V3 | **0.229654** | **0.653499** | 62.55% | 0.06973 |
| Away win | Poisson | 0.199151 | **0.581557** | **70.08%** | **0.04446** |
| Away win | Engine C | **0.199122** | 0.582392 | 69.87% | 0.04994 |
| Away win | Hybrid V3 | 0.198366 | 0.580201 | 69.04% | 0.04425 |
| Over 2.5 | Poisson | 0.246520 | 0.685805 | 55.23% | 0.06785 |
| Over 2.5 | Engine C | **0.243838** | **0.680183** | 54.39% | **0.05244** |
| Over 2.5 | Hybrid V3 | 0.248698 | 0.690357 | **55.44%** | 0.08542 |
| Under 2.5 | Poisson | 0.246520 | 0.685805 | 55.23% | 0.06785 |
| Under 2.5 | Engine C | **0.243838** | **0.680183** | 54.39% | **0.05244** |
| Under 2.5 | Hybrid V3 | 0.248698 | 0.690357 | **55.44%** | 0.08542 |
| BTTS | Poisson | 0.253685 | 0.701441 | 52.51% | 0.06904 |
| BTTS | Engine C | **0.250596** | **0.694709** | **52.72%** | **0.03559** |
| BTTS | Hybrid V3 | 0.253740 | **0.701233** | 51.05% | 0.08236 |

## Exact score

| Metric | Poisson | Engine C | Hybrid V3 |
|---|---:|---:|---:|
| Top-1 | 10.88% | 10.88% | 10.25% |
| Top-5 | 46.23% | **47.28%** | 46.23% |
| Mean reciprocal rank | **0.23124** | 0.22901 | 0.22692 |
| Exact-score log loss | **3.03514** | 3.03978 | 3.04110 |

## Paired bootstrap: candidate minus Poisson

For Brier/log loss, negative favours the candidate. For Top-5, positive favours the candidate. All intervals below are 95% cluster-bootstrap intervals.

| Metric | Engine C mean delta [95% CI] | Hybrid V3 mean delta [95% CI] |
|---|---:|---:|
| Home-win Brier | -0.000056 [-0.001777, +0.001565] | -0.000492 [-0.002236, +0.001219] |
| Away-win Brier | -0.000019 [-0.001289, +0.001208] | -0.000787 [-0.002288, +0.000678] |
| Over/Under Brier | -0.002672 [-0.005327, +0.000013] | +0.002179 [-0.000545, +0.005051] |
| BTTS Brier | -0.003103 [-0.008445, +0.001994] | +0.000046 [-0.001744, +0.001771] |
| 1X2 Brier | -0.000315 [-0.003086, +0.002361] | -0.001238 [-0.004306, +0.001866] |
| 1X2 log loss | -0.001216 [-0.006148, +0.003412] | -0.002407 [-0.007268, +0.002470] |
| Exact-score log loss | +0.004642 [-0.012614, +0.021464] | +0.005969 [-0.006506, +0.018201] |
| Exact Top-5 rate | +1.07 pp [-1.96, +4.05] pp | +0.02 pp [-1.70, +1.66] pp |
| Exact-score MRR | -0.002305 [-0.018859, +0.014622] | -0.004330 [-0.012555, +0.003666] |

## Interpretation and decision

1. **No confirmed market winner yet.** Every paired 95% interval includes zero.
2. Engine C is the most promising preliminary candidate for Over/Under 2.5 and BTTS by Brier/Log Loss/ECE in this selection sample, but its intervals still include zero and accuracy does not improve consistently.
3. Engine C's Top-5 rate is 1.07 percentage points above Poisson, but MRR is lower and the Top-5 interval includes zero. It is not an exact-score winner.
4. Hybrid V3 shows a small numerical advantage in 1X2 Brier/Log Loss and home/away Brier, but intervals include zero. It does not improve Over/Under, BTTS, or exact-score ranking here.
5. Keep Poisson as the reference. Do not route any production market to Engine C or Hybrid V3 based on this screen.

## Next stage

- Resolve the 23 missing feature snapshots before a broader all-candidate selection comparison; do not fill them from future data.
- Run the remaining reproducible candidates on the same fixture intersection.
- Freeze the full candidate registry and scoring code before opening the reserved 500-match partition once.
- A new prospective cohort is still needed for genuinely fresh confirmation because the historical Poisson reference has already been examined across the 2,500 rows.
