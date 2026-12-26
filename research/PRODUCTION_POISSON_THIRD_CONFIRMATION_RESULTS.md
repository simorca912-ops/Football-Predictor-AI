# Third Independent Production Poisson Confirmation Results

Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51433553067
Artifact: production-poisson-third-independent-confirmation
Pre-registration: research/PRODUCTION_POISSON_THIRD_CONFIRMATION_PREREGISTRATION.md

## Cohort

- 1,800 completed ESPN fixtures across 15 selected competitions; 1,800/1,800 full-time scores present.
- 1,751/1,800 had valid two-period components that summed to official full-time scores. Period markets are not part of this confirmation.
- The unchanged production Poisson generated 1,304 predictions; 496 were skipped for insufficient prior team history; zero prediction failures.
- 1,283 fixtures met the prediction and rolling-baseline eligibility rules.
- 14 competitions had at least 10 eligible evaluation rows. The fifteenth selected competition did not meet the minimum per-competition evaluation count.
- The date range was 2025-01-11 through 2026-12-21.
- All predictions used prior completed matches at least six hours before kickoff; same-UTC-date fixtures were batched. No odds, fitting, tuning, production writes or source modifications.

## Primary pre-registered market: Home Team Over 1.5

- N = 1,283.
- Accuracy = 60.80%; Wilson 95% CI = 58.10%-63.43%.
- Rolling same-competition majority baseline = 57.52%.
- Accuracy lift = +3.27 percentage points.
- Brier = 0.23459 vs baseline 0.24440; Brier skill = +4.013%.
- Bootstrap 95% CI for Brier skill = +1.44% to +6.27%.
- LogLoss = 0.66089 vs baseline 0.68211; LogLoss skill = +3.111%.
- Bootstrap 95% CI for LogLoss skill = +1.12% to +4.82%.
- ECE10 = 0.04647.
- Positive lift in 11/14 evaluable competitions (78.57%).
- Holm-adjusted p = 0.008139 across the two pre-registered markets.

**Formal gate: FAIL / insufficient competition coverage.** The statistical metrics are encouraging, but the pre-registered gate requires at least 15 evaluable competitions. Only 14 qualified. We do not relax this requirement after seeing results.

## Legacy control: Full-time Home Win

- N = 1,283.
- Accuracy = 60.02%; rolling baseline = 53.55%; lift = +6.47 pp.
- Brier skill = +5.884%; bootstrap 95% CI +2.88% to +8.28%.
- LogLoss skill = +4.435%; bootstrap 95% CI +2.05% to +6.35%.
- ECE10 = 0.04145.
- Positive lift in 11/14 evaluable competitions.
- Holm-adjusted p = 0.000016.
- Formal gate also fails solely on the minimum 15 evaluable competitions requirement.

## Decision

This third cohort is supportive evidence, not a formal pass. Home Team Over 1.5 remains a research candidate because the first independent 25-competition confirmation passed, while this third cohort shows positive lift and proper-score skill but is under-covered by one competition. A fourth cohort has been pre-registered using a wider unused ESPN competition catalogue to meet the minimum coverage requirement without changing the gate.

No production market is activated. The original Poisson code, app UI, database, slips and production behaviour remain unchanged. PR #154 remains Draft.
