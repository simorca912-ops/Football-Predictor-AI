# Prospective Best-Market Research Ledger

This directory is reserved for immutable, research-only prospective records.

- `forecasts.jsonl`: one first-saved pre-kickoff forecast per ESPN event ID. Existing records are never overwritten.
- `snapshots/`: immutable timestamped manifests containing SHA-256 checksums of the full forecast ledger and source batch.
- `schedule-revisions.jsonl`: append-only ESPN kickoff-change records. They preserve the original forecast bytes, mark whether the revised kickoff still respects the six-hour barrier, and are idempotent across repeated ESPN polls. Any event with a recorded kickoff revision is excluded from ordinary result settlement pending manual review.
- `settlements.jsonl`: append-only ESPN final-result records keyed by event ID and arm. They are validated against the immutable forecast decision, kickoff, competition, teams, market, probability, and score label.
- `settlement-snapshots/`: immutable SHA-256 manifests for settlement ledger and result-source snapshots.
- Result settlements are maintained separately and must never modify forecast records.

The manual recording workflow is intentionally not scheduled. It is restricted to this research branch. No production database, Poisson source, prediction path, UI, ranking, or slips are written.

Do not count a dry-run artifact as prospective confirmation. A forecast counts only after it is committed here before kickoff and later settled against an identity-verified ESPN final result.
\n\nBoth forecast and settlement ingestion fail closed if ESPN collection has any request failures, if the snapshot is missing its completion timestamp, or if it is more than 15 minutes old.\n