# Authoritative frozen-cohort selection screen: 11 models (10 challengers)

Date: 2026-12-11

This report supersedes the earlier 478-fixture selection screens. All comparisons below use the exact frozen cohort whose 2,500 feature snapshots match every fixture.

## Cohort integrity

- Frozen cohort: 2,500 fixtures, 33 leagues.
- Tuning: 1,499 fixtures, through 2026-11-01 15:15 UTC.
- Selection: 501 fixtures, 30 leagues, 2026-11-01 15:30 UTC to 2026-11-22 22:00 UTC.
- Reserved challenger evaluation: 500 fixtures, still unopened.
- All 501 selection fixtures joined to pre-match feature snapshots by exact fixture ID.
- Information cutoff matches: 501/501.
- Kickoff matches: 501/501.
- Missing snapshots: 0. Cutoff mismatches: 0. Kickoff mismatches: 0.
- Paired bootstrap: 5,000 resamples clustered by (prediction date, league), 174 clusters.
- Every candidate uses the same 501 fixtures. Original Poisson lambdas remain unchanged.

## Candidates

This screen contains the frozen Poisson reference plus ten distinct challengers. Degenerate variants are listed separately and are not counted as challengers.

| Candidate | Frozen definition |
|---|---|
| Original Poisson | Fixed reference |
| Engine B v0.3.0 | Close-lambda draw awareness + gentle final probability smoothing; lambdas and exact-score matrix unchanged |\n| Engine C NB r=6 | Independent Negative Binomial marginals, fixed r=6, original Poisson lambdas |
| Simou Hybrid V3 | Frozen residual GLM, Dixon-Coles rho=-0.035, temperature=1.15 |
| Scoreline B | Regularized scoreline softmax, five residual features, ridge 0.5 fixed on tuning |
| Scoreline C | Scoreline B plus 1-1 indicator, ridge 0.5 fixed on tuning |
| Fitted NB | Separate home/away NB dispersion, phiHome=0.005, phiAway=0.045; penalty 0.1 selected by chronological tuning folds |
| COM-Poisson | Separate home/away nu, nuHome=1.00 and nuAway=0.90; means held equal to Poisson lambdas |
| Temperature | Scoreline temperature T=1.15, selected by three chronological folds |
| Empirical-Bayes scoreline | Shrunk 0-0 through 5-5 cell multipliers; selected k=50 on chronological tuning folds |
| Zero-Inflated Poisson | Mean-preserving structural-zero model; piHome=0, piAway=0.015 |

Degenerate candidates removed from the count:
- Scoreline A selected multiplier 1.00 and is identical to Poisson.
- Bivariate Poisson selected shared fraction q=0.00 and is identical to Poisson.
- Poisson-NB mixture selected weight 1.00 and collapses to its fitted NB component. It is not a separate mixture engine.

## Market results

Lower is better for Brier. Higher is better for accuracy.

| Model | Home Brier | Away Brier | Over/Under Brier | BTTS Brier | 1X2 Brier |
|---|---:|---:|---:|---:|---:|
| Original Poisson | 0.231154 | 0.200157 | 0.246819 | 0.252565 | 0.600578 |\n| Engine B v0.3.0 | 0.231163 | 0.200064 | 0.246592 | 0.252327 | 0.600644 |
| Engine C NB r=6 | 0.230843 | 0.199977 | **0.243856** | **0.249678** | 0.599973 |
| Simou Hybrid V3 | 0.230319 | 0.199336 | 0.249692 | 0.252739 | 0.598970 |
| Scoreline B | **0.229615** | **0.198849** | 0.247425 | 0.253063 | **0.597779** |
| Scoreline C | 0.229627 | 0.198822 | 0.247330 | 0.253134 | **0.597767** |
| Fitted NB | 0.230768 | 0.199832 | 0.246190 | 0.251698 | 0.599835 |
| COM-Poisson | 0.230778 | 0.199862 | 0.246356 | 0.251738 | 0.599875 |
| Temperature T=1.15 | 0.230591 | 0.200378 | 0.250280 | 0.252673 | 0.600289 |
| Empirical-Bayes scoreline | 0.229878 | 0.198640 | 0.248284 | 0.253538 | N/A |
| Zero-Inflated Poisson | 0.230958 | 0.200024 | 0.246704 | **0.252002** | N/A |

## Exact-score results

| Model | Top-1 hits | Top-5 hits | Top-5 rate | Mean reciprocal rank | Exact-score log loss |
|---|---:|---:|---:|---:|---:|
| Original Poisson | 56 | 240 | 47.90% | 0.23912 | 3.00563 |
| Engine B v0.3.0 | 56 | 240 | 47.90% | 0.23912 | 3.00563 |\n| Engine C NB r=6 | 53 | **243** | **48.50%** | 0.23234 | 3.01144 |
| Simou Hybrid V3 | 53 | 240 | 47.90% | 0.23526 | 3.01521 |
| Scoreline B | 52 | 237 | 47.31% | 0.22931 | 3.00546 |
| Scoreline C | 53 | 237 | 47.31% | 0.23097 | 3.00561 |
| Fitted NB | 53 | **244** | **48.70%** | 0.23583 | **3.00128** |
| COM-Poisson | **57** | **244** | **48.70%** | **0.24032** | 3.00232 |
| Temperature T=1.15 | 56 | 240 | 47.90% | 0.23912 | 3.01840 |
| Empirical-Bayes scoreline | 54 | 242 | 48.30% | 0.23210 | 3.01005 |
| Zero-Inflated Poisson | **57** | **241** | **48.10%** | **0.23959** | **3.00402** |

