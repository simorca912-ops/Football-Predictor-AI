# Hybrid V3 prospective collector operations

## Current execution models

Two execution paths exist on this research branch:

- **In-process timer collector:** opt-in and disabled by default. It starts from `server.ts`, scans periodically, and keeps timers/in-flight guards in process memory. It is not suitable for scale-to-zero or horizontally scaled Cloud Run services.
- **One-shot worker:** implemented as `npm run worker:simou-hybrid` (`server/simouHybridProspectiveWorker.ts`). This is the intended Cloud Run Job path. Each invocation directly scans due fixtures, captures within the defined early window, reconciles outcomes, and exits. It does not depend on timers surviving between invocations.

Both paths require server-side `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or the supported service-role alias). The one-shot worker additionally requires the lease RPC migration to be applied. Neither path is enabled or deployed by this PR.

The worker uses a five-minute capture window before the exact six-hour cutoff. If no invocation succeeds in that window, the fixture must remain uncollected, not be backfilled with a late prediction. Insert-only prediction/outcome keys remain the final duplicate-row guard; the atomic expiring lease serializes worker invocations before expensive work begins.

## Google AI Studio / Cloud Run deployment warning

Google AI Studio's published full-stack apps run on Cloud Run. Cloud Run services can scale to zero when idle and can scale horizontally. Therefore the current in-process timer collector is **not approved for reliable prospective collection on the default AI Studio deployment**.

Do not assume that a public `.ai.studio` URL means one Node process remains alive between requests. Do not enable the collector merely by adding its environment flag in AI Studio Secrets.

The current in-process implementation is suitable only for a deliberately operated, continuously running, single-instance Node service with the required storage and uptime guarantees. This condition has not been verified for the user's deployed service.

## Required external setup before prospective collection

Use the implemented externally invoked worker, not a long-lived timer hidden inside the web service. A Cloud Scheduler-triggered Cloud Run Job is the documented deployment path. The worker implementation and repository CI are complete, but deployment and live Supabase verification remain outstanding.

The one-shot worker is implemented on this research branch as `npm run worker:simou-hybrid` (`server/simouHybridProspectiveWorker.ts`). It scans and captures due fixtures in the same invocation and never depends on `setTimeout` surviving between runs. The capture window opens five minutes before the six-hour cutoff; captures after the six-hour cutoff are rejected, and the exact six-hour contractual cutoff remains recorded separately from the actual capture timestamp. The worker acquires an atomic Postgres lease through the Supabase RPCs before scanning.

The worker design must:

1. Be invoked every minute (`* * * * *`) in UTC. The five-minute early window gives the worker multiple opportunities, but actual scheduler delay and worker start latency must still be measured.
2. Perform a direct due-fixture scan and capture in the same invocation. It must not rely on `setTimeout` to survive between invocations.
3. Use the implemented atomic, expiring worker lease in Supabase. It serializes whole worker invocations across Cloud Run executions; the lease expires after 30 minutes if a process crashes, and release is conditional on the invocation owner. Keep Cloud Run Job task count and parallelism at one.
4. Keep insert-only prediction/outcome records as the final duplicate-row guard, not as a substitute for a work lease.
5. Use the exact production `analyzeMatchPrediction(..., { skipAiAnalysis: true, skipBacktestSave: true, knownUpcomingMatchId, knownUpcomingMatchDate })` result as the Poisson baseline.
6. Enforce the six-hour cutoff and immutable first-write prediction rule inside the worker, not only in scheduler configuration.
7. Store scheduler invocation, capture, reconciliation, and failure logs so missed windows can be audited.
8. Keep the service-role secret server-side and restrict worker invocation to the scheduler identity or a dedicated authenticated service identity.

Do not replace the lease with a permanent insert-only lock row. The RPC migration is `supabase/migrations/20261208010000_simou_hybrid_worker_leases.sql`; the one-shot setup SQL `supabase/app_data.sql` also includes both lease functions. Apply one of these SQL paths before enabling the worker. The RPCs require service-role credentials and must not be granted to browser roles.


### Deployment template

An example Cloud Run Job manifest is provided at `deploy/cloud-run/simou-hybrid-worker.job.yaml.example`. It deliberately contains placeholders and is not deployable until the image URI, worker service account, and Secret Manager secret names are configured.

After building an image from this exact research branch and creating the Job, create an authenticated Cloud Scheduler HTTP job targeting:

`https://run.googleapis.com/v2/projects/PROJECT_ID/locations/REGION/jobs/simou-hybrid-v3-worker:run`

Use schedule `* * * * *`, timezone `Etc/UTC`, and an OAuth service account authorized to execute Cloud Run Jobs. Set Cloud Run Job task count 1, parallelism 1, max retries 0, and timeout 1200 seconds. The worker's 30-minute database lease outlives the configured 20-minute job timeout.

Do not point Scheduler at the AI Studio web-service URL. Before creating the Scheduler job, apply the SQL RPCs and run `npm run worker:lease-check` in an environment with the target server-side Supabase secrets. This integration check verifies acquire, contention, owner-only release, expiry, and reclaim without scanning fixtures or recording predictions.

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


## Research-branch worker implementation status

- One-shot entrypoint: `server/simouHybridProspectiveWorker.ts`.
- Command: `npm run worker:simou-hybrid`.
- Uses the same frozen model artifact and exact production Poisson result as the in-process collector.
- Uses an atomic Supabase Postgres lease via `acquire_simou_hybrid_lease` and owner-conditional `release_simou_hybrid_lease`.
- Lease duration: 30 minutes. Cloud Run Job timeout must be shorter than the lease duration (recommended 20 minutes), with task count 1, parallelism 1, and task retries 0. The scheduler starts another invocation on the next minute.
- Every invocation scans all ten supported competitions, captures only fixtures currently in the five-minute pre-cutoff window, and reconciles completed outcomes.
- Lease integration check: `npm run worker:lease-check`. It does not scan fixtures or create prediction records. It must pass against the actual Supabase project before deployment.
- The worker is code-complete only pending CI and a real Supabase integration check. It has **not** been deployed, its SQL has **not** been applied to the user's Supabase project, and no prospective collection has started.
- Do not turn on the old `SIMOU_HYBRID_V3_PROSPECTIVE_ENABLED` timer-based collector in the AI Studio web service.
