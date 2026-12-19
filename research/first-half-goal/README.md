# First-Half Goal Research Archive

Status: research scaffold only. This directory does not yet contain populated historical match records or trained models.

## Purpose
Create a verified, time-aware historical archive for the binary target:
- `first_half_total_goals >= 1` (positive)
- `first_half_total_goals == 0` (0-0 at half-time)

This is independent of the removed HT/FT app feature. It must not modify or replace the production Poisson engine.

## Source and collection
Primary candidate source already used by the application: ESPN public soccer scoreboard and per-event summary endpoints.
- Scoreboard: `/apis/site/v2/sports/soccer/{league}/scoreboard?dates=YYYYMMDD`
- Summary: `/apis/site/v2/sports/soccer/{league}/summary?event={eventId}`

The endpoints are undocumented and may change. Treat them as a candidate source, not a guaranteed feed. Respect failures and rate limits; do not bypass access controls. If historical depth or coverage is inadequate, stop and request a licensed/approved data source rather than fabricating labels.

## Required record identity
Every match must be uniquely identified by provider, provider event ID, league slug, season, kickoff timestamp, home team ID and away team ID. Never join solely by team names or date.

## Label extraction
1. Prefer the two half-period line-score values from the event summary, mapped by `homeAway`.
2. Validate that first-half and second-half goals are non-negative integers.
3. Validate: HT home + HT away + second-half home + second-half away equals the final score.
4. Use scoring events only as a fallback when event-period data is complete and the event-derived total reconciles exactly with the final score.
5. Missing or ambiguous half-time labels remain null and are excluded from training. Never convert missing to 0.
6. Exclude abandoned, awarded, void, extra-time-only, and unresolved fixtures unless a separately reviewed rule explicitly handles them.

## Leakage prevention
Archive source retrieval timestamps and raw response hashes. Features must be reconstructable as-of a timestamp strictly before kickoff. No post-kickoff box score, match events, final score, odds, bookmaker prices, implied probabilities, or quota fields may enter pre-match features.

## Coverage gate before training
Report by league and season:
- scheduled/completed fixtures enumerated
- summaries fetched / failed
- verified HT labels / missing / ambiguous
- label balance (0-0 vs 1+)
- identity conflicts and duplicate IDs
- kickoff and source timestamp validity

Do not train until coverage is measured and reviewed. The historical 600/2,500 full-time cohorts are not HT-labelled cohorts and must not be relabelled or reused as if they contain HT outcomes.

## Benchmark plan after data gate
Time-ordered train/validation/test and walk-forward splits. Keep all candidates on exactly the same verified fixtures.
Baselines: league-only prior and first-half Poisson.
Candidates: home/away first-half attack/defence with league shrinkage; recency-weighted first-half rates; goal-timing profile; matchup model; calibrated ensemble.
Metrics: Brier, log loss, ECE, accuracy, precision/recall for both classes, coverage and selected-match count. Report confidence intervals and per-league/per-season breakdowns. Threshold selection must use validation only.

## Safety / release
Research-only. No app UI restoration, no production engine changes, no activation, merge, or deployment without explicit approval and credible prospective evidence.
