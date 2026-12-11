# Feature snapshot archive status

A separate research artifact provides pre-match feature snapshots for a 2,500-fixture ESPN cohort.

- Artifact ID: `16225290445`
- Workflow run: `48175718489`
- Artifact name: `simou-hybrid-2500-v3-tuning-research`
- Manifest status: `HISTORICAL_2500_FEATURE_SNAPSHOTS_COMPLETE`
- Target rows: 2,500 across 33 leagues
- Input SHA-256: `8ec853cd47686acc13b18a82a86ad7c180a07f26ad611604c8548c36f6b9c41b`
- Output SHA-256: `1bebd7323a47f8a20a4abadb023b9ef4513ddfa040df880c9ed4bf4154c06461`
- Canonical cohort SHA-256: `46580a2b639399b5fcf0eb72339e56a3cfbf199ece81c7e0afde6753118d1589`
- Prior-completion buffer: 6 hours
- Manifest checks: zero join failures, zero cutoff violations, production unchanged.
- Season-to-date totals/rank are used only where ESPN season year is present; otherwise the field is null/empty rather than inferred.

## Join to the selected 2,500-match backtest

This archive is not byte-for-byte the same cohort as the 2,500-match backtest artifact `historical-2500-walk-forward-audit`. When joining the 501-row selection partition to this feature archive:

- 478 fixtures joined by exact fixture ID.
- 23 fixtures had no matching snapshot and were excluded.
- All 478 joined rows had identical `predictedAt` / information cutoff values.
- All 478 kickoff instants matched.
- No missing snapshot was imputed.

All multi-candidate selection screens in this research branch therefore use the same 478-fixture intersection. The reserved 500-row evaluation split remains unopened.

## Frozen V3 package

- Model ID: `simou-hybrid-v3-frozen-2026-12-08`
- Training count: 1,499
- Training end: `2026-11-01T15:15Z`
- Source commit: `1e65712807fbd2f367df068bbee8e42eec7ac182`
- Selection partition begins at `2026-11-01T16:30Z`, after the model training window.
