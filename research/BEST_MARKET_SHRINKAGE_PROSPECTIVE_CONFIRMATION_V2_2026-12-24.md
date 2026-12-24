# Prospective Confirmation Preregistration v2: Selected-Market Shrinkage Filter

Protocol date: 2026-12-24  
Status: PROTOCOL DRAFTED / PROSPECTIVE COLLECTION NOT STARTED / NO MARKET APPROVED  
Development reference: Run 34, code SHA `132389e7738b4db1b19d655ceecc73c1809f9aa7`

## Purpose

Test one frozen, no-market-switching challenger against the original per-match selector on future ESPN fixtures. The challenger is a filter-only shrinkage layer. It may retain the original selector's market or abstain. It may never nominate a different market.

The historical 2021-2026 archive is development data and is not eligible for untouched confirmation.

## Frozen arms

### Arm A: original selector (reference)

Use the original 34-market selector, frozen candidate eligibility, prior-only reliability-bin estimates, thresholds, tie-breaks, and UTC date-batch isolation exactly as recorded in the v1 preregistration. No odds inputs.

### Arm B: selected-market-only shrinkage filter (challenger)

1. First run Arm A unchanged and preserve its selected market-side or abstention.
2. If Arm A abstains, Arm B also abstains.
3. If Arm A selects a market-side, use only that selected candidate. Do not search or switch to another market.
4. Use the exact frozen candidate rows with `qualification_status == "qualified"`.
5. Define the calibration state by exact market-side and the original raw-Poisson 5-percentage-point reliability bin.
6. For the selected candidate, calculate:

   `p_shrunk = (prior_bin_hits + 100 * exact_side_competition_baseline) / (prior_bin_n + 100)`

7. Use only observations from strictly earlier UTC dates. Forecast every fixture in a UTC date batch before adding any outcomes from that date to calibration state.
8. Retain the original selected market only when `p_shrunk >= 0.80`. Otherwise abstain.
9. Alpha is fixed at 100. The threshold is fixed at 0.80. No threshold search, alpha selection, recalibration choice, or market substitution is permitted during confirmation.

This is a selected-only filtering rule. It does not alter Poisson probabilities or production behavior.

## Freeze and start rule

- Freeze the implementation, this protocol, market catalogue, source eligibility, and test suite at the exact research-branch commit that contains this document and the collector implementation.
- Record that commit SHA, collector SHA-256, archive/schema hashes, and the UTC activation timestamp in the first immutable collection manifest.
- Prospective collection starts only after the collector is enabled and its first valid pre-kickoff snapshot is recorded. Do not backfill fixtures whose six-hour pre-kickoff barrier has already passed.
- A fixture is eligible only when a source snapshot and both arms' forecasts are persisted at least six hours before kickoff.
- If no reliable pre-kickoff snapshot exists, exclude the fixture. Never reconstruct a forecast from post-match data.
- The collector must append forecasts and results separately, reject duplicate event IDs, and never overwrite a forecast record.

## Outcome and missing-data rules

Use ESPN completed fixtures and the same exact market-side definitions as the frozen 34-market catalogue. Preserve missing or ambiguous outcomes as missing and exclude them from scoring; never convert missing statistics to zero. Do not infer first-half corners or any unsupported market outcome.

## Primary comparison

For Arm B, require at least 1,000 selected untouched picks for each exact market-side before considering that side for approval. Candidate appearances do not count; only actual Arm B retained selections count.

For each arm and exact market-side, report:
- Selected n, coverage, abstentions, hit rate, and Wilson 95% interval.
- Paired accuracy difference on fixtures where the arm decisions can be compared.
- Brier, LogLoss, and ECE10, with exact-side prior baseline comparisons.
- Date-cluster paired bootstrap intervals.
- Calendar-period and competition stability.
- The number of fixtures retained by both arms, Arm A only, and Arm B only.

Primary challenger success requires positive paired accuracy lift with a confidence interval excluding zero, and no deterioration in Brier or LogLoss versus Arm A at comparable retained observations. Calibration must be assessed on all retained forecasts with coverage disclosed. A raw accuracy increase caused only by dropping difficult fixtures is not, by itself, evidence of better probabilities.

Apply Holm correction across the frozen family of 34 exact market sides. No side passes on accuracy alone. Sides with fewer than 1,000 untouched Arm B picks remain unapproved.

## Integrity and no-leakage controls

- Chronological, prior-only walk-forward.
- Same-UTC-date batch isolation.
- Six-hour pre-kickoff barrier.
- Immutable pre-match forecast records; append final outcomes separately.
- Exact event identity, competition and team identity validation.
- No odds, implied odds, bookmaker prices, quota, or odds-derived data.
- No production database writes and no changes to the original Poisson engine, app outputs, UI, or slips.
- Store monthly immutable snapshots and checksums on the research branch; do not rely solely on expiring workflow artifacts.
- Any change to the model, market catalogue, eligibility, alpha, threshold, formula, source rules, or collector invalidates this cohort and requires a new protocol/cohort.

## Current decision

This is a proposed frozen prospective challenger, not a result. Collection has not started. No market or selector is approved. PR #155 and PR #156 remain Draft and unmerged. Original Poisson remains the production source of truth.
