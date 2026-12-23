# Production Poisson: 27-Market Selector Audit

Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51432344177
Artifact: production-poisson-27-market-exploration
Cohort: same 2,293-row, 25-competition independent confirmation cohort. Exploratory reuse only.

## Selector definition

For each fixture, choose the market with the highest confidence, max(p, 1-p), among 27 correlated full-time and ordered-period markets. Compare the resulting binary prediction with the rolling prior-only majority prediction for that exact selected market. This tests whether choosing a market by model confidence adds value beyond the market's own base rate.

## Result

| N | Selector accuracy | Same-selected-market baseline | Lift | Paired McNemar p | 95% Wilson CI |
|---:|---:|---:|---:|---:|---:|
| 2,293 | 90.23% | 90.23% | 0.00 pp | 1.000000 | 88.95%-91.38% |

The selector made zero discordant decisions relative to the selected-market baseline: model-correct/baseline-wrong = 0 and model-wrong/baseline-correct = 0.

Confidence subsets:
| Confidence | N | Coverage | Accuracy |
|---:|---:|---:|---:|
| >=0.70 | 2,293 | 100.00% | 90.23% |
| >=0.80 | 2,292 | 99.96% | 90.23% |
| >=0.90 | 1,143 | 49.85% | 92.56% |

## Decision

The raw 90.23% selector accuracy is not an incremental edge: the exact selected-market baseline also scores 90.23%. Therefore, the automatic "choose the most confident market in each match" policy is not validated. The result is exploratory, reuses the same cohort, and does not approve any production change.
