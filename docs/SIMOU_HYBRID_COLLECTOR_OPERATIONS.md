# Hybrid V3 prospective collector operations

## Current execution model

The current collector is an opt-in background task started by `server.ts` after the Express listener starts. It is not a hosted scheduled job.

- The default is OFF. Do not set `SIMOU_HYBRID_V3_PROSPECTIVE_ENABLED=true` until the deployment owner explicitly approves collection.
- It requires `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or the supported service-role alias) in server-side secrets.
- Fixture scans run every five minutes; official-result reconciliation runs every ten minutes.
- Capture timers and in-flight guards live in process memory. A restart loses pending timers and retry counters; the next scan reconstructs future timers from ESPN.
- A process that is stopped or asleep across the capture window cannot recreate a valid six-hour pre-kickoff prediction after the deadline. Such a fixture must remain uncollected, not be backfilled with a late prediction.
- Supabase insert-only keys prevent duplicate prediction/outcome rows for the same model and event. They do not prevent multiple server replicas from doing the same expensive work before one insert wins.

## Google AI Studio / Cloud Run deployment warning

Google AI Studio's published full-stack apps run on Cloud Run. Cloud Run services can scale to zero when idle and can scale horizontally. Therefore the current in-process timer collector is **not approved for reliable prospective collection on the default AI Studio deployment**.

Do not assume that a public `.ai.studio` URL means one Node process remains alive between requests. Do not enable the collector merely by adding its environment flag in AI Studio Secrets.

The current in-process implementation is suitable only for a deliberately operated, continuously running, single-instance Node service with the required storage and uptime guarantees. This condition has not been verified for the user's deployed service.

## Required architecture before using the AI Studio deployment

Use an externally invoked worker, not a long-lived timer hidden inside the web service. A Cloud Scheduler-triggered Cloud Run Job or authenticated scheduled worker endpoint is the preferred direction, subject to implementation and verification.

The worker design must:

1. Be invoked on a predictable schedule often enough to capture the six-hour cutoff within the declared tolerance. A one-minute schedule is the initial design target; actual scheduler delay and worker start latency must be measured.
2. Perform a direct due-fixture scan and capture in the same invocation. It must not rely on `setTimeout` to survive between invocations.
3. Use an atomic, expiring distributed lease/claim per fixture (or a rigorously tested single-worker job concurrency limit) so overlapping invocations cannot repeatedly perform the same expensive analysis.
4. Keep insert-only prediction/outcome records as the final duplicate-row guard, not as a substitute for a work lease.
5. Use the exact production `analyzeMatchPrediction(..., { skipAiAnalysis: true, skipBacktestSave: true, knownUpcomingMatchId, knownUpcomingMatchDate })` result as the Poisson baseline.
6. Enforce the six-hour cutoff and immutable first-write prediction rule inside the worker, not only in scheduler configuration.
7. Store scheduler invocation, capture, reconciliation, and failure logs so missed windows can be audited.
8. Keep the service-role secret server-side and restrict worker invocation to the scheduler identity or a dedicated authenticated service identity.

Do not add a permanent insert-only lock row: a crash could strand it forever and suppress future work. A safe lease needs atomic acquisition, owner identity, expiry, conditional renewal/release, and tests against the actual Supabase/PostgREST schema.

## Current single-instance mode requirements

If the collector is ever operated outside the AI Studio Cloud Run deployment, all of the following are still mandatory:

1. Use one continuously running server instance. Do not use serverless/scale-to-zero hosting or multiple active replicas.
2. Keep the frozen model artifact and exact code revision pinned for the whole cohort. Do not change model coefficients, feature generation, calibration, ranking, or the production Poisson reference while collection is active.
3. Configure Supabase server-side only. Never expose the service-role secret to the browser or PWA.
4. Verify logs show the expected model ID and ten supported competitions. Verify prediction rows appear in `simou_hybrid_v3_prospective` and that `capturedAt` is within the six-hour cutoff tolerance.
5. Monitor process uptime, ESPN failures, capture failures, and Supabase write failures. Restart recovery is not a substitute for uptime monitoring because missed capture windows are unrecoverable.
6. Before using results, reconcile prediction and outcome keys from Supabase, check missing outcomes and late/missing captures, and apply only predeclared data-integrity exclusions.

## Collection integrity

- Predictions are immutable first-write records. The first valid capture wins.
- Official outcomes are separate append-only records.
- Never fabricate a prediction after kickoff or after the six-hour information cutoff.
- Never drop a fixture because its prediction was poor.
- Keep the prospective cohort frozen. Any model or feature change requires a new model ID and a new prospective cohort.
- The collector remains disabled by default and this research PR must not be merged into production as an implicit activation step.
