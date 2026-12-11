# Authoritative frozen-cohort screen: 15 models (14 challengers)

Date: 2026-12-11

## Cohort integrity

- Frozen cohort: 2,500 fixtures across 33 leagues.
- Tuning: 1,499 fixtures, ending 2026-11-01 15:15 UTC.
- Selection: 501 fixtures, across 30 leagues, from 2026-11-01 15:30 UTC to 2026-11-22 22:00 UTC.
- Reserved challenger evaluation: 500 fixtures, not opened.
- Feature archive joins: 2,500/2,500 fixtures; selection joins 501/501.
- Information cutoffs: 501/501 exact matches. Kickoff instants: 501/501 exact matches.
- Missing snapshots, cutoff mismatches and kickoff mismatches: zero.
- Paired bootstrap: 5,000 resamples clustered by prediction date and league (174 clusters).
- All models were scored on the same 501 selection fixtures. Original Poisson lambdas were not changed.

## Candidates

The table contains the original Poisson reference plus fourteen challengers.

| Candidate | Frozen definition |
|---|---|
| Original Poisson | Fixed reference |
| Engine B v0.3.0 | Close-lambda draw awareness plus gentle final probability smoothing; lambdas and exact-score matrix unchanged |
| Engine C NB r=6 | Independent Negative Binomial marginals, fixed r=6, original Poisson lambdas |
| Simou Hybrid V3 | Frozen residual GLM, Dixon-Coles rho=-0.035, temperature=1.15 |
| Scoreline B | Regularized scoreline softmax, five residual features, ridge 0.5 fixed on tuning |
| Scoreline C | Scoreline B plus 1-1 indicator, ridge 0.5 fixed on tuning |
| Fitted NB | Separate home/away NB dispersion, phiHome=0.005, phiAway=0.045; penalty 0.1 selected on chronological tuning folds |
| COM-Poisson | Separate home/away nu, nuHome=1.00 and nuAway=0.90; means held equal to Poisson lambdas |
| Temperature | Scoreline temperature T=1.15, selected by three chronological folds |
| Empirical-Bayes scoreline | Shrunk 0-0 through 5-5 cell multipliers; selected k=50 on chronological tuning folds |
| Zero-Inflated Poisson | Mean-preserving structural-zero model; piHome=0, piAway=0.015 |
| Competition Context V5 Snapshot | Six context features, ridge=1, alpha=1; snapshot adaptation, not exact full-history replay |
| Competition Context V3-Elo Snapshot | V5 snapshot features plus Elo difference, ridge=1, alpha=1; snapshot adaptation |
| Competition Context V2 Blend Snapshot | Six context features, ridge=1, alpha=0.1 selected on three expanding training folds; snapshot adaptation |
| Competition Context V3-Elo Blend Snapshot | Elo-extended context features, ridge=1, alpha=0.1 selected on three expanding training folds; snapshot adaptation |

Degenerate candidates removed from the count:
- Scoreline A selected multiplier 1.00 and is identical to Poisson.
- Bivariate Poisson selected shared fraction q=0.00 and is identical to Poisson.
- Poisson-NB mixture selected weight 1.00 and collapses to its fitted NB component.

## Market results

Lower Brier is better.

| Model | Home Brier | Away Brier | Over/Under Brier | BTTS Brier | 1X2 Brier |
|---|---:|---:|---:|---:|---:|
| Original Poisson | 0.231154 | 0.200157 | 0.246819 | 0.252565 | 0.600578 |
| Engine B v0.3.0 | 0.231163 | 0.200064 | 0.246592 | 0.252327 | 0.600644 |
| Engine C NB r=6 | 0.230843 | 0.199977 | **0.243856** | **0.249678** | 0.599973 |
| Simou Hybrid V3 | 0.230319 | 0.199336 | 0.249692 | 0.252739 | 0.598970 |
| Scoreline B | **0.229615** | **0.198849** | 0.247425 | 0.253063 | **0.597779** |
| Scoreline C | 0.229627 | 0.198822 | 0.247330 | 0.253134 | **0.597767** |
| Fitted NB | 0.230768 | 0.199832 | 0.246190 | 0.251698 | 0.599835 |
| COM-Poisson | 0.230778 | 0.199862 | 0.246356 | 0.251738 | 0.599875 |
| Temperature T=1.15 | 0.230591 | 0.200378 | 0.250280 | 0.252673 | 0.600289 |
| Empirical-Bayes scoreline | 0.229878 | 0.198640 | 0.248284 | 0.253538 | 0.597905 |
| Zero-Inflated Poisson | 0.230958 | 0.200024 | 0.246704 | **0.252002** | 0.600220 |
| Context V5 Snapshot | 0.231195 | 0.200071 | 0.248314 | 0.253070 | 0.600869 |
| Context V3-Elo Snapshot | 0.230834 | 0.199396 | 0.248438 | 0.253226 | 0.599864 |
| Context V2 Blend Snapshot | 0.231126 | 0.200122 | 0.246912 | 0.252585 | 0.600545 |
| Context V3-Elo Blend Snapshot | 0.231085 | 0.200047 | 0.246913 | 0.252596 | 0.600431 |

