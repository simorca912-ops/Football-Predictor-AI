# Direct market-specific GLM screen

Date: 2026-12-11

## Method

Three separate market models were trained only on the 1,499 frozen tuning fixtures using pre-match feature snapshots and three expanding chronological folds. Regularization C was selected from `[0.01, 0.1, 1, 10]`; all three selected C=0.01.

- Context 1X2 GLM: multinomial logistic regression for home/draw/away.
- Context Over GLM: binary logistic regression for Over 2.5; Under is its complement.
- Context BTTS GLM: binary logistic regression for both teams to score.

All models were evaluated on the same 501 selection fixtures and 174 date-league clusters. All feature cutoffs and kickoff instants matched. The reserved 500-match partition remains unopened. These are market-specific classifiers, not joint scoreline engines, so they do not generate Exact Score Top-5.

## Results

| Model / market | Brier | Log loss | Accuracy | ECE-10 | Poisson Brier |
|---|---:|---:|---:|---:|---:|
| Poisson / Home win | 0.231154 | 0.657593 | 62.08% | 0.05409 | 0.231154 |
| Context 1X2 GLM / Home win | 0.231516 | 0.656470 | 60.88% | **0.04084** | 0.231154 |
| Poisson / Away win | 0.200157 | 0.584529 | 69.66% | 0.04375 | 0.200157 |
| Context 1X2 GLM / Away win | 0.202960 | 0.591694 | 67.27% | 0.04275 | 0.200157 |
| Poisson / Over 2.5 | 0.246819 | 0.686537 | 55.09% | 0.07222 | 0.246819 |
| Context Over GLM / Over 2.5 | 0.251176 | 0.695670 | 53.49% | 0.07092 | 0.246819 |
| Poisson / BTTS | 0.252565 | 0.699148 | 53.09% | 0.06654 | 0.252565 |
| Context BTTS GLM / BTTS | 0.253543 | 0.700441 | 52.10% | **0.05394** | 0.252565 |

The multinomial GLM's overall 1X2 Brier was 0.608020 versus Poisson's 0.600578; log loss 1.018529 versus 1.005712; accuracy 50.30% versus 53.29%.

## Paired cluster bootstrap (5,000)

Delta = GLM minus Poisson Brier. Negative would favour the GLM.

| Model / market | Mean delta | 95% interval |
|---|---:|---:|
| Context 1X2 GLM / Home | +0.000347 | [-0.005860, +0.006745] |
| Context 1X2 GLM / Away | +0.002709 | [-0.004628, +0.010248] |
| Context Over GLM / Over 2.5 | +0.004588 | [-0.004481, +0.013659] |
| Context BTTS GLM / BTTS | +0.001086 | [-0.008027, +0.009741] |

## Decision

Reject these three direct market GLMs from the current specialist shortlist. None improves Brier or accuracy over Poisson on its target market. Their lower ECE in some outputs does not compensate for worse proper scores. No production changes.
