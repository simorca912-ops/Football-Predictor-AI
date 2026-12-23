# Per-Match Best-Market Selector: Preregistration

Date: 2026-12-23
Status: Research-only preregistration. No production routing or betting recommendation.

## Objective
For each fixture, consider eligible markets from distinct families (full-time goals, team goals, 1X2/results, corners, yellow cards, and verified period markets). Select at most one market-side with the highest reliable probability, or abstain. The target is not a single market for every fixture.

## Key lesson from prior tests
Earlier raw maximum-confidence selectors reached 89-90% accuracy but matched the exact selected-market prior-only baseline (0.00 percentage-point lift). High raw accuracy alone is not evidence of useful predictive skill. This experiment requires calibrated probability and conservative improvement over the exact market-side baseline.

## Frozen selector rule
For each fixture, candidates are formed only from market outcomes with:
- valid pre-kickoff prediction and exact fixture identity;
- verified outcome definition and observed label (missing is never zero);
- eligible historical coverage and at least 3 prior matches for both teams where team history is required;
- calibrated probability produced using development data only;
- precomputed 95% lower confidence bound for calibrated hit probability;
- prior-only baseline probability for the same market side, computed without the fixture or same-day outcomes.

Let p_hit be calibrated probability of the selected side, lower95 its calibration-aware 95% lower bound, and baseline_hit the prior-only hit probability for that same side.

A candidate is eligible only if:
1. p_hit >= 0.70;
2. lower95 >= 0.65;
3. lower95 - baseline_hit >= 0.02;
4. all market-specific data admission and minimum-history gates pass.

Among eligible candidates, choose greatest lower95; ties resolve by greater conservative edge (lower95 - baseline_hit), then stable lexical market key. If none qualify, abstain. These thresholds are fixed before untouched confirmation and must not be tuned on it.

## Candidate families and data admission
- Full-time total goals, team totals, BTTS, clean sheets, 1X2 and result combinations: derive only from official full-time score and a frozen score distribution.
- Corners and yellow cards: require complete numeric event-stat values from a consistent source. Missing values remain missing.
- First/second-half markets: admit only after period semantics are verified against true half-time records. Unlabelled ESPN period arrays remain excluded.
- Red cards and player/event-order markets: exclude until definitions, coverage and sample sizes are independently verified.
- Group complements and logically dependent markets into families for multiple-testing correction; do not count Over and Under complements as independent hypotheses.

## Temporal and leakage controls
- Walk-forward chronological evaluation by UTC kickoff date.
- Same-day fixtures are a batch and cannot update one another.
- Six-hour pre-kickoff information barrier.
- Features and rolling priors use only earlier completed fixtures; no same-day or future outcomes.
- Development is used for model/calibration fitting and selector calibration. Confirmation is untouched and evaluated once.
- No odds, implied odds, bookmaker prices, or quota fields in collection, features, fitting, calibration, ranking, thresholds, or scoring.
- Freeze fixture IDs, source snapshots, candidate catalogue, code SHA, and selector thresholds before confirmation.

## Comparators
1. Per-market prior-only baseline for the exact selected market side.
2. Highest raw-confidence selector (diagnostic only).
3. Frozen production Poisson where mathematically applicable.
4. No-pick policy, with coverage reported explicitly.

## Required reporting
- Number of fixtures, candidate rows, selected picks and abstentions; selection coverage.
- Selected-pick accuracy with Wilson 95% interval.
- Accuracy and lift against exact selected-market prior-only baseline.
- Brier, LogLoss and ECE for selected calibrated probabilities and paired per-market baseline probabilities.
- Calibration reliability by probability band.
- Per-market and per-family sample, accuracy, probability quality and lift.
- Competition/season stability, date-cluster bootstrap intervals and multiplicity-adjusted tests.
- Market diversity and concentration; no-pick rate.
- All eligible market labels and missingness counts.

## Gates
- At least 1,000 eligible OOS observations per market before market approval consideration.
- At least 1,000 selected fixtures in untouched selector confirmation before selector approval consideration.
- Positive paired lift over exact selected-market baseline, with 95% date-cluster interval above zero.
- Positive Brier and LogLoss skill, acceptable calibration, and positive lift in at least 60% of at least 15 evaluable competitions.
- Holm correction across preregistered market-family hypotheses.
- No relaxation of gates after seeing confirmation results.

## Safety / decision
This is an isolated research branch. Production Poisson source, production outputs, UI, slips, database and activation flags are out of scope. No PR merge, production integration, or automatic activation is authorized. A failed gate means no market/selector promotion.
