# Per-Match Best-Market Selector: Preregistration

Date: 2026-12-23
Status: Research-only preregistration. No production routing or betting recommendation.

## Objective
For each fixture, consider eligible market sides from multiple families and select at most one with the highest reliable probability, or abstain. Different fixtures may select different families. The target is not a single market for every fixture.

## Candidate market catalogue
The selector evaluates each market side separately, including complementary sides where labels are verified:
- Full-time result: home win, draw, away win.
- Double chance: home-or-draw (1X), away-or-draw (X2), home-or-away (12).
- Both teams to score: yes / no.
- Full-time total goals: Over / Under 0.5, 1.5, 2.5, 3.5 and 4.5.
- Home and away team totals: Over / Under 0.5, 1.5, 2.5 and 3.5.
- Clean sheet / win to nil: home and away sides.
- Corners totals and team corners: Over / Under only where complete event-stat coverage and labels are verified.
- Yellow-card totals and team cards: Over / Under only where complete event-stat coverage and labels are verified.
- First-half and second-half result, totals and team scoring: only after the period fields are semantically verified as actual halves. Current ESPN period arrays are not automatically treated as halftime data.

Markets not yet available from the current 5,000-match ESPN score archive (including corners and cards) are not fabricated or treated as zero. They enter only after a separate complete-stat archive is joined by exact fixture identity and source coverage is audited.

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

## Candidate-family dependence and multiplicity
- Complementary sides (Over/Under, BTTS yes/no) are one market definition, not independent hypotheses.
- 1X2 and double-chance outcomes are logically dependent and grouped under the result family.
- Team totals, match totals, BTTS and clean-sheet markets are grouped under goal-related families.
- Corners and cards are separate count-stat families.
- Multiplicity correction is performed across the preregistered family/market hypotheses, not by pretending every complement is independent.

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


## Development calibration protocol freeze for later confirmation (2026-12-23)

After the first 1,000-fixture development exploration, the following calibration method is frozen for the next untouched chronological confirmation. It must not be tuned after any confirmation outcomes are observed:

- Calibration is empirical and exact-market-side specific, pooled across competitions.
- Raw model probabilities are grouped into fixed 5-percentage-point bins.
- A market-side/bin calibration estimate is unavailable until at least 100 earlier out-of-sample candidate forecasts exist in that exact bin.
- Calibrated probability is the empirical hit rate in that earlier bin; lower95 is its Wilson 95% lower confidence bound.
- Existing selector gates remain unchanged: calibrated probability >= 0.70, lower95 >= 0.65, and lower95 minus the exact market-side prior-only baseline >= 0.02.
- Select greatest lower95; ties by conservative edge, then lexical market key; abstain if none qualify.
- Same-UTC-date batch isolation remains mandatory for calibration and model history.
- Report selected coverage, per-market samples, date-cluster bootstrap intervals, Holm-adjusted family tests and competition stability. The 1,000-fixture development result is not confirmation and must not be reused as confirmation.

The 5-point bin width and 100-observation minimum are fixed for the next confirmation. Any later change requires a new preregistration and a new untouched confirmation cohort.
