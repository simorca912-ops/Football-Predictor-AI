# Supabase persistent storage setup

1. In Supabase Dashboard, open SQL Editor and run `supabase/app_data.sql`.
2. In Google AI Studio > your app > Secrets, add:
   - `SUPABASE_URL` = `https://djfgvvrzynlllkgcinzz.supabase.co`
   - `SUPABASE_SECRET_KEY` = the new secret key created after rotating the key exposed in chat.
3. Keep the secret server-side. Do not add it to `VITE_*` variables or client code.
4. Restart the app server, then open `/api/storage-status`. It should report `configured: true`, `connected: true`, and `mode: "supabase"`.

The server stores daily home reports, complete match analyses, and betting slip reports in `public.app_data`. Both betting slips are already stored together in the report's `selections` and `selections2` fields. Records are keyed by Morocco date and retained across date changes. Local JSON files remain a fallback only; if Supabase is unavailable, the status endpoint reports that cloud persistence is not connected.


## Simou Hybrid V3 prospective worker lease

Before using the separately scheduled research worker, apply the updated `supabase/app_data.sql` in the Supabase SQL Editor. It creates the atomic lease RPC functions `acquire_simou_hybrid_lease` and `release_simou_hybrid_lease`. Alternatively, apply migration `supabase/migrations/20261208010000_simou_hybrid_worker_leases.sql` after the original `app_data` table exists.

These functions are executable only by `service_role`; do not add anon/authenticated policies or expose the service-role key to the browser. The worker uses them to serialize overlapping Cloud Run Job invocations and automatically recover an abandoned lease after its 30-minute expiry.

The worker code is currently research-branch only. Applying this SQL does not start collection. Do not enable the old in-process timer collector in the AI Studio web service. Run `npm run worker:lease-check` in a trusted server environment with the Supabase secrets to verify acquire, contention, owner-only release, expiry, and reclaim. This check does not scan fixtures or write predictions. The worker must then be deployed as a separate Cloud Run Job, configured with server-side Supabase secrets, and invoked by an authenticated Cloud Scheduler job once per minute. Verify CI and the live lease check before enabling scheduled collection.
