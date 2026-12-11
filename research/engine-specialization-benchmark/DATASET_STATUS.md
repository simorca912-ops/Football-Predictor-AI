# Authoritative frozen 2,500-match cohort

Use this cohort for the specialization benchmark because its exact fixture IDs match the complete pre-match feature snapshot archive.

- Workflow: Historical 2500 Walk-Forward Audit
- Run ID: `48129921101`
- Artifact ID: `16197549161`
- Artifact name: `historical-2500-walk-forward-audit`
- Dataset SHA-256: `ad30beb1131ab31dfe205a73d8ddd641537f075eb7cf12c7bcba6ac88fcd9015`
- Status: `HISTORICAL_2500_WALK_FORWARD_AUDIT_COMPLETE`
- Selected fixtures: 2,500 from 3,054 valid completed fixtures
- Leagues: 33
- Date range: 2025-08-23 16:00 UTC to 2026-12-08 16:15 UTC
- Source: ESPN historical team schedules
- Forecast cutoff: at least six hours before kickoff
- Strict as-of history guard: enabled
- Target fixture excluded from its own historical context
- Target score read only after forecast generation
- Same kickoff groups are kept together.

## Frozen chronological partitions

| Partition | Matches | Date range | SHA-256 |
|---|---:|---|---|
| Tuning | 1,499 | 2025-08-23 16:00 to 2026-11-01 15:15 UTC | `7a6f67ecb2275bc6f31b791efb51861a85219f1ab5c31804a25b5041400c2439` |
| Selection | 501 | 2026-11-01 15:30 to 2026-11-22 22:00 UTC | `6d981ae5b9edec2de1d59f71df8f4d826bf12f9c77ad5b2327bb37317ea3a4a7` |
| Reserved challenger evaluation | 500 | 2026-11-22 23:30 to 2026-12-08 16:15 UTC | `f3d7fcc77bc73a6bef29d18719b7723493fdca0121b886d2763cb0e95997213f` |

- No fixture overlap between partitions.
- Strict chronological order verified.
- Same-kickoff groups never split.
- The reserved 500 labels must not be opened until candidate registry, model versions, and scoring code are frozen. They remain unopened in this project.

## Reference boundary

The original Poisson reference has already been benchmarked over all 2,500 fixtures in the preceding historical audit. Therefore the reserved partition is not a pristine never-seen holdout for the reference itself. It remains unexposed to challenger scoring and can support one controlled challenger evaluation, but genuinely independent confirmation still requires future fixtures predicted and frozen before kickoff.

The historical report also includes an adjustedPoisson/red-card-context output. It is not a candidate in this specialization benchmark and must not replace or modify the original Poisson reference.

## Artifact contents

The downloaded archive contains the full dataset, report, tuning split, selection split, reserved split, and split manifest. The exact archive was extracted and inspected in the current research session.
