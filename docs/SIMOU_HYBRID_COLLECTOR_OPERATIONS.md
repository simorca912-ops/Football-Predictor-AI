# Hybrid V3 prospective collector operations

## Current execution model

The collector is an opt-in background task started by `server.ts` after the Express listener starts. It is not a hosted scheduled job.

- The default is OFF. Do not set `SIMOU_HYBRID_V3_PROSPECTIVE_ENABLED=true` until the deployment owner explicitly approves collection.
- It requires `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or the supported service-role alias) in server-side secrets.
- Fixture scans run every five minutes; official-result reconciliation runs every ten minutes.
- Capture timers and in-flight guards live in process memory. A restart loses pending timers and retry counters; the next scan reconstructs future timers from ESPN.
- A process that is stopped or asleep across the capture window cannot recreate a valid six-hour pre-kickoff prediction after the deadline. Such a fixture must remain uncollected, not be backfilled with a late prediction.
- Supabase insert-only keys prevent duplicate prediction/outcome rows for the same model and event. They do not prevent multiple server replicas from doing the same expensive work before one insert wins.

## Deployment requirements before enabling

1. Use one continuously running server instance for the collector. Do not enable it on serverless/scale-to-zero hosting or a deployment with multiple active replicas.
2. Keep the frozen model artifact and the exact code revision pinned for the whole cohort. Do not change model coefficients, feature generation, calibration, ranking, or the production Poisson reference while collection is active.
3. Configure Supabase server-side only. Never expose the service-role secret to the browser or PWA.
4. Verify the server logs show the expected model ID and ten supported competitions after opt-in. Verify that prediction rows appear in the `simou_hybrid_v3_prospective` bucket and that their `capturedAt` is within the six-hour cutoff tolerance.
5. Monitor process uptime, ESPN failures, capture failures, and Supabase write failures. Restart recovery is not a substitute for uptime monitoring because missed capture windows are unrecoverable.
6. Before using results, reconcile prediction and outcome keys from Supabase, check missing outcomes and late/missing captures, and apply only predeclared data-integrity exclusions.

## Multi-instance / scheduler limitation

There is currently no distributed lease, leader election, or external scheduler. The in-memory `scanInFlight`, `captureInFlight`, and timer maps coordinate only within one Node.js process. The unique `(bucket,key)` insert constraint is the final duplicate-row guard, not a distributed work lock.

Do not solve this by adding a permanent insert-only lock row: a crash could strand the lock forever and silently suppress future work. A safe distributed design needs an atomic, expiring lease with owner identity, expiry, and conditional release/renewal, tested against the actual Supabase/PostgREST schema. Until that exists, single-instance operation is mandatory.

## Collection integrity

- Predictions are immutable first-write records. The first valid capture wins.
- Official outcomes are separate append-only records.
- Never fabricate a prediction after kickoff or after the six-hour information cutoff.
- Never drop a fixture because its prediction was poor.
- Keep the prospective cohort frozen. Any model or feature change requires a new model ID and a new prospective cohort.
- The collector remains disabled by default and this research PR must not be merged into production as an implicit activation step.
