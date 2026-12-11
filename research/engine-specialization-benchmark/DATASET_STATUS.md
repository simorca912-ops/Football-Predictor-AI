# Verified 2,500-Match Dataset Status

Source workflow: Historical 2500 Walk-Forward Audit
Run ID: `48175690681`
Job ID: `147864983221`
Artifact ID: `16224836909`
Artifact: `historical-2500-walk-forward-audit`
Artifact size: 620,501 bytes
Dataset SHA-256: `619fa0866609db1d96d510e881951728490da65afb39160be0d95e5b45ee1e12`

## Verified facts from the completed run

- Status: `HISTORICAL_2500_WALK_FORWARD_AUDIT_COMPLETE`
- Target sample selected: 2,500 matches.
- Valid completed fixtures collected before stratified selection: 3,063.
- Coverage: 33 leagues.
- Match date range: 2025-08-23 16:00 UTC to 2026-12-08 20:00 UTC.
- Source: ESPN historical team schedules through the application's historical walk-forward forecast path.
- Forecast cutoff: at least 6 hours before kickoff.
- Strict as-of history guard: enabled.
- Target fixture excluded from its own historical context.
- Target score read only after forecast generation.
- Same fixture set used for the two outputs recorded in that historical run.
- No fabricated rows.
- Sampling: proportional stratification by league, systematic chronological sampling within each league.
- Workflow checks: type-check, regression tests, build, and the 2,500-fixture collection/scoring step all completed successfully.

## Important boundary

The previous 2,500 run produced `baselinePoisson` and `adjustedPoisson` outputs. The new specialization tournament will use the frozen original `baselinePoisson` as the reference and will not use the adjustedPoisson output as a candidate. The earlier run's 2,500 baseline results have already been inspected in aggregate, so the 500-match reserved block is not a pristine never-seen holdout for every possible claim. It can support controlled candidate selection if kept sealed during tuning, but a later prospective or genuinely fresh final confirmation sample is required before claiming independent confirmation.

The old report's paired-bootstrap intervals for adjusted-minus-original crossed zero for 1X2, Over 2.5, BTTS, and Top-5 exact score; Top-1 and mean reciprocal rank intervals were negative. This is only a note about the old adjustedPoisson audit, not a result for the new specialist candidates.

## Artifact contents

The workflow uploaded six files:
- `historical-2500-walk-forward-dataset.json`
- `historical-2500-walk-forward-report.json`
- `historical-2500-tuning.json`
- `historical-2500-selection.json`
- `historical-2500-reserved-evaluation.json`
- `historical-2500-split-manifest.json`

Artifact download is available from the run's Actions artifacts. The artifact has been retrieved into the current working session; its ZIP contents have not yet been unpacked or independently revalidated here.
