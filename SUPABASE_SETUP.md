# Supabase persistent storage setup

1. In Supabase Dashboard, open SQL Editor and run `supabase/app_data.sql`.
2. In Google AI Studio > your app > Secrets, add:
   - `SUPABASE_URL` = `https://djfgvvrzynlllkgcinzz.supabase.co`
   - `SUPABASE_SECRET_KEY` = the new secret key created after rotating the key exposed in chat.
3. Keep the secret server-side. Do not add it to `VITE_*` variables or client code.
4. Restart the app server, then open `/api/storage-status`. It should report `configured: true`, `connected: true`, and `mode: "supabase"`.

The server stores daily home reports, complete match analyses, and betting slip reports in `public.app_data`. Both betting slips are already stored together in the report's `selections` and `selections2` fields. Records are keyed by Morocco date and retained across date changes. Local JSON files remain a fallback only; if Supabase is unavailable, the status endpoint reports that cloud persistence is not connected.