## Exact-score results

| Model | Top-1 hits | Top-5 hits | Top-5 rate | Mean reciprocal rank | Exact-score log loss |
|---|---:|---:|---:|---:|---:|
| Original Poisson | 56 | 240 | 47.90% | 0.23912 | 3.00563 |
| Engine B v0.3.0 | 56 | 240 | 47.90% | 0.23912 | 3.00563 |
| Engine C NB r=6 | 53 | 243 | 48.50% | 0.23234 | 3.01144 |
| Simou Hybrid V3 | 53 | 240 | 47.90% | 0.23526 | 3.01521 |
| Scoreline B | 52 | 237 | 47.31% | 0.22931 | 3.00546 |
| Scoreline C | 53 | 237 | 47.31% | 0.23097 | 3.00561 |
| Fitted NB | 53 | 244 | 48.70% | 0.23583 | 3.00128 |
| COM-Poisson | 57 | 244 | 48.70% | **0.24032** | 3.00232 |
| Temperature T=1.15 | 56 | 240 | 47.90% | 0.23912 | 3.01840 |
| Empirical-Bayes scoreline | 54 | 242 | 48.30% | 0.23210 | 3.01005 |
| Zero-Inflated Poisson | 57 | 241 | 48.10% | 0.23959 | 3.00402 |
| Context V5 Snapshot | 54 | 240 | 47.90% | 0.23626 | 3.00703 |
| Context V3-Elo Snapshot | 53 | 242 | 48.30% | 0.23553 | 3.00585 |
| Context V2 Blend Snapshot | 57 | 239 | 47.70% | 0.23886 | 3.00544 |
| Context V3-Elo Blend Snapshot | 57 | 239 | 47.70% | 0.23886 | 3.00526 |

## Paired bootstrap and multiple comparisons

For Brier, negative candidate-minus-Poisson favours the challenger. The Holm correction covers 56 primary comparisons: fourteen challengers across Home win, Away win, Over 2.5 and BTTS. Under 2.5 is the exact complement of Over 2.5, so it is not counted twice.

The smallest adjusted p-value is 0.269 (Temperature / Over 2.5, which is worse than Poisson). The best-looking raw improvements also lose significance after correction:
- Zero-Inflated Poisson / Home: delta -0.000197, CI95% [-0.000361, -0.000042], raw p=0.0088, Holm p=0.484.
- COM-Poisson / Over 2.5: delta -0.000459, CI95% [-0.000788, -0.000123], raw p=0.0092, Holm p=0.497.
- Fitted NB / Over 2.5: delta -0.000623, CI95% [-0.001078, -0.000162], raw p=0.0096, Holm p=0.509.
- Empirical Bayes / Over 2.5 is worse: delta +0.001467, CI95% [+0.000351, +0.002557], raw p=0.0096, Holm p=0.509.
- Context snapshot variants have no paired 95% interval excluding zero.

No challenger survives the 56-comparison correction.

## Early specialization signals, not approvals

- **Over/Under:** Engine C has the largest numerical Brier improvement; fitted NB and COM-Poisson also improve the point estimate. None has a corrected advantage.
- **BTTS:** Engine C, fitted NB and COM-Poisson have lower point-estimate Brier, but no corrected advantage.
- **Home/Away and 1X2:** Scoreline B/C have the best 1X2 Brier point estimates, but no confirmed superiority. Empirical Bayes is a coherent joint scoreline model and has 1X2 Brier 0.597905, still slightly above Scoreline C/B.
- **Exact Score Top-5:** Fitted NB and COM-Poisson each gain four Top-5 hits; Engine C gains three, Empirical Bayes two, Zero-Inflated Poisson two, and Context V3-Elo Snapshot two. All paired Top-5 intervals cross zero. COM-Poisson has the best Top-1 and MRR point estimates, but neither is confirmed.
- **Engine B:** its market smoothing barely changes proper scores and leaves exact-score ranking unchanged.
- **Context V2/V3/V5 adaptations:** no consistent specialist edge; the adaptations are not exact replays of the original full-history models.
- **Temperature:** does not change exact-score ordering and worsens Over/Under Brier.

## Decision

No market is assigned to a challenger. Original Poisson remains the fixed reference. Keep the ten main mathematical challengers and the four snapshot-adapted context variants in the research registry, but none is approved for production routing.

The direct market GLMs and standalone Dixon-Coles were also screened and rejected. Scoreline A, Bivariate q=0 and the weight-1.0 mixture are deduplicated.

Next: finish the exact source/inventory check for the remaining full-history engines, freeze candidate definitions and scoring code, then open the reserved 500-match challenger evaluation once. Because the original Poisson reference was previously evaluated across all 2,500 historical fixtures, a new prospective future-fixture cohort is still required for truly fresh confirmation.