## Paired bootstrap and multiple comparisons

For Brier, negative candidate-minus-Poisson is better. Intervals are 95% cluster-bootstrap intervals.

| Candidate / market | Mean Brier delta | 95% interval | Unadjusted p | Holm p across 40 market tests |
|---|---:|---:|---:|---:|
| Engine C / Over 2.5 | -0.002942 | [-0.005574, -0.000224] | 0.0356 | 1.000 |
| Fitted NB / Over 2.5 | -0.000623 | [-0.001078, -0.000162] | 0.0096 | 0.355 |
| COM-Poisson / Over 2.5 | -0.000459 | [-0.000788, -0.000123] | 0.0092 | 0.350 |
| COM-Poisson / Home win | -0.000376 | [-0.000718, -0.000050] | 0.0232 | 0.812 |
| Fitted NB / BTTS | -0.000859 | [-0.001668, -0.000059] | 0.0376 | 1.000 |
| COM-Poisson / BTTS | -0.000819 | [-0.001611, -0.000032] | 0.0408 | 1.000 |
| Temperature / Over 2.5 | +0.003472 | [+0.001003, +0.005894] | 0.0056 | 0.224 |
| Empirical Bayes / Over 2.5 | +0.001467 | [+0.000351, +0.002557] | 0.0096 | 0.317 |
| Empirical Bayes / BTTS | +0.000968 | [+0.000063, +0.001875] | 0.0352 | 1.000 |
| Zero-Inflated Poisson / Home | -0.000197 | [-0.000361, -0.000042] | 0.0088 | 0.343 |
| Zero-Inflated Poisson / Away | -0.000133 | [-0.000264, -0.000014] | 0.0240 | 0.812 |
| Zero-Inflated Poisson / Over 2.5 | -0.000114 | [-0.000218, -0.000009] | 0.0336 | 1.000 |
| Zero-Inflated Poisson / BTTS | -0.000557 | [-0.001061, -0.000072] | 0.0264 | 0.845 |
| Engine B v0.3.0 / Over 2.5 | -0.000233 | [-0.000470, +0.000013] | 0.0664 | 1.000 |
| Engine B v0.3.0 / BTTS | -0.000227 | [-0.000484, +0.000008] | 0.0644 | 1.000 |\n| Engine B v0.3.0 / Over 2.5 | -0.000233 | [-0.000470, +0.000013] | 0.0664 | 1.000 |\n| Engine B v0.3.0 / BTTS | -0.000227 | [-0.000484, +0.000008] | 0.0644 | 1.000 |
| Zero-Inflated Poisson / Home | -0.000197 | [-0.000361, -0.000042] | 0.0088 | 0.308 |
| Zero-Inflated Poisson / Away | -0.000133 | [-0.000264, -0.000014] | 0.0240 | 0.719 |
| Zero-Inflated Poisson / Over 2.5 | -0.000114 | [-0.000218, -0.000009] | 0.0336 | 0.907 |
| Zero-Inflated Poisson / BTTS | -0.000557 | [-0.001061, -0.000072] | 0.0264 | 0.739 |

The apparent improvements do not survive correction across 40 candidate-market comparisons. No challenger is statistically confirmed as a specialist winner.

## Early specialization signals, not approvals

- **Over/Under:** Engine C, fitted NB and COM-Poisson have the best numerical Brier scores. Engine B v0.3.0 makes a very small improvement in Over/Under and BTTS proper scores, but its intervals cross zero. Their unadjusted intervals are encouraging, but multiplicity correction removes confirmation.
- **BTTS:** Engine C, fitted NB and COM-Poisson improve the point estimate, but their intervals / adjusted tests do not establish a reliable advantage.
- **Home win / 1X2:** Scoreline B/C and Hybrid V3 have the best point estimates for some proper scores, but paired intervals cross zero.
- **Exact Score Top-5:** Engine C gains three Top-5 hits; fitted NB and COM-Poisson each gain four over Poisson. Engine B leaves exact-score ranking unchanged by design. Empirical Bayes gains three Top-5 hits and Zero-Inflated Poisson gains two. All paired Top-5 intervals cross zero. COM-Poisson has the best Top-1 count and MRR point estimates, but neither is confirmed. Empirical Bayes has worse Top-1 and MRR; Zero-Inflated Poisson has a small MRR gain, but its interval crosses zero. Engine B's Top-5 list is unchanged because it only smooths market probabilities.
- **Temperature:** does not change exact-score ordering and worsens Over/Under Brier.

## Decision

No market is assigned to a challenger. Original Poisson remains the fixed reference. Keep Engine B v0.3.0, Engine C, Hybrid V3, fitted NB, COM-Poisson, Empirical Bayes, Zero-Inflated Poisson and Scoreline B/C in the research pool. Scoreline A, Bivariate q=0 and the weight-1.0 mixture are deduplicated.

Next: freeze this candidate registry and scoring code, then perform the reserved 500-match challenger evaluation once. Because the original Poisson reference was previously evaluated on the full historical cohort, a new prospective future-fixture cohort is still required for truly fresh confirmation.
