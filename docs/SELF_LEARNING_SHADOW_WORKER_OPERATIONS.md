# Prospective self-learning shadow worker

## Status and safety

This worker is research-only. It captures A/B/C/D snapshots into the existing immutable learning-prediction ledger and never changes the user-facing Poisson output. It is not started by the web server, has no in-process timer, and is not deployed by this change.

The worker uses the exact production `analyzeMatchPrediction(..., { skipAiAnalysis: true, skipBacktestSave: true, knownUpcomingMatchId, knownUpcomingMatchDate })` path. A/B/C/D are saved together in the existing `learning_predictions` row. The first cloud write is canonical and is verified before the worker reports capture success.

## Capture contract

For each of the ten currently supported competitions, the worker scans ESPN date-range scoreboards up to 14 days ahead. A fixture is eligible only in the five-minute window immediately before its six-hour pre-kickoff cutoff. It does not backfill a missed window. Fixtures are deduplicated by league and ESPN event ID.

Before scanning, it restores the cloud prediction/result ledgers and refreshes the shadow history. C/D therefore train only from prior completed fixtures accepted by the existing strict temporal and identity checks. After captures, it synchronizes official final scores and refreshes the shadow history again.

The worker obtains an atomic 30-minute Supabase lease. Multiple overlapping invocations cannot capture concurrently. The lease is released by its owner and expires if a process crashes. Predictions remain immutable first-write records; final results remain separate immutable records.

## Required Supabase setup

1. Confirm `public.app_data` exists with `(bucket, key)` as its primary key.
2. Apply `supabase/migrations/20261211020000_learning_shadow_worker_leases.sql` in Supabase SQL Editor.
3. Keep `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or the supported service-role alias) only in server-side Secret Manager. Never put them in the PWA or browser environment.
4. Run `npm run worker:lease-check` from this branch to verify acquire, contention, owner-only release, expiry, and reclaim against the target project.
5. The worker must not be scheduled until the RPC migration and live integration check pass.

## Cloud Run Job deployment

Build a dedicated container from this research branch, not from the public AI Studio web-service image. The Docker build definition is `Dockerfile.self-learning-shadow-worker`. For example, after configuring your project and Artifact Registry repository, build and push an immutable image tag from the exact commit:

```bash
gcloud builds submit --project PROJECT_ID --region REGION \
  --tag REGION-docker.pkg.dev/PROJECT_ID/REPOSITORY/self-learning-shadow-worker:COMMIT_SHA \
  --file Dockerfile.self-learning-shadow-worker .
```

Configure `deploy/cloud-run/self-learning-shadow-worker.job.yaml.example` with that image URI and a dedicated service account. Keep task count and parallelism at one, max retries zero, and timeout 1200 seconds.

Create an authenticated Cloud Scheduler HTTP job targeting the Cloud Run Jobs `:run` endpoint with schedule `* * * * *` and timezone `Etc/UTC`. The scheduler service account needs permission to execute this Cloud Run Job. Do not target the AI Studio `.ai.studio` web-service URL and do not enable an in-process timer.

## Go-live verification gates

Do not consider prospective collection started until all of these are independently verified:

- SQL migration applied and RPC lease acquire/contention/release/expiry test passes against the target Supabase project.
- Cloud Run Job runs this exact commit and exits successfully.
- Scheduler invokes the job every minute; logs show lease acquisition and scans across the expected competitions.
- At least one eligible fixture is captured inside the five-minute window and the immutable `learning_predictions` row is read back from Supabase with `predictedAt < kickoffAt`.
- After that fixture ends, an official final score is recorded separately and read back. A/B/C/D report increments the completed count.
- Missed capture windows, incomplete league scans, failed cloud writes, and missing official results are logged and excluded rather than imputed.

The prospective target remains 2,500 completed fixtures. No engine is promoted from this cohort until the preregistered metrics, uncertainty intervals, subgroup checks, and non-regression gates are satisfied. Historical replay is not substituted for prospective evidence.
