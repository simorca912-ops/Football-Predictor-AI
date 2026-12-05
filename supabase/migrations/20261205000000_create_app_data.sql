-- Persistent key/value storage used by server/supabaseStore.ts
create table if not exists public.app_data (
  bucket text not null,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  constraint app_data_bucket_key_pk primary key (bucket, key)
);

create index if not exists app_data_bucket_idx
  on public.app_data (bucket);

alter table public.app_data enable row level security;

-- The application uses a server-side Supabase secret/service-role key.
-- Do not add anon/authenticated policies or expose this table to browser clients.
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.app_data to service_role;

-- Make the new table visible to PostgREST without waiting for the cache timer.
notify pgrst, 'reload schema';
