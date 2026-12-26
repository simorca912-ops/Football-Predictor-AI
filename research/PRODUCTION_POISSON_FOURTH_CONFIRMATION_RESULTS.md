# Fourth Independent Production Poisson Confirmation Results

Workflow: https://github.com/simorca912-ops/Football-Predictor-AI/actions/runs/51434255932
Artifact: production-poisson-fourth-independent-confirmation
Pre-registration: research/PRODUCTION_POISSON_FOURTH_CONFIRMATION_PREREGISTRATION.md

## Cohort integrity

- 25 competitions selected from 69 audited, previously unused ESPN candidates, based only on completed-fixture availability.
- The 25 competitions are disjoint from the 50 competitions in the first two cohorts and the 15 competitions in the third cohort.
- 3,000/3,000 completed fixtures had full-time scores; 2,766/3,000 had valid two-period score components.
- Original production Poisson generated 1,276 predictions; 1,724 fixtures were skipped for insufficient prior team history; zero prediction failures.
- 1,254 fixtures met the three-prior-matches-per-team and 20-prior-competition-match rules.
- 23 competitions had at least 10 eligible evaluation rows.
- Date range: 2024-10-31 through 2026-12-22.
- Six-hour pre-kickoff barrier; same-UTC-date batching; fixed production engine; no odds, fitting or tuning; no production writes.

## Primary pre-registered market: Home Team Over 1.5

**Formal gate: FAIL (competition stability).**

- N = 1,254.
- Accuracy = 60.05%; Wilson 95% CI = 57.31%-62.72%.
- Rolling same-competition majority baseline = 56.46%.
- Accuracy lift = +3.59 percentage points.
- Brier = 0.23836 vs baseline 0.24664; Brier skill = +3.355%.
- LogLoss = 0.66954 vs baseline 0.68660; LogLoss skill = +2.485%.
- ECE10 = 0.02778.
- Positive accuracy lift in 13/23 competitions (56.52%).
- Holm-adjusted p = 0.004517 across the two pre-registered markets.

The market has positive aggregate accuracy and proper-score lift, but fails the pre-registered stability threshold of positive lift in at least 60% of at least 15 evaluable competitions. The threshold is not relaxed.

## Legacy control: Full-time Home Win

**Formal gate: PASS.**

- N = 1,254.
- Accuracy = 59.49%; rolling baseline = 51.52%; lift = +7.97 pp.
- Brier skill = +6.125%.
- LogLoss skill = +4.639%.
- ECE10 = 0.02503.
- Positive accuracy lift in 17/23 competitions (73.91%).
- Holm-adjusted p = 0.000002.
- Meets the pre-registered sample, proper-score, significance and stability gates.

This is a legacy market/control, not a newly discovered market and not a reason to change the app.

## Decision across the confirmation sequence

- First independent 25-competition cohort: Home Team Over 1.5 passed (+4.23 pp accuracy lift; 15/25 competitions positive).
- Third cohort: supportive aggregate result, but formal gate failed because only 14 competitions were evaluable.
- Fourth cohort: positive aggregate lift (+3.59 pp), but formal gate failed because only 13/23 competitions were positive (56.52%, below 60%).
- The new market therefore does not have repeatable cross-competition stability across independent cohorts. It remains research-only and is not approved for production.
- Full-time Home Win remains the strongest control result but is already a legacy market.
- No Poisson source, application code, UI, database, slips or production behaviour changed. PR #154 remains Draft.
