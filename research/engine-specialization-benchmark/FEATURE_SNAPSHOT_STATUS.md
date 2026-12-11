# Exact feature snapshot cohort match

The pre-match feature archive is a complete 2,500-fixture cohort and matches the authoritative frozen backtest cohort exactly.

- Artifact ID: `16225290445`
- Workflow run: `48175718489`
- Artifact name: `simou-hybrid-2500-v3-tuning-research`
- Manifest status: `HISTORICAL_2500_FEATURE_SNAPSHOTS_COMPLETE`
- Snapshot rows: 2,500 across 33 leagues
- Input SHA-256: `8ec853cd47686acc13b18a82a86ad7c180a07f26ad611604c8548c36f6b9c41b`
- Output SHA-256: `1bebd7323a47f8a20a4abadb023b9ef4513ddfa040df880c9ed4bf4154c06461`
- Canonical fixture-cohort SHA-256: `46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589`
- Prior-completion buffer: six hours
- Manifest checks: zero join failures, zero cutoff violations, production unchanged.

The authoritative backtest cohort is from run `48129921101`, artifact `16197549161`, and has the same canonical fixture-cohort SHA-256.

## Exact joins

- All 2,500 feature snapshots join to the frozen 2,500 backtest fixtures.
- All 501 selection fixtures join to their feature snapshots by exact fixture ID.
- All 501 information cutoffs match `predictedAt` exactly.
- All 501 kickoff instants match.
- Missing snapshots: zero.
- Cutoff mismatches: zero.
- Kickoff mismatches: zero.

The tuning split has 1,499 fixtures, the selection split has 501, and the reserved challenger evaluation split has 500. The reserved 500 outcomes remain unopened.

## Feature safeguards

Season-to-date totals and observed rank use same-season prior fixtures only when ESPN event season year is present. Otherwise the feature remains null/empty rather than being inferred.

## Frozen V3 package

- Model ID: `simou-hybrid-v3-frozen-2026-12-08`
- Training count: 1,499
- Training end: `2026-11-01T15:15Z`
- Source commit: `1e65712807fbd2f367df068bbee8e42eec7ac182`
- Selection starts at `2026-11-01T15:30Z`, after model training ended.
