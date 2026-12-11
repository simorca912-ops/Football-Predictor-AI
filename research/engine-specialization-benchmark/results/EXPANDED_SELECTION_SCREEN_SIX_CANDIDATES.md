# Expanded selection screen: six probability engines / scoreline candidates

Date: 2026-12-11

## Data and fairness checks

- Chronological tuning set: 1,499 fixtures.
- Chronological selection set: 501 fixtures.
- Frozen feature archive joined to 478 of the 501 selection fixtures. The 23 missing feature snapshots were excluded, never imputed.
- The 478 common fixtures cover 30 leagues and 180 (prediction-date, league) bootstrap clusters.
- All 478 feature information cutoffs and kickoff instants matched exactly.
- Every model below was scored on the same 478 fixtures.
- The reserved evaluation partition of 500 fixtures remains unopened.
- Poisson lambdas were never changed in the reference. All challenger market probabilities were derived from each model's joint score distribution.

## Candidates scored

1. Original Poisson reference.
2. Engine C: independent Negative Binomial marginals, fixed r=6.
3. Simou Hybrid V3: frozen residual GLM + Dixon-Coles rho=-0.035 + temperature=1.15.
4. Scoreline A: Poisson score grid with a tuned 1-1 score-cell multiplier. The multiplier 1.10 was selected by three chronological date-grouped folds on the tuning set.
5. Scoreline B: regularized scoreline softmax with five residual features. Ridge 0.5 was fixed before the selection screen.
6. Scoreline C: Scoreline B plus a 1-1 indicator. Ridge 0.5 was fixed before the selection screen.

Scoreline B/C were fitted on the 1,499-match tuning partition only. No selection outcomes were used to fit their weights.

## Results

Lower is better for Brier, log loss and ECE. Higher is better for accuracy and Top-5.

| Candidate | Home Brier | Away Brier | Over/Under Brier | BTTS Brier | 1X2 Brier | Exact Top-5 | MRR | Exact-score LL |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Original Poisson | 0.230146 | 0.199151 | 0.246520 | 0.253685 | 0.593917 | 46.23% | **0.23124** | 3.03517 |
| Engine C NB r=6 | 0.230087 | 0.199122 | **0.243838** | **0.250596** | 0.593589 | **47.28%** | 0.22901 | 3.03978 |
| Simou Hybrid V3 | **0.229654** | 0.198366 | 0.248698 | 0.253740 | 0.592675 | 46.23% | 0.22692 | 3.04110 |
| Scoreline A | 0.230565 | 0.198800 | 0.245972 | 0.253971 | 0.594213 | 46.44% | 0.22667 | 3.03668 |
| Scoreline B | 0.228001 | **0.197865** | 0.246757 | 0.253923 | **0.590480** | 45.82% | 0.22451 | **3.03296** |
| Scoreline C | 0.228023 | 0.197841 | 0.246680 | 0.253986 | 0.590501 | 45.82% | 0.22573 | 3.03322 |

## What the early pattern says

- **Engine C** has the best point estimates for Over/Under and BTTS Brier among the six, and the highest Top-5 rate. However, the paired intervals still include zero. Its exact-score MRR and exact-score log loss are worse than Poisson.
- **Hybrid V3** has the best point estimate for home-win Brier and a small numerical 1X2 Brier improvement, but it is weaker than Poisson on Over/Under and does not improve exact-score ranking.
- **Scoreline A** nudges Over/Under Brier in the right direction, but worsens home-win Brier and exact-score MRR. Its Top-5 gain is just one additional hit among 478 fixtures.
- **Scoreline B/C** show the best point estimates for home/away and 1X2 Brier and exact-score log loss, but both lose Top-5 hits and have no resolved statistical advantage. They look more like probability-distribution challengers than Top-5 ranking winners.

## Statistical guardrail

5,000 paired cluster-bootstrap resamples were used. The unadjusted interval for Scoreline A's Over/Under Brier difference was [-0.001039, -0.000060], but its two-sided bootstrap p estimate was 0.0232. After Holm correction across 40 candidate/endpoint comparisons, adjusted p was approximately 0.882. Scoreline A's home Brier moved in the wrong direction (unadjusted p approximately 0.022). Its Top-5 advantage was one net additional hit; the paired exact McNemar comparison has one win and zero losses, which is not evidence of a stable ranking advantage.

No candidate passes the multiple-comparison and independent-confirmation bar. No market is being assigned to a challenger.

## Decision

**No winner promoted. Poisson remains the fixed reference.** Keep Engine C, Hybrid V3, and Scoreline A/B/C in the research pool with their current roles and versions. The next task is to close the 23 feature-snapshot gaps and screen the remaining distinct, reproducible candidates on this same cohort. Only after the full candidate registry and scoring code are frozen should the reserved 500-match slice be opened once.
